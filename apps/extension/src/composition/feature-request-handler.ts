import * as vscode from 'vscode'
import { sameWorkspacePath } from './workspace-state.js'
import { AutomationUseCases } from '@dsh-vscode/application'
import type { EditorBridgeHost } from '../editor/editor-bridge-host.js'
import {
  AppError,
  type CheckpointSummary,
  type EditorContextOwner,
  type SessionDetail,
  type TimedUserQuestionAnswer,
  type TimedUserQuestionAnswerItem,
} from '@dsh-vscode/domain'
import type {
  BackendService,
  ChangeUseCases,
  CheckpointUseCases,
  EditorContextUseCases,
  NavigationUseCases,
  PromptTemplateUseCases,
  TaskUseCases,
} from '@dsh-vscode/application'
import {
  PluginBundleUseCases,
  ScheduleUseCases,
  UserQuestionUseCases,
  ModsBandUseCases,
  InspectorUseCases,
} from '@dsh-vscode/application'
import { redactMultilineText } from '@dsh-vscode/dsh-adapter'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import { handleAccountFeatureRequest } from '../account/account-feature-handler.js'
import type { AccountLifecycleHost } from '../account/account-lifecycle-host.js'
import {
  handlePluginBundleFeatureRequest,
  type PluginInstallRequestCoordinator,
} from '../plugins/plugin-bundle-feature-handler.js'
import { PluginMarketService } from '../plugins/plugin-market-service.js'
import { handleScheduleFeatureRequest } from '../schedules/schedule-feature-handler.js'
import { handleCheckpointFeatureRequest } from '../checkpoints/checkpoint-feature-handler.js'
import { handleTaskFeatureRequest } from '../tasks/task-feature-handler.js'
import { handlePromptTemplateFeatureRequest } from '../prompts/prompt-template-feature-handler.js'
import { handleChangeFeatureRequest } from '../changes/change-feature-handler.js'
import type { ChangeSetTracker } from '../changes/change-set-tracker.js'
import type { PreWriteSnapshotStore } from '../changes/pre-write-snapshot-store.js'
import type { SnapshotDiffContentProvider } from '../changes/vscode-snapshot-diff-provider.js'
import type { TaskCenterRegistry } from '../tasks/task-center-registry.js'
import { workspaceFolderId } from '../editor/workspace-path-guard.js'
import { featureContextItem, featureContextKinds } from './editor-files.js'
import type { SessionScope } from './session-scope.js'
import type { PostFeatureEvent } from './host-event-pipeline.js'
import type { TaskFocusState } from './change-checkpoint-task-assembly.js'
import { inspectorClientUrl } from './inspector-client-url.js'

export interface FeatureRequestHandlerDependencies {
  readonly editorCompanion?: () => Pick<EditorBridgeHost, 'snapshot' | 'configure' | 'action'>
  readonly getAccountLifecycleHost: () => AccountLifecycleHost | undefined
  readonly backendService: BackendService
  readonly pluginInstallRequests: PluginInstallRequestCoordinator
  readonly pluginMarketService?: PluginMarketService
  readonly listCurrentWorkspaces: SessionScope['listCurrentWorkspaces']
  readonly requireCurrentWorkspaceSession: SessionScope['requireCurrentWorkspaceSession']
  readonly featureContextOwner: (workspaceFolderIdValue?: string) => EditorContextOwner
  readonly editorContextUseCases: EditorContextUseCases
  readonly postFeatureEvent: PostFeatureEvent
  readonly postEditorContextAvailabilityEvent: () => Promise<void>
  readonly navigationUseCases: NavigationUseCases
  readonly changeUseCases: ChangeUseCases
  readonly changeTracker: ChangeSetTracker
  readonly preWriteSnapshots?: PreWriteSnapshotStore
  readonly snapshotDiffProvider?: SnapshotDiffContentProvider
  readonly checkpointUseCases: CheckpointUseCases
  readonly featureWorkspaceFolderId: (
    requestedWorkspaceFolderId: string | undefined,
    session: SessionDetail | undefined,
  ) => string
  readonly postCheckpointFeatureEvent: (checkpoint: CheckpointSummary) => Promise<boolean>
  readonly taskUseCases: TaskUseCases
  readonly taskRegistry: TaskCenterRegistry
  readonly taskFocus: TaskFocusState
  readonly promptTemplateUseCases: PromptTemplateUseCases
  readonly currentWorkspaceFolders: () => readonly vscode.WorkspaceFolder[]
}

export interface FeatureRequestHandler {
  readonly handleFeatureRequest: (request: FeatureRequest, signal: AbortSignal) => Promise<unknown>
}

/** Dispatch every staged feature route (account, plugins, schedules, editor
 * context, navigation, checkpoints, tasks, prompt templates, changes). */
export function createFeatureRequestHandler(deps: FeatureRequestHandlerDependencies): FeatureRequestHandler {
  const market = deps.pluginMarketService ?? new PluginMarketService()
  const {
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
  } = deps
  const handleFeatureRequest = async (request: FeatureRequest, signal: AbortSignal): Promise<unknown> => {
    if (
      request.type === 'editor.companion.status' ||
      request.type === 'editor.companion.configure' ||
      request.type === 'editor.companion.action'
    ) {
      signal.throwIfAborted()
      const editor = deps.editorCompanion?.()
      if (editor === undefined)
        throw new AppError({
          code: 'FEATURE_DISABLED',
          message: 'Editor integration is still starting. Try again shortly.',
          retryable: true,
        })
      if (request.type === 'editor.companion.configure')
        return editor.configure({
          ...(request.payload.enabled === undefined ? {} : { enabled: request.payload.enabled }),
          ...(request.payload.autoSetup === undefined ? {} : { autoSetup: request.payload.autoSetup }),
          ...(request.payload.allowEdits === undefined ? {} : { allowEdits: request.payload.allowEdits }),
        })
      if (request.type === 'editor.companion.action') return editor.action(request.payload.action)
      return editor.snapshot()
    }
    if (
      request.type === 'inspector.devtools.status' ||
      request.type === 'inspector.devtools.open' ||
      request.type === 'inspector.devtools.copy'
    ) {
      const backend = backendService.requireBackend()
      if (vscode.env.remoteName !== undefined && vscode.env.uiKind === vscode.UIKind.Web)
        return { kind: 'inspector.devtools', available: false, outcome: 'unavailable' }
      const target =
        backend.inspectorDevtools === undefined
          ? { available: false as const }
          : await new InspectorUseCases(backend.inspectorDevtools).discover(signal)
      if (signal.aborted || backendService.requireBackend() !== backend)
        throw new AppError({
          code: 'REQUEST_CANCELLED',
          message: 'Inspector discovery was cancelled.',
          retryable: false,
        })
      if (!target.available) return { kind: 'inspector.devtools', available: false, outcome: 'unavailable' }
      if (request.type === 'inspector.devtools.status')
        return { kind: 'inspector.devtools', available: true, outcome: 'status' }
      const frontendUrl = await inspectorClientUrl(target.frontendUrl, signal)
      if (signal.aborted || backendService.requireBackend() !== backend)
        throw new AppError({
          code: 'REQUEST_CANCELLED',
          message: 'Inspector forwarding was cancelled.',
          retryable: false,
        })
      if (request.type === 'inspector.devtools.copy') {
        await vscode.env.clipboard.writeText(frontendUrl)
        return { kind: 'inspector.devtools', available: true, outcome: 'copied' }
      }
      if (request.type === 'inspector.devtools.open') {
        const opened = await vscode.env.openExternal(vscode.Uri.parse(frontendUrl))
        if (!opened)
          throw new AppError({
            code: 'PROCESS_FAILED',
            message: 'Chrome DevTools could not be opened. Copy the Inspector link and open it in Chrome.',
            retryable: true,
          })
        return { kind: 'inspector.devtools', available: true, outcome: 'opened' }
      }
      return { kind: 'inspector.devtools', available: true, outcome: 'status' }
    }
    if (request.type === 'mods.band.read' || request.type === 'mods.band.press') {
      const backend = backendService.requireBackend()
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      if (backendService.requireBackend() !== backend || signal.aborted)
        throw new AppError({
          code: 'REQUEST_CANCELLED',
          message: 'The mod drawing request was cancelled.',
          retryable: false,
        })
      if (backend.modsBand === undefined) {
        if (request.type === 'mods.band.read') return { kind: 'mods.band', available: false, snapshot: null }
        throw new AppError({
          code: 'CAPABILITY_UNAVAILABLE',
          message: 'This DSH connection does not expose mod drawings.',
          retryable: false,
        })
      }
      const useCases = new ModsBandUseCases(backend.modsBand)
      const result =
        request.type === 'mods.band.read'
          ? await useCases.read(request.payload.sessionId, request.payload.afterGeneration, signal)
          : {
              available: true,
              snapshot: await useCases.press(
                request.payload.sessionId,
                request.payload.generation,
                request.payload.actionId,
                signal,
              ),
            }
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      if (backendService.requireBackend() !== backend || signal.aborted)
        throw new AppError({
          code: 'REQUEST_CANCELLED',
          message: 'The mod drawing request was cancelled.',
          retryable: false,
        })
      return { kind: 'mods.band', ...result }
    }
    if (
      request.type === 'user-question.wait.attach' ||
      request.type === 'user-question.wait.release' ||
      request.type === 'user-question.answer'
    ) {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      const userQuestions = new UserQuestionUseCases(backendService)
      if (request.type === 'user-question.wait.attach') {
        const remainingMs = await userQuestions.attachWait(
          request.payload.sessionId,
          request.payload.callId,
          signal,
        )
        return { kind: 'question.wait', remainingMs: remainingMs ?? null }
      }
      if (request.type === 'user-question.wait.release') {
        await userQuestions.releaseWait(request.payload.sessionId, request.payload.callId)
        return { kind: 'empty' }
      }
      const answer: TimedUserQuestionAnswer = {
        answers: request.payload.answer.answers.map((item): TimedUserQuestionAnswerItem => {
          const projected = { id: item.id, selected: item.selected }
          return typeof item.custom === 'string' ? { ...projected, custom: item.custom } : projected
        }),
      }
      return {
        kind: 'question.answer',
        accepted: await userQuestions.answer(
          request.payload.sessionId,
          request.payload.callId,
          answer,
          signal,
        ),
      }
    }
    if (
      request.type === 'account.state' ||
      request.type === 'account.signIn' ||
      request.type === 'account.cancelSignIn' ||
      request.type === 'account.signOutImpact' ||
      request.type === 'account.signOut' ||
      request.type === 'account.avatar.read' ||
      request.type === 'account.details.read' ||
      request.type === 'account.bonus.ack' ||
      request.type === 'account.page.open'
    ) {
      return handleAccountFeatureRequest(request, getAccountLifecycleHost(), signal)
    }
    if (request.type === 'plugin.market.icon') {
      return { kind: 'plugin.market.icon', icon: await market.icon(request.payload.iconId, signal) }
    }
    if (request.type === 'plugin.market.search') {
      const result = await market.search(request.payload, signal)
      return { kind: 'plugin.market.results', ...result }
    }
    if (
      request.type === 'plugin.costMeter.read' ||
      request.type === 'plugin.bundles.list' ||
      request.type === 'plugin.registries.list' ||
      request.type === 'plugin.spec.inspect' ||
      request.type === 'plugin.bundle.install' ||
      request.type === 'plugin.bundle.cancelInstall' ||
      request.type === 'plugin.bundle.waitForInstall' ||
      request.type === 'plugin.bundle.setEnabled' ||
      request.type === 'plugin.bundle.remove' ||
      request.type === 'plugin.entry.setEnabled' ||
      request.type === 'plugin.bundle.versions' ||
      request.type === 'plugin.bundle.update'
    ) {
      const backend = backendService.requireBackend()
      const bundles = new PluginBundleUseCases(backend)
      return handlePluginBundleFeatureRequest(request, bundles, signal, undefined, pluginInstallRequests)
    }
    if (request.type === 'automation.execute' || request.type === 'schedule.catalog') {
      const backend = backendService.requireBackend()
      const repo = backend.automations
      if (repo) {
        // Automations are host-wide in DSH: a task may belong to a Session or
        // folder that is not open in this VS Code window. Scope them against
        // every DSH workspace rather than only the folders of this window.
        const workspaces = await backend.workspaces.list(signal)
        const tasks = new AutomationUseCases(repo, workspaces, sameWorkspacePath)
        if (request.type === 'automation.execute')
          return { kind: 'automation.result', result: await tasks.execute(request.payload, signal) }
        const nameCounts = new Map<string, number>()
        for (const { name } of workspaces) nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
        return {
          kind: 'automation.catalog',
          items: await tasks.catalog(signal),
          workspaces: workspaces
            .filter((w) => w.path)
            .map(({ id, name }) => ({
              id,
              name: (nameCounts.get(name) ?? 0) > 1 ? name + ' · ' + id : name,
            })),
        }
      }
      if (request.type === 'automation.execute')
        throw new AppError({
          code: 'CAPABILITY_UNAVAILABLE',
          message: 'Automation unavailable.',
          retryable: false,
        })
    }
    if (
      request.type === 'schedule.catalog' ||
      request.type === 'schedule.list' ||
      request.type === 'schedule.history' ||
      request.type === 'schedule.update' ||
      request.type === 'schedule.delete'
    ) {
      const backend = backendService.requireBackend()
      if (backend.schedules === undefined)
        throw new AppError({
          code: 'CAPABILITY_UNAVAILABLE',
          message: 'The connected DSH version does not expose scheduled tasks.',
          retryable: false,
        })
      const schedules = new ScheduleUseCases(backend.schedules)
      if (request.type === 'schedule.catalog') {
        const [items, workspaces] = await Promise.all([
          schedules.catalog(signal),
          listCurrentWorkspaces(signal),
        ])
        const currentWorkspaceSessionIds = new Set(
          workspaces.flatMap((workspace) => workspace.sessionIds ?? []),
        )
        return {
          kind: 'schedule.catalog',
          items: items.filter((item) => currentWorkspaceSessionIds.has(item.sessionId)),
        }
      }
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal, { allowArchived: true })
      return handleScheduleFeatureRequest(request, schedules, signal)
    }
    if (request.type === 'editor.context.capture') {
      const owner = featureContextOwner(request.payload.workspaceFolderId)
      const item = await editorContextUseCases.capture(
        {
          kind: request.payload.kind === 'open-document' ? 'file' : request.payload.kind,
          ...(request.payload.workspaceFolderId === undefined
            ? {}
            : { workspaceFolderId: request.payload.workspaceFolderId }),
        },
        owner,
        signal,
      )
      void postFeatureEvent('editor.context.changed', { contextRef: item.ref.contextRef, action: 'added' })
      return {
        kind: 'editor.context',
        items: [featureContextItem(item)],
        availableKinds: featureContextKinds(await editorContextUseCases.availability(owner, signal)),
      }
    }
    if (request.type === 'editor.context.list') {
      const owner = featureContextOwner(request.payload.workspaceFolderId)
      const [items, availability] = await Promise.all([
        editorContextUseCases.list(owner, signal),
        editorContextUseCases.availability(owner, signal),
      ])
      return {
        kind: 'editor.context',
        items: items.map(featureContextItem),
        availableKinds: featureContextKinds(availability),
      }
    }
    if (request.type === 'editor.context.preview') {
      const preview = await editorContextUseCases.preview(
        request.payload.contextRef,
        featureContextOwner(request.payload.workspaceFolderId),
        signal,
      )
      return {
        kind: 'editor.preview',
        contextRef: preview.contextRef,
        // The preview renders inside a `<pre>`: its line breaks and indentation
        // are the content, so only credentials are replaced.
        redactedPreviewText: redactMultilineText(preview.text, 32_768),
        language: 'plaintext',
        truncated: preview.truncated,
        expiresAt: preview.expiresAt,
      }
    }
    if (request.type === 'editor.context.release') {
      const owner = featureContextOwner(request.payload.workspaceFolderId)
      await editorContextUseCases.release(request.payload.contextRefs, owner, signal)
      for (const contextRef of request.payload.contextRefs)
        void postFeatureEvent('editor.context.changed', { contextRef, action: 'released' })
      void postEditorContextAvailabilityEvent()
      return { kind: 'empty' }
    }
    if (request.type === 'editor.context.pin') {
      const owner = featureContextOwner(request.payload.workspaceFolderId)
      const kept = await editorContextUseCases.setPinned(
        request.payload.contextRef,
        request.payload.pinned,
        owner,
        signal,
      )
      void postFeatureEvent('editor.context.changed', {
        contextRef: request.payload.contextRef,
        action: kept ? 'updated' : 'released',
      })
      void postEditorContextAvailabilityEvent()
      const items = await editorContextUseCases.list(owner, signal)
      return { kind: 'editor.context', items: items.map(featureContextItem) }
    }
    if (request.type === 'editor.context.pinSelection') {
      const owner = featureContextOwner(request.payload.workspaceFolderId)
      // Pin the live capture in the same request so a debounced automatic
      // capture cannot replace it with an unpinned draft before the click lands.
      const item = await editorContextUseCases.capture(
        {
          kind: 'selection',
          automaticSelection: true,
          ...(request.payload.workspaceFolderId === undefined
            ? {}
            : { workspaceFolderId: request.payload.workspaceFolderId }),
        },
        owner,
        signal,
      )
      const kept = await editorContextUseCases.setPinned(item.ref.contextRef, true, owner, signal)
      void postFeatureEvent('editor.context.changed', {
        contextRef: item.ref.contextRef,
        action: kept ? 'updated' : 'released',
      })
      void postEditorContextAvailabilityEvent()
      const [items, availability] = await Promise.all([
        editorContextUseCases.list(owner, signal),
        editorContextUseCases.availability(owner, signal),
      ])
      return {
        kind: 'editor.context',
        items: items.map(featureContextItem),
        availableKinds: featureContextKinds(availability),
      }
    }
    if (request.type === 'navigation.open') {
      await navigationUseCases.openFile(
        request.payload.workspaceFolderId,
        request.payload.relativePath,
        request.payload.range,
        signal,
        request.payload.reveal === 'preserve-focus',
      )
      return { kind: 'operation', operationId: request.requestId, state: 'completed' }
    }
    if (
      request.type === 'checkpoint.create' ||
      request.type === 'checkpoint.list' ||
      request.type === 'checkpoint.preview' ||
      request.type === 'checkpoint.delete' ||
      request.type === 'checkpoint.restore'
    )
      return handleCheckpointFeatureRequest(request, signal, {
        changeUseCases,
        checkpointUseCases,
        requireCurrentWorkspaceSession,
        featureWorkspaceFolderId,
        postCheckpointFeatureEvent,
      })
    if (
      request.type === 'tasks.list' ||
      request.type === 'tasks.open' ||
      request.type === 'tasks.stop' ||
      request.type === 'tasks.answer'
    )
      return handleTaskFeatureRequest(request, signal, {
        taskUseCases,
        requireCurrentWorkspaceSession,
        featureWorkspaceFolderId,
        isOpenWorkspaceFolderId: (id) =>
          currentWorkspaceFolders().some((folder) => workspaceFolderId(folder) === id),
        hasWorkspaceFolders: () => currentWorkspaceFolders().length > 0,
        getTaskSessionId: () => taskFocus.getSessionId(),
        setTaskSessionId: (id) => {
          taskFocus.setSessionId(id)
          taskRegistry.setCurrentSession(id)
        },
        setTaskListScope: (scope) => {
          taskFocus.setScope(scope)
        },
      })
    if (
      request.type === 'prompt.template.list' ||
      request.type === 'prompt.template.read' ||
      request.type === 'prompt.template.insert' ||
      request.type === 'prompt.template.create' ||
      request.type === 'prompt.template.update' ||
      request.type === 'prompt.template.delete'
    )
      return handlePromptTemplateFeatureRequest(request, signal, {
        promptTemplateUseCases,
        requireCurrentWorkspaceSession,
        featureWorkspaceFolderId,
      })
    if (
      request.type === 'changes.list' ||
      request.type === 'changes.detail' ||
      request.type === 'changes.markReviewed' ||
      request.type === 'changes.acceptAll' ||
      request.type === 'changes.reject' ||
      request.type === 'changes.openDiff' ||
      request.type === 'changes.openTurnDiff'
    )
      return handleChangeFeatureRequest(request, signal, {
        changeUseCases,
        changeTracker,
        ...(preWriteSnapshots === undefined ? {} : { preWriteSnapshots }),
        ...(snapshotDiffProvider === undefined ? {} : { snapshotDiffProvider }),
        navigationUseCases,
        requireBackend: () => backendService.requireBackend(),
        requireCurrentWorkspaceSession,
        featureWorkspaceFolderId,
        isOpenWorkspaceFolderId: (id) =>
          currentWorkspaceFolders().some((folder) => workspaceFolderId(folder) === id),
      })
    throw new AppError({
      code: 'FEATURE_DISABLED',
      message: `The staged feature route ${request.type} is not enabled yet.`,
      retryable: false,
    })
  }
  return { handleFeatureRequest }
}
