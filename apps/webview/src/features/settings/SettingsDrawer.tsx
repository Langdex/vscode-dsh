import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { ExtensionSettingsSummary, ModelDescriptor, SettingsPathOperation } from '@dsh-vscode/domain'
import { ModalWrapper } from '../../components/common/PopoverCard.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { Icon } from '../../ui/Icon.js'
import type { CustomProviderTemplate } from './CustomProviderCard.js'
import { useI18n } from '../../i18n.js'
import { runtimeEnvironment } from '../../vscode-api.js'
import { publicProtocolErrorCode } from '../../app/protocol-client.js'
import { formatDshError } from '../../app/friendly-error.js'
import { useStableCallback } from '../../app/useStableCallback.js'
import {
  deriveCustomProviderTemplate,
  isAddableProvider,
  isConfiguredProvider,
  isDeepSeekAccountProvider,
  isValidGeneralSettingChange,
  namespaceInPath,
  providerRowOrder,
  settingsNamespaceRevision,
} from './provider-helpers.js'
import type { DshSettingsState, RiskPending } from './general-controls.js'
import { dshUpdateFailureMessage } from './update-labels.js'
import { isLocale, settingValueAt, withSettingValue } from './settings-values.js'
import { ModelsSettingsTab } from './ModelsSettingsTab.js'
import type { ProviderAddMode } from './ProviderAddCard.js'
import { ConnectionSettingsTab } from './ConnectionSettingsTab.js'
import { GeneralSettingsTab } from './GeneralSettingsTab.js'
import { RecentUpdatesDialog } from './RecentUpdatesDialog.js'
import { RestartDshDialog, useRestartDshFlow } from './RestartDshController.js'
import { PluginsSettingsTab, PresetsSettingsTab } from './OtherSettingsTabs.js'
import type { SettingsDrawerProps } from './settings-drawer-props.js'
import { useProviderSettingsFlows } from './provider-settings-flows.js'
import { SettingsTabs, type SettingsTab } from './settings-tabs.js'

export type { SettingsDrawerProps } from './settings-drawer-props.js'

const CLI_MISSING_MESSAGE = {
  'ssh-remote': 'settings.connectionCliMissingRemoteSsh',
  wsl: 'settings.connectionCliMissingWsl',
  default: 'settings.connectionCliMissing',
} as const

/**
 * 'unchanged' preserves attach-only settings until the user explicitly chooses
 * Desktop or local execution. A new-isolated runtime is a local source.
 */
type ConnectionChoice = 'auto' | 'custom' | 'unchanged'

interface LoadedSettings {
  readonly value: ExtensionSettingsSummary | undefined
}

export function SettingsDrawer(props: SettingsDrawerProps): ReactElement {
  const { t } = useI18n()
  const cliMissingMessage = t(CLI_MISSING_MESSAGE[runtimeEnvironment()])
  const feedbackHintId = useId()
  const removalTitleId = useId()
  const removalPromptId = useId()
  const riskTitleId = useId()
  const riskPromptId = useId()
  const {
    open,
    dshUpdate,
    onCheckDshUpdates,
    onInstallDshVersion,
    onLoadSettings,
    onLoadDshSettings,
    onLocaleFromDsh,
    onUpdateDshSetting,
    onOpenChange,
  } = props
  const [settingsState, setSettingsState] = useState<LoadedSettings | undefined>(undefined)
  const [savingSessionFilter, setSavingSessionFilter] = useState(false)
  const [sessionFilterError, setSessionFilterError] = useState(false)
  const [dshState, setDshState] = useState<DshSettingsState>({ status: 'loading' })
  const [dshSettingsSnapshotFresh, setDshSettingsSnapshotFresh] = useState(false)
  const dshSettingsOpenedRef = useRef(false)
  const [auxiliaryEventSeq, setAuxiliaryEventSeq] = useState(0)
  const [loadedAuxiliarySeq, setLoadedAuxiliarySeq] = useState(0)
  const [auxiliaryStale, setAuxiliaryStale] = useState(false)
  const auxiliaryEventSeqRef = useRef(0)
  /**
   * Incremented on every close. Async flows started while the drawer was open
   * capture the generation and discard results that land under a newer one, so
   * a late read or save cannot re-arm the freshness gate behind a closed (or
   * already reopened) drawer. The layout effect advances it synchronously at
   * the close commit, so a continuation can never settle in between.
   */
  const openEpochRef = useRef(0)
  useLayoutEffect(() => {
    if (!open) {
      openEpochRef.current += 1
      auxiliaryEventSeqRef.current = 0
    }
  }, [open])
  const [savingPath, setSavingPath] = useState<string | undefined>(undefined)
  const [saveError, setSaveError] = useState<string | undefined>(undefined)
  const [riskPending, setRiskPending] = useState<RiskPending | undefined>(undefined)
  const [riskAcknowledged, setRiskAcknowledged] = useState(false)
  const [recentUpdatesOpen, setRecentUpdatesOpen] = useState(false)
  const [tabRequest, setTabRequest] = useState<
    { readonly tab: SettingsTab; readonly nonce: number } | undefined
  >(undefined)
  const [aboutFeedbackRequest, setAboutFeedbackRequest] = useState(0)
  const [busyField, setBusyField] = useState<string | undefined>(undefined)
  const [documentError, setDocumentError] = useState<string | undefined>(undefined)
  const [keyboardShortcutsError, setKeyboardShortcutsError] = useState<string | undefined>(undefined)
  const [dshUpdateBusy, setDshUpdateBusy] = useState<'check' | 'install' | undefined>(undefined)
  const [dshUpdateError, setDshUpdateError] = useState<string | undefined>(undefined)
  const [selectedDshVersion, setSelectedDshVersion] = useState<string | undefined>(undefined)
  const dshUpdateCheckStarted = useRef(false)
  const [editingProviderId, setEditingProviderId] = useState<string | undefined>(undefined)
  const [addingProviderId, setAddingProviderId] = useState<string | undefined>(undefined)
  const [addingProviderMode, setAddingProviderMode] = useState<ProviderAddMode | undefined>(undefined)
  const closeProviderAddition = (): void => {
    setAddingProviderId(undefined)
    setAddingProviderMode(undefined)
  }
  const [pendingRemoval, setPendingRemoval] = useState<{ providerId: string; fieldKey?: string }>()
  const [connectionChoice, setConnectionChoice] = useState<ConnectionChoice>('unchanged')
  const [connectionEndpoint, setConnectionEndpoint] = useState('')
  const [connectionBusy, setConnectionBusy] = useState(false)
  const [connectionError, setConnectionError] = useState<string | undefined>(undefined)
  const [connectionNotice, setConnectionNotice] = useState<string | undefined>(undefined)
  const [generalRestartRequired, setGeneralRestartRequired] = useState(false)
  const [restartSuccessRevision, setRestartSuccessRevision] = useState(0)
  const closeRef = useRef<HTMLButtonElement>(null)
  const sectionRef = useRef<HTMLElement | null>(null)
  const removeDialogRef = useRef<HTMLDivElement | null>(null)
  const riskDialogRef = useRef<HTMLDivElement>(null)
  const riskCancelRef = useRef<HTMLButtonElement>(null)
  const riskTriggerRef = useRef<HTMLElement | null>(null)
  const riskOpen = open && riskPending !== undefined
  const recentUpdatesDialogRef = useRef<HTMLDivElement>(null)
  const recentUpdatesCloseRef = useRef<HTMLButtonElement>(null)
  const recentUpdatesTriggerRef = useRef<HTMLElement | null>(null)
  const recentUpdatesDialogOpen = open && recentUpdatesOpen

  const retryDshSettings = useStableCallback((): void => {
    const epoch = openEpochRef.current
    const startedAtSeq = auxiliaryEventSeqRef.current
    void onLoadDshSettings()
      .then((snapshot) => {
        if (openEpochRef.current !== epoch) return
        if (snapshot === undefined) {
          if (dshState.status !== 'ready') setDshState({ status: 'unavailable' })
          setDshSettingsSnapshotFresh(false)
          return
        }
        setDshState({ status: 'ready', snapshot })
        setDshSettingsSnapshotFresh(true)
        setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
        setAuxiliaryStale(false)
        setSaveError(undefined)
      })
      .catch(() => {
        if (openEpochRef.current !== epoch) return
        if (dshState.status !== 'ready') setDshState({ status: 'unavailable' })
        setDshSettingsSnapshotFresh(false)
      })
  })

  const removalTriggerRef = useRef<HTMLButtonElement | null>(null)
  const pendingProvider = props.providers.find((provider) => provider.id === pendingRemoval?.providerId)
  const pendingField = pendingProvider?.fields.find(
    (field) => field.secret && field.key === pendingRemoval?.fieldKey,
  )
  const removalOpen =
    open &&
    pendingProvider !== undefined &&
    (pendingRemoval?.fieldKey === undefined || pendingField !== undefined)
  if (pendingRemoval !== undefined && !removalOpen) setPendingRemoval(undefined)

  useEffect(() => {
    if (!open) removalTriggerRef.current = null
    if (removalOpen || busyField !== undefined) return
    const trigger = removalTriggerRef.current
    removalTriggerRef.current = null
    if (trigger === null) return
    // A successful removal can delete the button that opened the dialog.
    const target = trigger.isConnected && !trigger.disabled ? trigger : closeRef.current
    target?.focus({ preventScroll: true })
  }, [open, removalOpen, busyField])

  useEffect(() => {
    // The drawer owns the keyboard once, when it opens. The settings answer
    // below lands later and the App re-renders behind it, so keeping this in
    // the load effect would pull the keyboard back to the close button while
    // the user is already working in a field.
    if (!open) return
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    closeRef.current?.focus()
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [open])

  useEffect(() => {
    if (!open || settingsState !== undefined) return
    const epoch = openEpochRef.current
    let cancelled = false
    void onLoadSettings()
      .catch(() => undefined)
      .then((value) => {
        if (cancelled || openEpochRef.current !== epoch) return
        setSettingsState({ value })
        if (value !== undefined) {
          setConnectionChoice(
            props.preferLocalRuntimeUpdate === true
              ? 'auto'
              : props.preferDesktopConnection === true || value.connection.mode === 'custom'
                ? 'custom'
                : value.connection.mode === 'attach-only'
                  ? 'unchanged'
                  : 'auto',
          )
          setConnectionEndpoint('')
          setConnectionError(undefined)
          setConnectionNotice(undefined)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, onLoadSettings, props.preferDesktopConnection, props.preferLocalRuntimeUpdate, settingsState])

  // The drawer stays mounted while closed; dropping the cached answer makes
  // the next open re-read extension settings, which can change elsewhere.
  // Adjusting state during render (not in an effect) keeps the closed drawer
  // from painting once with a stale cache.
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (!open) {
      setSettingsState(undefined)
      setRiskPending(undefined)
      setRiskAcknowledged(false)
      setRecentUpdatesOpen(false)
      // Clear the private draft before a closed drawer can reopen.
      setConnectionEndpoint('')
      // DSH settings can change outside this drawer while it is closed.
      // Reopening must re-read them instead of displaying — and saving
      // against — the stale snapshot; the freshness gate below blocks writes
      // until the re-read lands.
      setDshState({ status: 'loading' })
      setDshSettingsSnapshotFresh(false)
      setAuxiliaryEventSeq(0)
      setLoadedAuxiliarySeq(0)
      setAuxiliaryStale(false)
    }
  }

  useEffect(() => {
    if (!open) {
      dshSettingsOpenedRef.current = false
      return
    }
    const opened = !dshSettingsOpenedRef.current
    dshSettingsOpenedRef.current = true
    if (!opened && dshState.status !== 'loading') return
    const hadSnapshot = dshState.status === 'ready'
    const epoch = openEpochRef.current
    const startedAtSeq = auxiliaryEventSeqRef.current
    let cancelled = false
    void onLoadDshSettings()
      .catch(() => undefined)
      .then((snapshot) => {
        if (!cancelled && openEpochRef.current === epoch) {
          if (snapshot !== undefined) {
            const hostLocale = settingValueAt(snapshot.values, 'locale.preference')
            if (isLocale(hostLocale)) onLocaleFromDsh(hostLocale)
          }
          if (snapshot !== undefined) {
            setDshState({ status: 'ready', snapshot })
            setDshSettingsSnapshotFresh(true)
            setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
            setAuxiliaryStale(false)
          } else if (!hadSnapshot) {
            setDshState({ status: 'unavailable' })
            setDshSettingsSnapshotFresh(false)
          } else setDshSettingsSnapshotFresh(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, onLoadDshSettings, onLocaleFromDsh, dshState.status])

  const subscribeFeature = props.subscribeFeature
  useEffect(() => {
    if (!open || !subscribeFeature) return
    return subscribeFeature((message) => {
      if (message.name !== 'auxiliary.invalidated') return
      auxiliaryEventSeqRef.current += 1
      setAuxiliaryEventSeq(auxiliaryEventSeqRef.current)
    })
  }, [open, subscribeFeature])

  const auxiliaryRefreshPending = auxiliaryEventSeq > loadedAuxiliarySeq
  const editingOrBusy =
    editingProviderId !== undefined ||
    addingProviderMode !== undefined ||
    savingPath !== undefined ||
    busyField !== undefined ||
    pendingRemoval !== undefined ||
    riskPending !== undefined
  useEffect(() => {
    if (!open || !auxiliaryRefreshPending || editingOrBusy || dshState.status !== 'ready') return
    const targetSeq = auxiliaryEventSeq
    const epoch = openEpochRef.current
    let cancelled = false
    void onLoadDshSettings()
      .catch(() => undefined)
      .then((snapshot) => {
        if (cancelled || openEpochRef.current !== epoch) return
        setLoadedAuxiliarySeq((current) => Math.max(current, targetSeq))
        if (snapshot !== undefined) {
          setDshState({ status: 'ready', snapshot })
          setDshSettingsSnapshotFresh(true)
          setAuxiliaryStale(false)
        } else {
          setAuxiliaryStale(true)
        }
      })
    return () => {
      cancelled = true
    }
  }, [open, auxiliaryRefreshPending, auxiliaryEventSeq, editingOrBusy, dshState.status, onLoadDshSettings])
  const restartFlow = useRestartDshFlow({
    open,
    ...(props.onReadRestartDshStatus === undefined ? {} : { onReadStatus: props.onReadRestartDshStatus }),
    ...(props.onRestartDsh === undefined ? {} : { onExecute: props.onRestartDsh }),
    ...(props.onReconnect === undefined ? {} : { onReconnect: props.onReconnect }),
    onRestarted: () => {
      setGeneralRestartRequired(false)
      setRestartSuccessRevision((current) => current + 1)
      retryDshSettings()
      const epoch = openEpochRef.current
      void onLoadSettings()
        .then((value) => {
          if (openEpochRef.current === epoch) setSettingsState({ value })
        })
        .catch(() => undefined)
    },
    t,
  })

  useEffect(() => {
    if (!open) {
      dshUpdateCheckStarted.current = false
      return
    }
    if (dshUpdateCheckStarted.current || dshUpdate !== undefined || onCheckDshUpdates === undefined) return
    dshUpdateCheckStarted.current = true
    void onCheckDshUpdates(false).catch(() => undefined)
  }, [open, dshUpdate, onCheckDshUpdates])

  const saveSetting = useStableCallback((path: string, value: unknown): void => {
    if (savingPath !== undefined) return
    if (
      dshState.status !== 'ready' ||
      !dshSettingsSnapshotFresh ||
      !isValidGeneralSettingChange(dshState.snapshot, path, value)
    )
      return
    const expectedRevision = settingsNamespaceRevision(dshState.snapshot, namespaceInPath(path))
    if (expectedRevision === undefined) {
      setSaveError(t('settings.updateFailed'))
      return
    }
    setSaveError(undefined)
    setRiskPending(undefined)
    setRiskAcknowledged(false)
    setSavingPath(path)
    const fieldRequiresRestart = dshState.snapshot.schema.fields.some(
      (field) => field.path === path && field.restartRequired === true,
    )
    const epoch = openEpochRef.current
    void (async () => {
      let accepted = false
      try {
        await onUpdateDshSetting(path, value, expectedRevision)
        accepted = true
        if (fieldRequiresRestart && openEpochRef.current === epoch) setGeneralRestartRequired(true)
      } catch (reason: unknown) {
        if (openEpochRef.current !== epoch) return
        setSaveError(formatDshError(reason, t, t('settings.updateFailed')))
      }
      if (openEpochRef.current !== epoch) return

      // A conflict or transport failure must reload authoritative state. A
      // successful write is already committed, so keep its selected value
      // visible if this read fails, while disabling every CAS write until a
      // fresh namespace revision is available.
      const snapshot = await onLoadDshSettings().catch(() => undefined)
      if (openEpochRef.current !== epoch) return
      if (snapshot !== undefined) {
        setDshState({ status: 'ready', snapshot })
        setDshSettingsSnapshotFresh(true)
      } else if (accepted) {
        setDshState((current) =>
          current.status === 'ready'
            ? { status: 'ready', snapshot: withSettingValue(current.snapshot, path, value) }
            : current,
        )
        setDshSettingsSnapshotFresh(false)
      } else {
        setDshState({ status: 'unavailable' })
        setDshSettingsSnapshotFresh(false)
      }
    })().finally(() => setSavingPath(undefined))
  })

  const updateDisplayedSetting = useStableCallback(async (path: string, value: unknown): Promise<void> => {
    if (dshState.status !== 'ready' || !dshSettingsSnapshotFresh) throw new Error(t('settings.updateFailed'))
    const expectedRevision = settingsNamespaceRevision(dshState.snapshot, namespaceInPath(path))
    if (expectedRevision === undefined) throw new Error(t('settings.updateFailed'))
    const epoch = openEpochRef.current
    try {
      await props.onUpdateDshSetting(path, value, expectedRevision)
    } catch (reason: unknown) {
      const startedAtSeq = auxiliaryEventSeqRef.current
      const snapshot = await onLoadDshSettings().catch(() => undefined)
      if (openEpochRef.current === epoch) {
        if (snapshot === undefined) {
          setDshState({ status: 'unavailable' })
          setDshSettingsSnapshotFresh(false)
        } else {
          setDshState({ status: 'ready', snapshot })
          setDshSettingsSnapshotFresh(true)
          setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
          setAuxiliaryStale(false)
        }
      }
      throw reason
    }
    const startedAtSeq = auxiliaryEventSeqRef.current
    const snapshot = await onLoadDshSettings().catch(() => undefined)
    if (openEpochRef.current !== epoch) return
    if (snapshot === undefined) {
      setDshState({ status: 'unavailable' })
      setDshSettingsSnapshotFresh(false)
      return
    }
    setDshState({ status: 'ready', snapshot })
    setDshSettingsSnapshotFresh(true)
    setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
    setAuxiliaryStale(false)
  })

  const mutateAuxiliarySettings = useStableCallback(
    async (namespace: string, operations: readonly SettingsPathOperation[]): Promise<void> => {
      if (
        dshState.status !== 'ready' ||
        !dshSettingsSnapshotFresh ||
        auxiliaryEventSeqRef.current > loadedAuxiliarySeq ||
        auxiliaryStale
      )
        throw new Error(t('settings.updateFailed'))
      const expectedRevision = settingsNamespaceRevision(dshState.snapshot, namespace)
      if (expectedRevision === undefined) throw new Error(t('settings.updateFailed'))
      const epoch = openEpochRef.current
      try {
        await props.onMutateDshSettings(namespace, operations, expectedRevision)
      } catch (reason: unknown) {
        const startedAtSeq = auxiliaryEventSeqRef.current
        const snapshot = await onLoadDshSettings().catch(() => undefined)
        if (openEpochRef.current === epoch) {
          if (snapshot === undefined) {
            setDshState({ status: 'unavailable' })
            setDshSettingsSnapshotFresh(false)
          } else {
            setDshState({ status: 'ready', snapshot })
            setDshSettingsSnapshotFresh(true)
            setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
            setAuxiliaryStale(false)
          }
        }
        throw reason
      }
      const startedAtSeq = auxiliaryEventSeqRef.current
      const snapshot = await onLoadDshSettings().catch(() => undefined)
      if (openEpochRef.current !== epoch) return
      if (snapshot === undefined) {
        setDshState({ status: 'unavailable' })
        setDshSettingsSnapshotFresh(false)
        return
      }
      setDshState({ status: 'ready', snapshot })
      setDshSettingsSnapshotFresh(true)
      setLoadedAuxiliarySeq((current) => Math.max(current, startedAtSeq))
      setAuxiliaryStale(false)
    },
  )

  const applyConnection = useStableCallback((): void => {
    if (connectionBusy || connectionChoice === 'unchanged') return
    const endpoint = connectionEndpoint.trim()
    setConnectionBusy(true)
    setConnectionError(undefined)
    setConnectionNotice(undefined)
    const epoch = openEpochRef.current
    setConnectionEndpoint('')
    void props
      .onConfigureConnection(
        connectionChoice === 'custom' ? 'desktop' : 'local',
        connectionChoice === 'custom' && endpoint !== '' ? endpoint : undefined,
      )
      .then(async () => {
        const value = await onLoadSettings().catch(() => undefined)
        if (openEpochRef.current !== epoch) return
        if (value !== undefined) setSettingsState({ value })
        setConnectionEndpoint('')
        setConnectionNotice(t('settings.connectionApplied'))
      })
      .catch((reason: unknown) => {
        if (openEpochRef.current !== epoch) return
        const code = publicProtocolErrorCode(reason)
        if (
          connectionChoice === 'custom' &&
          (code === 'BACKEND_UNREACHABLE' || code === 'NO_RUNNING_INSTANCE')
        ) {
          setConnectionError(t(endpoint ? 'settings.desktopAddressHelp' : 'settings.desktopDiscoveryHelp'))
          return
        }
        if (code === 'DSH_NOT_FOUND') {
          setConnectionError(cliMissingMessage)
          return
        }
        setConnectionError(formatDshError(reason, t, t('settings.connectionApplyFailed')))
      })
      .finally(() => setConnectionBusy(false))
  })

  const closeDrawer = (): void => {
    // A focused field can be unmounted without receiving its normal blur.
    sectionRef.current?.querySelector<HTMLInputElement>('[data-commit-on-close]:focus')?.blur()
    setGeneralRestartRequired(false)
    restartFlow.clearFeedback()
    restartFlow.dismissModal()
    onOpenChange(false)
  }

  // The drawer is the modal focus trap: Tab stays inside it and everything
  // behind it goes inert. Layers opened inside the drawer (provider dropdowns,
  // the remove-provider confirmation) stack on top, so Escape and Tab reach
  // the innermost surface first and the drawer closes only when it is on top.
  useDismissibleLayer({
    open,
    refs: [sectionRef],
    onDismiss: closeDrawer,
    onEscape: closeDrawer,
    trapFocus: true,
  })
  const closeRemoval = (): void => setPendingRemoval(undefined)
  useDismissibleLayer({
    open: removalOpen,
    refs: [removeDialogRef],
    onDismiss: () => {
      if (busyField === undefined) closeRemoval()
    },
    trapFocus: true,
  })
  const closeRiskConfirmation = (): void => {
    setRiskPending(undefined)
    setRiskAcknowledged(false)
  }
  useLayoutEffect(() => {
    if (!riskOpen) return
    const trigger = document.activeElement
    riskTriggerRef.current = trigger instanceof HTMLElement ? trigger : null
    riskCancelRef.current?.focus()
  }, [riskOpen])
  useDismissibleLayer({
    open: riskOpen,
    refs: [riskDialogRef],
    onDismiss: closeRiskConfirmation,
    trapFocus: true,
  })
  useEffect(() => {
    if (riskOpen) return
    const trigger = riskTriggerRef.current
    riskTriggerRef.current = null
    if (!open || trigger === null) return
    const target = trigger.isConnected && !trigger.matches(':disabled') ? trigger : closeRef.current
    target?.focus({ preventScroll: true })
  }, [open, riskOpen])
  const closeRecentUpdates = (): void => setRecentUpdatesOpen(false)
  useLayoutEffect(() => {
    if (!recentUpdatesDialogOpen) return
    const trigger = document.activeElement
    recentUpdatesTriggerRef.current = trigger instanceof HTMLElement ? trigger : null
    recentUpdatesCloseRef.current?.focus()
  }, [recentUpdatesDialogOpen])
  useDismissibleLayer({
    open: recentUpdatesDialogOpen,
    refs: [recentUpdatesDialogRef],
    onDismiss: closeRecentUpdates,
    trapFocus: true,
  })
  useEffect(() => {
    if (recentUpdatesDialogOpen) return
    const trigger = recentUpdatesTriggerRef.current
    recentUpdatesTriggerRef.current = null
    if (!open || trigger === null) return
    const target = trigger.isConnected && !trigger.matches(':disabled') ? trigger : closeRef.current
    target?.focus({ preventScroll: true })
  }, [open, recentUpdatesDialogOpen])
  const riskConfirmDisabled =
    !riskAcknowledged ||
    savingPath !== undefined ||
    !dshSettingsSnapshotFresh ||
    dshState.status !== 'ready' ||
    !dshState.snapshot.schema.writable

  const availableDshVersions = dshUpdate?.availableVersions ?? []
  const effectiveSelectedDshVersion =
    selectedDshVersion !== undefined && availableDshVersions.includes(selectedDshVersion)
      ? selectedDshVersion
      : (dshUpdate?.latestVersion ?? availableDshVersions[0])
  const selectedDshVersionAlreadyInstalled =
    dshUpdate?.status === 'ready' &&
    effectiveSelectedDshVersion !== undefined &&
    dshUpdate.globalVersion === effectiveSelectedDshVersion

  const modelsByProvider = new Map<string, ModelDescriptor[]>()
  for (const model of props.models) {
    const group = modelsByProvider.get(model.providerId)
    if (group === undefined) {
      modelsByProvider.set(model.providerId, [model])
    } else {
      group.push(model)
    }
  }

  // Provider writes share the epoch guard and the CAS revision dance; the
  // flows live together in one hook so the drawer keeps only the view state.
  const { runSecretAction, saveProviderChanges, saveCustomProvider, removeProvider } =
    useProviderSettingsFlows({
      t,
      openEpochRef,
      dshState,
      dshSettingsSnapshotFresh,
      busyField,
      onLoadDshSettings,
      onRefreshCatalog: props.onRefreshCatalog,
      onMutateDshSettings: props.onMutateDshSettings,
      onCreateCustomProvider: props.onCreateCustomProvider,
      onUnsetDshSetting: props.onUnsetDshSetting,
      onRemoveSecret: props.onRemoveSecret,
      onConfigureSecret: props.onConfigureSecret,
      setSaveError,
      setBusyField,
      setDshState,
      setDshSettingsSnapshotFresh,
      setEditingProviderId,
      closeProviderAddition,
      closeRemoval,
    })
  const openSettingsDocument = (): void => {
    if (busyField !== undefined) return
    setDocumentError(undefined)
    setBusyField('settings-document')
    void props
      .onOpenDshSettingsDocument()
      .catch((reason: unknown) =>
        setDocumentError(formatDshError(reason, t, t('settings.openDocumentFailed'))),
      )
      .finally(() => setBusyField(undefined))
  }

  const openKeyboardShortcuts = (): void => {
    if (busyField !== undefined) return
    setKeyboardShortcutsError(undefined)
    setBusyField('keyboard-shortcuts')
    void props
      .onOpenKeyboardShortcuts()
      .catch((reason: unknown) =>
        setKeyboardShortcutsError(formatDshError(reason, t, t('settings.keyboardShortcutsFailed'))),
      )
      .finally(() => setBusyField(undefined))
  }

  const checkDshUpdates = (): void => {
    if (dshUpdateBusy !== undefined || onCheckDshUpdates === undefined) return
    setDshUpdateError(undefined)
    setDshUpdateBusy('check')
    const epoch = openEpochRef.current
    void onCheckDshUpdates(true)
      .then((snapshot) => {
        if (openEpochRef.current !== epoch) return
        if (snapshot?.currentVersion === undefined) return
        setConnectionError((message) => (message === cliMissingMessage ? undefined : message))
      })
      .catch((reason: unknown) => setDshUpdateError(formatDshError(reason, t, t('settings.dshUpdateFailed'))))
      .finally(() => setDshUpdateBusy(undefined))
  }

  const installDshVersion = (): void => {
    if (
      dshUpdateBusy !== undefined ||
      effectiveSelectedDshVersion === undefined ||
      selectedDshVersionAlreadyInstalled ||
      onInstallDshVersion === undefined
    )
      return
    setDshUpdateError(undefined)
    setDshUpdateBusy('install')
    void onInstallDshVersion(effectiveSelectedDshVersion)
      .then((snapshot) => {
        if (snapshot === undefined) {
          setDshUpdateError(t('settings.dshUpdateFailed'))
          return
        }
        if (snapshot.status === 'unavailable') setDshUpdateError(dshUpdateFailureMessage(snapshot.failure, t))
      })
      .catch((reason: unknown) => setDshUpdateError(formatDshError(reason, t, t('settings.dshUpdateFailed'))))
      .finally(() => setDshUpdateBusy(undefined))
  }

  if (!open) return <></>

  const customProviderTemplate: CustomProviderTemplate | undefined =
    dshState.status === 'ready' ? deriveCustomProviderTemplate(props.providers, dshState.snapshot) : undefined
  const addableProviders =
    dshState.status === 'ready'
      ? props.providers.filter((provider) => isAddableProvider(provider, dshState.snapshot))
      : []
  const addingProvider =
    addableProviders.find((provider) => provider.id === addingProviderId) ?? addableProviders[0]
  const providerRows =
    dshState.status === 'ready'
      ? props.providers.filter((provider) => isConfiguredProvider(provider, dshState.snapshot))
      : dshState.status === 'unavailable'
        ? props.providers
        : []
  const orderedProviderRows = providerRows
    .filter(
      (provider) =>
        !isDeepSeekAccountProvider(provider) ||
        (props.accountLifecycle?.status !== 'signed-out' &&
          (modelsByProvider.get(provider.id)?.length ?? 0) > 0),
    )
    .sort((left, right) => providerRowOrder(left) - providerRowOrder(right))
  /** Persist one single-value extension setting and adopt the value the Host stored. */
  const commitExtensionSetting = <T,>(
    request: () => Promise<T>,
    adopt: (value: T) => Partial<ExtensionSettingsSummary>,
    setSaving: (saving: boolean) => void,
    setError: (visible: boolean) => void,
  ): void => {
    const epoch = openEpochRef.current
    setSaving(true)
    setError(false)
    void request()
      .then((value) => {
        setSettingsState((current) =>
          current?.value === undefined ? current : { value: { ...current.value, ...adopt(value) } },
        )
      })
      .catch(() => {
        if (openEpochRef.current === epoch) setError(true)
      })
      .finally(() => setSaving(false))
  }
  const changeSessionFilter = (filter: string): void => {
    const set = props.onSetSessionFilter
    if (savingSessionFilter || set === undefined) return
    commitExtensionSetting(
      () => set(filter),
      (sessionFilter) => ({ sessionFilter }),
      setSavingSessionFilter,
      setSessionFilterError,
    )
  }
  const generalView = {
    props,
    t,
    settingsState,
    savingSessionFilter,
    sessionFilterError,
    changeSessionFilter,
    connectionChoice,
    setConnectionChoice,
    connectionEndpoint,
    setConnectionEndpoint,
    connectionBusy,
    connectionError,
    setConnectionError,
    connectionNotice,
    setConnectionNotice,
    applyConnection,
    dshUpdateBusy,
    checkDshUpdates,
    installDshVersion,
    dshUpdateError,
    availableDshVersions,
    effectiveSelectedDshVersion,
    selectedDshVersionAlreadyInstalled,
    setSelectedDshVersion,
    dshState,
    dshSettingsSnapshotFresh,
    retryDshSettings,
    savingPath,
    requestRiskConfirmation: setRiskPending,
    saveSetting,
    saveError,
    busyField,
    openSettingsDocument,
    documentError,
    openKeyboardShortcuts,
    keyboardShortcutsError,
    openRecentUpdates: () => setRecentUpdatesOpen(true),
    aboutFeedbackRequest,
    consumeAboutFeedbackRequest: () => setAboutFeedbackRequest(0),
    restartDshAvailable: restartFlow.available,
    restartDshBusy: restartFlow.busy,
    restartDshFeedback: restartFlow.feedback,
    onRequestRestartDsh: restartFlow.requestRestart,
    generalRestartRequired,
  }
  const modelsView = {
    mutateAuxiliarySettings,
    auxiliaryRefreshPending,
    auxiliaryStale,
    retryDshSettings,
    props,
    t,
    orderedProviderRows,
    modelsByProvider,
    busyField,
    setBusyField,
    saveError: removalOpen ? undefined : saveError,
    setSaveError,
    dshState,
    dshSettingsSnapshotFresh,
    editingProviderId,
    setEditingProviderId,
    setAddingProviderId,
    setAddingProviderMode,
    closeProviderAddition,
    requestRemoval: (providerId: string, trigger: HTMLButtonElement, fieldKey?: string): void => {
      removalTriggerRef.current = trigger
      setSaveError(undefined)
      setPendingRemoval(fieldKey === undefined ? { providerId } : { providerId, fieldKey })
    },
    runSecretAction,
    saveProviderChanges,
    addableProviders,
    addingProvider,
    addingProviderMode,
    customProviderTemplate,
    saveCustomProvider,
  }

  return (
    <ModalWrapper
      className="dsh-settings__backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) closeDrawer()
      }}
    >
      <section
        ref={sectionRef}
        className="dsh-settings"
        role="dialog"
        aria-modal="true"
        aria-label={t('settings.title')}
      >
        <header className="dsh-settings__header">
          <h2 id="settings-title">{t('settings.title')}</h2>
          <div className="dsh-settings__header-actions">
            <span className="dsh-settings__feedback-anchor">
              <button
                className="dsh-settings__feedback"
                type="button"
                aria-describedby={feedbackHintId}
                onClick={() => {
                  setTabRequest((current) => ({ tab: 'general', nonce: (current?.nonce ?? 0) + 1 }))
                  setAboutFeedbackRequest((current) => current + 1)
                }}
              >
                <span>{t('settings.feedback')}</span>
              </button>
              <span id={feedbackHintId} className="dsh-settings__feedback-tip" role="tooltip">
                {t('settings.feedbackHint')}
              </span>
            </span>
            <button
              ref={closeRef}
              className="dsh-icon-button"
              type="button"
              aria-label={t('settings.close')}
              title={t('settings.close')}
              onClick={closeDrawer}
            >
              <Icon name="close" />
            </button>
          </div>
        </header>
        <SettingsTabs
          {...(props.initialTab === undefined ? {} : { initialTab: props.initialTab })}
          activeTabRequest={tabRequest}
          panels={{
            connection: <ConnectionSettingsTab {...generalView} />,
            general: <GeneralSettingsTab {...generalView} />,
            models: <ModelsSettingsTab {...modelsView} />,
            presets: (
              <PresetsSettingsTab
                props={props}
                t={t}
                dshState={dshState}
                dshSettingsSnapshotFresh={dshSettingsSnapshotFresh}
                updateDisplayedSetting={updateDisplayedSetting}
              />
            ),
            plugins: (
              <PluginsSettingsTab
                props={props}
                t={t}
                dshState={dshState}
                dshSettingsSnapshotFresh={dshSettingsSnapshotFresh}
                openEpochRef={openEpochRef}
                setDshState={setDshState}
                setDshSettingsSnapshotFresh={setDshSettingsSnapshotFresh}
                restartDshAvailable={restartFlow.available}
                restartDshBusy={restartFlow.busy}
                restartSuccessRevision={restartSuccessRevision}
                onRequestRestartDsh={restartFlow.requestRestart}
              />
            ),
          }}
        />
        {riskOpen && riskPending !== undefined ? (
          <ModalWrapper className="dsh-settings__model-dialog-backdrop" role="presentation">
            <div
              ref={riskDialogRef}
              className="dsh-modal-dialog dsh-settings__model-dialog dsh-settings__model-dialog--confirm"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={riskTitleId}
              aria-describedby={riskPromptId}
            >
              <header className="dsh-settings__model-dialog-head">
                <h3 id={riskTitleId}>{t('settings.fullAccessAria')}</h3>
              </header>
              <div className="dsh-settings__model-dialog-body">
                <p id={riskPromptId}>{t('settings.fullAccessPrompt')}</p>
                <label className="dsh-settings__model-dialog-checkbox">
                  <input
                    type="checkbox"
                    checked={riskAcknowledged}
                    onChange={(event) => setRiskAcknowledged(event.currentTarget.checked)}
                  />
                  {t('settings.fullAccessAck')}
                </label>
              </div>
              <footer className="dsh-settings__model-dialog-actions">
                <button
                  ref={riskCancelRef}
                  className="dsh-button dsh-button--secondary dsh-button--compact"
                  type="button"
                  onClick={closeRiskConfirmation}
                >
                  {t('settings.cancel')}
                </button>
                <button
                  className="dsh-button dsh-button--danger dsh-button--compact"
                  type="button"
                  disabled={riskConfirmDisabled}
                  onClick={() => saveSetting(riskPending.path, riskPending.value)}
                >
                  {t('settings.fullAccessConfirm')}
                </button>
              </footer>
            </div>
          </ModalWrapper>
        ) : null}
        {recentUpdatesDialogOpen ? (
          <RecentUpdatesDialog
            locale={props.locale}
            t={t}
            currentVersion={settingsState?.value?.extensionVersion}
            dialogRef={recentUpdatesDialogRef}
            closeRef={recentUpdatesCloseRef}
            onClose={closeRecentUpdates}
          />
        ) : null}
        <RestartDshDialog
          modal={restartFlow.modal}
          busy={restartFlow.busy}
          onDismiss={restartFlow.dismissModal}
          onConfirmForce={restartFlow.confirmForceRestart}
          onReconnect={restartFlow.triggerReconnect}
          t={t}
        />
        {removalOpen && pendingProvider !== undefined ? (
          <ModalWrapper className="dsh-settings__model-dialog-backdrop" role="presentation">
            <div
              ref={removeDialogRef}
              className="dsh-modal-dialog dsh-settings__model-dialog dsh-settings__model-dialog--confirm"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby={removalTitleId}
              aria-describedby={removalPromptId}
              tabIndex={-1}
            >
              <header className="dsh-settings__model-dialog-head">
                <h3 id={removalTitleId}>
                  {t(
                    pendingField === undefined
                      ? 'settings.removeProviderHeading'
                      : 'settings.clearCredential',
                  )}
                </h3>
              </header>
              <div className="dsh-settings__model-dialog-body">
                <p id={removalPromptId}>
                  {pendingField === undefined
                    ? t('settings.removeProviderPrompt', { provider: pendingProvider.name })
                    : t('settings.clearCredentialPrompt', {
                        provider: pendingProvider.name,
                        field: pendingField.label,
                      })}
                </p>
                {saveError === undefined ? null : (
                  <p className="dsh-settings__error" role="alert">
                    {saveError}
                  </p>
                )}
              </div>
              <footer className="dsh-settings__model-dialog-actions">
                <button
                  className="dsh-button dsh-button--secondary dsh-button--compact"
                  type="button"
                  disabled={busyField !== undefined}
                  autoFocus
                  onClick={closeRemoval}
                >
                  {t('settings.cancel')}
                </button>
                <button
                  className="dsh-button dsh-button--danger dsh-button--compact"
                  type="button"
                  disabled={
                    busyField !== undefined ||
                    (pendingField === undefined
                      ? !dshSettingsSnapshotFresh || (pendingProvider.settingsPath?.length ?? 0) === 0
                      : pendingField.value === undefined || pendingField.writable === false)
                  }
                  onClick={() => {
                    if (pendingField === undefined) void removeProvider(pendingProvider)
                    else
                      runSecretAction(
                        `${pendingProvider.id}:${pendingField.key}`,
                        () => props.onRemoveSecret(pendingProvider.id, pendingField.key),
                        closeRemoval,
                      )
                  }}
                >
                  {pendingField === undefined
                    ? t(
                        busyField === undefined
                          ? 'settings.removeProviderConfirm'
                          : 'settings.removingProvider',
                      )
                    : t(
                        busyField === undefined
                          ? 'settings.clearCredentialAction'
                          : 'settings.clearingCredential',
                      )}
                </button>
              </footer>
            </div>
          </ModalWrapper>
        ) : null}
      </section>
    </ModalWrapper>
  )
}
