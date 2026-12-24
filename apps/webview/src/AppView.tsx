import { DraftDestination } from './features/sessions/DraftDestination.js'
import { SessionStartupView } from './features/sessions/SessionStartupView.js'
import { ConversationBody } from './features/sessions/ConversationBody.js'
import { useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { motionScale } from './app/motion.js'
import { AppErrorBoundary } from './features/errors/AppErrorBoundary.js'
import { AppSettingsDrawer } from './features/settings/AppSettingsDrawer.js'
import { ScheduleDrawer } from './features/schedules/ScheduleDrawer.js'
import { SessionPreviewDialog } from './features/sessions/SessionPreviewDialog.js'
import { RuntimeMissingView } from './features/runtime/RuntimeMissingView.js'
import { RuntimeConnectionView } from './features/runtime/RuntimeConnectionView.js'
import { ConnectedComposer } from './features/composer/ConnectedComposer.js'
import { ReadOnlySessionLabel } from './features/composer/ReadOnlySessionLabel.js'
import { ModsBand, type ModsBandFailure } from './features/mods/ModsBand.js'
import { SessionInspector } from './features/inspector/SessionInspector.js'
import type { AppNotice } from './features/shell/AppNotices.js'
import { AppHeader } from './features/shell/AppHeader.js'
import { SessionLineage } from './features/subagents/SessionLineage.js'
import { SubagentDrawer } from './features/subagents/SubagentDrawer.js'
import { ExportDialog } from './features/export/ExportDialog.js'
import { GoalsTasksStrip } from './features/goals/GoalsTasksStrip.js'
import { Timeline } from './features/chat/Timeline.js'
import { turnTerminalLabel } from './features/chat/timeline-labels.js'
import { TrajectoryView } from './features/trajectory/TrajectoryView.js'
import { QueuePanel } from './features/input/QueuePanel.js'
import { PendingChangesBar } from './features/changes/PendingChangesBar.js'
import { ApprovalCard } from './features/interactions/ApprovalCard.js'
import { UserQuestionCard } from './features/interactions/UserQuestionCard.js'
import { Icon } from './ui/Icon.js'
import { TabUnderline } from './components/common/TabUnderline.js'
import { rememberWelcomeDismissal, rememberRuntimeUpdateDismissal } from './app/dismissed-notices.js'
import type { ModelSelection } from '@dsh-vscode/domain'
import type { OpenFileCandidate } from './app/store.js'
import type { useAppController } from './AppController.js'
import { CONVERSATION_VIEW_IDS } from './app/conversation-view-ids.js'
import { useConversationLayout } from './app/ConversationLayoutProvider.js'
import { addDraftQuote, sessionDraftKey } from './app/draft-store.js'
import { readTimelineNavigationOpen, rememberTimelineNavigationOpen } from './app/ui-preferences.js'
import { subagentComposerDetails } from './app/store/subagent.js'
import { isSessionBellNotice } from './app/store/transcript-state.js'

const EMPTY_OPEN_FILE_CANDIDATES: readonly OpenFileCandidate[] = []
export function AppView(props: ReturnType<typeof useAppController>): ReactElement {
  const layoutPreference = useConversationLayout()
  const {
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
    conversationFontSize,
    conversationFontStyle,
    conversationView,
    error,
    estimatedContextTokens,
    getScheduleLinkedSession,
    goalOnClear,
    goalOnUpdate,
    headerOnNewSession,
    pluginsRequested,
    headerOnOpenSettings,
    headerOnToggleSidebar,
    conversationFontSizePx,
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
    sidebarDocked,
    sidebarOpen,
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
  } = props
  const [localSendPulse, setLocalSendPulse] = useState<
    { readonly seq: number; readonly fromDraft: boolean } | undefined
  >(undefined)
  const localSendSeqRef = useRef(0)
  const draftComposeAreaRef = useRef<HTMLDivElement>(null)
  const activeComposeAreaRef = useRef<HTMLDivElement>(null)
  const pendingDockRectRef = useRef<{ readonly top: number; readonly left: number } | undefined>(undefined)
  const consumeLocalSendPulse = useCallback((seq: number): void => {
    setLocalSendPulse((current) => (current?.seq === seq ? undefined : current))
  }, [])
  const handleComposerSubmit = useCallback(
    (mode: 'queue' | 'steer', signal?: AbortSignal) => {
      const fromDraft = active === undefined && state.pendingSession !== undefined
      if (fromDraft) {
        const rect = draftComposeAreaRef.current?.getBoundingClientRect()
        if (rect !== undefined && rect.height > 0) {
          pendingDockRectRef.current = { top: rect.top, left: rect.left }
        }
      }
      localSendSeqRef.current += 1
      setLocalSendPulse({ seq: localSendSeqRef.current, fromDraft })
      const submission = composerOnSubmit(mode, signal)
      void Promise.resolve(submission).catch(() => {
        if (fromDraft) pendingDockRectRef.current = undefined
      })
      return submission
    },
    [active, composerOnSubmit, state.pendingSession],
  )
  const activeSessionId = active?.id
  useLayoutEffect(() => {
    if (activeSessionId === undefined) return
    const origin = pendingDockRectRef.current
    const target = activeComposeAreaRef.current
    if (origin === undefined || target === null) return
    pendingDockRectRef.current = undefined
    const scale = motionScale()
    if (scale === 0 || typeof target.animate !== 'function') return
    const rect = target.getBoundingClientRect()
    const dx = origin.left - rect.left
    const dy = origin.top - rect.top
    if (Math.abs(dx) < 2 && Math.abs(dy) < 4) return
    const style = getComputedStyle(target)
    const durationToken = style.getPropertyValue('--dsh-motion-base-slow').trim()
    const duration =
      (Number.parseFloat(durationToken) || 240) *
      (durationToken.endsWith('ms') ? 1 : durationToken ? 1000 : 1)
    const easing = style.getPropertyValue('--dsh-motion-ease-enter').trim() || 'cubic-bezier(0.16, 1, 0.3, 1)'
    const animation = target.animate(
      [{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
      { duration, easing },
    )
    animation.playbackRate = 1 / scale
    return () => animation.cancel()
  }, [activeSessionId])
  const renameHeaderSession = useCallback(
    async (sessionId: string, title: string) => {
      try {
        await store.renameSession(sessionId, title)
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : t('sessions.renameFailed'))
      }
    },
    [store, setError, t],
  )
  const agentTeamMode = active === undefined ? undefined : state.projections[active.id]?.agentTeam
  const subagentDetails =
    activeSubagent === undefined
      ? undefined
      : subagentComposerDetails(
          state.projections[activeSubagent.id] ?? active?.projection?.values,
          state.models,
          active?.modelLabel,
        )
  const { sessions: sessionList, subagents: subagentCatalog } = state
  const runningChildren = useMemo(() => {
    if (activeRunning || active === undefined || activeSubagent !== undefined) return 0
    const runningIds = new Set<string>()
    const knownDirectIds = new Set<string>()
    for (const child of subagentCatalog.entries) {
      if (child.kind !== 'child' || child.parentSessionId !== active.id) continue
      knownDirectIds.add(child.id)
      if (child.activity === 'running') runningIds.add(child.id)
    }
    const childrenByParent = new Map<string, (typeof sessionList)[number][]>()
    for (const summary of sessionList) {
      if (summary.origin !== 'subagent' || summary.parentSessionId === undefined) continue
      const siblings = childrenByParent.get(summary.parentSessionId)
      if (siblings === undefined) childrenByParent.set(summary.parentSessionId, [summary])
      else siblings.push(summary)
    }
    const visited = new Set<string>([active.id])
    const queue = [active.id]
    for (const parentId of queue) {
      for (const child of childrenByParent.get(parentId) ?? []) {
        if (visited.has(child.id)) continue
        visited.add(child.id)
        queue.push(child.id)
        // Prefer the authoritative direct-child catalog when present for direct children.
        if (child.parentSessionId === active.id && knownDirectIds.has(child.id)) continue
        if (child.status === 'running') runningIds.add(child.id)
      }
    }
    return runningIds.size
  }, [active, activeRunning, activeSubagent, sessionList, subagentCatalog.entries])
  const conversationInputDisabled = subagentReadOnlyReason !== undefined
  const quoteSessionId = active?.id
  const quoteConnectionEpoch = state.connectionEpoch
  const hasComposeArea =
    backend.kind !== 'runtime-missing' && (active !== undefined || state.pendingSession !== undefined)
  const activeSubagentId = activeSubagent?.id
  const composerOnSubagentModelChange = useCallback(
    (model: ModelSelection): Promise<void> =>
      activeSubagentId === undefined ? Promise.resolve() : store.selectSubagentModel(activeSubagentId, model),
    [activeSubagentId, store],
  )
  const composerOnOpenSkillDocument = useCallback(
    (skillId: string): void => {
      if (quoteSessionId === undefined) return
      void store
        .openSkillDocument(quoteSessionId, skillId)
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : t('commands.openSkillDocumentFailed')),
        )
    },
    [quoteSessionId, setError, store, t],
  )
  const activeBlank = active?.blank === true
  const activeIsSubagentOrigin = active?.origin === 'subagent'
  const composerAgentTeam = useMemo(
    () =>
      quoteSessionId !== undefined &&
      activeSubagentId === undefined &&
      !activeIsSubagentOrigin &&
      typeof agentTeamMode === 'boolean'
        ? {
            enabled: agentTeamMode,
            confirmDisable: !activeBlank,
            onChange: (enabled: boolean) => store.setAgentTeamMode(quoteSessionId, enabled),
          }
        : undefined,
    [activeBlank, activeIsSubagentOrigin, activeSubagentId, agentTeamMode, quoteSessionId, store],
  )
  const quoteTranscriptText = useCallback(
    (text: string): boolean => {
      const current = store.getState()
      if (
        quoteSessionId === undefined ||
        current.activeSessionId !== quoteSessionId ||
        current.connectionEpoch !== quoteConnectionEpoch ||
        current.backend.kind !== 'connected' ||
        current.pendingSession !== undefined
      )
        return false
      addDraftQuote(sessionDraftKey(quoteSessionId), text)
      return true
    },
    [store, quoteSessionId, quoteConnectionEpoch],
  )
  const readConnectionSettings = useCallback(() => store.readSettings(), [store])
  const startCli = useCallback(() => store.configureConnection('local'), [store])
  const [timelineNavigationOpen, setTimelineNavigationOpen] = useState(readTimelineNavigationOpen)
  const showTimelineNavigation = conversationView === 'chat' && timelineNavigationOpen
  const timelineNavigationId = 'dsh-conversation-timeline-navigation'
  const [retryTarget, setRetryTarget] = useState<{ sessionKey: string; id: string }>()
  const timelineOnOpenRetry = useCallback(
    (id: string): void => {
      if (quoteSessionId === undefined) return
      setRetryTarget({ sessionKey: `${quoteConnectionEpoch}:${quoteSessionId}`, id })
      setConversationView('trajectory')
    },
    [quoteConnectionEpoch, quoteSessionId, setConversationView],
  )
  const [inspectorReveal, setInspectorReveal] = useState<{
    readonly sessionKey: string
    readonly nodeId: string
    readonly requestId: string
  }>()
  const showWelcome =
    backend.kind === 'connected' &&
    (state.sessionStartup === undefined || state.sessionStartup.kind === 'ready') &&
    active === undefined &&
    state.pendingSession === undefined &&
    state.sessions.length === 0 &&
    state.workspaces.length > 0 &&
    welcomeVisible
  const [dismissedConnectionError, setDismissedConnectionError] = useState<string | undefined>()
  const connectionFailure =
    backend.kind === 'failed' || backend.kind === 'port-conflict' ? backend : undefined
  const connectionFailureKey =
    connectionFailure === undefined ? undefined : `${connectionFailure.kind}:${connectionFailure.message}`
  const [previousConnectionFailure, setPreviousConnectionFailure] = useState(connectionFailureKey)
  const [connectionSettingsEntry, setConnectionSettingsEntry] = useState<
    'choose' | 'try-desktop' | 'runtime-update'
  >()
  const openConnectionSettings = useCallback(
    (source?: 'desktop'): void => {
      setConnectionSettingsEntry(source === 'desktop' ? 'try-desktop' : 'choose')
      store.setDrawer('settings')
    },
    [store],
  )
  const settingsOpen = state.drawer === 'settings'
  const [settingsWereOpen, setSettingsWereOpen] = useState(settingsOpen)
  if (settingsWereOpen !== settingsOpen) {
    setSettingsWereOpen(settingsOpen)
    if (!settingsOpen) setConnectionSettingsEntry(undefined)
  }
  if (previousConnectionFailure !== connectionFailureKey) {
    // A retry or a different failure must not inherit an earlier dismissal.
    setPreviousConnectionFailure(connectionFailureKey)
    setDismissedConnectionError(undefined)
  }
  const [dismissedTimelineNotices, setDismissedTimelineNotices] = useState<ReadonlySet<string>>(new Set())
  const modsBandSessionKey =
    backend.kind === 'connected' && active !== undefined ? `${state.connectionEpoch}:${active.id}` : undefined
  const [modsBandFailure, setModsBandFailure] = useState<
    { readonly key: string; readonly retry: () => void } | undefined
  >()
  const handleModsBandFailureChange = useCallback(
    (failure: ModsBandFailure | undefined): void => {
      if (modsBandSessionKey === undefined) return
      setModsBandFailure((current) => {
        if (failure === undefined) return current?.key === modsBandSessionKey ? undefined : current
        return { key: modsBandSessionKey, retry: failure.retry }
      })
    },
    [modsBandSessionKey],
  )
  const activeModsBandFailure =
    modsBandSessionKey !== undefined && modsBandFailure?.key === modsBandSessionKey
      ? modsBandFailure
      : undefined
  const notices: AppNotice[] = []
  const [guidingConnection, setGuidingConnection] = useState(false)
  if (error !== undefined && !(guidingConnection && error.initializing)) {
    notices.push({
      id: 'error',
      tone: 'danger',
      title: error.message,
      dismissLabel: t('app.dismissError'),
      onDismiss: () => setError(undefined),
    })
  }
  if (
    active !== undefined &&
    connectionFailure !== undefined &&
    connectionFailureKey !== dismissedConnectionError
  ) {
    notices.push({
      id: 'connection-error',
      tone: 'danger',
      title: t('app.connectionFailed'),
      message: connectionFailure.message,
      dismissLabel: t('app.dismissConnectionError'),
      onDismiss: () => setDismissedConnectionError(connectionFailureKey),
    })
  }
  if (runtimeUpdateVisible) {
    notices.push({
      id: 'runtime-update',
      tone: 'warning',
      title: t('runtime.updateAvailable'),
      message: t('runtime.updateAvailableDetail', { version: state.dshUpdate?.latestVersion ?? '—' }),
      dismissLabel: t('runtime.dismissUpdate'),
      onDismiss: () => {
        setDismissedRuntimeUpdateVersion(runtimeUpdateVersion)
        rememberRuntimeUpdateDismissal(runtimeUpdateVersion)
      },
      action: {
        label: t('runtime.openSettings'),
        icon: 'settings',
        run: () => {
          setConnectionSettingsEntry('runtime-update')
          store.setDrawer('settings')
        },
      },
    })
  }
  if (showWelcome) {
    notices.push({
      id: 'welcome',
      tone: 'info',
      title: t('welcome.title'),
      message: t('welcome.description'),
      dismissLabel: t('welcome.dismiss'),
      onDismiss: () => {
        setWelcomeVisible(false)
        rememberWelcomeDismissal()
      },
    })
  }
  // Only this view's live receipts can light the bell; transcript history
  // is never interpreted as the current health of a conversation.
  const sessionNotices = new Map<string, AppNotice>()
  const liveNotificationIds = new Set(state.liveNotificationIds ?? [])
  for (const node of state.timeline.nodes) {
    if (!liveNotificationIds.has(node.id) || !isSessionBellNotice(node)) continue
    const title = node.kind === 'notice' ? node.text : turnTerminalLabel(node.reason, t)
    const tone = node.kind === 'notice' && node.level === 'error' ? 'danger' : 'warning'
    const id = `${active?.id ?? 'session'}:${node.id}:${title}`
    const notice: AppNotice = {
      id,
      title,
      tone,
      dismissLabel: t('app.dismissError'),
      onDismiss: () => setDismissedTimelineNotices((current) => new Set([...current, id].slice(-500))),
    }
    const key = `${tone}:${title}`
    sessionNotices.delete(key)
    sessionNotices.set(key, notice)
    if (sessionNotices.size > 30) sessionNotices.delete(sessionNotices.keys().next().value!)
  }
  if (activeModsBandFailure !== undefined) {
    notices.push({
      id: `mods-band:${activeModsBandFailure.key}`,
      tone: 'warning',
      title: t('mods.failed'),
      dismissLabel: t('app.dismissError'),
      onDismiss: () => setModsBandFailure(undefined),
      action: {
        label: t('plugins.bundles.retry'),
        icon: 'refresh',
        run: () => {
          setModsBandFailure(undefined)
          activeModsBandFailure.retry()
        },
      },
    })
  }
  notices.push(
    ...[...sessionNotices.values()].reverse().filter((notice) => !dismissedTimelineNotices.has(notice.id)),
  )
  const focusedSidebarDockedOpen = layoutPreference?.layout === 'focused' && sidebarOpen && sidebarDocked
  return (
    <AppErrorBoundary>
      <main
        className="dsh-app"
        data-dsh-theme={themePreference}
        data-conversation-layout={layoutPreference?.layout ?? 'classic'}
        data-has-compose-area={hasComposeArea ? 'true' : undefined}
      >
        <AppHeader
          hideRuntimeStatus={guidingConnection}
          notices={notices}
          onRetryConnection={retryConnection}
          title={active?.title || (state.pendingSession === undefined ? 'DSH' : t('sessions.new'))}
          titleContent={
            active !== undefined ? (
              <SessionLineage
                key={`${state.connectionEpoch}:${active.id}`}
                onRename={backend.kind === 'connected' ? renameHeaderSession : undefined}
                active={active}
                activeSubagent={activeSubagent}
                ancestors={activeSubagentState?.ancestors}
                sessions={state.sessions}
                onOpenSession={lineageOnOpenSession}
              />
            ) : undefined
          }
          runtime={backend}
          connectedDshVersion={state.connectedDshVersion}
          compatibilityWarning={compatibilityWarning}
          sessionControl={sessionControl}
          sidebarOpen={sidebarOpen}
          sidebarTriggerRef={sidebarTriggerRef}
          onToggleSidebar={headerOnToggleSidebar}
          onNewSession={headerOnNewSession}
          onOpenSettings={headerOnOpenSettings}
        />
        <AppSettingsDrawer
          key={settingsDrawerVersionKey}
          {...(pluginsRequested
            ? { initialTab: 'plugins' }
            : connectionSettingsEntry === undefined
              ? {}
              : { initialTab: 'connection' })}
          preferDesktopConnection={connectionSettingsEntry === 'try-desktop'}
          preferLocalRuntimeUpdate={connectionSettingsEntry === 'runtime-update'}
          state={state}
          store={store}
          themePreference={themePreference}
          setThemePreference={setThemePreference}
          locale={locale}
          applyLocale={applyLocale}
          adoptExplicitLocaleFromDsh={adoptExplicitLocaleFromDsh}
          conversationFontSize={conversationFontSize}
          setConversationFontSize={setConversationFontSize}
          readDshSettingsForUi={readDshSettingsForUi}
          updateDshSettingFromDrawer={updateDshSettingFromDrawer}
          unsetDshSettingFromDrawer={unsetDshSettingFromDrawer}
          mutateDshSettingsFromDrawer={mutateDshSettingsFromDrawer}
          setError={setError}
          t={t}
          loadAccountDetailsFromSettings={loadAccountDetailsFromSettings}
        />
        <ScheduleDrawer
          key={state.connectionEpoch}
          open={state.drawer === 'schedules'}
          onClose={() => store.setDrawer(undefined)}
          featureRequest={store.featureRequest}
          subscribeFeature={store.subscribeFeature}
          onStartScheduleSession={scheduleOnStartSession}
          getLinkedSession={getScheduleLinkedSession}
          prepareLinkedSession={schedulePrepareLinkedSession}
          onOpenLinkedSession={scheduleOnOpenLinkedSession}
          connectionEpoch={state.connectionEpoch ?? 0}
        />
        <ConversationBody
          posture={
            backend.kind !== 'connected'
              ? undefined
              : active !== undefined
                ? 'session'
                : state.pendingSession !== undefined
                  ? 'draft'
                  : undefined
          }
          statistics={composerStatus}
        >
          {backend.kind === 'runtime-missing' ? (
            <RuntimeMissingView
              searchedLocations={backend.searchedLocations}
              busyAction={busyAction}
              onAction={runRuntimeAction}
              onRetry={retryConnection}
              onOpenConnectionSettings={() => {
                setConnectionSettingsEntry('try-desktop')
                store.setDrawer('settings')
              }}
              onOpenSettings={() => store.setDrawer('settings')}
              onReadDiagnostics={() => store.readDiagnostics()}
              onReconnectDiagnostics={() => store.reconnect()}
              onShowDiagnosticsOutput={() => store.showDiagnostics()}
            />
          ) : (
            <>
              {active === undefined && state.pendingSession !== undefined ? (
                <section
                  className="dsh-conversation"
                  data-conversation-font-size={conversationFontSize}
                  aria-label={t('app.createSession')}
                >
                  <div
                    className={`dsh-new-chat${backend.kind === 'connected' ? '' : ' dsh-new-chat--connection'}`}
                  >
                    {backend.kind === 'connected' ? (
                      <>
                        <h2>{t('app.newChat.greeting')}</h2>
                        <DraftDestination key={state.pendingSession.revision} state={state} store={store} />
                      </>
                    ) : (
                      <RuntimeConnectionView
                        onGuidanceChange={setGuidingConnection}
                        {...(state.connectionOutput === undefined ? {} : { output: state.connectionOutput })}
                        state={backend}
                        onReadSettings={readConnectionSettings}
                        initializing={state.connectionInitializing === true}
                        draftPending
                        onRetry={retryConnection}
                        onStartCli={startCli}
                        onConnectDesktop={() => store.runtimeAction('connect-desktop')}
                        onOpenSettings={openConnectionSettings}
                        onShowDiagnosticsOutput={() => store.showDiagnostics()}
                      />
                    )}
                  </div>
                  <div ref={draftComposeAreaRef} className="dsh-compose-area">
                    <ConnectedComposer
                      store={store}
                      modelScope="global"
                      key={state.pendingSession.revision}
                      disabled={backend.kind !== 'connected'}
                      running={false}
                      attachments={attachments}
                      attachmentPreviews={attachmentPreviews}
                      attachmentPreviewFailures={attachmentPreviewFailures}
                      editorContext={state.editorContext}
                      editorContextAvailableKinds={state.editorContextAvailableKinds}
                      editorContextLoading={state.editorContextLoading}
                      onCaptureEditorContext={composerOnCaptureEditorContext}
                      onPinEditorContextSelection={composerOnPinEditorContextSelection}
                      onRemoveEditorContext={composerOnRemoveEditorContext}
                      onPinEditorContext={composerOnPinEditorContext}
                      onPreviewEditorContext={composerOnPreviewEditorContext}
                      configuration={state.pendingSession.configuration}
                      configurationDraft
                      {...(backend.kind === 'connected' && backend.agentTeamsAvailable === true
                        ? {
                            agentTeam: {
                              enabled: state.pendingSession.agentTeamEnabled,
                              onChange: (enabled: boolean) => store.setPendingAgentTeamMode(enabled),
                            },
                          }
                        : {})}
                      permissionPresets={state.newSessionPermissionPresets ?? []}
                      presets={state.presets}
                      presetMutable
                      {...(newSessionPresetSelectionEnabled === undefined
                        ? {}
                        : { presetSelectionEnabled: newSessionPresetSelectionEnabled })}
                      onConfigurationChange={(configuration) => store.configurePendingSession(configuration)}
                      onPickAttachment={composerOnPickAttachment}
                      onIngestFiles={composerOnIngestFiles}
                      openFileCandidates={EMPTY_OPEN_FILE_CANDIDATES}
                      openFilePickerOpen={false}
                      openFilePickerLoading={false}
                      attachedOpenFileIds={[]}
                      onToggleOpenFilePicker={() => undefined}
                      onSelectOpenFile={() => undefined}
                      onRemoveAttachment={composerOnRemoveAttachment}
                      onSubmit={handleComposerSubmit}
                      onCancel={() => undefined}
                      onSteerQueue={() => undefined}
                      queue={[]}
                      submitError={composerSubmitError}
                      onDismissSubmitError={composerOnDismissSubmitError}
                    />
                  </div>
                </section>
              ) : active === undefined && backend.kind === 'connected' ? (
                <SessionStartupView
                  store={store}
                  startup={state.sessionStartup}
                  directoryStatus={state.sessionDirectoryStatus}
                />
              ) : active === undefined ? (
                <>
                  <div className="dsh-app__empty">
                    <RuntimeConnectionView
                      onGuidanceChange={setGuidingConnection}
                      {...(state.connectionOutput === undefined ? {} : { output: state.connectionOutput })}
                      state={backend}
                      onReadSettings={readConnectionSettings}
                      initializing={state.connectionInitializing === true}
                      loadingSessionCatalog={backend.kind === 'connected'}
                      onRetry={retryConnection}
                      onStartCli={startCli}
                      onConnectDesktop={() => store.runtimeAction('connect-desktop')}
                      onOpenSettings={openConnectionSettings}
                      onShowDiagnosticsOutput={() => store.showDiagnostics()}
                    />
                  </div>
                </>
              ) : (
                <section
                  className="dsh-conversation"
                  data-conversation-font-size={conversationFontSize}
                  {...(conversationFontSizePx === undefined
                    ? {}
                    : { 'data-conversation-font-size-px': conversationFontSizePx })}
                  {...(conversationFontStyle === undefined ? {} : { style: conversationFontStyle })}
                  aria-label={active.title.trim() === '' ? t('app.conversation') : active.title}
                >
                  <div className="dsh-conversation__topbar">
                    <div
                      className="dsh-conversation__views"
                      role="tablist"
                      aria-label={t('app.conversationView')}
                    >
                      <button
                        id={CONVERSATION_VIEW_IDS.chat.tab}
                        data-conversation-view="chat"
                        className={`dsh-conversation__view-tab${
                          conversationView === 'chat' ? ' dsh-conversation__view-tab--active' : ''
                        }`}
                        type="button"
                        role="tab"
                        aria-selected={conversationView === 'chat'}
                        aria-controls={CONVERSATION_VIEW_IDS.chat.panel}
                        tabIndex={conversationView === 'chat' ? 0 : -1}
                        onKeyDown={(event) => {
                          setRetryTarget(undefined)
                          onConversationTabKeyDown(event)
                        }}
                        onClick={() => {
                          setRetryTarget(undefined)
                          setConversationView('chat')
                        }}
                      >
                        {t('app.chat')}
                      </button>
                      <button
                        id={CONVERSATION_VIEW_IDS.trajectory.tab}
                        data-conversation-view="trajectory"
                        className={`dsh-conversation__view-tab${
                          conversationView === 'trajectory' ? ' dsh-conversation__view-tab--active' : ''
                        }`}
                        type="button"
                        role="tab"
                        aria-selected={conversationView === 'trajectory'}
                        aria-controls={CONVERSATION_VIEW_IDS.trajectory.panel}
                        tabIndex={conversationView === 'trajectory' ? 0 : -1}
                        onKeyDown={(event) => {
                          setRetryTarget(undefined)
                          onConversationTabKeyDown(event)
                        }}
                        onClick={() => {
                          setRetryTarget(undefined)
                          setConversationView('trajectory')
                        }}
                      >
                        {t('app.trajectory')}
                      </button>
                      {layoutPreference?.layout === 'focused' && (
                        <TabUnderline activeTabId={CONVERSATION_VIEW_IDS[conversationView].tab} />
                      )}
                    </div>
                    <SubagentDrawer
                      key={`${state.connectionEpoch}:${active.id}`}
                      parentSessionId={active.id}
                      catalog={state.subagents}
                      summaries={state.sessions}
                      followUpWithoutLiveParent={state.subagentFollowUpWithoutLiveParent === true}
                      onLoadChildren={store.loadSubagentChildren}
                      onOpenChild={subagentOnOpen}
                    />
                    <GoalsTasksStrip
                      key={active.id}
                      goals={state.goals}
                      todos={state.todos}
                      onUpdateGoal={goalOnUpdate}
                      onClearGoal={goalOnClear}
                    />
                    <button
                      type="button"
                      className="dsh-icon-button dsh-conversation__timeline-toggle"
                      aria-label={t('timeline.navigation')}
                      aria-pressed={showTimelineNavigation}
                      aria-controls={showTimelineNavigation ? timelineNavigationId : undefined}
                      title={t('timeline.navigation')}
                      disabled={conversationView !== 'chat'}
                      onClick={() => {
                        const open = !timelineNavigationOpen
                        rememberTimelineNavigationOpen(open)
                        setTimelineNavigationOpen(open)
                      }}
                    >
                      <Icon name="timeline" />
                    </button>
                  </div>
                  <SessionInspector
                    key={`${state.connectionEpoch}:${active.id}`}
                    {...(state.transcript === undefined ? {} : { eventFacts: state.transcript.eventFacts })}
                    nodes={state.timeline.nodes}
                    hasMore={state.historyHasMore}
                    loading={state.historyLoading}
                    loadOlder={timelineOnLoadOlderHistory}
                    featureRequest={store.featureRequest}
                    showDshEvents={showDshEvents}
                    transcriptView={transcriptView}
                    showTrigger={false}
                    onRevealNode={(nodeId) => {
                      setConversationView('chat')
                      setInspectorReveal({
                        sessionKey: `${state.connectionEpoch}:${active.id}`,
                        nodeId,
                        requestId: crypto.randomUUID(),
                      })
                    }}
                  />
                  {visibleExportSessionId === undefined ? null : (
                    <ExportDialog
                      sessionId={visibleExportSessionId}
                      onClose={() => setExportOpen(false)}
                      onExport={(options) => {
                        setExportOpen(false)
                        void store
                          .exportSession(options)
                          .catch((reason: unknown) =>
                            setError(reason instanceof Error ? reason.message : t('export.failed')),
                          )
                      }}
                    />
                  )}
                  {conversationView === 'chat' ? (
                    <Timeline
                      onOpenRetry={timelineOnOpenRetry}
                      sessionId={active.id}
                      navigationSessionKey={`${state.connectionEpoch}:${active.id}`}
                      readTranscriptIndex={store.readTranscriptIndex}
                      loadTranscriptThrough={store.loadTranscriptThrough}
                      {...(inspectorReveal?.sessionKey === `${state.connectionEpoch}:${active.id}`
                        ? { revealTarget: inspectorReveal }
                        : {})}
                      panelId={CONVERSATION_VIEW_IDS.chat.panel}
                      panelLabelledBy={CONVERSATION_VIEW_IDS.chat.tab}
                      {...(showTimelineNavigation ? { navigationId: timelineNavigationId } : {})}
                      nodes={state.timeline.nodes}
                      turnDurations={state.timeline.turnDurations}
                      {...(state.timeline.nodeChangeStart === undefined
                        ? {}
                        : { nodeChangeStart: state.timeline.nodeChangeStart })}
                      {...(state.timeline.nodeChangeBase === undefined
                        ? {}
                        : { nodeChangeBase: state.timeline.nodeChangeBase })}
                      streaming={streaming}
                      awaitingFirstPrompt={awaitingFirstPrompt}
                      showDshEvents={showDshEvents}
                      transcriptView={transcriptView}
                      performanceUsage={performanceUsage}
                      codingToolsEnabled={codingToolsEnabled}
                      running={activeRunning}
                      {...(state.timeline.activeTurn === undefined
                        ? {}
                        : { activeTurn: state.timeline.activeTurn })}
                      {...(state.timeline.activeTurnStartedAt === undefined
                        ? {}
                        : { activeTurnStartedAt: state.timeline.activeTurnStartedAt })}
                      assistantLabel={assistantLabel}
                      {...(activeSubagent === undefined ? { onBranch: timelineOnBranch } : {})}
                      branching={branching}
                      onOpenLink={timelineOnOpenLink}
                      onLoadImage={timelineOnLoadImage}
                      onShowInFolder={timelineOnShowInFolder}
                      onOpenSession={timelineOnOpenSession}
                      {...(backend.kind === 'connected' &&
                      !conversationInputDisabled &&
                      (state.drawer === undefined || focusedSidebarDockedOpen) &&
                      visibleExportSessionId === undefined
                        ? { onQuoteText: quoteTranscriptText }
                        : {})}
                      feedback={state.feedback}
                      feedbackUnavailable={state.feedbackUnavailable}
                      hasMoreHistory={state.historyHasMore}
                      loadingOlderHistory={state.historyLoading}
                      onLoadOlderHistory={timelineOnLoadOlderHistory}
                      {...(state.historyBeforeSequence === undefined
                        ? {}
                        : { historyBeforeSequence: state.historyBeforeSequence })}
                      onFeedback={timelineOnFeedback}
                      onFeedbackPrepare={timelineOnFeedbackPrepare}
                      onFeedbackSubmit={timelineOnFeedbackSubmit}
                      localSendPulse={localSendPulse}
                      onConsumeLocalSendPulse={consumeLocalSendPulse}
                      {...(codingToolsEnabled && backend.kind === 'connected'
                        ? {
                            changes: state.changes,
                            onOpenChangeDiff: (changeId) => store.openChangeDiff(changeId),
                            onOpenTurnDiff: (input) => store.openTurnDiff(input),
                            onGetChangeDetail: (changeId) => store.getChangeDetail(changeId),
                          }
                        : {})}
                    />
                  ) : (
                    <TrajectoryView
                      initialRecordId={
                        retryTarget?.sessionKey === `${state.connectionEpoch}:${active.id}`
                          ? retryTarget.id
                          : undefined
                      }
                      sessionId={active.id}
                      panelId={CONVERSATION_VIEW_IDS.trajectory.panel}
                      panelLabelledBy={CONVERSATION_VIEW_IDS.trajectory.tab}
                      nodes={state.timeline.nodes}
                      {...(state.timeline.nodeChangeStart === undefined
                        ? {}
                        : { nodeChangeStart: state.timeline.nodeChangeStart })}
                      {...(state.timeline.nodeChangeBase === undefined
                        ? {}
                        : { nodeChangeBase: state.timeline.nodeChangeBase })}
                      streaming={streaming}
                    />
                  )}
                  {pendingPermissions.length > 0 || pendingQuestions.length > 0 ? (
                    // No live region here: the cards in this slot carry their
                    // own semantics, and a timed question re-renders its
                    // countdown every 250ms. A `polite` container would queue an
                    // announcement per tick and keep interrupting the user for
                    // as long as the card is on screen. The cards themselves
                    // announce the transitions that matter (an unreachable wait,
                    // a queued reply), and the composer's own `role="status"`
                    // already reports a newly arrived question.
                    <div className="dsh-conversation__interactions">
                      {activeRunning ? null : (
                        <button
                          className="dsh-button dsh-button--danger dsh-button--compact dsh-conversation__interaction-stop"
                          type="button"
                          aria-label={t('composer.stopResponse')}
                          disabled={backend.kind !== 'connected'}
                          onClick={composerOnCancel}
                        >
                          <Icon name="stop" />
                          {t('composer.stop')}
                        </button>
                      )}
                      {pendingPermissions.map(({ request, command }) => (
                        <ApprovalCard
                          key={request.id}
                          request={request}
                          disabled={respondingInteractionId !== undefined}
                          {...(command === undefined ? {} : { command })}
                          onRespond={approvalRespondFor(request)}
                        />
                      ))}
                      {pendingQuestions.map((question) => (
                        <UserQuestionCard
                          key={question.id}
                          question={question}
                          disabled={respondingInteractionId !== undefined}
                          onRespond={questionRespondFor(question)}
                          onCancel={questionCancelFor(question)}
                          {...(question.state === 'open' && question.timed === true
                            ? {
                                onAttachWait: questionWaitFor(question).attach,
                                onReleaseWait: questionWaitFor(question).release,
                              }
                            : {})}
                        />
                      ))}
                    </div>
                  ) : null}
                  <div ref={activeComposeAreaRef} className="dsh-compose-area">
                    {backend.kind === 'connected' ? (
                      <ModsBand
                        key={`${state.connectionEpoch}:${active.id}`}
                        sessionId={active.id}
                        featureRequest={store.featureRequest}
                        onFailureChange={handleModsBandFailureChange}
                      />
                    ) : null}
                    {runningChildren > 0 ? (
                      <div role="status" className="dsh-child-progress">
                        <Icon name="clock" />
                        {t('subagents.stillRunning', { count: runningChildren })}
                      </div>
                    ) : null}
                    <QueuePanel
                      key={state.activeSessionId}
                      items={state.queue}
                      directRequestIds={state.directPromptRequestIds}
                      delayNewItems={activeSubagent !== undefined}
                      transcript={state.transcript}
                      running={activeRunning}
                      onEdit={queueOnEdit}
                      onRemove={queueOnRemove}
                      onModeChange={queueOnModeChange}
                      onLoadImage={timelineOnLoadImage}
                    />
                    {codingToolsEnabled && backend.kind === 'connected' ? (
                      <PendingChangesBar
                        key={`pending-changes-${active.id}`}
                        changes={state.changes}
                        onOpenDiff={(changeId) => store.openChangeDiff(changeId)}
                        onAccept={(changeIds) => store.acceptAllChanges(active.id, changeIds)}
                        onReject={(changeIds) => store.rejectChanges(active.id, changeIds)}
                      />
                    ) : null}
                    {subagentReadOnlyReason === undefined || activeRunning ? (
                      <>
                        <ConnectedComposer
                          store={store}
                          modelScope="session"
                          promptHistoryScope={`${state.connectionEpoch}:${active.id}`}
                          disabled={backend.kind !== 'connected'}
                          inputDisabled={
                            conversationInputDisabled ||
                            (!!active.workspaceId &&
                              state.sessionDirectoryStatus === 'ready' &&
                              !state.workspaces.some(
                                (w) => w.id === active.workspaceId || w.sessionIds?.includes(active.id),
                              ))
                          }
                          attachmentsDisabled={activeSubagent !== undefined && !state.subagentImagePrompts}
                          running={activeRunning}
                          attachments={attachments}
                          {...(activeSubagent === undefined
                            ? {
                                editorContext: state.editorContext,
                                editorContextAvailableKinds: state.editorContextAvailableKinds,
                                editorContextLoading: state.editorContextLoading,
                                onCaptureEditorContext: composerOnCaptureEditorContext,
                                onPinEditorContextSelection: composerOnPinEditorContextSelection,
                                onRemoveEditorContext: composerOnRemoveEditorContext,
                                onPinEditorContext: composerOnPinEditorContext,
                                onPreviewEditorContext: composerOnPreviewEditorContext,
                              }
                            : {})}
                          configuration={activeSubagent === undefined ? state.configuration : undefined}
                          readOnlySessionDetails={subagentDetails}
                          {...(activeSubagent?.mode === 'continuable' &&
                          state.subagentModelSelection === true &&
                          subagentReadOnlyReason === undefined
                            ? {
                                onSubagentModelChange: composerOnSubagentModelChange,
                              }
                            : {})}
                          presets={state.presets}
                          {...(newSessionPresetSelectionEnabled === undefined
                            ? {}
                            : { presetSelectionEnabled: newSessionPresetSelectionEnabled })}
                          permissionPresets={state.permissionPresets}
                          commands={state.commands}
                          popupSelects={popupSelects}
                          references={visibleReferenceCandidates}
                          referenceLoading={visibleReferenceLoading}
                          {...(imageLimits === undefined ? {} : { imageLimits })}
                          busyEnter={readyDshUiPreferences?.busyEnter ?? state.busyEnter}
                          modelPickerOpenRequest={modelPickerOpenRequest}
                          {...(composerAgentTeam === undefined ? {} : { agentTeam: composerAgentTeam })}
                          {...(estimatedContextTokens === undefined ? {} : { estimatedContextTokens })}
                          {...(contextWindowTokens === undefined ? {} : { contextWindowTokens })}
                          {...(contextPressure?.breakdown === undefined
                            ? {}
                            : { contextBreakdown: contextPressure.breakdown })}
                          configurationDisabled={backend.kind !== 'connected'}
                          presetMutable={
                            activeSubagent === undefined && active.blank && active.status === 'idle'
                          }
                          onConfigurationChange={composerOnConfigurationChange}
                          onCommand={composerOnCommand}
                          onOpenSkillDocument={composerOnOpenSkillDocument}
                          onPopupSelect={composerOnPopupSelect}
                          onCommandQueryChange={composerOnCommandQueryChange}
                          onReferenceQueryChange={composerOnReferenceQueryChange}
                          onPickAttachment={composerOnPickAttachment}
                          onIngestFiles={composerOnIngestFiles}
                          attachmentPreviews={attachmentPreviews}
                          attachmentPreviewFailures={attachmentPreviewFailures}
                          openFileCandidates={visibleOpenFileCandidates}
                          openFilePickerOpen={visibleOpenFilePickerOpen}
                          openFilePickerLoading={visibleOpenFilePickerLoading}
                          {...(state.preferredOpenFileId === undefined
                            ? {}
                            : { preferredOpenFileId: state.preferredOpenFileId })}
                          attachedOpenFileIds={attachedOpenFileIds}
                          {...(attachingOpenFileId === undefined ? {} : { attachingOpenFileId })}
                          onToggleOpenFilePicker={composerOnToggleOpenFilePicker}
                          onExtrasOpenChange={composerOnExtrasOpenChange}
                          onSelectOpenFile={composerOnSelectOpenFile}
                          onRemoveAttachment={composerOnRemoveAttachment}
                          onSubmit={handleComposerSubmit}
                          onCancel={composerOnCancel}
                          onResumeQueue={state.queueResume ? composerOnResumeQueue : undefined}
                          onSteerQueue={composerOnSteerQueue}
                          queue={state.queue}
                          submitError={composerSubmitError}
                          onDismissSubmitError={composerOnDismissSubmitError}
                        />
                      </>
                    ) : (
                      <div className="dsh-subagent-readonly" role="status">
                        <strong>{t('subagents.readOnly.title')}</strong>
                        <span>
                          {t(
                            subagentReadOnlyReason === 'oneShot'
                              ? 'subagents.readOnly.oneShot'
                              : 'subagents.readOnly.parent',
                          )}
                        </span>
                        {subagentDetails === undefined ? null : (
                          <div className="dsh-subagent-readonly__details">
                            <ReadOnlySessionLabel kind="permission" value={subagentDetails.permission} />
                            <ReadOnlySessionLabel kind="model" value={subagentDetails.model} />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              )}
            </>
          )}
        </ConversationBody>
      </main>
      {scheduleLinkedSessionPreview === undefined ? null : (
        <SessionPreviewDialog
          key={`${scheduleLinkedSessionPreview.workspaceId}/${scheduleLinkedSessionPreview.sessionId}`}
          workspace={{
            id: scheduleLinkedSessionPreview.workspaceId,
            name: scheduleLinkedSessionPreview.workspaceName,
            canOpen: false,
            canPin: false,
          }}
          session={{
            id: scheduleLinkedSessionPreview.sessionId,
            title: scheduleLinkedSessionPreview.title,
          }}
          request={store.workspaceBrowser}
          allowOpen={false}
          onClose={scheduleOnCloseLinkedSessionPreview}
        />
      )}
    </AppErrorBoundary>
  )
}
