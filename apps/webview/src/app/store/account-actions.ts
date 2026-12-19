import type {
  AccountLifecycleSnapshotDto,
  AccountProfileDetailsSnapshotDto,
  FeatureHostEvent,
  FeatureRequest,
} from '@dsh-vscode/webview-protocol'
import {
  accountAvatarDataUri,
  accountLifecycleSnapshotSchema,
  accountProfileDetailsSnapshotSchema,
  accountSignOutImpactSchema,
} from '@dsh-vscode/webview-protocol'
import { translate } from '../../i18n.js'
import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import type { AppActions, AppState, StateSetter } from './types.js'
import { object } from './unknown-record.js'

const ACCOUNT_DETAILS_TTL_MS = 60_000
const ACCOUNT_DETAILS_RETRY_DELAY_MS = 15_000

export interface AccountActionHost {
  readonly client: ProtocolClient
  readonly getState: () => AppState
  readonly setState: StateSetter
}

export type AccountActionMethods = Pick<
  AppActions,
  | 'loadAccountLifecycle'
  | 'startAccountSignIn'
  | 'cancelAccountSignIn'
  | 'checkAccountSignOutImpact'
  | 'signOutAccount'
  | 'loadAccountDetails'
  | 'acknowledgeAccountBonus'
  | 'openAccountPage'
>

export interface AccountActions {
  readonly methods: AccountActionMethods
  /** Answer one `account.*` feature event; false when it is not account traffic. */
  readonly applyFeatureEvent: (message: FeatureHostEvent) => boolean
  /** Reset both epochs when the backend process behind the panel changes. */
  readonly applyConnectionIdentity: (identity: string | undefined) => void
  /** Retire in-flight account work on dispose. */
  readonly invalidate: () => void
}

export function createAccountActions(host: AccountActionHost): AccountActions {
  const readState = (): AppState => host.getState()
  const setState = host.setState

  let accountOperationEpoch = 0
  let accountDetailsEpoch = 0
  let nextAutomaticAccountReadAt = 0
  let accountConnectionIdentity: string | undefined
  const invalidateAccountDetailsRead = (): void => {
    accountDetailsEpoch += 1
    nextAutomaticAccountReadAt = 0
  }
  const parseAccountSnapshotPayload = (value: unknown): AccountLifecycleSnapshotDto | undefined => {
    const payload = object(value)
    if (payload?.kind !== 'account.lifecycle') return undefined
    const parsed = accountLifecycleSnapshotSchema.safeParse(payload.snapshot)
    return parsed.success ? parsed.data : undefined
  }
  const parseAccountDetailsPayload = (value: unknown): AccountProfileDetailsSnapshotDto | undefined => {
    const payload = object(value)
    if (payload?.kind !== 'account.details') return undefined
    const parsed = accountProfileDetailsSnapshotSchema.safeParse(payload.snapshot)
    return parsed.success ? parsed.data : undefined
  }
  const requestAccountSnapshot = async (
    request: Extract<
      FeatureRequest,
      { readonly type: 'account.state' | 'account.signIn' | 'account.cancelSignIn' | 'account.signOut' }
    >,
  ): Promise<AccountLifecycleSnapshotDto> => {
    const parsed = parseAccountSnapshotPayload(await host.client.featureRequest<unknown>(request))
    if (parsed === undefined) throw new Error(translate('account.requestFailed'))
    return parsed
  }
  const commitAccountSnapshot = (snapshot: AccountLifecycleSnapshotDto): void => {
    const credentialsChanged =
      snapshot.credentialsChanged === true ||
      (snapshot.status === 'credential-stored' &&
        snapshot.attempt?.phase === 'succeeded' &&
        readState().accountSessionExpired &&
        (readState().accountLifecycle?.attempt?.id !== snapshot.attempt.id ||
          readState().accountLifecycle?.attempt?.phase !== 'succeeded'))
    const clearDetails =
      credentialsChanged ||
      snapshot.status !== 'credential-stored' ||
      readState().accountLifecycle?.status !== snapshot.status
    if (clearDetails) invalidateAccountDetailsRead()
    setState((current) => ({
      ...current,
      accountLifecycle: snapshot,
      accountLifecycleError: undefined,
      accountLifecycleRequestFailed: false,
      ...(credentialsChanged || snapshot.status === 'signed-out' ? { accountSessionExpired: false } : {}),
      ...(clearDetails
        ? { accountProfileDetails: null, accountProfileLoading: false, accountProfileRequestFailed: false }
        : {}),
    }))
  }
  const runAccountSnapshotAction = async (
    request: Extract<
      FeatureRequest,
      { readonly type: 'account.signIn' | 'account.cancelSignIn' | 'account.signOut' }
    >,
  ): Promise<void> => {
    if (!readState().accountLifecycleAvailable) return
    const epoch = accountOperationEpoch
    setState((current) => ({
      ...current,
      accountLifecycleBusy: true,
      accountLifecycleRequestFailed: false,
      accountLifecycleError: undefined,
    }))
    try {
      const snapshot = await requestAccountSnapshot(request)
      if (epoch === accountOperationEpoch && readState().accountLifecycleAvailable)
        commitAccountSnapshot(snapshot)
    } catch {
      if (epoch === accountOperationEpoch)
        setState((current) => ({ ...current, accountLifecycleRequestFailed: true }))
    } finally {
      if (epoch === accountOperationEpoch)
        setState((current) => ({ ...current, accountLifecycleBusy: false }))
    }
  }

  const applyConnectionIdentity = (identity: string | undefined): void => {
    if (identity === accountConnectionIdentity) return
    accountConnectionIdentity = identity
    accountOperationEpoch += 1
    invalidateAccountDetailsRead()
  }

  const applyFeatureEvent = (message: FeatureHostEvent): boolean => {
    if (
      message.name !== 'account.lifecycle.updated' &&
      message.name !== 'account.session-expired' &&
      message.name !== 'account.lifecycle.error'
    )
      return false
    if (message.name === 'account.lifecycle.updated') {
      const current = readState()
      const refreshDetails =
        message.snapshot.credentialsChanged === true &&
        message.snapshot.status === 'credential-stored' &&
        current.accountLifecycle?.status === 'credential-stored' &&
        (current.accountProfileDetails !== null ||
          current.accountProfileLoading ||
          current.accountProfileRequestFailed)
      commitAccountSnapshot(message.snapshot)
      if (refreshDetails) void methods.loadAccountDetails()
    }
    if (message.name === 'account.session-expired') {
      invalidateAccountDetailsRead()
      setState((current) => ({
        ...current,
        accountSessionExpired: true,
        accountProfileDetails: null,
        accountProfileLoading: false,
        accountProfileRequestFailed: false,
      }))
    }
    if (message.name === 'account.lifecycle.error')
      setState((current) => ({
        ...current,
        accountLifecycleError: message.code,
        accountLifecycleRequestFailed: true,
      }))

    return true
  }

  const loadAvatar = async (generation: number, epoch: number): Promise<void> => {
    try {
      const response = object(
        await host.client.featureRequest<unknown>({
          type: 'account.avatar.read',
          requestId: requestId(),
          payload: { generation },
        }),
      )
      if (epoch !== accountDetailsEpoch || response?.kind !== 'account.avatar') return
      const avatar = accountAvatarDataUri.safeParse(response.avatarDataUri)
      if (!avatar.success) return
      setState((current) => {
        const details = current.accountProfileDetails
        if (details?.avatarGeneration !== generation || details.profile.status !== 'ready') return current
        return {
          ...current,
          accountProfileDetails: {
            ...details,
            profile: { status: 'ready', value: { ...details.profile.value, avatarDataUri: avatar.data } },
          },
        }
      })
    } catch {
      // A missing avatar leaves the initials visible without failing the wallet read.
    }
  }

  const methods: AccountActionMethods = {
    loadAccountLifecycle: async () => {
      if (!readState().accountLifecycleAvailable) return
      const epoch = accountOperationEpoch
      setState((current) => ({
        ...current,
        accountLifecycleLoading: true,
        accountLifecycleRequestFailed: false,
        accountLifecycleError: undefined,
      }))
      try {
        const snapshot = await requestAccountSnapshot({
          type: 'account.state',
          requestId: requestId(),
          payload: {},
        })
        if (epoch === accountOperationEpoch && readState().accountLifecycleAvailable)
          commitAccountSnapshot(snapshot)
      } catch {
        if (epoch === accountOperationEpoch)
          setState((current) => ({ ...current, accountLifecycleRequestFailed: true }))
      } finally {
        if (epoch === accountOperationEpoch)
          setState((current) => ({ ...current, accountLifecycleLoading: false }))
      }
    },
    startAccountSignIn: (openAttemptId) =>
      runAccountSnapshotAction({
        type: 'account.signIn',
        requestId: requestId(),
        payload: openAttemptId ? { openAttemptId } : {},
      }),
    cancelAccountSignIn: (attemptId) =>
      runAccountSnapshotAction({
        type: 'account.cancelSignIn',
        requestId: requestId(),
        payload: { attemptId },
      }),
    checkAccountSignOutImpact: async () => {
      setState((current) => ({ ...current, accountLifecycleImpact: 'unknown' }))
      if (!readState().accountLifecycleAvailable) return
      const epoch = accountOperationEpoch
      try {
        const payload = object(
          await host.client.featureRequest<unknown>({
            type: 'account.signOutImpact',
            requestId: requestId(),
            payload: {},
          }),
        )
        const impact =
          payload?.kind === 'account.impact'
            ? accountSignOutImpactSchema.safeParse(payload.impact)
            : undefined
        if (epoch === accountOperationEpoch && impact?.success === true)
          setState((current) => ({ ...current, accountLifecycleImpact: impact.data }))
        else if (epoch === accountOperationEpoch)
          setState((current) => ({ ...current, accountLifecycleRequestFailed: true }))
      } catch {
        if (epoch === accountOperationEpoch)
          setState((current) => ({
            ...current,
            accountLifecycleImpact: 'unknown',
            accountLifecycleRequestFailed: true,
          }))
      }
    },
    signOutAccount: () =>
      runAccountSnapshotAction({ type: 'account.signOut', requestId: requestId(), payload: {} }),
    loadAccountDetails: async (options) => {
      const state = readState()
      if (!state.accountLifecycleAvailable) return
      if (state.accountLifecycle?.status !== 'credential-stored') {
        invalidateAccountDetailsRead()
        setState((current) => ({
          ...current,
          accountProfileDetails: null,
          accountProfileLoading: false,
          accountProfileRequestFailed: false,
        }))
        return
      }
      if (state.accountProfileLoading || (!options?.force && Date.now() < nextAutomaticAccountReadAt)) return
      const epoch = ++accountDetailsEpoch
      setState((current) => ({ ...current, accountProfileLoading: true, accountProfileRequestFailed: false }))
      try {
        const details = parseAccountDetailsPayload(
          await host.client.featureRequest<unknown>({
            type: 'account.details.read',
            requestId: requestId(),
            payload: {},
          }),
        )
        if (details === undefined) throw new Error(translate('account.profile.failed'))
        if (epoch === accountDetailsEpoch && readState().accountLifecycle?.status === 'credential-stored') {
          nextAutomaticAccountReadAt =
            Date.now() +
            (details.balance.status === 'ready' ? ACCOUNT_DETAILS_TTL_MS : ACCOUNT_DETAILS_RETRY_DELAY_MS)
          setState((current) => ({
            ...current,
            accountProfileDetails: details,
            accountProfileRequestFailed: false,
          }))
          if (details.avatarGeneration !== undefined) void loadAvatar(details.avatarGeneration, epoch)
        }
      } catch {
        if (epoch === accountDetailsEpoch) {
          nextAutomaticAccountReadAt = Date.now() + ACCOUNT_DETAILS_RETRY_DELAY_MS
          setState((current) => ({ ...current, accountProfileRequestFailed: true }))
        }
      } finally {
        if (epoch === accountDetailsEpoch)
          setState((current) => ({ ...current, accountProfileLoading: false }))
      }
    },
    acknowledgeAccountBonus: async (orderId) => {
      if (
        !readState().accountLifecycleAvailable ||
        readState().accountLifecycle?.status !== 'credential-stored'
      )
        return false
      const epoch = accountDetailsEpoch
      const payload = object(
        await host.client.featureRequest<unknown>({
          type: 'account.bonus.ack',
          requestId: requestId(),
          payload: { orderId },
        }),
      )
      if (payload?.kind !== 'account.bonus.ack' || typeof payload.accepted !== 'boolean')
        throw new Error(translate('account.profile.failed'))
      if (epoch !== accountDetailsEpoch || readState().accountLifecycle?.status !== 'credential-stored')
        return false
      return payload.accepted
    },
    openAccountPage: async (page) => {
      if (
        !readState().accountLifecycleAvailable ||
        readState().accountLifecycle?.status !== 'credential-stored'
      )
        throw new Error(translate('account.signedOut'))
      const payload = object(
        await host.client.featureRequest<unknown>({
          type: 'account.page.open',
          requestId: requestId(),
          payload: { page },
        }),
      )
      if (payload?.kind !== 'account.page.opened' || payload.page !== page)
        throw new Error(translate('account.profile.failed'))
    },
  }

  return {
    methods,
    applyFeatureEvent,
    applyConnectionIdentity,
    invalidate: () => {
      accountOperationEpoch += 1
      invalidateAccountDetailsRead()
    },
  }
}
