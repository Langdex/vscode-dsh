import type { SessionArtifacts } from '../navigation/session-artifacts.js'
import type * as vscode from 'vscode'
import type { SessionSummary } from '@dsh-vscode/domain'
import type {
  AdvancedAgentUseCases,
  BackendService,
  DshConnectionCoordinator,
  EditorContextUseCases,
  ExportUseCases,
  InteractionUseCases,
  ModelSettingsUseCases,
  ProviderSettingsUseCases,
  RuntimeUseCases,
  SessionUseCases,
  SettingsUseCases,
  WorkspaceUseCases,
} from '@dsh-vscode/application'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import type { DshRuntimeLocator } from '../backend/runtime-locator.js'
import type { VsCodeConfigurationSource } from '../config/configuration-source.js'
import type { RedactedDiagnostics } from '../backend/diagnostics.js'
import type { EditorContextProvider } from '../editor/editor-context-provider.js'
import type { AttachmentStore } from '../attachments/attachment-store.js'
import type { WebviewSurfaceRegistry } from '../view/webview-surface-registry.js'
import type { SessionScope } from './session-scope.js'
import type { ParentWorkspaces } from './parent-workspaces.js'
import type { FeatureContext } from './feature-context.js'
import type { PostHostMessage, PostHostMessageTo, PostSurfaceEvent } from './host-event-pipeline.js'
import type { TranscriptWindowRegistry } from '../view/transcript-window-registry.js'

export interface RequestGatewayDependencies {
  readonly artifacts?: SessionArtifacts
  readonly startChatBackgroundWork?: () => void
  readonly prepareEditorSession?: (sessionId: string, signal: AbortSignal) => Promise<void>
  readonly captureTurnBaseline?: (sessionId: string, session: Pick<SessionSummary, 'cwd'>) => Promise<void>
  readonly transcript: TranscriptWindowRegistry
  readonly resyncView?: () => Promise<void>
  readonly post: PostHostMessage
  readonly postTo: PostHostMessageTo
  readonly postEvent: (name: string, payload: unknown) => Promise<boolean>
  readonly postEventTo: PostSurfaceEvent
  /** Every live chat Webview: the sidebar view and zero or more editor panels. */
  readonly surfaces: WebviewSurfaceRegistry
  readonly handleFeatureRequest: (request: FeatureRequest, signal: AbortSignal) => Promise<unknown>
  readonly diagnostics: RedactedDiagnostics
  readonly context: vscode.ExtensionContext
  readonly currentWorkspaceFolders: () => readonly vscode.WorkspaceFolder[]
  readonly currentWorkspaceFolder: () => vscode.WorkspaceFolder | undefined
  readonly connect: (signal?: AbortSignal) => Promise<unknown>
  readonly reconnect: (signal?: AbortSignal) => Promise<unknown>
  readonly restartStatus?: (signal?: AbortSignal) => Promise<unknown>
  readonly restartExecute?: (force: boolean, signal?: AbortSignal) => Promise<unknown>
  readonly configureConnection: (
    mode: 'auto' | 'custom' | 'desktop' | 'local',
    endpoint: string | undefined,
    signal?: AbortSignal,
  ) => Promise<unknown>
  readonly runtimeUseCases: RuntimeUseCases
  readonly runtimeLocator: DshRuntimeLocator
  readonly coordinator: DshConnectionCoordinator
  readonly extensionVersion: string
  readonly configuration: VsCodeConfigurationSource
  readonly backendService: BackendService
  readonly readCurrentWorkspaceDirectory?: SessionScope['readCurrentWorkspaceDirectory']
  readonly parentWorkspaces?: ParentWorkspaces
  readonly invalidateCurrentWorkspaceSessionDetails?: SessionScope['invalidateCurrentWorkspaceSessionDetails']
  readonly retireParentWorkspaceTranscripts?: (path: string) => void
  readonly listCurrentWorkspaces: SessionScope['listCurrentWorkspaces']
  readonly listCurrentArchivedSessionIds: SessionScope['listCurrentArchivedSessionIds']
  readonly ensureCurrentWorkspace: SessionScope['ensureCurrentWorkspace']
  readonly requireCurrentWorkspaceSession: SessionScope['requireCurrentWorkspaceSession']
  readonly requireCurrentWorkspaceId: SessionScope['requireCurrentWorkspaceId']
  readonly requireOwnedQueuedInput: SessionScope['requireOwnedQueuedInput']
  readonly requireOwnedGoal: SessionScope['requireOwnedGoal']
  readonly requireOwnedPermission: SessionScope['requireOwnedPermission']
  readonly requireOwnedQuestion: SessionScope['requireOwnedQuestion']
  readonly workspaceUseCases: WorkspaceUseCases
  readonly sessionUseCases: SessionUseCases
  readonly modelUseCases: ModelSettingsUseCases
  readonly interactionUseCases: InteractionUseCases
  readonly settingsUseCases: SettingsUseCases
  readonly providerSettingsUseCases: ProviderSettingsUseCases
  readonly advancedUseCases: AdvancedAgentUseCases
  readonly exportUseCases: ExportUseCases
  readonly attachmentTokens: AttachmentStore
  readonly editorContextUseCases: EditorContextUseCases
  readonly contextOwnerForSession: FeatureContext['contextOwnerForSession']
  readonly currentFeatureSessionBinding: (sessionId: string) => {
    readonly sessionId: string
    readonly backendInstanceId: string
    readonly connectionGeneration: number
  }
  readonly workspaceFolderIdForSession: (session: Pick<SessionSummary, 'cwd'>) => string | undefined
  readonly startJobFollow: (
    sessionId: string,
    jobId: string,
    followId: string,
    requestedFrom: number | undefined,
    signal: AbortSignal,
  ) => Promise<{ readonly started: boolean }>
  readonly stopJobFollow: (sessionId: string, jobId: string, followId: string) => boolean
  readonly stopAllJobFollows: (this: void) => void
  readonly editorContextProvider: EditorContextProvider
}
