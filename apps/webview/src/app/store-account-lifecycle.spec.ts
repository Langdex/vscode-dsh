// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
  AccountLifecycleSnapshotDto,
  FeatureHostEvent,
  FeatureRequest,
  HostMessage,
} from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from './protocol-client.js'
import { createHostBackedAppStore as createAppStore } from '../test/host-window-store.js'

const attemptId = 'd80ff092-0cdd-4a34-b5fb-05503d8574d8'
const snapshot = {
  status: 'signed-out' as const,
  attempt: { id: attemptId, phase: 'waiting-browser' as const },
}
const accountDetails = {
  accountScopeRevision: 1,
  profile: { status: 'ready' as const, value: { name: 'Ada', contact: 'ada@example.test' } },
  balance: { status: 'ready' as const, value: { wallets: [], bonusWallets: [] } },
  bonus: { status: 'ready' as const, value: null },
}

class AccountStoreClient {
  public readonly accountRequests: FeatureRequest[] = []
  private readonly hostListeners = new Set<(message: HostMessage) => void>()
  private readonly featureListeners = new Set<(message: FeatureHostEvent) => void>()
  private localSeq = 0

  public request<T>(_request: never): Promise<T> {
    return Promise.resolve(undefined as T)
  }

  public featureRequest<T>(request: FeatureRequest): Promise<T> {
    this.accountRequests.push(request)
    const payload =
      request.type === 'account.signOutImpact'
        ? { kind: 'account.impact', impact: 'unknown' }
        : request.type === 'account.details.read'
          ? { kind: 'account.details', snapshot: accountDetails }
          : request.type === 'account.bonus.ack'
            ? { kind: 'account.bonus.ack', accepted: true }
            : request.type === 'account.page.open'
              ? { kind: 'account.page.opened', page: request.payload.page }
              : { kind: 'account.lifecycle', snapshot }
    return Promise.resolve(payload as T)
  }

  public subscribe(listener: (message: HostMessage) => void): () => void {
    this.hostListeners.add(listener)
    return () => this.hostListeners.delete(listener)
  }

  public subscribeFeature(listener: (message: FeatureHostEvent) => void): () => void {
    this.featureListeners.add(listener)
    return () => this.featureListeners.delete(listener)
  }

  public dispose(): void {
    this.hostListeners.clear()
    this.featureListeners.clear()
  }

  public connected(generation: number, accountLifecycleAvailable: boolean): void {
    const message: HostMessage = {
      type: 'event',
      name: 'connection.snapshot',
      sequence: generation,
      payload: {
        kind: 'connected',
        backendInstanceId: 'backend-instance',
        connectionGeneration: generation,
        dshVersion: generation === 1 ? '0.1.7-rc.2' : '0.1.2-alpha.1',
        accountLifecycleAvailable,
      },
    }
    for (const listener of this.hostListeners) listener(message)
  }

  public update(snapshotValue: AccountLifecycleSnapshotDto, generation = 1): void {
    const message: FeatureHostEvent = {
      type: 'feature.event',
      name: 'account.lifecycle.updated',
      identity: {
        backendInstanceId: 'backend-instance',
        connectionGeneration: generation,
        stream: 'host',
        localSeq: ++this.localSeq,
      },
      snapshot: snapshotValue,
    }
    for (const listener of this.featureListeners) listener(message)
  }

  public expire(): void {
    const message: FeatureHostEvent = {
      type: 'feature.event',
      name: 'account.session-expired',
      identity: {
        backendInstanceId: 'backend-instance',
        connectionGeneration: 1,
        stream: 'host',
        localSeq: ++this.localSeq,
      },
    }
    for (const listener of this.featureListeners) listener(message)
  }
}

describe('account lifecycle store', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    document.body.replaceChildren()
  })

  it('uses only capability-gated account requests and applies safe state events', async () => {
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)

    expect(store.getState().accountLifecycleAvailable).toBe(true)
    await store.loadAccountLifecycle()
    await store.startAccountSignIn()
    await store.cancelAccountSignIn(attemptId)
    await store.checkAccountSignOutImpact()
    await store.signOutAccount()

    expect(client.accountRequests.map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: 'account.state', payload: {} },
      { type: 'account.signIn', payload: {} },
      { type: 'account.cancelSignIn', payload: { attemptId } },
      { type: 'account.signOutImpact', payload: {} },
      { type: 'account.signOut', payload: {} },
    ])
    expect(JSON.stringify(client.accountRequests)).not.toMatch(
      /authorizeUrl|code_challenge|token|callbackOrigin/u,
    )
    expect(store.getState().accountLifecycleImpact).toBe('unknown')

    const liveSnapshot = { status: 'credential-stored' as const, attempt: null }
    client.update(liveSnapshot)
    expect(store.getState().accountLifecycle).toEqual(liveSnapshot)
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)
    expect(await store.acknowledgeAccountBonus(attemptId)).toBe(true)
    await store.openAccountPage('usage')
    expect(client.accountRequests.slice(-3).map(({ type, payload }) => ({ type, payload }))).toEqual([
      { type: 'account.details.read', payload: {} },
      { type: 'account.bonus.ack', payload: { orderId: attemptId } },
      { type: 'account.page.open', payload: { page: 'usage' } },
    ])
    expect(JSON.stringify(client.accountRequests)).not.toMatch(/accountId|avatarUrl|https?:\/\//u)
    store.dispose()
  })

  it('hides account controls without the selected adapter capability', async () => {
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, false)

    expect(store.getState().accountLifecycleAvailable).toBe(false)
    await store.loadAccountLifecycle()
    await store.startAccountSignIn()
    expect(client.accountRequests).toEqual([])
    store.dispose()
  })

  it('clears cached account details when the stored session expires', async () => {
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)
    client.update({ status: 'credential-stored', attempt: null })
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)
    client.expire()
    expect(store.getState().accountProfileDetails).toBeNull()
    expect(store.getState().accountProfileLoading).toBe(false)
    store.dispose()
  })

  it('keeps expired credentials marked until reauthorization succeeds', async () => {
    const client = new AccountStoreClient()
    vi.spyOn(client, 'featureRequest').mockRejectedValueOnce(new Error('offline'))
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)
    const stored = { status: 'credential-stored' as const, attempt: null }
    client.update(stored)
    client.expire()
    await store.startAccountSignIn()
    expect(store.getState().accountSessionExpired).toBe(true)
    client.update({ ...stored, attempt: { id: attemptId, phase: 'cancelled' } })
    expect(store.getState().accountSessionExpired).toBe(true)
    client.update({ ...stored, attempt: { id: attemptId, phase: 'succeeded' } })
    expect(store.getState().accountSessionExpired).toBe(false)
    store.dispose()
  })

  it('shows balances immediately and discards late avatars after expiry', async () => {
    const client = new AccountStoreClient()
    let resolveAvatar!: (value: unknown) => void
    const pending = new Promise<unknown>((resolve) => {
      resolveAvatar = resolve
    })
    const request = vi
      .spyOn(client, 'featureRequest')
      .mockResolvedValueOnce({
        kind: 'account.details',
        snapshot: { ...accountDetails, avatarGeneration: 2 },
      })
      .mockReturnValueOnce(pending)
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)
    client.update({ status: 'credential-stored', attempt: null })
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails?.balance).toEqual(accountDetails.balance)
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'account.avatar.read', payload: { generation: 2 } }),
    )
    client.expire()
    resolveAvatar({ kind: 'account.avatar', avatarDataUri: 'data:image/png;base64,AA==' })
    await pending
    expect(store.getState().accountProfileDetails).toBeNull()
    store.dispose()
  })

  it('reuses recent balances, deduplicates pending reads, and lets refresh bypass the cache', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000)
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)
    client.update({ status: 'credential-stored', attempt: null })

    await Promise.all([store.loadAccountDetails(), store.loadAccountDetails({ force: true })])
    expect(client.accountRequests).toHaveLength(1)

    now.mockReturnValue(159_999)
    await store.loadAccountDetails()
    expect(client.accountRequests).toHaveLength(1)

    now.mockReturnValue(160_000)
    await store.loadAccountDetails()
    expect(client.accountRequests).toHaveLength(2)

    await store.loadAccountDetails({ force: true })
    expect(client.accountRequests).toHaveLength(3)
    store.dispose()
  })

  it('backs off automatic reads after a request failure', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100_000)
    const client = new AccountStoreClient()
    const read = vi.spyOn(client, 'featureRequest').mockRejectedValueOnce(new Error('unavailable'))
    const store = createAppStore(client as unknown as ProtocolClient)
    client.connected(1, true)
    client.update({ status: 'credential-stored', attempt: null })

    await store.loadAccountDetails()
    expect(store.getState().accountProfileRequestFailed).toBe(true)
    now.mockReturnValue(114_999)
    await store.loadAccountDetails()
    expect(read).toHaveBeenCalledTimes(1)

    now.mockReturnValue(115_000)
    await store.loadAccountDetails()
    expect(read).toHaveBeenCalledTimes(2)
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)
    store.dispose()
  })

  it('drops the current balance and reloads it when DSH replaces the grant while still signed in', async () => {
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    const signedIn = { status: 'credential-stored', attempt: null } as const
    client.connected(1, true)
    client.update(signedIn)
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)

    client.update({ ...signedIn, credentialsChanged: true })
    expect(store.getState().accountProfileDetails).toBeNull()
    expect(store.getState().accountProfileLoading).toBe(true)
    expect(client.accountRequests.map((request) => request.type)).toEqual([
      'account.details.read',
      'account.details.read',
    ])
    await Promise.resolve()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)
    store.dispose()
  })

  it('clears account state across backend lifetimes even when the new Host reuses the same scope revision', async () => {
    const client = new AccountStoreClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    const signedIn: AccountLifecycleSnapshotDto = { status: 'credential-stored', attempt: null }
    client.connected(1, true)
    client.update(signedIn, 1)
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)

    client.connected(2, true)
    expect(store.getState().accountLifecycle).toBeNull()
    expect(store.getState().accountProfileDetails).toBeNull()
    expect(store.getState().accountProfileLoading).toBe(false)

    client.update(signedIn, 2)
    await store.loadAccountDetails()
    expect(store.getState().accountProfileDetails).toEqual(accountDetails)
    expect(store.getState().accountProfileDetails?.accountScopeRevision).toBe(1)
    store.dispose()
  })
})
