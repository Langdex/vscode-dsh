import { hasLocalWorkspaceAuthority } from '../view/session-workspace-scope.js'
import { realpath, stat } from 'node:fs/promises'
import * as vscode from 'vscode'
import path from 'node:path'
import {
  AppError,
  type DshBackend,
  type SessionDetail,
  type WorkspaceDirectorySnapshot,
  type WorkspaceSummary,
} from '@dsh-vscode/domain'
import type { BackendService, WorkspaceUseCases } from '@dsh-vscode/application'
import { matchedWorkspaceFolders } from '../backend/register-workspace-folders.js'
import { ownsCurrentWorkspaceSession } from '../view/session-ownership.js'
import { sameWorkspacePath } from './workspace-state.js'
import { sessionBelongsToWorkspaces } from './workspace-guards.js'
import { sessionOpenFailure } from './session-payload.js'
import { parentUnavailable, type ParentWorkspaces } from './parent-workspaces.js'

/**
 * Workspace scope and session ownership for every Webview route. The guards are
 * one entry so a route cannot reach a backend resource the current VS Code
 * workspace does not own, and so the validated session detail is shared by the
 * advisory reads an open fans out into.
 */
export interface SessionScopeDependencies {
  readonly backendService: BackendService
  readonly workspaceUseCases: WorkspaceUseCases
  readonly currentWorkspaceFolders: () => readonly vscode.WorkspaceFolder[]
  readonly currentWorkspaceFolder: () => vscode.WorkspaceFolder | undefined
  readonly managedDirectory?: string
  readonly parentWorkspaces?: ParentWorkspaces
}

interface SharedLoad<T> {
  readonly promise: Promise<T>
  readonly controller: AbortController
  callers: number
  settled: boolean
}

export interface CurrentWorkspaceDirectory {
  readonly workspaces: readonly WorkspaceSummary[]
  readonly pinnedWorkspaces?: readonly WorkspaceSummary[]
  readonly registry: WorkspaceDirectorySnapshot
}

export function belongsToPinnedWorkspace(
  session: Pick<SessionDetail, 'id' | 'workspaceId' | 'cwd'>,
  workspace: WorkspaceSummary,
): boolean {
  return (
    (workspace.sessionIds?.includes(session.id) ?? session.workspaceId === workspace.id) &&
    ((workspace.membershipById && workspace.sessionIds?.includes(session.id) === true) ||
      (session.cwd !== undefined &&
        workspace.path !== undefined &&
        sameWorkspacePath(session.cwd, workspace.path)))
  )
}

/** Fork ownership must never open history: opening an old Session may migrate it. */
export async function requireCatalogOwnedSession(
  backend: DshBackend,
  sessionId: string,
  workspaces: readonly WorkspaceSummary[],
  folders: readonly vscode.WorkspaceFolder[],
  signal: AbortSignal,
): Promise<void> {
  const archived = await backend.workspaces.listArchivedSessionIds(signal)
  if (archived.includes(sessionId))
    throw new AppError({
      code: 'PERMISSION_DENIED',
      message: 'The requested session is archived.',
      retryable: false,
    })
  const catalog = await backend.sessions.list(undefined, signal)
  const visited = new Set<string>()
  let candidate: string | undefined = sessionId
  while (candidate !== undefined && !visited.has(candidate)) {
    visited.add(candidate)
    const summary = catalog.items.find((item) => item.id === candidate)
    if (summary !== undefined && sessionBelongsToWorkspaces(summary, workspaces, folders)) return
    candidate = backend.subagents.parentOf?.(candidate)
  }
  throw new AppError({
    code: 'PERMISSION_DENIED',
    message: 'The requested session is not part of the current VS Code workspace.',
    retryable: false,
  })
}

export interface SessionScope {
  readCurrentWorkspaceDirectory(this: void, signal: AbortSignal): Promise<CurrentWorkspaceDirectory>
  listCurrentWorkspaces(this: void, signal?: AbortSignal): Promise<readonly WorkspaceSummary[]>
  listCurrentArchivedSessionIds(
    this: void,
    workspaces: readonly WorkspaceSummary[],
    signal?: AbortSignal,
  ): Promise<readonly string[]>
  ensureCurrentWorkspace(
    this: void,
    requestedWorkspaceId: string | undefined,
    signal?: AbortSignal,
  ): Promise<WorkspaceSummary>
  invalidateCurrentWorkspaceSessionDetails(this: void): void
  requireCurrentWorkspaceSession(
    this: void,
    sessionId: string,
    signal: AbortSignal,
    options?: {
      readonly controlOnly?: boolean
      readonly fresh?: boolean
      readonly allowArchived?: boolean
      readonly rebaseline?: boolean
    },
  ): Promise<SessionDetail>
  requireCurrentWorkspaceId(this: void, workspaceId: string, signal: AbortSignal): Promise<void>
  requireOwnedQueuedInput(
    this: void,
    inputId: string,
    signal: AbortSignal,
    controlOnly?: boolean,
  ): Promise<void>
  requireOwnedGoal(this: void, goalId: string, signal: AbortSignal): Promise<void>
  requireOwnedPermission(
    this: void,
    requestId: string,
    signal: AbortSignal,
    controlOnly?: boolean,
  ): Promise<void>
  requireOwnedQuestion(this: void, questionId: string, signal: AbortSignal): Promise<void>
}

export function createSessionScope(deps: SessionScopeDependencies): SessionScope {
  const { backendService, workspaceUseCases } = deps
  const currentWorkspaceFolders = deps.currentWorkspaceFolders
  const scopeWorkspaces = (
    workspaces: readonly WorkspaceSummary[],
    folders: readonly vscode.WorkspaceFolder[],
  ): readonly WorkspaceSummary[] =>
    matchedWorkspaceFolders(
      folders.map((folder) => folder.uri.fsPath),
      workspaces,
      sameWorkspacePath,
    )
  const listCurrentWorkspaces = async (signal?: AbortSignal): Promise<readonly WorkspaceSummary[]> => {
    const folders = currentWorkspaceFolders()
    const workspaces = await workspaceUseCases.list(signal)
    return scopeWorkspaces(workspaces, folders)
  }
  let pendingDirectory:
    | {
        readonly backend: DshBackend
        readonly scope: string
        readonly load: SharedLoad<CurrentWorkspaceDirectory>
      }
    | undefined
  const readCurrentWorkspaceDirectory = async (signal: AbortSignal): Promise<CurrentWorkspaceDirectory> => {
    signal.throwIfAborted()
    const backend = backendService.requireBackend()
    const folders = currentWorkspaceFolders()

    const trusted = vscode.workspace.isTrusted
    const scope = JSON.stringify([trusted, folders.map((folder) => folder.uri.fsPath)])
    if (
      pendingDirectory?.backend === backend &&
      pendingDirectory.scope === scope &&
      !pendingDirectory.load.controller.signal.aborted
    ) {
      return joinLoad(pendingDirectory.load, signal, 'workspace directory')
    }

    const controller = new AbortController()
    const verifyConnection = (): void => {
      controller.signal.throwIfAborted()
      if (backendService.requireBackend() !== backend)
        throw new AppError({
          code: 'BACKEND_UNREACHABLE',
          message: 'The DSH connection changed while reading the workspace directory.',
          retryable: true,
        })
    }
    const read = async (): Promise<CurrentWorkspaceDirectory> => {
      const repository = backend.workspaces
      let registry: WorkspaceDirectorySnapshot
      if (repository.listWithArchiveState === undefined) {
        const [items, archivedIds] = await Promise.all([
          repository.list(controller.signal),
          repository.listArchivedSessionIds(controller.signal),
        ])
        registry = { items, archivedSessionIds: new Set(archivedIds) }
      } else {
        registry = await repository.listWithArchiveState(controller.signal)
      }
      verifyConnection()
      const workspaces = scopeWorkspaces(registry.items, folders)
      return {
        workspaces,
        ...(deps.parentWorkspaces === undefined
          ? {}
          : { pinnedWorkspaces: deps.parentWorkspaces.pinned(registry.items) }),
        registry,
      }
    }
    const load: SharedLoad<CurrentWorkspaceDirectory> = {
      promise: read(),
      controller,
      callers: 0,
      settled: false,
    }
    pendingDirectory = { backend, scope, load }
    const finish = (): void => {
      load.settled = true
      if (pendingDirectory?.load === load) pendingDirectory = undefined
    }
    void load.promise.then(finish, finish)
    return joinLoad(load, signal, 'workspace directory')
  }
  // Opening one session fans out into several advisory reads (queue, goals,
  // jobs, feedback, subagents, commands, and model settings). They all need
  // the same workspace ownership check, but each request used to repeat the
  // full workspace/archive/session-history chain. Keep one validated detail
  // per current backend generation and share in-flight reads across those
  // requests. `session.open` can opt into a fresh read below.
  // Retain only the identity of explicitly opened pins for stop, deny and
  // queue removal. No history, prompt or approval route consumes this grant.
  const openedPins = new WeakMap<DshBackend, Set<string>>()
  const openedUngrouped = new WeakMap<DshBackend, Map<string, string>>()
  const currentWorkspaceSessionDetails = new Map<
    string,
    { readonly generation: number; readonly detail: SessionDetail }
  >()
  const currentWorkspaceSessionLoads = new Map<string, SharedLoad<SessionDetail>>()
  let currentWorkspaceSessionGeneration = 0
  const invalidateCurrentWorkspaceSessionDetails = (): void => {
    currentWorkspaceSessionGeneration += 1
    currentWorkspaceSessionDetails.clear()
    currentWorkspaceSessionLoads.clear()
    pendingDirectory = undefined
  }
  const listCurrentArchivedSessionIds = async (
    _workspaces: readonly WorkspaceSummary[],
    signal?: AbortSignal,
  ): Promise<readonly string[]> => {
    const backend = backendService.requireBackend()
    // rc.6 defines this as a registry-global snapshot. Returning it directly
    // avoids a second session.list race while a workspace attach/archive is
    // being committed; the session list itself is still scoped below.
    return backend.workspaces.listArchivedSessionIds(signal)
  }
  const ensureCurrentWorkspace = async (
    requestedWorkspaceId: string | undefined,
    signal?: AbortSignal,
  ): Promise<WorkspaceSummary> => {
    const directory = await readCurrentWorkspaceDirectory(signal ?? new AbortController().signal)
    const requested =
      requestedWorkspaceId === undefined
        ? currentWorkspaceFolders().length === 1
          ? directory.workspaces[0]
          : undefined
        : [...directory.workspaces, ...(directory.pinnedWorkspaces ?? [])].find(
            (w) => w.id === requestedWorkspaceId,
          )
    if (!requested || !vscode.workspace.isTrusted) throw parentUnavailable()
    return requested
  }
  /**
   * A catalog-resolved child session has no workspace membership of its own —
   * `session/list` drops a child without a cwd — so its ownership comes from
   * the durable parent the subagent catalog published. Without this walk every
   * child-scoped route the Webview legitimately opened from that catalog
   * (subagent history/send/interrupt, goal/job/queue/feedback) would be
   * refused as a foreign session.
   */
  const sessionOwnership = async (
    backend: DshBackend,
    sessionId: string,
    detail: SessionDetail,
    workspaces: readonly WorkspaceSummary[],
    pinnedWorkspaces: readonly WorkspaceSummary[],
    signal: AbortSignal,
  ): Promise<{ parent?: WorkspaceSummary } | undefined> => {
    const scope: { parent?: WorkspaceSummary } = {}
    try {
      const owned = await ownsCurrentWorkspaceSession({
        sessionId,
        detail,
        belongs: (session) => {
          if (sessionBelongsToWorkspaces(session, workspaces, currentWorkspaceFolders())) return true
          const parent = pinnedWorkspaces.find((workspace) => belongsToPinnedWorkspace(session, workspace))
          if (parent === undefined) return false
          scope.parent = parent
          return true
        },
        parentOf: (childSessionId) => backend.subagents.parentOf?.(childSessionId),
        readSession: (parentId) => backend.sessions.get(parentId, signal),
      })
      return owned ? scope : undefined
    } catch (error) {
      throw sessionOpenFailure('parent session ownership check', error)
    }
  }
  /**
   * `allowArchived` serves only the two recovery routes that must reach a
   * session the active surface refuses — restoring one, or deleting one for
   * good. Such a read stays out of the active-session cache so a recovered row
   * can never be handed to an ordinary route from there.
   */
  const requireCurrentWorkspaceSession = async (
    sessionId: string,
    signal: AbortSignal,
    options: {
      readonly controlOnly?: boolean
      readonly fresh?: boolean
      readonly allowArchived?: boolean
      readonly rebaseline?: boolean
    } = {},
  ): Promise<SessionDetail> => {
    signal.throwIfAborted()
    if (options.controlOnly) {
      const backend = backendService.requireBackend()
      if (openedPins.get(backend)?.has(sessionId)) {
        const detail = await backend.sessions.get(sessionId, signal)
        if (backendService.requireBackend() !== backend || detail.id !== sessionId) throw parentUnavailable()
        return detail
      }
    }
    if (options.fresh !== true && options.allowArchived !== true) {
      const cached = currentWorkspaceSessionDetails.get(sessionId)
      if (cached?.generation === currentWorkspaceSessionGeneration) return cached.detail
    }
    const pending = currentWorkspaceSessionLoads.get(sessionId)
    // An explicit session.open owns a fresh stream baseline. Do not let an
    // older advisory ownership read bypass that re-baselining hook. Recovery
    // reads (allowArchived) share neither direction of the dedup: adopting an
    // ordinary load would fail a restore or delete with the archived refusal,
    // and letting an ordinary route adopt a recovery load would hand it an
    // archived session the route's own contract must refuse.
    if (
      pending !== undefined &&
      !pending.controller.signal.aborted &&
      options.fresh !== true &&
      options.allowArchived !== true
    )
      return joinLoad(pending, signal, 'session ownership')

    const generation = currentWorkspaceSessionGeneration
    const backend = backendService.requireBackend()
    const controller = new AbortController()
    const loadSignal = controller.signal
    const load = (async (): Promise<SessionDetail> => {
      let workspaces: readonly WorkspaceSummary[]
      let directory: CurrentWorkspaceDirectory | undefined
      try {
        if (deps.parentWorkspaces !== undefined || backend.workspaces.listWithArchiveState !== undefined)
          directory = await readCurrentWorkspaceDirectory(loadSignal)
        workspaces = directory?.workspaces ?? (await listCurrentWorkspaces(loadSignal))
      } catch (error) {
        throw sessionOpenFailure('workspace discovery', error)
      }

      let archivedSessionIds: ReadonlySet<string>
      try {
        archivedSessionIds =
          directory?.registry.archivedSessionIds ??
          new Set(await backend.workspaces.listArchivedSessionIds(loadSignal))
      } catch (error) {
        throw sessionOpenFailure('archive state lookup', error)
      }
      if (archivedSessionIds.has(sessionId) && options.allowArchived !== true)
        throw sessionOpenFailure(
          'archive state lookup',
          new AppError({
            code: 'PERMISSION_DENIED',
            message: 'The requested session is archived.',
            retryable: false,
          }),
        )

      let detail: SessionDetail
      try {
        const sessions = backend.sessions
        detail =
          options.fresh === true && options.rebaseline !== false && sessions.open !== undefined
            ? await sessions.open(sessionId, loadSignal)
            : await sessions.get(sessionId, loadSignal)
      } catch (error) {
        throw sessionOpenFailure('session summary and history read', error)
      }
      const pinnedWorkspaces = directory?.pinnedWorkspaces ?? []
      if (directory) {
        const member = directory.registry.items.find((w) => w.sessionIds?.includes(sessionId))
        if (member || directory.registry.items.every((w) => w.sessionIds !== undefined))
          detail = { ...detail, workspaceId: member?.id ?? '' }
      }
      let ownership = await sessionOwnership(
        backend,
        sessionId,
        detail,
        workspaces,
        pinnedWorkspaces,
        loadSignal,
      )
      if (
        ownership === undefined &&
        detail.cwd === undefined &&
        directory !== undefined &&
        (pinnedWorkspaces.length > 0 || !detail.workspaceId)
      ) {
        // A new Session can have no directory event in its history yet. The
        // DSH catalog supplies the directory from the durable Session header.
        try {
          const page = await backend.sessions.list(undefined, loadSignal, {
            workspaceSnapshot: directory.registry,
            includeSession: (session) => session.id === sessionId,
          })
          const summary = page.items.find((session) => session.id === sessionId)
          if (summary?.cwd !== undefined && path.isAbsolute(summary.cwd)) {
            detail = { ...detail, cwd: summary.cwd, workspaceId: summary.workspaceId }
            ownership = await sessionOwnership(
              backend,
              sessionId,
              detail,
              workspaces,
              pinnedWorkspaces,
              loadSignal,
            )
            const parent = pinnedWorkspaces.find((workspace) => belongsToPinnedWorkspace(summary, workspace))
            if (parent !== undefined) {
              detail = { ...detail, cwd: summary.cwd, workspaceId: summary.workspaceId || parent.id }
              ownership = { parent }
            }
          }
        } catch (error) {
          throw sessionOpenFailure('session directory lookup', error)
        }
      }
      if (
        !ownership &&
        directory &&
        !detail.workspaceId &&
        detail.origin !== 'subagent' &&
        detail.cwd &&
        path.isAbsolute(detail.cwd) &&
        vscode.workspace.isTrusted &&
        hasLocalWorkspaceAuthority(backend.connection)
      ) {
        const cwd = await realpath(detail.cwd)
        // Explicit opens establish session scope only. Never grant a folder to
        // editor tools, or let a background request silently follow a cwd change.
        const opened = openedUngrouped.get(backend) ?? new Map<string, string>()
        const managed =
          deps.managedDirectory !== undefined && path.relative(deps.managedDirectory, cwd) === ''
        if (
          detail.id === sessionId &&
          (managed || options.fresh || options.allowArchived || opened.get(sessionId) === cwd) &&
          (await stat(cwd)).isDirectory() &&
          (await realpath(detail.cwd)) === cwd &&
          backendService.requireBackend() === backend &&
          vscode.workspace.isTrusted
        ) {
          loadSignal.throwIfAborted()
          opened.set(sessionId, cwd)
          openedUngrouped.set(backend, opened)
          return detail
        }
      }
      if (ownership === undefined)
        throw sessionOpenFailure(
          'current workspace ownership check',
          new AppError({
            code: 'PERMISSION_DENIED',
            message: 'The requested session is not part of the current VS Code workspace.',
            retryable: false,
          }),
        )
      loadSignal.throwIfAborted()
      if (
        ownership.parent !== undefined &&
        (backendService.requireBackend() !== backend ||
          deps.parentWorkspaces?.pinned([ownership.parent]).length !== 1)
      )
        throw parentUnavailable()
      if (ownership.parent && options.fresh) {
        const pins = openedPins.get(backend) ?? new Set<string>()
        pins.add(sessionId)
        openedPins.set(backend, pins)
      }
      if (
        ownership.parent === undefined &&
        generation === currentWorkspaceSessionGeneration &&
        options.allowArchived !== true
      ) {
        // Ownership/advisory reads need metadata, never a retained transcript body.
        const { history: _history, ...metadata } = detail
        void _history
        currentWorkspaceSessionDetails.delete(sessionId)
        if (JSON.stringify(metadata).length <= 256 * 1024)
          currentWorkspaceSessionDetails.set(sessionId, { generation, detail: metadata })
        while (currentWorkspaceSessionDetails.size > 16)
          currentWorkspaceSessionDetails.delete(currentWorkspaceSessionDetails.keys().next().value!)
      }
      return detail
    })()
    // Recovery reads stay out of the shared in-flight map, mirroring the cache
    // policy documented above: an ordinary route must never adopt one, and two
    // overlapping recovery reads are rare, idempotent, and cheaper to reason
    // about than a variant-aware dedup key.
    const shared: SharedLoad<SessionDetail> = { promise: load, controller, callers: 0, settled: false }
    if (options.allowArchived !== true) currentWorkspaceSessionLoads.set(sessionId, shared)
    const finish = (): void => {
      shared.settled = true
      if (currentWorkspaceSessionLoads.get(sessionId) === shared)
        currentWorkspaceSessionLoads.delete(sessionId)
    }
    void load.then(finish, finish)
    return joinLoad(shared, signal, 'session ownership')
  }
  const requireCurrentWorkspaceId = async (workspaceId: string, signal: AbortSignal): Promise<void> => {
    const workspaces = await listCurrentWorkspaces(signal)
    if (workspaces.some((workspace) => workspace.id === workspaceId)) return
    throw new AppError({
      code: 'PERMISSION_DENIED',
      message: 'The requested workspace is not part of the current VS Code workspace.',
      retryable: false,
    })
  }
  const requireOwnedQueuedInput = async (
    inputId: string,
    signal: AbortSignal,
    controlOnly = false,
  ): Promise<void> => {
    const owner = backendService.requireBackend().sessions.sessionForQueuedInput?.(inputId)
    if (owner === undefined) {
      throw new AppError({
        code: 'PERMISSION_DENIED',
        message: 'The queued DSH input is not owned by the current workspace.',
        retryable: false,
      })
    }
    await requireCurrentWorkspaceSession(owner, signal, { controlOnly })
  }
  const requireOwnedGoal = async (goalId: string, signal: AbortSignal): Promise<void> => {
    const owner = backendService.requireBackend().goals.sessionForGoal?.(goalId)
    if (owner === undefined) {
      throw new AppError({
        code: 'PERMISSION_DENIED',
        message: 'The requested goal is not owned by the current workspace.',
        retryable: false,
      })
    }
    await requireCurrentWorkspaceSession(owner, signal)
  }
  const requireOwnedPermission = async (
    requestId: string,
    signal: AbortSignal,
    controlOnly = false,
  ): Promise<void> => {
    const owner = backendService.requireBackend().interactions.sessionForPermission?.(requestId)
    if (owner === undefined) {
      throw new AppError({
        code: 'PERMISSION_DENIED',
        message: 'The requested permission is not owned by the current workspace.',
        retryable: false,
      })
    }
    await requireCurrentWorkspaceSession(owner, signal, { controlOnly })
  }
  const requireOwnedQuestion = async (questionId: string, signal: AbortSignal): Promise<void> => {
    const owner = backendService.requireBackend().interactions.sessionForQuestion?.(questionId)
    if (owner === undefined) {
      throw new AppError({
        code: 'PERMISSION_DENIED',
        message: 'The requested question is not owned by the current workspace.',
        retryable: false,
      })
    }
    await requireCurrentWorkspaceSession(owner, signal)
  }

  return {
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
  }
}

function joinLoad<T>(load: SharedLoad<T>, signal: AbortSignal, description: string): Promise<T> {
  load.callers += 1
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (complete: () => void): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      load.callers -= 1
      complete()
    }
    const onAbort = (): void => {
      finish(() =>
        reject(
          new AppError({
            code: 'REQUEST_CANCELLED',
            message: `The ${description} read was cancelled.`,
            retryable: false,
          }),
        ),
      )
      // Retire the underlying read only when no live caller needs it. Each
      // advisory route owns its response cancellation independently.
      if (load.callers === 0 && !load.settled) load.controller.abort(signal.reason)
    }
    signal.addEventListener('abort', onAbort, { once: true })
    if (signal.aborted) onAbort()
    void load.promise.then(
      (detail) => finish(() => resolve(detail)),
      (error: unknown) =>
        finish(() =>
          reject(
            error instanceof Error ? error : new Error(`The ${description} read failed.`, { cause: error }),
          ),
        ),
    )
  })
}
