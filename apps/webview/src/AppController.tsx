import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react'
import type {
  AgentConfiguration,
  EditorContextKind,
  EditorContextPreview,
  FeedbackCategory,
  GoalView,
  MessageFeedbackRating,
  MessageImageReference,
  PromptAttachment,
  SessionSummary,
  SubagentView,
  RunningInputMode,
} from '@dsh-vscode/domain'
import { cacheHitRate } from '@dsh-vscode/timeline'
import { formatDshErrorMessage } from './app/friendly-error.js'
import { StatsLine } from './features/chat/StatsLine.js'
import { SidebarCostMeter } from './features/sessions/SidebarCostMeter.js'
import { SessionDrawer } from './features/sessions/SessionDrawer.js'
import { useWideSidebarViewport } from './features/sessions/useWideSidebarViewport.js'
import { useScheduleSessionActions } from './app/useScheduleSessionActions.js'
import { usePendingInteractions } from './app/usePendingInteractions.js'
import { CONVERSATION_VIEW_IDS } from './app/conversation-view-ids.js'
import { ConversationActionItems } from './features/shell/ConversationActionItems.js'
import { createAppStore, type AppState, type AppStore } from './app/store.js'
import { sameShallowSelection, useAppStoreSelector } from './app/useAppStoreSelector.js'
import { selectAppViewState } from './app/store/view-state.js'
import { selectSessionModels } from './app/store/model-directory-state.js'
import type { SubagentLocation } from './app/store/types.js'
import {
  moveDraftQuotes,
  pendingDraftKey,
  readDraft,
  resetDraft,
  sessionDraftKey,
  setDraft,
} from './app/draft-store.js'
import { composerErrorMessage } from './app/composer-error.js'
import { useDshSettings } from './app/useDshSettings.js'
import { useComposerAttachments } from './app/useComposerAttachments.js'
import { welcomeWasDismissed, dismissedRuntimeUpdateVersionFromStorage } from './app/dismissed-notices.js'
import { resolveAssistantModelLabel } from './app/model-label.js'
import { useStableCallback } from './app/useStableCallback.js'
import { MOVETO_COMMAND_NAME, isMovetoCommandLine } from './app/client-commands.js'
import {
  readContextPressure,
  readTokenUsageProjection,
  readSessionStatsProjection,
} from './app/session-metrics.js'
import { readImageAttachmentLimits } from './app/attachment-reader.js'
import {
  readConversationFontSize,
  rememberConversationFontSize,
  legacyConversationFontSizePx,
  readThemePreference,
  rememberThemePreference,
  type ConversationFontSize,
  type ThemePreference,
} from './app/ui-preferences.js'
import { useI18n } from './i18n.js'
import { hasVsCodeApi } from './vscode-api.js'
import { PopupSelectRegistry } from './features/commands/popupSelectRegistry.js'

const ERROR_TOAST_DISMISS_MS = 8_000

// The view contract is inferred from this hook so the component props stay
// synchronized with the controller's strongly typed values.
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
const useAppControllerImpl = () => {
  const { locale, setLocale, adoptLocaleFromHost, t } = useI18n()
  const store = useMemo(() => createAppStore(), [])
  const mountedRef = useRef(true)
  const initializedStoreRef = useRef<AppStore | undefined>(undefined)
  const disposeTimerRef = useRef<number | undefined>(undefined)
  const popupSelects = useMemo(() => new PopupSelectRegistry(), [])
  const state = useAppStoreSelector(store, selectAppViewState, sameShallowSelection)
  useEffect(() => {
    mountedRef.current = true
    // A remount (error-boundary recovery, test render) must not inherit the
    // previous mount's composer text.
    resetDraft()
    return () => {
      mountedRef.current = false
    }
  }, [])

  const [busyAction, setBusyAction] = useState<'install' | 'select' | undefined>()
  const [respondingInteractionId, setRespondingInteractionId] = useState<string | undefined>()
  const [branching, setBranching] = useState(false)
  const [error, setErrorState] = useState<{ message: string; initializing: boolean }>()
  /**
   * Failures that the composer itself caused (a rejected prompt or queue steer)
   * stay anchored above the input instead of joining the timed toolbar toast:
   * the draft that will not leave is still on screen, and a writer-held Session
   * only clears when the user acts elsewhere, not after eight seconds.
   */
  const [composerSubmitError, setComposerSubmitError] = useState<string | undefined>()
  /**
   * Every message owns its own dismissal window. Keyed on the message alone, a
   * repeat of the identical failure while the first toast is up would change no
   * state, leaving the original deadline in place and the second report visible
   * only for the remainder of it.
   */
  const [errorRevision, setErrorRevision] = useState(0)
  const setError = useCallback(
    (message: string | undefined, initializing = false): void => {
      setErrorState(
        message === undefined ? undefined : { message: formatDshErrorMessage(message, t), initializing },
      )
      setErrorRevision((current) => current + 1)
    },
    [t],
  )
  useEffect(() => {
    let previous: { readonly message: string } | undefined
    const publishFailure = (): void => {
      const next = store.getState().surfaceError
      if (next !== undefined && next !== previous) setError(next.message)
      previous = next
    }
    const unsubscribe = store.subscribe(publishFailure)
    let retired = false
    queueMicrotask(() => {
      if (!retired) publishFailure()
    })
    return () => {
      retired = true
      unsubscribe()
    }
  }, [store, setError])
  const [welcomeVisible, setWelcomeVisible] = useState(() => !welcomeWasDismissed())
  const [dismissedRuntimeUpdateVersion, setDismissedRuntimeUpdateVersion] = useState(() =>
    dismissedRuntimeUpdateVersionFromStorage(),
  )
  const [modelPickerOpenRequest, setModelPickerOpenRequest] = useState(0)
  const [sessionPresentation, setSessionPresentation] = useState<'popover' | 'sidebar'>('popover')
  const sidebarAccountVisible = state.drawer === 'sessions' && sessionPresentation === 'sidebar'
  useEffect(() => {
    if (
      state.accountLifecycleAvailable &&
      (state.drawer === 'settings' || sidebarAccountVisible) &&
      state.accountLifecycle === null
    )
      void store.loadAccountLifecycle()
  }, [sidebarAccountVisible, state.accountLifecycleAvailable, state.accountLifecycle, state.drawer, store])
  useEffect(() => {
    if (
      state.accountLifecycleAvailable &&
      sidebarAccountVisible &&
      !state.accountSessionExpired &&
      state.accountLifecycle?.status === 'credential-stored' &&
      state.accountProfileDetails === null &&
      !state.accountProfileLoading &&
      !state.accountProfileRequestFailed
    )
      void store.loadAccountDetails()
  }, [
    sidebarAccountVisible,
    state.accountSessionExpired,
    state.accountLifecycle?.status,
    state.accountLifecycleAvailable,
    state.accountProfileDetails,
    state.accountProfileLoading,
    state.accountProfileRequestFailed,
    store,
  ])
  const wideSidebarViewport = useWideSidebarViewport()
  const sidebarTriggerRef = useRef<HTMLButtonElement>(null)
  const conversationActionsTriggerRef = useRef<HTMLButtonElement>(null)
  const [conversationView, setConversationView] = useState<'chat' | 'trajectory'>('chat')
  const [dshEventVisibility, setDshEventVisibility] = useState<{
    readonly sessionId: string | undefined
    readonly visible: boolean
  }>({ sessionId: undefined, visible: false })
  const [exportOpen, setExportOpen] = useState(false)
  const [exportSessionId, setExportSessionId] = useState<string | undefined>()
  const [conversationFontSize, setConversationFontSizeState] = useState<ConversationFontSize>(() =>
    readConversationFontSize(),
  )
  const [themePreference, setThemePreferenceState] = useState<ThemePreference>(() => readThemePreference())
  const {
    adoptExplicitLocaleFromDsh,
    readDshSettingsForUi,
    updateDshSettingFromDrawer,
    unsetDshSettingFromDrawer,
    mutateDshSettingsFromDrawer,
    applyLocale,
    readyDshUiPreferences,
    settingsDrawerVersionKey,
    codingToolsEnabled,
    newSessionPresetSelectionEnabled,
    transcriptView,
    performanceUsage,
  } = useDshSettings({
    store,
    state,
    adoptLocaleFromHost,
    setLocale,
    setError,
    t,
  })
  const onConversationTabKeyDown = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>): void => {
    const current = event.currentTarget.dataset.conversationView
    if (current !== 'chat' && current !== 'trajectory') return
    const views: readonly ('chat' | 'trajectory')[] = ['chat', 'trajectory']
    const currentIndex = views.indexOf(current)
    let nextIndex: number | undefined
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') nextIndex = (currentIndex + 1) % views.length
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp')
      nextIndex = (currentIndex - 1 + views.length) % views.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = views.length - 1
    if (nextIndex === undefined) return
    event.preventDefault()
    const next = views[nextIndex]
    if (next === undefined) return
    setConversationView(next)
    document.getElementById(CONVERSATION_VIEW_IDS[next].tab)?.focus()
  }, [])

  const localConversationFontSizePx = legacyConversationFontSizePx(conversationFontSize)
  const conversationFontStyle = {
    fontSize: `${localConversationFontSizePx}px`,
    '--dsh-conversation-font-scale': String(localConversationFontSizePx / 14),
  }

  const setConversationFontSize = useCallback((next: ConversationFontSize): void => {
    setConversationFontSizeState(next)
    rememberConversationFontSize(next)
  }, [])

  const setThemePreference = useCallback((next: ThemePreference): void => {
    setThemePreferenceState(next)
    rememberThemePreference(next)
  }, [])

  useLayoutEffect(() => {
    document.documentElement.dataset.dshTheme = themePreference
  }, [themePreference])

  // Send app.ready before child effects request settings. The Host marks the
  // surface ready on receipt, before it finishes connecting to DSH.
  useLayoutEffect(() => {
    if (!hasVsCodeApi()) return
    if (disposeTimerRef.current !== undefined) {
      window.clearTimeout(disposeTimerRef.current)
      disposeTimerRef.current = undefined
    }
    if (initializedStoreRef.current === store)
      return () => {
        disposeTimerRef.current = window.setTimeout(() => {
          disposeTimerRef.current = undefined
          store.dispose()
        }, 0)
      }
    initializedStoreRef.current = store
    void store
      .initialize()
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.initialize'), true),
      )
    return () => {
      disposeTimerRef.current = window.setTimeout(() => {
        disposeTimerRef.current = undefined
        store.dispose()
      }, 0)
    }
    // t is stable per locale; re-running initialize on a locale change would
    // dispose the store while the view is still mounted.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store])

  useEffect(() => {
    // `/model` is a client-owned popup decoration over the host command row.
    // The command remains invisible to this decoration when the current DSH
    // session does not advertise it in `command.list`.
    return popupSelects.register({
      command: 'model',
      onOpen: () => setModelPickerOpenRequest((current) => current + 1),
    })
  }, [popupSelects])

  useEffect(() => {
    if (error === undefined) return
    const timer = window.setTimeout(() => setErrorState(undefined), ERROR_TOAST_DISMISS_MS)
    return () => window.clearTimeout(timer)
  }, [error, errorRevision])

  const backend = state.backend
  const deletionCheckKey =
    backend.kind === 'connected'
      ? `${state.connectionEpoch ?? 0}:${state.pluginInventoryRevision}`
      : undefined
  const shouldCheckSessionDeletion =
    deletionCheckKey !== undefined &&
    (state.drawer === 'sessions' || state.sessionDirectoryStatus === 'ready')
  const [sessionDeletionCheck, setSessionDeletionCheck] = useState<string>()
  useEffect(() => {
    if (!shouldCheckSessionDeletion || deletionCheckKey === undefined) return
    const controller = new AbortController()
    void store
      .readSessionDeletionCapability(controller.signal)
      .then((available) => {
        if (!controller.signal.aborted) setSessionDeletionCheck(available ? deletionCheckKey : undefined)
      })
      .catch(() => {
        if (!controller.signal.aborted) setSessionDeletionCheck(undefined)
      })
    return () => controller.abort()
  }, [deletionCheckKey, shouldCheckSessionDeletion, store])
  const canDeleteSessions = deletionCheckKey !== undefined && sessionDeletionCheck === deletionCheckKey
  const compatibilityWarning = state.dshCompatibilityWarning
  const runtimeUpdateVersion = state.dshUpdate?.latestVersion ?? 'unknown'
  const runtimeUpdateVisible =
    state.dshUpdate?.updateAvailable === true &&
    state.dshUpdate.globalVersion !== runtimeUpdateVersion &&
    dismissedRuntimeUpdateVersion !== runtimeUpdateVersion
  const runRuntimeAction = (action: 'install' | 'select' | 'copy-command' | 'open-docs'): void => {
    if (busyAction !== undefined) return
    if (action === 'install' || action === 'select') setBusyAction(action)
    void store
      .runtimeAction(action)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.runtimeAction')),
      )
      .finally(() => setBusyAction(undefined))
  }
  const retryConnection = useStableCallback((): void => {
    void store
      .reconnect()
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.reconnect')),
      )
  })
  const activeSession = useMemo(
    () => state.sessions.find((session) => session.id === state.activeSessionId),
    [state.activeSessionId, state.sessions],
  )
  const activeSubagentState = useMemo(() => {
    const candidate = state.activeSubagent
    return candidate?.entry.id === state.activeSessionId ? candidate : undefined
  }, [state.activeSessionId, state.activeSubagent])
  const activeSubagent = activeSubagentState?.entry
  const active = useMemo<SessionSummary | undefined>(
    () =>
      activeSession ??
      (activeSubagent === undefined
        ? undefined
        : {
            id: activeSubagent.id,
            workspaceId: activeSubagentState?.workspaceId ?? '',
            title: activeSubagent.label?.trim() || t('subagents.unnamed'),
            blank: false,
            status: activeSubagent.activity === 'running' ? 'running' : 'idle',
            createdAt: '',
            updatedAt: '',
          }),
    [activeSession, activeSubagent, activeSubagentState?.workspaceId, t],
  )
  const eventCountNodes = state.timeline.eventCount === undefined ? state.timeline.nodes : undefined
  const dshEventCount = useMemo(
    () =>
      state.timeline.eventCount ??
      eventCountNodes?.reduce((count, node) => (node.kind === 'event' ? count + 1 : count), 0) ??
      0,
    [eventCountNodes, state.timeline.eventCount],
  )
  const activeSessionId = active?.id
  const showDshEvents =
    codingToolsEnabled && dshEventVisibility.visible && dshEventVisibility.sessionId !== undefined
      ? dshEventVisibility.sessionId === activeSessionId
      : false
  // The export form names no session of its own, so it belongs to the
  // conversation it was opened from: a switch would silently retarget it.
  const visibleExportSessionId =
    exportOpen && exportSessionId !== undefined && exportSessionId === activeSessionId
      ? exportSessionId
      : undefined
  const setShowDshEvents = useStableCallback((visible: boolean): void => {
    if (!codingToolsEnabled || activeSessionId === undefined) return
    setDshEventVisibility({ sessionId: activeSessionId, visible })
  })
  const {
    pendingPermissions,
    pendingQuestions,
    approvalRespondFor,
    questionRespondFor,
    questionCancelFor,
    questionWaitFor,
  } = usePendingInteractions({
    store,
    state,
    activeSessionId,
    setRespondingInteractionId,
    setError,
    t,
  })
  const assistantLabel = useAppStoreSelector(
    store,
    useCallback(
      (current: AppState) =>
        resolveAssistantModelLabel(active, current.configuration, selectSessionModels(current), t),
      [active, t],
    ),
  )
  const activeProjection = useMemo(
    () => (activeSessionId === undefined ? undefined : state.projections[activeSessionId]),
    [activeSessionId, state.projections],
  )
  const imageLimits = useMemo(
    () => readImageAttachmentLimits(activeProjection?.imageLimits),
    [activeProjection?.imageLimits],
  )
  const contextPressure = useMemo(
    () => readContextPressure(activeProjection?.contextPressure, activeProjection?.contextBreakdown),
    [activeProjection?.contextBreakdown, activeProjection?.contextPressure],
  )
  const estimatedContextTokens = contextPressure?.projectedTokens ?? contextPressure?.pressureTokens
  const contextWindowTokens = contextPressure?.contextWindow
  const projectedTokenUsage = useMemo(
    () => readTokenUsageProjection(activeProjection?.tokenUsage),
    [activeProjection?.tokenUsage],
  )
  const sessionStats = useMemo(
    () => readSessionStatsProjection(activeProjection?.sessionStats),
    [activeProjection?.sessionStats],
  )
  const activeRunning =
    backend.kind === 'connected' &&
    (activeSubagent === undefined ? active?.status === 'running' : activeSubagent.activity === 'running')
  // The draft lives in the module-level draft store, not in App state: the
  // module functions are stable, so typing re-renders only the composer
  // binding, never App.
  const {
    attachments,
    attachmentPreviews,
    attachmentPreviewFailures,
    visibleOpenFileCandidates,
    visibleOpenFilePickerOpen,
    visibleOpenFilePickerLoading,
    attachedOpenFileIds,
    attachingOpenFileId,
    visibleReferenceCandidates,
    visibleReferenceLoading,
    leaveAttachmentDraft,
    removeAttachmentDrafts,
    composerOnReferenceQueryChange,
    composerOnPickAttachment,
    composerOnIngestFiles,
    composerOnToggleOpenFilePicker,
    composerOnExtrasOpenChange,
    composerOnSelectOpenFile,
    composerOnRemoveAttachment,
    composerOnSubmit,
    awaitingFirstPrompt,
  } = useComposerAttachments({
    store,
    t,
    setError,
    setSubmitError: setComposerSubmitError,
    active,
    activeSessionId,
    imageLimits,
    hasPendingSession: state.pendingSession !== undefined,
    timeline: state.timeline,
    subagentEntries: state.subagents.entries,
    editorContext: state.editorContext,
    mountedRef,
  })
  const composerOwner =
    state.pendingSession === undefined ? activeSessionId : `pending:${state.pendingSession.revision}`
  const previousComposerOwner = useRef(composerOwner)
  const pendingComposerDraft = useRef(state.pendingSession)
  useLayoutEffect(() => {
    // Observe creation synchronously: React may batch the created-session
    // receipt and the following open into a single render.
    let previous = store.getState().pendingSession
    const rememberPending = (): void => {
      const { pendingSession: pending, activeSessionId: openedId } = store.getState()
      const leaving = previous
      previous = pending
      if (pending !== undefined) pendingComposerDraft.current = pending
      if (leaving === undefined || leaving.revision === pending?.revision) return
      const key = pendingDraftKey(leaving.revision)
      if (pending === undefined && openedId !== undefined && leaving.createdSessionId === openedId) {
        const text = readDraft(key)
        setDraft(sessionDraftKey(openedId), (current) => current || text)
        moveDraftQuotes(key, sessionDraftKey(openedId))
      } else moveDraftQuotes(key)
      setDraft(key, '')
    }
    rememberPending()
    return store.subscribe(rememberPending)
  }, [store])
  useEffect(() => {
    if (composerOwner === undefined || previousComposerOwner.current === composerOwner) return
    const pending = pendingComposerDraft.current
    const isFirstSendHandoff =
      state.pendingSession === undefined &&
      pending?.createdSessionId === composerOwner &&
      previousComposerOwner.current === `pending:${pending.revision}`
    const previousOwner = previousComposerOwner.current
    if (previousOwner !== undefined)
      leaveAttachmentDraft(previousOwner, isFirstSendHandoff ? sessionDraftKey(composerOwner) : undefined)
    previousComposerOwner.current = composerOwner
    if (isFirstSendHandoff) {
      // This is the same composition acquiring its real session, not a user
      // navigation. The Host still needs these handles to admit the first turn.
      pendingComposerDraft.current = undefined
      return
    }
    // The failure belonged to the conversation that just left the screen.
    setComposerSubmitError(undefined)
  }, [composerOwner, leaveAttachmentDraft, state.pendingSession])
  // Runtime status and explicit Turn boundaries come from DSH. A settled
  // assistant step alone never closes a Turn while tools/later steps are active.
  const streaming = activeRunning
  const subagentReadOnlyReason =
    activeSubagent?.mode === 'one-shot'
      ? 'oneShot'
      : activeSubagentState?.parentAvailable === false && state.subagentFollowUpWithoutLiveParent !== true
        ? 'parent'
        : undefined
  const branchSession = (atSeq: number): void => {
    if (active === undefined || activeSubagent !== undefined || branching) return
    setBranching(true)
    void store
      .forkSession(active.id, atSeq)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.forkSession')),
      )
      .finally(() => setBranching(false))
  }
  const timelineOnOpenLink = useStableCallback((href: string): Promise<void> => store.openLink(href))
  const timelineOnLoadImage = useStableCallback(
    (image: MessageImageReference): Promise<string | undefined> =>
      activeSessionId === undefined
        ? Promise.resolve(undefined)
        : store.readSessionAttachment(activeSessionId, image),
  )
  const timelineOnShowInFolder = useStableCallback((href: string): void => {
    void store
      .showInFolder(href)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.openLink')),
      )
  })
  const sessionOnMarkReading = useStableCallback((id: string, unread: boolean, throughTurn: number): void => {
    void store.markReading?.(id, unread, throughTurn).catch(() => setError(t('sessions.markFailed')))
  })
  const sessionOnOpen = useStableCallback((sessionId: string): void => {
    setError(undefined)
    void store
      .openSession(sessionId)
      .then(() => {
        const latest = store.getState()
        const reading = latest.sessions.find((row) => row.id === sessionId)?.reading
        if (latest.activeSessionId === sessionId && reading?.unread)
          sessionOnMarkReading(sessionId, false, reading.throughTurn)
      })
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.openSession')),
      )
  })
  const sessionOnOpenInEditor = useStableCallback((sessionId: string): void => {
    // The Host owns the tab: it either creates one for the session or reveals
    // the existing tab, so this stays a request rather than local navigation.
    void store
      .openSessionInEditor(sessionId)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.openSession')),
      )
  })
  const timelineOnOpenSession = useStableCallback((sessionId: string): void => {
    sessionOnOpen(sessionId)
  })
  const timelineOnLoadOlderHistory = useStableCallback((): Promise<void> =>
    store.loadOlderHistory().catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : t('app.error.loadOlderHistory'))
    }),
  )
  const timelineOnFeedback = useStableCallback((messageId: string, rating: MessageFeedbackRating): void => {
    if (activeSessionId === undefined) return
    void store
      .toggleFeedback(activeSessionId, messageId, rating)
      .catch((reason: unknown) =>
        setError(reason instanceof Error ? reason.message : t('app.error.feedback')),
      )
  })
  const timelineOnFeedbackPrepare = useStableCallback((messageId: string) => {
    if (activeSessionId === undefined) return Promise.resolve(undefined)
    return store.ensureFeedback(activeSessionId, messageId)
  })
  const timelineOnFeedbackSubmit = useStableCallback(
    async (
      messageId: string,
      rating: MessageFeedbackRating,
      note: string | undefined,
      category: FeedbackCategory | undefined,
    ): Promise<void> => {
      if (activeSessionId === undefined) return
      try {
        await store.submitFeedback(activeSessionId, messageId, rating, note, category)
      } catch (reason: unknown) {
        setError(reason instanceof Error ? reason.message : t('app.error.feedback'))
        throw reason
      }
    },
  )
  const timelineOnBranch = useStableCallback((atSeq: number): void => branchSession(atSeq))
  const subagentOnOpen = useStableCallback(
    (entry: SubagentView, parentAvailable: boolean, ancestors?: readonly SubagentLocation[]): void => {
      setError(undefined)
      void store
        .openSubagent(entry, parentAvailable, ancestors)
        .then(() => {
          if (store.getState().activeSessionId === entry.id) setConversationView('chat')
        })
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : t('app.error.openSubagent')),
        )
    },
  )
  const lineageOnOpenSession = useStableCallback((sessionId: string): void => {
    const ancestor = activeSubagentState?.ancestors?.find(({ entry }) => entry.id === sessionId)
    if (ancestor === undefined) sessionOnOpen(sessionId)
    else subagentOnOpen(ancestor.entry, ancestor.parentAvailable)
  })
  const goalOnUpdate = useStableCallback(
    (goalId: string, update: Partial<Pick<GoalView, 'title' | 'status' | 'maxGoalRounds'>>) =>
      store.updateGoal(goalId, update),
  )
  const goalOnClear = useStableCallback((goalId: string) => store.clearGoal(goalId))
  const queueOnEdit = useStableCallback((inputId: string, text: string): Promise<void> =>
    // The queue editor waits for this acceptance before treating its draft as
    // committed, so the rejection must propagate after the banner is set.
    store.updateQueue(inputId, text).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : t('app.error.editQueue'))
      throw reason
    }),
  )
  const queueOnRemove = useStableCallback((inputId: string): Promise<void> =>
    store.removeQueue(inputId).catch((reason: unknown) => {
      setError(reason instanceof Error ? reason.message : t('app.error.removeQueue'))
      throw reason
    }),
  )
  const queueOnModeChange = useStableCallback((inputId: string, mode: RunningInputMode): void => {
    if (mode !== 'steer') return
    void store
      .steerQueue(inputId)
      .catch((reason: unknown) => setError(composerErrorMessage(reason, t, t('app.error.steerQueue'))))
  })
  const sessionOnOpenChange = useStableCallback((open: boolean): void => {
    if (open) setSessionPresentation('popover')
    store.setDrawer(open ? 'sessions' : undefined)
  })
  const headerOnToggleSidebar = useStableCallback((): void => {
    if (state.drawer === 'sessions' && sessionPresentation === 'sidebar') {
      store.setDrawer(undefined)
      return
    }
    setSessionPresentation('sidebar')
    store.setDrawer('sessions')
  })
  const beginNewDraft = useStableCallback((workspaceId?: string, presetId?: string): Promise<void> => {
    return store.stageSession(workspaceId, presetId)
  })
  const sessionOnCreate = useStableCallback((workspaceId: string | undefined): void => {
    void beginNewDraft(workspaceId).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : t('app.error.createSession')),
    )
  })
  const sessionOnArchive = useStableCallback((sessionId: string): Promise<void> =>
    store.removeSession(sessionId).catch((reason: unknown) => {
      const message = reason instanceof Error ? reason.message : t('app.error.archiveSession')
      setError(message)
      throw reason
    }),
  )
  const sessionOnRename = useStableCallback((sessionId: string, title: string): Promise<void> =>
    store.renameSession(sessionId, title),
  )
  const sessionOnLoadArchived = useStableCallback((): Promise<void> => store.loadArchivedSessions())
  const sessionOnRestore = useStableCallback((sessionId: string): Promise<void> =>
    store.restoreSession(sessionId),
  )
  const sessionOnDelete = useStableCallback((sessionId: string): Promise<void> =>
    store.deleteSession(sessionId),
  )
  const sessionOnRenameWorkspace = useStableCallback((workspaceId: string, name: string): Promise<void> =>
    store.renameWorkspace(workspaceId, name),
  )
  const sessionOnAddWorkspace = useStableCallback((): Promise<void> => store.addWorkspaceFolder())
  const sessionOnArchiveWorkspace = useStableCallback((workspaceId: string): Promise<void> =>
    store.archiveWorkspaceSessions(workspaceId),
  )
  const sessionOnRevealWorkspace = useStableCallback((workspaceId: string): Promise<void> =>
    store.revealWorkspace(workspaceId),
  )
  const sessionOnRemoveWorkspace = useStableCallback((workspaceId: string): Promise<void> =>
    store.removeWorkspace(workspaceId),
  )
  const sessionOnMoveWorkspace = useStableCallback(
    (workspaceId: string, beforeWorkspaceId?: string): Promise<void> =>
      store.moveWorkspace(workspaceId, beforeWorkspaceId),
  )
  const sessionOnMoveSession = useStableCallback(
    (workspaceId: string, sessionId: string, beforeSessionId?: string): Promise<void> =>
      store.moveSession(workspaceId, sessionId, beforeSessionId),
  )
  const sessionOnSearch = useStableCallback((query: string, signal: AbortSignal) =>
    store.searchSessions(query, signal),
  )
  const composerOnCaptureEditorContext = useStableCallback((kind: EditorContextKind): Promise<void> =>
    store.captureEditorContext(kind),
  )
  const composerOnRemoveEditorContext = useStableCallback((contextRef: string): Promise<void> =>
    store.releaseEditorContext([contextRef]),
  )
  const composerOnPinEditorContext = useStableCallback((contextRef: string, pinned: boolean): Promise<void> =>
    store.setEditorContextPinned(contextRef, pinned),
  )
  const composerOnPinEditorContextSelection = useStableCallback((): Promise<void> =>
    store.pinEditorContextSelection(),
  )
  const composerOnPreviewEditorContext = useStableCallback(
    (contextRef: string): Promise<EditorContextPreview | undefined> => store.previewEditorContext(contextRef),
  )
  const composerOnConfigurationChange = useStableCallback(
    async (configuration: AgentConfiguration): Promise<void> => {
      if (active === undefined) return
      try {
        await store.configureSession(active.id, configuration)
      } catch (reason: unknown) {
        setError(reason instanceof Error ? reason.message : t('app.error.sessionSettings'))
        throw reason
      }
    },
  )
  const composerOnCommand = useStableCallback(
    async (
      command: string,
      commandAttachments: readonly PromptAttachment[] = [],
      signal?: AbortSignal,
    ): Promise<void> => {
      // Client-owned commands run before the session guard: moving the chat back
      // to the side bar must work even when no session is selected.
      if (isMovetoCommandLine(command)) {
        if (commandAttachments.length > 0)
          throw new Error(t('app.error.commandImagesUnsupported', { command: MOVETO_COMMAND_NAME }))
        const outcome = await store.runMovetoCommand(command)
        if (outcome === 'unknown-target' || outcome === 'no-session') {
          // `onCommand`'s rejection is swallowed by the composer's in-flight
          // latch, so the reason is raised on the error surface as well; the
          // rejection keeps the draft so the target can be corrected.
          setError(
            t(outcome === 'unknown-target' ? 'commands.movetoUnknownTarget' : 'commands.movetoNoSession'),
          )
          throw new Error(`The /${MOVETO_COMMAND_NAME} command could not run: ${outcome}.`)
        }
        return
      }
      if (active === undefined) return
      if (command.trim() === '/model') {
        if (commandAttachments.length > 0)
          throw new Error(t('app.error.commandImagesUnsupported', { command: 'model' }))
        setModelPickerOpenRequest((current) => current + 1)
        return
      }
      try {
        await store.executeCommand(active.id, command, commandAttachments, signal)
        if (commandAttachments.length > 0)
          removeAttachmentDrafts(
            commandAttachments.map((attachment) => attachment.uri),
            true,
          )
      } catch (reason: unknown) {
        if (signal?.aborted !== true)
          setError(reason instanceof Error ? reason.message : t('app.error.dshMode'))
        throw reason
      }
    },
  )
  const composerOnPopupSelect = useStableCallback((command: string): void => {
    popupSelects.get(command)?.onOpen()
  })
  const composerOnCommandQueryChange = useStableCallback((query: string | undefined): void => {
    if (query === undefined || state.commands.length > 0 || active === undefined) return
    void store.refreshCommands(active.id)
  })
  const composerOnCancel = useStableCallback((): void => {
    if (active === undefined) return
    void store
      .cancelSession(active.id)
      .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : t('app.error.cancel')))
  })
  const composerOnResumeQueue = useStableCallback(async (): Promise<void> => {
    if (!active || !state.queueResume) return
    setComposerSubmitError(undefined)
    try {
      await store.resumeQueue(active.id)
    } catch (reason) {
      if (mountedRef.current && store.getState().activeSessionId === active.id)
        setComposerSubmitError(composerErrorMessage(reason, t, t('app.error.resumeQueue')))
    }
  })
  const composerOnSteerQueue = useStableCallback((): Promise<void> => {
    // A retry starts from a clean slate; the previous rejection is stale now.
    setComposerSubmitError(undefined)
    return store.steerAllQueued().catch((reason: unknown) => {
      if (!mountedRef.current) return
      setComposerSubmitError(composerErrorMessage(reason, t, t('app.error.steerAll')))
    })
  })
  const composerOnDismissSubmitError = useStableCallback((): void => setComposerSubmitError(undefined))
  const composerUsage = projectedTokenUsage ?? state.timeline.tokenUsage
  // Compact performance usage hides the line entirely (rather than upstream's
  // "speed + cache only" line): on this surface the setting is a visibility
  // switch, and the composer must not reserve a row when detail is off.
  const composerStatsVisible =
    performanceUsage !== 'compact' &&
    activeSessionId !== undefined &&
    (subagentReadOnlyReason === undefined || activeRunning)
  const composerStatus = useMemo(
    () => (
      <StatsLine
        composerVisible={composerStatsVisible}
        sessionId={activeSessionId}
        nodes={state.timeline.nodes}
        {...(state.timeline.nodeChangeStart === undefined
          ? {}
          : { nodeChangeStart: state.timeline.nodeChangeStart })}
        {...(state.timeline.nodeChangeBase === undefined
          ? {}
          : { nodeChangeBase: state.timeline.nodeChangeBase })}
        usage={composerUsage}
        cacheHit={cacheHitRate(composerUsage)}
        performanceUsage={performanceUsage}
        {...(sessionStats === undefined ? {} : { sessionStats })}
      />
    ),
    [
      activeSessionId,
      composerStatsVisible,
      composerUsage,
      performanceUsage,
      sessionStats,
      state.timeline.nodeChangeBase,
      state.timeline.nodeChangeStart,
      state.timeline.nodes,
    ],
  )
  const sidebarAccountRefresh = useStableCallback((): void => {
    void store.loadAccountDetails({ force: true })
  })
  const sidebarAccountOpenSettings = useStableCallback((): void => {
    store.setDrawer('settings')
  })
  const sidebarAccountOpenPage = useStableCallback((page: 'usage' | 'top-up'): void => {
    void store.openAccountPage(page)
  })
  const sidebarAccountCheckImpact = useStableCallback(async (): Promise<void> => {
    await store.checkAccountSignOutImpact()
  })
  const sidebarAccountStartSignIn = useStableCallback((openAttemptId?: string): void => {
    void store.startAccountSignIn(openAttemptId)
  })
  const sidebarAccountCancelSignIn = useStableCallback((attemptId: string): void => {
    void store.cancelAccountSignIn(attemptId)
  })
  const sidebarAccountSignOut = useStableCallback((): void => {
    void store.signOutAccount()
  })
  const sidebarAccountFooter = useMemo(
    () =>
      state.accountLifecycleAvailable
        ? {
            desktop: backend.kind === 'connected' && backend.connectionSource === 'desktop',
            onCheckSignOutImpact: sidebarAccountCheckImpact,
            lifecycle: state.accountLifecycle,
            lifecycleLoading: state.accountLifecycleLoading,
            lifecycleBusy: state.accountLifecycleBusy,
            signOutImpact: state.accountLifecycleImpact,
            sessionExpired: state.accountSessionExpired,
            details: state.accountProfileDetails,
            detailsLoading: state.accountProfileLoading,
            onRefresh: sidebarAccountRefresh,
            onOpenSettings: sidebarAccountOpenSettings,
            onOpenPage: sidebarAccountOpenPage,
            onStartSignIn: sidebarAccountStartSignIn,
            onCancelSignIn: sidebarAccountCancelSignIn,
            onSignOut: sidebarAccountSignOut,
          }
        : undefined,
    [
      backend,
      sidebarAccountCheckImpact,
      sidebarAccountCancelSignIn,
      sidebarAccountOpenPage,
      sidebarAccountOpenSettings,
      sidebarAccountRefresh,
      sidebarAccountSignOut,
      sidebarAccountStartSignIn,
      state.accountLifecycle,
      state.accountLifecycleAvailable,
      state.accountLifecycleBusy,
      state.accountLifecycleImpact,
      state.accountLifecycleLoading,
      state.accountProfileDetails,
      state.accountProfileLoading,
      state.accountSessionExpired,
    ],
  )
  const [pluginsRequested, setPluginsRequested] = useState(false)
  if (pluginsRequested && state.drawer !== 'settings') setPluginsRequested(false)
  const sessionControl = useMemo(
    () => (
      <SessionDrawer
        onPlugins={() => {
          setPluginsRequested(true)
          store.setDrawer('settings')
        }}
        onAutomations={() => store.setDrawer('schedules')}
        browseWorkspaces={store.workspaceBrowser}
        permissions={state.permissions}
        questions={state.questions}
        sessions={state.sessions}
        unreadCompletedSessionIds={state.unreadCompletedSessionIds}
        workspaces={state.workspaces}
        directoryLoading={state.sessionDirectoryStatus === 'loading'}
        activeSessionId={state.activeSessionId}
        open={state.drawer === 'sessions'}
        presentation={sessionPresentation}
        sidebarDocked={wideSidebarViewport}
        sidebarTriggerRef={sidebarTriggerRef}
        showTrigger
        fallbackFocusRef={conversationActionsTriggerRef}
        preferredWorkspaceId={state.pendingSession?.workspaceId}
        onOpenChange={sessionOnOpenChange}
        onOpen={sessionOnOpen}
        onOpenInEditor={sessionOnOpenInEditor}
        onFork={store.forkSession}
        organizerKey={deletionCheckKey}
        onCreate={sessionOnCreate}
        onArchive={sessionOnArchive}
        archivedSessions={state.archivedSessions}
        onLoadArchived={sessionOnLoadArchived}
        canRestoreSessions={state.sessionRestore === true}
        onRestore={sessionOnRestore}
        canDeleteSessions={canDeleteSessions}
        onDelete={sessionOnDelete}
        onMarkReading={sessionOnMarkReading}
        onRename={sessionOnRename}
        onRenameWorkspace={sessionOnRenameWorkspace}
        onAddWorkspace={sessionOnAddWorkspace}
        onArchiveWorkspace={state.workspaceArchiveAll ? sessionOnArchiveWorkspace : undefined}
        onRevealWorkspace={sessionOnRevealWorkspace}
        onRemoveWorkspace={sessionOnRemoveWorkspace}
        onMoveWorkspace={sessionOnMoveWorkspace}
        onMoveSession={sessionOnMoveSession}
        onSearch={sessionOnSearch}
        costMeter={
          deletionCheckKey === undefined ? undefined : (
            <SidebarCostMeter
              key={deletionCheckKey + ':' + (state.accountProfileDetails?.accountScopeRevision ?? '')}
              request={store.featureRequest}
              openLink={timelineOnOpenLink}
              wallets={
                sidebarAccountFooter?.lifecycle?.status === 'credential-stored' &&
                !sidebarAccountFooter.sessionExpired &&
                sidebarAccountFooter.details?.balance.status === 'ready'
                  ? sidebarAccountFooter.details.balance.value.wallets
                  : []
              }
            />
          )
        }
        accountFooter={sidebarAccountFooter}
      />
    ),
    [
      store,
      timelineOnOpenLink,
      state.accountProfileDetails?.accountScopeRevision,
      deletionCheckKey,
      sessionOnArchive,
      sessionOnAddWorkspace,
      sessionOnCreate,
      sessionOnDelete,
      sessionOnLoadArchived,
      sessionOnMoveSession,
      sessionOnMoveWorkspace,
      sessionOnOpen,
      sessionOnOpenInEditor,
      sessionOnOpenChange,
      sessionOnArchiveWorkspace,
      sessionOnRevealWorkspace,
      sessionOnRemoveWorkspace,
      sessionOnMarkReading,
      sessionOnRename,
      sessionOnRenameWorkspace,
      sessionOnRestore,
      sessionOnSearch,
      sidebarAccountFooter,
      state.activeSessionId,
      state.pendingSession,
      state.archivedSessions,
      state.workspaceArchiveAll,
      state.sessionRestore,
      canDeleteSessions,
      state.permissions,
      state.questions,
      state.drawer,
      sessionPresentation,
      wideSidebarViewport,
      state.sessions,
      state.sessionDirectoryStatus,
      state.unreadCompletedSessionIds,
      state.workspaces,
    ],
  )
  const headerOnNewSession = useStableCallback((): void => {
    if ((state.targets?.length ?? state.workspaces.length) === 0) {
      store.setDrawer('sessions')
      return
    }
    const preferred = active?.workspaceId ?? state.pendingSession?.workspaceId
    const currentWorkspaces = state.workspaces.filter((workspace) => workspace.pinnedFolder === undefined)
    void beginNewDraft(
      currentWorkspaces.find(({ id }) => id === preferred)?.id ??
        state.targets?.find((target) => target.id === preferred)?.id,
    ).catch((reason: unknown) =>
      setError(reason instanceof Error ? reason.message : t('app.error.createSession')),
    )
  })
  const headerOnOpenSettings = useStableCallback((): void => {
    store.setDrawer('settings')
  })
  const headerOnOpenSchedules = useStableCallback((): void => {
    store.setDrawer('schedules')
  })
  const {
    getLinkedSession: getScheduleLinkedSession,
    prepareLinkedSession: schedulePrepareLinkedSession,
    onOpenLinkedSession: scheduleOnOpenLinkedSession,
    onStartSession: scheduleOnStartSession,
    linkedSessionPreview: scheduleLinkedSessionPreview,
    onCloseLinkedSessionPreview: scheduleOnCloseLinkedSessionPreview,
  } = useScheduleSessionActions({
    store,
    workspaceId: active?.workspaceId ?? state.workspaces[0]?.id,
    setError,
    t,
  })
  const loadAccountDetailsFromSettings = useStableCallback(
    (options?: Parameters<AppStore['loadAccountDetails']>[0]): Promise<void> =>
      store.loadAccountDetails(options),
  )
  const toggleExport = useCallback((): void => {
    if (visibleExportSessionId !== undefined) {
      setExportOpen(false)
      return
    }
    if (activeSessionId === undefined) return
    setExportSessionId(activeSessionId)
    setExportOpen(true)
  }, [activeSessionId, visibleExportSessionId])
  const activeId = active?.id
  const conversationActionItems = useCallback(
    (closeMenu: () => void): ReactElement | null =>
      activeId === undefined ? null : (
        <ConversationActionItems
          activeId={activeId}
          isSubagent={activeSubagent !== undefined}
          state={state}
          store={store}
          codingToolsEnabled={codingToolsEnabled}
          dshEventCount={dshEventCount}
          showDshEvents={showDshEvents}
          setShowDshEvents={setShowDshEvents}
          visibleExportSessionId={visibleExportSessionId}
          toggleExport={toggleExport}
          closeMenu={closeMenu}
          locale={locale}
          applyLocale={applyLocale}
          timelineOnOpenLink={timelineOnOpenLink}
          setError={setError}
          t={t}
        />
      ),
    [
      activeId,
      activeSubagent,
      dshEventCount,
      locale,
      applyLocale,
      setError,
      setShowDshEvents,
      toggleExport,
      visibleExportSessionId,
      timelineOnOpenLink,
      state,
      store,
      t,
      codingToolsEnabled,
      showDshEvents,
    ],
  )
  return {
    active,
    activeRunning,
    activeSubagent,
    activeSubagentState,
    adoptExplicitLocaleFromDsh,
    applyLocale,
    approvalRespondFor,
    assistantLabel,
    attachedOpenFileIds,
    attachingOpenFileId,
    attachmentPreviewFailures,
    attachmentPreviews,
    attachments,
    backend,
    beginNewDraft,
    branching,
    busyAction,
    codingToolsEnabled,
    compatibilityWarning,
    composerOnCancel,
    composerOnCaptureEditorContext,
    composerOnCommand,
    composerOnCommandQueryChange,
    composerOnConfigurationChange,
    composerOnDismissSubmitError,
    composerOnExtrasOpenChange,
    composerOnIngestFiles,
    composerOnPickAttachment,
    composerOnPinEditorContext,
    composerOnPinEditorContextSelection,
    composerOnPopupSelect,
    composerOnPreviewEditorContext,
    composerOnReferenceQueryChange,
    composerOnRemoveAttachment,
    composerOnRemoveEditorContext,
    composerOnSelectOpenFile,
    composerOnResumeQueue,
    composerOnSteerQueue,
    composerOnSubmit,
    composerOnToggleOpenFilePicker,
    composerStatus,
    composerSubmitError,
    awaitingFirstPrompt,
    contextPressure,
    contextWindowTokens,
    conversationActionItems,
    conversationActionsTriggerRef,
    conversationFontSize,
    conversationFontStyle,
    conversationView,
    error,
    estimatedContextTokens,
    getScheduleLinkedSession,
    goalOnClear,
    goalOnUpdate,
    headerOnNewSession,
    headerOnOpenSchedules,
    pluginsRequested,
    headerOnOpenSettings,
    headerOnToggleSidebar,
    conversationFontSizePx: localConversationFontSizePx,
    imageLimits,
    lineageOnOpenSession,
    loadAccountDetailsFromSettings,
    locale,
    modelPickerOpenRequest,
    mutateDshSettingsFromDrawer,
    newSessionPresetSelectionEnabled,
    onConversationTabKeyDown,
    pendingPermissions,
    pendingQuestions,
    questionWaitFor,
    performanceUsage,
    popupSelects,
    questionCancelFor,
    questionRespondFor,
    queueOnEdit,
    queueOnModeChange,
    queueOnRemove,
    readDshSettingsForUi,
    readyDshUiPreferences,
    respondingInteractionId,
    retryConnection,
    runRuntimeAction,
    runtimeUpdateVersion,
    runtimeUpdateVisible,
    scheduleOnOpenLinkedSession,
    scheduleOnStartSession,
    schedulePrepareLinkedSession,
    scheduleLinkedSessionPreview,
    scheduleOnCloseLinkedSessionPreview,
    sessionControl,
    sessionOnOpenChange,
    sidebarOpen: state.drawer === 'sessions' && sessionPresentation === 'sidebar',
    sidebarDocked: wideSidebarViewport,
    sidebarTriggerRef,
    setConversationFontSize,
    setConversationView,
    setDismissedRuntimeUpdateVersion,
    setError,
    setExportOpen,
    setThemePreference,
    setWelcomeVisible,
    settingsDrawerVersionKey,
    showDshEvents,
    state,
    store,
    streaming,
    subagentOnOpen,
    subagentReadOnlyReason,
    t,
    themePreference,
    timelineOnBranch,
    timelineOnFeedback,
    timelineOnFeedbackPrepare,
    timelineOnFeedbackSubmit,
    timelineOnLoadImage,
    timelineOnLoadOlderHistory,
    timelineOnOpenLink,
    timelineOnOpenSession,
    timelineOnShowInFolder,
    transcriptView,
    unsetDshSettingFromDrawer,
    updateDshSettingFromDrawer,
    visibleExportSessionId,
    visibleOpenFileCandidates,
    visibleOpenFilePickerLoading,
    visibleOpenFilePickerOpen,
    visibleReferenceCandidates,
    visibleReferenceLoading,
    welcomeVisible,
  }
}

export function useAppController(): ReturnType<typeof useAppControllerImpl> {
  return useAppControllerImpl()
}
