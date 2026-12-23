import { editWorkspaceDirectories } from './workspace-directories.js'
import { organizeSession } from './session-organizer.js'
import { registerFolder } from './session-targets.js'
import * as vscode from 'vscode'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { AppError } from '@dsh-vscode/domain'
import { isInjectedUserMessage } from '@dsh-vscode/timeline'
import type { WebviewRequest } from '@dsh-vscode/webview-protocol'
import { isWindowsFilePath } from '../backend/runtime-paths.js'
import type { RequestGatewayDependencies } from './request-gateway-dependencies.js'
import { hasLocalWorkspaceAuthority } from '../view/session-workspace-scope.js'
import {
  SESSION_FILTER_KEY,
  SESSION_FILTER_NAMESPACE,
  parseSessionFilters,
  visibleBrowserSession,
} from './session-visibility.js'
import { sameWorkspacePath } from './workspace-state.js'

export const WORKSPACE_HANDOFF = 'dsh.workspace.browserHandoff'
export const WORKSPACE_BROWSER_STARTED_AT = Date.now()
type BrowserRequest = Extract<WebviewRequest, { type: 'workspace.browser' }>['payload']

/** Fast in-memory check so normal startups skip an extra `workspace.browser('resume')` IPC hop. */
export function hasPendingWorkspaceHandoff(
  deps: Pick<RequestGatewayDependencies, 'context' | 'currentWorkspaceFolders'>,
): boolean {
  const pending = deps.context.globalState.get<{ time?: number; path?: string; sessionId?: string }>(
    WORKSPACE_HANDOFF,
  )
  return (
    pending !== undefined &&
    typeof pending.time === 'number' &&
    Number.isFinite(pending.time) &&
    pending.time <= WORKSPACE_BROWSER_STARTED_AT &&
    Date.now() - pending.time <= 300_000 &&
    typeof pending.path === 'string' &&
    typeof pending.sessionId === 'string' &&
    deps.currentWorkspaceFolders().some((folder) => sameWorkspacePath(folder.uri.fsPath, pending.path!))
  )
}
type MenuRequest = Extract<
  WebviewRequest,
  { type: 'workspace.rename' | 'workspace.archiveAllSessions' | 'workspace.remove' | 'workspace.reveal' }
>

// These actions manage registered DSH workspaces, including groups outside this
// window. They grant no session access and never take a path from the Webview.
export async function workspaceMenuAction(
  deps: RequestGatewayDependencies,
  request: MenuRequest,
  signal: AbortSignal,
): Promise<void> {
  if (!vscode.workspace.isTrusted) throw denied()
  const backend = deps.backendService.requireBackend()
  const { workspaceUseCases } = deps
  const workspace = (await workspaceUseCases.list(signal)).find(
    (item) => item.id === request.payload.workspaceId,
  )
  signal.throwIfAborted()
  if (!workspace || !vscode.workspace.isTrusted || deps.backendService.requireBackend() !== backend)
    throw denied()
  switch (request.type) {
    case 'workspace.reveal': {
      const folder = workspace.path
      if (
        !folder ||
        !(process.platform === 'win32' ? isWindowsFilePath(folder) : path.isAbsolute(folder)) ||
        folder.length > 32767 ||
        folder.includes('\0') ||
        !hasLocalWorkspaceAuthority(backend.connection)
      )
        throw denied()
      await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(folder))
      return
    }
    case 'workspace.rename':
      await workspaceUseCases.rename(workspace.id, request.payload.name, signal)
      break
    case 'workspace.archiveAllSessions':
      await workspaceUseCases.archiveAllSessions(workspace.id, signal)
      break
    case 'workspace.remove':
      await workspaceUseCases.remove(workspace.id, signal)
      if (workspace.path && deps.parentWorkspaces?.pinned([workspace]).length)
        deps.retireParentWorkspaceTranscripts?.(workspace.path)
      break
  }
  deps.invalidateCurrentWorkspaceSessionDetails?.()
}

export async function workspaceBrowser(
  deps: RequestGatewayDependencies,
  request: BrowserRequest,
  signal: AbortSignal,
): Promise<unknown> {
  if (
    [
      'sessionActions',
      'pinSession',
      'unpinSession',
      'favoriteSession',
      'unfavoriteSession',
      'relocateSession',
    ].includes(request.action)
  )
    return organizeSession(deps, request, signal)
  if (request.action === 'choose') {
    await vscode.commands.executeCommand('workbench.action.files.openFolder')
    return {}
  }
  if (request.action === 'register') {
    if (!vscode.workspace.isTrusted || !request.folderId) throw denied()
    const workspace = await registerFolder(deps, request.folderId, signal)
    deps.invalidateCurrentWorkspaceSessionDetails?.()
    await deps.postEvent('workspace.changed', {})
    return { workspaceId: workspace.id }
  }
  if (request.action === 'resume') {
    const handoff = deps.context.globalState.get<{ time?: number; path?: string }>(WORKSPACE_HANDOFF)
    if (
      !handoff ||
      typeof handoff.time !== 'number' ||
      handoff.time > WORKSPACE_BROWSER_STARTED_AT ||
      Date.now() - handoff.time > 300_000 ||
      typeof handoff.path !== 'string'
    )
      return {}
  }
  const backend = deps.backendService.requireBackend()
  const local = hasLocalWorkspaceAuthority(backend.connection)
  // The Plugin settings row owns this list; an empty value hides nothing. Only the
  // actions that filter read it, so the rest stay a single hop.
  const sessionFilters = (): readonly string[] =>
    parseSessionFilters(
      vscode.workspace.getConfiguration(SESSION_FILTER_NAMESPACE).get<string>(SESSION_FILTER_KEY),
    )
  if (request.action === 'pathHint' && (!local || !vscode.workspace.isTrusted || !request.workspaceId))
    return {}
  const directory = await deps.readCurrentWorkspaceDirectory?.(signal)
  const workspaces = directory?.registry.items ?? (await deps.workspaceUseCases.list(signal))
  if (request.action === 'pathHint') {
    signal.throwIfAborted()
    if (!vscode.workspace.isTrusted || deps.backendService.requireBackend() !== backend) return {}
    const workspacePath = workspaces.find(({ id }) => id === request.workspaceId)?.path
    return workspacePath !== undefined &&
      (process.platform === 'win32' ? isWindowsFilePath(workspacePath) : path.isAbsolute(workspacePath)) &&
      workspacePath.length <= 32_767 &&
      !workspacePath.includes('\0')
      ? { absolutePath: workspacePath }
      : {}
  }
  const current = directory?.workspaces ?? (await deps.listCurrentWorkspaces(signal))
  const listWorkspaceSessions = (workspaceId: string): ReturnType<typeof backend.sessions.list> =>
    directory === undefined
      ? backend.sessions.list({ workspaceId }, signal)
      : backend.sessions.list({ workspaceId }, signal, { workspaceSnapshot: directory.registry })
  if (request.action === 'locateLinkedSession') {
    if (!request.sessionId) throw denied()
    const archived =
      directory?.registry.archivedSessionIds ??
      new Set(await backend.workspaces.listArchivedSessionIds(signal))
    signal.throwIfAborted()
    if (archived.has(request.sessionId)) return { status: 'archived' }
    for (const candidate of workspaces) {
      const page = await listWorkspaceSessions(candidate.id)
      signal.throwIfAborted()
      const found = page.items.find(
        (item) => item.id === request.sessionId && visibleBrowserSession(item, sessionFilters()),
      )
      if (found !== undefined)
        return {
          status: 'available',
          title: found.title,
          workspaceId: candidate.id,
          workspaceName: candidate.name,
        }
    }
    return { status: 'missing' }
  }
  if (request.action === 'pin' || request.action === 'unpin') {
    const workspace = workspaces.find((item) => item.id === request.workspaceId)
    if (workspace === undefined || deps.parentWorkspaces === undefined || !vscode.workspace.isTrusted)
      throw denied()
    const changed = await deps.parentWorkspaces.setPinned(
      workspace,
      request.action === 'pin',
      signal,
      () => deps.backendService.requireBackend() === backend,
    )
    if (changed) {
      deps.invalidateCurrentWorkspaceSessionDetails?.()
      if (
        request.action === 'unpin' &&
        workspace.path !== undefined &&
        directory?.pinnedWorkspaces?.some(({ id }) => id === workspace.id)
      )
        deps.retireParentWorkspaceTranscripts?.(workspace.path)
      await deps.postEvent('workspace.changed', {})
    }
    return { changed }
  }
  if (request.action === 'resume') {
    const pending = deps.context.globalState.get<{ path: string; sessionId: string; time: number }>(
      WORKSPACE_HANDOFF,
    )
    if (
      !pending ||
      typeof pending.path !== 'string' ||
      typeof pending.sessionId !== 'string' ||
      !Number.isFinite(pending.time) ||
      pending.time > WORKSPACE_BROWSER_STARTED_AT ||
      Date.now() - pending.time > 300_000 ||
      !deps.currentWorkspaceFolders().some((folder) => sameWorkspacePath(folder.uri.fsPath, pending.path))
    )
      return {}
    const workspace = current.find(
      (item) =>
        item.path !== undefined &&
        sameWorkspacePath(item.path, pending.path) &&
        (!item.membershipById || item.sessionIds?.includes(pending.sessionId)),
    )
    if (!workspace) return {}
    const page = await listWorkspaceSessions(workspace.id)
    if (
      !page.items.some(
        (item) => item.id === pending.sessionId && visibleBrowserSession(item, sessionFilters()),
      )
    )
      return {}
    await deps.context.globalState.update(WORKSPACE_HANDOFF, undefined)
    return { sessionId: pending.sessionId }
  }
  if (request.action === 'list') {
    const relations = deps.parentWorkspaces?.relations(workspaces)
    return {
      items: workspaces.map((item) => {
        const child = relations?.children.get(item.id)
        const other = relations?.others.get(item.id)
        const pinnable = relations?.parents.get(item.id) ?? child ?? other
        const folderName = pinnable === undefined ? '' : path.basename(pinnable)
        return {
          id: item.id,
          name: item.name,

          current: current.some((entry) => entry.id === item.id),
          canOpen: local && item.path !== undefined,
          ...(local &&
          vscode.workspace.isTrusted &&
          item.membershipById &&
          backend.connection.capabilities.compatibilityMode === 'exact' &&
          backend.workspaces.updateEnvironment
            ? { canEditEnvironment: true }
            : {}),
          ...(other === undefined ? {} : { isOtherFolder: true }),
          ...(child === undefined ? {} : { isChildFolder: true }),
          ...(pinnable === undefined ? {} : { canPin: true, ...(folderName === '' ? {} : { folderName }) }),
        }
      }),
    }
  }
  const workspace = workspaces.find((item) => item.id === request.workspaceId)
  if (!workspace) throw denied()
  if (request.action === 'editEnvironment') {
    const assertCurrent = (): void => {
      signal.throwIfAborted()
      if (
        !local ||
        !vscode.workspace.isTrusted ||
        backend.connection.capabilities.compatibilityMode !== 'exact' ||
        deps.backendService.requireBackend() !== backend ||
        !backend.workspaces.updateEnvironment
      )
        throw denied()
    }
    assertCurrent()
    const changed = await editWorkspaceDirectories(
      backend.workspaces,
      workspace.id,
      workspace.name,
      signal,
      assertCurrent,
    )
    if (changed) {
      deps.invalidateCurrentWorkspaceSessionDetails?.()
      await deps.postEvent('workspace.changed', {})
    }
    return { changed }
  }
  if (request.action === 'open' && request.sessionId === undefined) {
    if (!local || !vscode.workspace.isTrusted || workspace.path === undefined) throw denied()
    // The path comes only from the authoritative registry, never browser input.
    if (!(await stat(workspace.path)).isDirectory()) throw denied()
    signal.throwIfAborted()
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(workspace.path), {
      forceNewWindow: true,
    })
    return {}
  }
  const page = await listWorkspaceSessions(workspace.id)
  const archived =
    directory?.registry.archivedSessionIds ?? new Set(await backend.workspaces.listArchivedSessionIds(signal))
  if (request.action === 'sessions')
    return {
      items: page.items

        .filter((item) => visibleBrowserSession(item, sessionFilters()))
        .map((item) => ({
          id: item.id,
          title: item.title,
          status: item.status,
          updatedAt: item.updatedAt,
          archived: archived.has(item.id),
        })),
    }
  const session = page.items.find(
    (item) => item.id === request.sessionId && visibleBrowserSession(item, sessionFilters()),
  )
  if (!session) throw denied()
  if (request.action === 'open') {
    if (!local || !vscode.workspace.isTrusted || workspace.path === undefined) throw denied()
    // The path comes only from the authoritative registry, never browser input.
    if (!(await stat(workspace.path)).isDirectory()) throw denied()
    if (
      !(workspace.membershipById && workspace.sessionIds?.includes(session.id)) &&
      session.cwd &&
      !sameWorkspacePath(session.cwd, workspace.path)
    )
      throw denied()
    signal.throwIfAborted()
    await deps.context.globalState.update(WORKSPACE_HANDOFF, {
      path: workspace.path,
      sessionId: session.id,
      time: Date.now(),
    })
    try {
      await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(workspace.path), {
        forceNewWindow: true,
      })
    } catch (error) {
      await deps.context.globalState.update(WORKSPACE_HANDOFF, undefined)
      throw error
    }
    return {}
  }
  const history = await backend.sessions.history(session.id, request.beforeSequence, signal, {
    pageSize: 30,
    pagePurpose: 'transcript',
  })
  type PreviewMessage =
    | { id: string; role: 'user' | 'assistant'; text: string }
    | { id: string; role: 'automation-trigger'; text: string; time?: number }
  const messages = new Map<string, PreviewMessage>()
  for (const { event } of history.events) {
    if (event.type === 'message.user') {
      // Automation notifications are structured schedule triggers, not authored prompts.
      // Keep their identity and trigger time so the preview can render a trigger card.
      const automated = event.source?.trim().toLowerCase() === 'schedule'
      // Match the normal chat's visibility rule before constructing its DTO.
      // Host-authored context can look like prose; its body is not evidence.
      if (event.contextInjectionLabels !== undefined || (!automated && isInjectedUserMessage(event))) continue
      if (automated) {
        const time = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : undefined
        messages.set(event.messageId, {
          id: event.messageId,
          role: 'automation-trigger',
          text: event.markdown,
          ...(time === undefined ? {} : { time }),
        })
      } else messages.set(event.messageId, { id: event.messageId, role: 'user', text: event.markdown })
    } else if (event.type === 'message.delta') {
      const previous = messages.get(event.messageId)
      messages.set(event.messageId, {
        id: event.messageId,
        role: 'assistant',
        text: (previous?.text ?? '') + event.delta,
      })
    } else if (event.type === 'message.completed' && event.markdown !== undefined)
      messages.set(event.messageId, { id: event.messageId, role: 'assistant', text: event.markdown })
  }
  return {
    title: session.title,
    items: [...messages.values()],
    hasMore: history.hasMore,
    beforeSequence: history.beforeSequence,
  }
}
function denied(): AppError {
  return new AppError({
    code: 'PERMISSION_DENIED',
    message: 'This project or session is unavailable in the current connection.',
    retryable: false,
  })
}
