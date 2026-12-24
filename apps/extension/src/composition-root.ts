import { homedir } from 'node:os'
import { join } from 'node:path'
import { PluginMarketService } from './plugins/plugin-market-service.js'
import { managedDirectory } from './composition/session-targets.js'
import * as vscode from 'vscode'
import { DesktopPairing } from './backend/desktop-pairing.js'
import { canRecoverDesktop, desktopRecoveryState } from './backend/desktop-recovery.js'
import {
  DesktopAutoDiscovery,
  allowsAutomaticDesktop,
  AUTOMATIC_DESKTOP_ORIGIN,
} from './backend/desktop-auto-discovery.js'
import { connectDesktop } from './vscode/connect-desktop.js'
import { DshRestartService } from './backend/dsh-restart.js'
import { runRestartDshCommand } from './vscode/restart-dsh-command.js'
import type { DshRuntimeUpdateProgress, EditorContextOwner, SessionSummary } from '@dsh-vscode/domain'
import {
  featureHostEnvelopeSchema,
  featureHostMessageSchema,
  hostEnvelopeSchema,
  hostMessageSchema,
  type FeatureHostMessage,
  type HostMessage,
} from '@dsh-vscode/webview-protocol'

export {
  JobFollowRegistry,
  relayJobFollowFrames,
  resolveJobFollowOffset,
} from './backend/job-follow-registry.js'
export { createManagedEndpointLoginHandler } from './composition/connection-assembly.js'
import { PluginInstallRequestCoordinator } from './plugins/plugin-bundle-feature-handler.js'
import { diagnosticLevel, RedactedDiagnostics } from './backend/diagnostics.js'
import { VsCodeConfigurationSource } from './config/configuration-source.js'
import { EXTENSION_DISPLAY_NAME } from './constants.js'
import { workspaceFolderId } from './editor/workspace-path-guard.js'
import { DSH_CHAT_VIEW_OWNER_ID } from './editor/editor-context-provider.js'
import { sessionWorkspaceFolderId, hasLocalWorkspaceAuthority } from './view/session-workspace-scope.js'
import { readExtensionVersion, endpointFromServerUrl } from './composition/runtime.js'
import { AppError, type BackendEndpoint, type ConnectedBackend } from '@dsh-vscode/domain'
import { sameWorkspacePath } from './composition/workspace-state.js'
import { createSessionScope } from './composition/session-scope.js'
import { createParentWorkspaces, sessionDirectoryRelation } from './composition/parent-workspaces.js'
import { createUseCasesAssembly } from './composition/use-cases-assembly.js'
import { createConnectionLifecycle, createRuntimeAssembly } from './composition/connection-assembly.js'
import { createHostEventPipeline, type PostHostMessageTo } from './composition/host-event-pipeline.js'
import { createChangeCheckpointTaskAssembly } from './composition/change-checkpoint-task-assembly.js'
import { createJobFollowHost } from './composition/job-follow-host.js'
import { createBackendAttach } from './composition/backend-attach.js'
import { createFeatureContext } from './composition/feature-context.js'
import { createFeatureRequestHandler } from './composition/feature-request-handler.js'
import { SessionArtifacts } from './navigation/session-artifacts.js'
import { createRequestGateway } from './composition/request-handler.js'
import { WebviewSurfaceRegistry } from './view/webview-surface-registry.js'
import { createCommandsAssembly } from './composition/commands-assembly.js'
import { TranscriptWindowService } from './view/transcript-window.js'
import { TranscriptWindowRegistry } from './view/transcript-window-registry.js'
import { publicValue } from './composition/public-projection.js'
import type { SessionNavigation } from './composition/session-navigation.js'

export interface CompositionRoot extends vscode.Disposable {
  start(): Promise<void>
}

/**
 * Orchestration shell: builds the shared base services and closures, then
 * assembles the subsystems from `composition/` in dependency order. Every
 * moved body lives in a dedicated assembly module; the start/dispose sequence
 * in `commands-assembly.ts` preserves the original teardown order exactly.
 */
export function createCompositionRoot(context: vscode.ExtensionContext): CompositionRoot {
  const pluginInstallRequests = new PluginInstallRequestCoordinator()
  const configuration = new VsCodeConfigurationSource(vscode.workspace, vscode.env?.remoteName)
  const extensionVersion = readExtensionVersion(context)
  const channel = vscode.window.createOutputChannel(EXTENSION_DISPLAY_NAME, { log: true })
  const diagnostics = new RedactedDiagnostics(channel, () =>
    diagnosticLevel(vscode.workspace.getConfiguration('dsh.developer').get<string>('logLevel')),
  )
  const currentWorkspaceFolders = (): readonly vscode.WorkspaceFolder[] => {
    const folders = vscode.workspace.workspaceFolders
    if (folders !== undefined && folders.length > 0) return folders
    const activeEditor = vscode.window.activeTextEditor
    const activeFolder =
      activeEditor === undefined ? undefined : vscode.workspace.getWorkspaceFolder(activeEditor.document.uri)
    return activeFolder === undefined ? [] : [activeFolder]
  }
  const currentWorkspaceFolder = (): vscode.WorkspaceFolder | undefined => {
    const activeEditor = vscode.window.activeTextEditor
    const activeFolder =
      activeEditor === undefined ? undefined : vscode.workspace.getWorkspaceFolder(activeEditor.document.uri)
    return activeFolder ?? currentWorkspaceFolders()[0]
  }
  // Every live chat Webview. Surfaces are registered below, so `post` and
  // `postTo` read them through this binding; no message can be posted before
  // composition has finished.
  const surfaces = new WebviewSurfaceRegistry()
  const nativeNavigation: { current?: SessionNavigation } = {}
  const hostEnvelope = (message: HostMessage | FeatureHostMessage): object | undefined => {
    const legacy = hostMessageSchema.safeParse(message)
    if (legacy.success) return hostEnvelopeSchema.parse({ protocolVersion: 1, message: legacy.data })
    const feature = featureHostMessageSchema.safeParse(message)
    if (feature.success) return featureHostEnvelopeSchema.parse({ protocolVersion: 1, message: feature.data })
    diagnostics.log('warn', 'host-message-rejected', {
      code: 'PROTOCOL_ERROR',
      requestType: message.type,
      method: message.type === 'event' ? message.name : undefined,
      detail: legacy.error.issues
        .slice(0, 3)
        .map((issue) => ({
          code: issue.code,
          path: issue.path.map((key) => (typeof key === 'number' ? '*' : key)).join('.'),
        }))
        .map((issue) => `${issue.code}:${issue.path}`)
        .join('; '),
    })
    return undefined
  }
  const post = (message: HostMessage | FeatureHostMessage): Thenable<boolean> => {
    const envelope = hostEnvelope(message)
    return envelope === undefined ? Promise.resolve(false) : surfaces.post(envelope)
  }
  const postTo: PostHostMessageTo = (surfaceId, message, onFailure) => {
    const envelope = hostEnvelope(message)
    if (envelope === undefined) {
      onFailure?.('host-envelope-rejected', surfaces.get(surfaceId)?.kind)
      return Promise.resolve(false)
    }
    return surfaces.postTo(surfaceId, envelope, onFailure)
  }
  const currentWorkspaceFolderId = (): string | undefined => {
    const folder = currentWorkspaceFolder()
    return folder === undefined ? undefined : workspaceFolderId(folder)
  }
  const workspaceFolderIdForSession = (session: Pick<SessionSummary, 'cwd'>): string | undefined => {
    const state = coordinator.getState()
    return hasLocalWorkspaceAuthority(state.kind === 'connected' ? state.backend : undefined) &&
      sessionDirectoryRelation(session.cwd, currentWorkspaceFolders()) === undefined
      ? sessionWorkspaceFolderId({
          folders: currentWorkspaceFolders().map((folder) => ({
            id: workspaceFolderId(folder),
            path: folder.uri.fsPath,
          })),
          session,
          samePath: sameWorkspacePath,
        })
      : undefined
  }
  // The runtime update progress publisher is late-bound: the updater exists
  // before the event pipeline that owns the real implementation.
  const runtimeUpdateProgress = {
    current: (_progress: DshRuntimeUpdateProgress): void => undefined,
  }

  const {
    runtimeLocator,
    coordinator,
    backendService,
    supervisor,
    runtimeInstaller,
    runtimeUseCases,
    endpointLaunchUrls,
    externalConnection,
  } = createRuntimeAssembly({
    context,
    configuration,
    diagnostics,
    currentWorkspaceFolder,
    onRuntimeUpdateProgress: (progress) => runtimeUpdateProgress.current(progress),
  })
  const {
    workspaceUseCases,
    sessionUseCases,
    modelUseCases,
    interactionUseCases,
    settingsUseCases,
    providerSettingsUseCases,
    advancedUseCases,
    exportUseCases,
    attachmentTokens,
    editorContextProvider,
    editorContextUseCases,
    navigationUseCases,
  } = createUseCasesAssembly({ backendService, context })
  const currentConnectedBackend = (): ConnectedBackend | undefined => {
    const state = coordinator.getState()
    return state.kind === 'connected' ? state.backend : undefined
  }
  const artifacts = new SessionArtifacts(() => {
    const backend = currentConnectedBackend()
    return hasLocalWorkspaceAuthority(backend) ? backend : undefined
  })
  const parentWorkspaces = createParentWorkspaces(
    context.workspaceState,
    currentWorkspaceFolders,
    currentConnectedBackend,
  )
  const {
    readCurrentWorkspaceDirectory,
    listCurrentWorkspaces,
    listCurrentArchivedSessionIds,
    ensureCurrentWorkspace,
    invalidateCurrentWorkspaceSessionDetails,
    requireCurrentWorkspaceSession,
    requireCurrentWorkspaceId,
    requireOwnedQueuedInput,
    requireOwnedGoal,
    requireOwnedPermission,
    requireOwnedQuestion,
  } = createSessionScope({
    managedDirectory: managedDirectory(context),
    backendService,
    workspaceUseCases,
    currentWorkspaceFolders,
    currentWorkspaceFolder,
    parentWorkspaces,
  })
  const featureOwner = (): EditorContextOwner => ({
    ownerId: DSH_CHAT_VIEW_OWNER_ID,
    ownerViewId: DSH_CHAT_VIEW_OWNER_ID,
    contextStoreGeneration: 1,
  })
  const transcript = new TranscriptWindowRegistry(
    (surfaceId, isCurrent) =>
      new TranscriptWindowService({
        read: (sessionId, before, signal, child, purpose) =>
          child
            ? advancedUseCases.listSubagentHistory(
                sessionId,
                {
                  ...(before === undefined ? {} : { beforeSequence: before }),
                  pageSize: purpose === undefined ? 50 : 200,
                },
                signal,
              )
            : backendService.requireBackend().sessions.history(sessionId, before, signal, {
                pageSize: purpose === undefined ? 50 : 200,
                pagePurpose: purpose === 'index' ? 'navigation-index' : 'transcript',
              }),
        publicValue: (value, cwd) =>
          publicValue(
            value,
            [...currentWorkspaceFolders().map((folder) => folder.uri.fsPath)],
            hasLocalWorkspaceAuthority(currentConnectedBackend()) ? cwd : undefined,
            artifacts,
          ),
        post: (window) => postEventTo(surfaceId, 'session.transcript', window, isCurrent),
        postPatch: (patch) => postEventTo(surfaceId, 'session.transcript.patch', patch, isCurrent),
        observeTiming: (phase, durationMs, count) =>
          diagnostics.log('info', 'session-recovery', { phase, durationMs, count }),
        invalidate: (sessionId) => {
          void postEventTo(surfaceId, 'session.transcript.invalidated', { sessionId }, isCurrent)
        },
      }),
    (surfaceId) => {
      const surface = surfaces.get(surfaceId)
      return surface?.isReady === true && surface.visible
    },
  )
  let desktopRecoveryDepth = 0
  let recoverDesktop: () => boolean = () => false
  const {
    postFeatureEvent,
    publishAccountSnapshot,
    publishAccountSessionExpired,
    publishAccountError,
    postEditorContextAvailabilityEvent,
    postEvent,
    postEventTo,
    postBackendEvent,
    publishState: publishRawState,
    nextFeatureLocalSequence,
    dispose: disposeHostEventPipeline,
  } = createHostEventPipeline({
    transcript,
    post,
    postTo,
    surfaces,
    onEvent: (name, payload) => nativeNavigation.current?.acceptEvent(name, payload),
    backendService,
    diagnostics,
    editorContextUseCases,
    featureOwner,
    currentWorkspaceFolders,
    runtimeUpdateProgress,
  })
  const publishState: typeof publishRawState = (state, source) => {
    publishRawState(desktopRecoveryState(state, desktopRecoveryDepth > 0), source)
  }
  const {
    changeTracker,
    changeUseCases,
    preWriteSnapshots,
    snapshotDiffProvider,
    checkpointUseCases,
    promptTemplateUseCases,
    taskRegistry,
    taskUseCases,
    taskFocus,
    postCheckpointFeatureEvent,
  } = createChangeCheckpointTaskAssembly({
    artifacts,
    context,
    diagnostics,
    post,
    backendService,
    nextFeatureLocalSequence,
    workspaceFolderIdForSession,
    currentWorkspaceFolders,
    currentWorkspaceFolderId,
  })
  const { startJobFollow, stopJobFollow, stopAllJobFollows } = createJobFollowHost({
    advancedUseCases,
    backendService,
    diagnostics,
    requireCurrentWorkspaceSession,
  })
  const { attach, disposeAccountLifecycleHost, getAccountLifecycleHost, detachSessionAdapters } =
    createBackendAttach({
      backendService,
      sessionUseCases,
      extensionVersion,
      diagnostics,
      stopAllJobFollows,
      invalidateCurrentWorkspaceSessionDetails,
      changeTracker,
      taskRegistry,
      editorContextProvider,
      currentWorkspaceFolderId,
      taskFocus,
      postFeatureEvent,
      postBackendEvent,
      publishAccountSnapshot,
      publishAccountSessionExpired,
      publishAccountError,
      recoverDesktop: () => recoverDesktop(),
      publishRecoveredState: (backend) => {
        const state = coordinator.getState()
        if (state.kind === 'connected' && state.backend === backend.connection)
          publishState(state, 'backend-recovery')
      },
    })
  const desktopPairing = new DesktopPairing(context.secrets, process.platform, diagnostics)
  const desktopAutoDiscovery = new DesktopAutoDiscovery()
  const localAutomaticDiscovery = process.platform === 'win32' && vscode.env.remoteName === undefined
  const {
    connect,
    reconnect,
    reconnectOnTransportChange,
    configureConnection,
    resetConnection,
    disconnectForRestart,
    pauseAutomaticConnection,
    isAutomaticConnectionPaused,
  } = createConnectionLifecycle({
    diagnostics,
    desktopPairing,
    ...(localAutomaticDiscovery
      ? {
          discoverAutomaticDesktop: (signal?: AbortSignal, expectedKey?: string) =>
            desktopAutoDiscovery.discover(signal, expectedKey),
        }
      : {}),
    onDesktopRecoveryState: (active) => {
      desktopRecoveryDepth += active ? 1 : -1
      if (active)
        diagnostics.connectionProgress({
          phase: 'connect',
          status: 'started',
          mode: configuration.read().connection.mode,
        })
    },
    onDesktopRecoveryFailure: (code) =>
      diagnostics.connectionProgress({ phase: 'connect', status: 'failed', code }),
    context,
    configuration,
    coordinator,
    currentWorkspaceFolders,
    endpointLaunchUrls,
    externalConnection,
    attach,
    publishState,
    disposeAccountLifecycleHost,
    detachSessionAdapters,
  })
  let restartActive = false
  const pairingLifetime = new AbortController()
  let lossRecoveryPending = false
  recoverDesktop = () => {
    if (restartActive) return true
    if (lossRecoveryPending) return true
    if (
      !localAutomaticDiscovery ||
      !vscode.workspace.isTrusted ||
      isAutomaticConnectionPaused() ||
      pairingLifetime.signal.aborted ||
      !canRecoverDesktop(configuration.read().connection)
    )
      return false
    lossRecoveryPending = true
    desktopRecoveryDepth++
    publishState({ kind: 'discovering', attempt: 1, phase: 'discovery' }, 'desktop-recovery')
    void reconnect(pairingLifetime.signal, 'connection-lost')
      .catch(() => undefined)
      .finally(() => {
        lossRecoveryPending = false
        desktopRecoveryDepth--
        if (!pairingLifetime.signal.aborted) publishState(coordinator.getState(), 'desktop-recovery')
      })
    return true
  }
  let wasConnected = false
  const stopWatchingConnection = coordinator.subscribe((state) => {
    if (state.kind === 'connected') wasConnected = true
  })
  let checkingPair = false
  let lastAutomaticAvailable: boolean | undefined
  let lastPairAvailable = true
  let pairingTimer: NodeJS.Timeout | undefined
  const checkDesktopPairing = (): void => {
    if (
      restartActive ||
      checkingPair ||
      desktopRecoveryDepth > 0 ||
      isAutomaticConnectionPaused() ||
      !vscode.workspace.isTrusted ||
      pairingLifetime.signal.aborted
    )
      return
    const settings = configuration.read().connection
    const origin = settings.serverUrl
    const state = coordinator.getState()
    if (
      !['idle', 'failed', 'connected', 'runtime-missing', 'port-conflict'].includes(state.kind) ||
      (state.kind === 'idle' && wasConnected)
    )
      return
    const automaticOrigin = context.globalState.get<string>(AUTOMATIC_DESKTOP_ORIGIN)
    const automatic =
      localAutomaticDiscovery &&
      (allowsAutomaticDesktop(settings, automaticOrigin) ||
        (state.kind === 'failed' && canRecoverDesktop(settings)))
    const paired =
      settings.mode === 'custom' &&
      !!origin &&
      (context.workspaceState.get<string>('dsh.desktop.lastEndpoint') === origin ||
        automaticOrigin === origin)
    if (!automatic && !paired) return
    checkingPair = true
    void (async () => {
      if (automatic && (!origin || !(await desktopPairing.has(origin)))) {
        const available = await desktopAutoDiscovery.available(pairingLifetime.signal)
        const newlyAvailable =
          available &&
          (lastAutomaticAvailable === false ||
            (lastAutomaticAvailable === undefined && state.kind === 'failed'))
        lastAutomaticAvailable = available
        if (state.kind !== 'connected' && newlyAvailable)
          if (!isAutomaticConnectionPaused()) await reconnect(pairingLifetime.signal, 'desktop-available')
        return
      }
      if (!origin) return
      if (!(await desktopPairing.has(origin))) return
      let changed: boolean
      try {
        changed = await desktopPairing.changed(origin, pairingLifetime.signal, () => {
          const currentState = coordinator.getState()
          return currentState.kind === 'connected' ? currentState.backend.endpoint.baseUrl : undefined
        })
      } catch {
        lastPairAvailable = false
        return
      }
      const current = configuration.read().connection
      if (
        isAutomaticConnectionPaused() ||
        pairingLifetime.signal.aborted ||
        current.mode !== 'custom' ||
        current.serverUrl !== origin
      )
        return
      const currentState = coordinator.getState()
      const returned = !lastPairAvailable
      lastPairAvailable = true
      if (changed || (returned && currentState.kind === 'failed'))
        await reconnect(
          pairingLifetime.signal,
          changed ? 'desktop-pairing-changed' : 'desktop-pairing-restored',
        )
    })()
      .catch(() => undefined)
      .finally(() => {
        checkingPair = false
      })
  }
  context.subscriptions.push({
    dispose: () => {
      pairingLifetime.abort()
      if (pairingTimer !== undefined) clearInterval(pairingTimer)
      stopWatchingConnection()
    },
  })
  const {
    featureContextOwner,
    currentFeatureSessionBinding,
    contextOwnerForSession,
    featureWorkspaceFolderId,
  } = createFeatureContext({
    backendService,
    featureOwner,
    currentWorkspaceFolders,
    workspaceFolderIdForSession,
    currentWorkspaceFolderId,
  })
  const { handleFeatureRequest } = createFeatureRequestHandler({
    pluginMarketService: new PluginMarketService({
      onAttempt: (attempt) =>
        diagnostics.log(attempt.status === 'success' ? 'info' : 'warn', 'plugin-market-catalog', {
          ...attempt,
        }),
      cacheDirectory: context.globalStorageUri.fsPath,
      desktopCatalogDirectory: join(
        process.env.DSH_HOME || join(homedir(), '.dsh'),
        'dsh-market',
        'catalog-served',
        'v1',
      ),
    }),
    editorCompanion: () => commands.editorCompanion,
    getAccountLifecycleHost,
    backendService,
    pluginInstallRequests,
    listCurrentWorkspaces,
    requireCurrentWorkspaceSession,
    featureContextOwner,
    editorContextUseCases,
    postFeatureEvent,
    postEditorContextAvailabilityEvent,
    navigationUseCases,
    changeUseCases,
    changeTracker,
    preWriteSnapshots,
    snapshotDiffProvider,
    checkpointUseCases,
    featureWorkspaceFolderId,
    postCheckpointFeatureEvent,
    taskUseCases,
    taskRegistry,
    taskFocus,
    promptTemplateUseCases,
    currentWorkspaceFolders,
  })
  const startChatBackgroundWork = (): void => {
    if (pairingTimer !== undefined || pairingLifetime.signal.aborted) return
    pairingTimer = setInterval(checkDesktopPairing, 3000)
    pairingTimer.unref()
  }
  const dshRestart = new DshRestartService({
    getConnectionState: () => coordinator.getState(),
    getBackend: () => {
      try {
        return backendService.requireBackend()
      } catch {
        return undefined
      }
    },
    hasActiveLocalPluginInstall: () => pluginInstallRequests.hasActiveInstalls(),
    listActiveTasks: (signal) => taskRegistry.list({ includeCompleted: false }, signal),
    desktopTransport: externalConnection,
    invalidateRuntime: () => runtimeLocator.invalidate(),
    disconnectBeforeRestart: () => disconnectForRestart(),
    reconnectAfterManagedRestart: (signal) => reconnect(signal, 'managed-restart'),
    reconnectAfterDesktopRestart: (signal) => reconnect(signal, 'desktop-restart'),
    onRestartActiveChange: (active) => {
      restartActive = active
      if (active) {
        publishState({ kind: 'discovering', attempt: 1, phase: 'discovery' }, 'desktop-recovery')
      } else {
        publishState(coordinator.getState(), 'desktop-recovery')
      }
    },
  })
  const gateway = createRequestGateway({
    artifacts,
    startChatBackgroundWork,
    prepareEditorSession: (sessionId, signal) => commands.editorCompanion.prepareSession(sessionId, signal),
    captureTurnBaseline: async (sessionId, session) => {
      const workspaceId = workspaceFolderIdForSession(session)
      if (workspaceId === undefined) return
      const unsettled = changeTracker.unsettledPaths(sessionId, workspaceId)
      await preWriteSnapshots.captureTurnBaseline(sessionId, workspaceId, unsettled)
    },
    transcript,
    resyncView: async () => {
      const backend = backendService.requireBackend()
      for (const event of backendService.replayEvents()) await postBackendEvent(backend, event)
    },
    post,
    postTo,
    postEvent,
    postEventTo,
    surfaces,
    handleFeatureRequest,
    diagnostics,
    context,
    currentWorkspaceFolders,
    currentWorkspaceFolder,
    connect,
    reconnect: (signal) => reconnect(signal, 'webview'),
    restartStatus: (signal) => dshRestart.status(signal),
    restartExecute: (force, signal) => dshRestart.execute({ force }, signal),
    configureConnection,
    runtimeUseCases,
    runtimeLocator,
    coordinator,
    extensionVersion,
    configuration,
    backendService,
    readCurrentWorkspaceDirectory,
    parentWorkspaces,
    invalidateCurrentWorkspaceSessionDetails,
    retireParentWorkspaceTranscripts: (directory) =>
      transcript.retireDirectory((cwd) => sameWorkspacePath(cwd, directory)),
    listCurrentWorkspaces,
    listCurrentArchivedSessionIds,
    ensureCurrentWorkspace,
    requireCurrentWorkspaceSession,
    requireCurrentWorkspaceId,
    requireOwnedQueuedInput,
    requireOwnedGoal,
    requireOwnedPermission,
    requireOwnedQuestion,
    workspaceUseCases,
    sessionUseCases,
    modelUseCases,
    interactionUseCases,
    settingsUseCases,
    providerSettingsUseCases,
    advancedUseCases,
    exportUseCases,
    attachmentTokens,
    editorContextUseCases,
    contextOwnerForSession,
    currentFeatureSessionBinding,
    workspaceFolderIdForSession,
    startJobFollow,
    stopJobFollow,
    stopAllJobFollows,
    editorContextProvider,
  })
  const { router, provider, editorSurfaces, moveChatToSidebar, openDroppedSession, sessionNavigation } =
    gateway
  nativeNavigation.current = sessionNavigation
  const commands = createCommandsAssembly({
    context,
    configuration,
    diagnostics,
    coordinator,
    router,
    provider,
    editorSurfaces,
    moveChatToSidebar,
    openDroppedSession,
    sessionNavigation,
    surfaces,
    runtimeLocator,
    runtimeInstaller,
    endpointLaunchUrls,
    reconnect,
    reconnectOnTransportChange,
    publishState,
    postEvent,
    postFeatureEvent,
    postEditorContextAvailabilityEvent,
    editorContextUseCases,
    featureContextOwner,
    editorContextProvider,
    invalidateCurrentWorkspaceSessionDetails,
    disposeAccountLifecycleHost,
    stopAllJobFollows,
    changeTracker,
    snapshotDiffProvider,
    onBeforeCompanionEdit: ({ sessionId, folderPath, relativePath, before, after }) => {
      const folder = currentWorkspaceFolders().find((candidate) =>
        sameWorkspacePath(candidate.uri.fsPath, folderPath),
      )
      if (folder === undefined) return
      preWriteSnapshots.recordCompanionBeforeEdit({
        sessionId,
        workspaceFolderId: workspaceFolderId(folder),
        relativePath,
        before,
        after,
      })
    },
    taskRegistry,
    backendService,
    supervisor,
    attachmentTokens,
    channel,
    restartDsh: () => runRestartDshCommand(dshRestart, () => reconnect()),
    connectDesktop: () =>
      connectDesktop({
        window: vscode.window,
        connect: (endpoint, token) =>
          configureConnection('custom', endpoint.baseUrl, undefined, {
            launchToken: token,
            runtimeVersion: '',
          }),
      }),
    authorizeExternalConnection: async () => {
      const endpoint = selectedCustomEndpoint(configuration)
      await externalConnection.authorize(endpoint)
      await reconnect(undefined, 'external-authorization')
    },
    clearExternalCredentials: async () => {
      pauseAutomaticConnection()
      const endpoint = endpointFromServerUrl(configuration.read().connection.serverUrl)
      await context.globalState.update(AUTOMATIC_DESKTOP_ORIGIN, undefined)
      await context.workspaceState.update('dsh.desktop.lastEndpoint', undefined)
      await desktopPairing.clear()
      if (endpoint !== undefined) await externalConnection.clear(endpoint)
      void vscode.window.showInformationMessage('DSH：已清除连接凭据与配对，连接地址设置仍保留。')
    },
    resetConnection: async () => {
      await resetConnection()
      void vscode.window.showInformationMessage(
        'DSH：已重置连接，清除配对、凭据和旧地址。请重新打开 VS Code 测试首次自动连接，或手动点击连接。',
      )
    },
    disposeEndpointAccess: () => externalConnection.dispose(),
  })

  const root: CompositionRoot = {
    start: commands.start,
    dispose: () => {
      transcript.dispose()
      disposeHostEventPipeline()
      return commands.dispose()
    },
  }
  return root
}

function selectedCustomEndpoint(configuration: VsCodeConfigurationSource): BackendEndpoint {
  const connection = configuration.read().connection
  const endpoint = connection.mode === 'custom' ? endpointFromServerUrl(connection.serverUrl) : undefined
  if (endpoint === undefined)
    throw new AppError({
      code: 'INVALID_CONFIGURATION',
      message: 'Select a custom DSH endpoint before configuring connection credentials.',
      retryable: false,
    })
  return endpoint
}
