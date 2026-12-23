import { createHash } from 'node:crypto'
import { resolveFolder } from './session-targets.js'
import * as vscode from 'vscode'
import { AppError, type SessionSummary } from '@dsh-vscode/domain'
import type { WebviewRequest } from '@dsh-vscode/webview-protocol'
import { publicList } from './public-projection.js'
import { listScopedSessions } from './session-directory.js'
import { pathExists } from './runtime.js'
import { hasLocalWorkspaceAuthority } from '../view/session-workspace-scope.js'
import { requireCatalogOwnedSession } from './session-scope.js'
import type { RequestGatewayDependencies } from './request-gateway-dependencies.js'
import type { TranscriptWindowService } from '../view/transcript-window.js'
import { unsupportedRequest } from './request-routing.js'
import { sessionDirectoryRelation } from './parent-workspaces.js'

type SessionRequest = Extract<WebviewRequest, { type: `session.${string}` }>
type SessionDependencies = Pick<
  RequestGatewayDependencies,
  | 'context'
  | 'backendService'
  | 'workspaceUseCases'
  | 'sessionUseCases'
  | 'modelUseCases'
  | 'exportUseCases'
  | 'attachmentTokens'
  | 'editorContextUseCases'
  | 'contextOwnerForSession'
  | 'currentFeatureSessionBinding'
  | 'workspaceFolderIdForSession'
  | 'currentWorkspaceFolders'
  | 'readCurrentWorkspaceDirectory'
  | 'listCurrentWorkspaces'
  | 'listCurrentArchivedSessionIds'
  | 'ensureCurrentWorkspace'
  | 'requireCurrentWorkspaceSession'
  | 'requireCurrentWorkspaceId'
  | 'requireOwnedQueuedInput'
  | 'resyncView'
  | 'prepareEditorSession'
  | 'captureTurnBaseline'
> & {
  readonly transcript: TranscriptWindowService
  readonly publicValue: (value: unknown) => unknown
}

export function isSessionRequest(request: WebviewRequest): request is SessionRequest {
  return request.type.startsWith('session.')
}

export function createSessionRequestHandler(
  deps: SessionDependencies,
): (request: SessionRequest, signal: AbortSignal) => Promise<unknown> {
  const {
    backendService,
    workspaceUseCases,
    sessionUseCases,
    modelUseCases,
    exportUseCases,
    attachmentTokens,
    editorContextUseCases,
    contextOwnerForSession,
    currentFeatureSessionBinding,
    workspaceFolderIdForSession,
    currentWorkspaceFolders,
    listCurrentWorkspaces,
    ensureCurrentWorkspace,
    requireCurrentWorkspaceSession,
    requireCurrentWorkspaceId,
    requireOwnedQueuedInput,
    publicValue,
  } = deps

  /**
   * State the VS Code folder that guards a session's paths. Only this id is
   * accepted by feature routes, and the DSH workspace id is a different
   * namespace, so the Webview reads the ownership here instead of inferring it.
   */
  const withSessionWorkspaceScope = <T extends Pick<SessionSummary, 'cwd'>>(
    session: T,
  ): T & { readonly workspaceFolderId?: string } => {
    const folderId = workspaceFolderIdForSession(session)
    return folderId === undefined ? session : { ...session, workspaceFolderId: folderId }
  }
  // Remember the open hint independently of the backend's migration state.
  // Desktop and managed CLI ports can change on every window reload.
  const legacyOpenKey = (sessionId: string): string => {
    const { ownership, connectionSource, localDesktopPairing, endpoint, capabilities } =
      backendService.requireBackend().connection
    const origin =
      localDesktopPairing || connectionSource === 'desktop' || ownership === 'managed'
        ? undefined
        : endpoint.baseUrl
    const identity = [ownership, connectionSource, origin, capabilities.adapterId, sessionId]
    return 'dsh.openedLegacy.' + createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  }
  return async (request: SessionRequest, signal: AbortSignal): Promise<unknown> => {
    if (request.type === 'session.move') {
      await requireCurrentWorkspaceId(request.payload.workspaceId, signal)
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      return workspaceUseCases.insertSessionBefore(
        request.payload.workspaceId,
        request.payload.sessionId,
        request.payload.beforeSessionId,
        signal,
      )
    }

    if (request.type === 'session.list') {
      const { workspaceId, search, archived, cursor, limit } = request.payload
      const sessions = !archived && !search ? backendService.requireBackend().sessions : undefined
      const marksAbort = sessions?.readMarks !== undefined ? new AbortController() : undefined
      const marksPromise =
        sessions?.readMarks !== undefined && marksAbort !== undefined
          ? sessions
              .readMarks(AbortSignal.any([signal, marksAbort.signal, AbortSignal.timeout(900)]))
              .catch(() => undefined)
          : undefined
      let page: Awaited<ReturnType<typeof listScopedSessions>>
      try {
        page = await listScopedSessions(
          deps,
          {
            ...(workspaceId === undefined ? {} : { workspaceId }),
            ...(search === undefined ? {} : { search }),
            ...(archived === undefined ? {} : { archived }),
            ...(cursor === undefined ? {} : { cursor }),
            ...(limit === undefined ? {} : { limit }),
          },
          signal,
        )
      } catch (error) {
        marksAbort?.abort()
        throw error
      }
      let marks: Awaited<typeof marksPromise>
      if (page.items.length === 0) {
        marksAbort?.abort()
        marks = undefined
      } else {
        marks = marksPromise === undefined ? undefined : await marksPromise
      }
      signal.throwIfAborted()
      const items = page.items.map((item) => {
        const row = withSessionWorkspaceScope(item)
        const reading = marks ? (marks.get(item.id) ?? { throughTurn: 0, unread: false }) : undefined
        const marked = reading ? { ...row, reading } : row
        return row.formatStatus === 'migration-required' &&
          deps.context.workspaceState.get<boolean>(legacyOpenKey(row.id)) === true
          ? { ...marked, openedLegacySession: true }
          : marked
      })
      return publicValue({ ...page, items })
    }

    if (request.type === 'session.open') {
      const openingBackend = backendService.requireBackend()
      const generation = deps.transcript.begin(request.payload.sessionId)
      try {
        let detail = await requireCurrentWorkspaceSession(request.payload.sessionId, signal, { fresh: true })
        for (let retry = 0; retry < 3 && deps.transcript.needsRefresh(generation); retry++) {
          deps.transcript.restart(generation)
          // Re-read the authoritative cut without restarting the follow stream:
          // restarting would replay the same large baseline and overflow again.
          detail = await requireCurrentWorkspaceSession(request.payload.sessionId, signal, {
            fresh: true,
            rebaseline: false,
          })
        }
        if (detail.origin === 'subagent')
          throw new AppError({
            code: 'PERMISSION_DENIED',
            message: 'Open subagents from the parent session.',
            retryable: false,
          })
        let migration: SessionSummary['formatStatus']
        if (openingBackend.sessions.activateForMigration !== undefined) {
          signal.throwIfAborted()
          if (
            openingBackend !== backendService.requireBackend() ||
            detail.id !== request.payload.sessionId ||
            !vscode.workspace.isTrusted
          )
            throw new AppError({
              code: 'PERMISSION_DENIED',
              message: 'The session target changed.',
              retryable: false,
            })
          migration = await openingBackend.sessions.activateForMigration(detail.id, signal)
          signal.throwIfAborted()
        }
        const transcript = await deps.transcript.installWithContext(detail, generation, signal)
        if (migration !== undefined && openingBackend === backendService.requireBackend()) {
          signal.throwIfAborted()
          const key = legacyOpenKey(detail.id)
          if (deps.context.workspaceState.get<boolean>(key) !== true)
            await Promise.resolve(deps.context.workspaceState.update(key, true)).catch(() => undefined)
          detail = { ...detail, formatStatus: migration, openedLegacySession: true }
        }
        return publicValue(
          withSessionWorkspaceScope({
            ...detail,
            history: [],
            transcript,
            historyHasMore: transcript.hasMore,
            historyBeforeSequence: transcript.beforeSequence,
          }),
        )
      } finally {
        deps.transcript.cancel(generation)
      }
    }

    if (request.type === 'session.transcript.navigate') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      return deps.transcript.navigate(
        request.payload.sessionId,
        request.payload.direction,
        request.payload.revision,
        signal,
        request.payload.beforeSequence,
        request.payload.targetSequence,
      )
    }
    if (request.type === 'session.transcript.index') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      return deps.transcript.navigationIndex(
        request.payload.sessionId,
        request.payload.beforeSequence,
        signal,
      )
    }
    if (request.type === 'session.transcript.ack') {
      deps.transcript.acknowledge(request.payload.sessionId, request.payload.revision)
      return {}
    }
    if (request.type === 'session.transcript.resync') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      await deps.resyncView?.()
      deps.transcript.resync(request.payload.sessionId)
      return {}
    }
    if (request.type === 'session.transcript.openContent') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      const content = await deps.transcript.content(
        request.payload.sessionId,
        request.payload.nodeId,
        request.payload.revision,
        signal,
      )
      const document = await vscode.workspace.openTextDocument({ content, language: 'markdown' })
      signal.throwIfAborted()
      await vscode.window.showTextDocument(document, { preview: true })
      return { opened: true }
    }

    if (request.type === 'session.create') {
      const backend = backendService.requireBackend()
      const resolvedConfiguration = await modelUseCases.resolveSessionConfiguration(
        request.payload.configuration,
        signal,
      )
      const target =
        request.payload.folderId === undefined
          ? {
              workspaceId: (await ensureCurrentWorkspace(request.payload.workspaceId, signal)).id,
              ...(request.payload.sessionId === undefined ? {} : { sessionId: request.payload.sessionId }),
              ...(request.payload.reuseWorkspaceBlank === true ? { reuseWorkspaceBlank: true as const } : {}),
            }
          : { cwd: (await resolveFolder(deps, request.payload.folderId, false, signal)).cwd }
      signal.throwIfAborted()
      if (backendService.requireBackend() !== backend || !vscode.workspace.isTrusted)
        throw new AppError({
          code: 'PERMISSION_DENIED',
          message: 'The session target changed.',
          retryable: false,
        })
      const created = await sessionUseCases.create(
        {
          ...target,
          ...(request.payload.title === undefined ? {} : { title: request.payload.title }),
          configuration: resolvedConfiguration,
        },
        signal,
      )
      const reading = backend.sessions.markReading ? { throughTurn: 0, unread: false } : undefined
      return publicValue(withSessionWorkspaceScope(reading ? { ...created, reading } : created))
    }

    if (request.type === 'session.markReading') {
      const { sessionId, unread, throughTurn } = request.payload
      const backend = backendService.requireBackend()
      await requireCurrentWorkspaceSession(sessionId, signal)
      if (backend !== backendService.requireBackend() || !backend.sessions.markReading)
        throw new AppError({
          code: 'INVALID_CONFIGURATION',
          message: 'Session reading state is unavailable.',
          retryable: false,
        })
      await backend.sessions.markReading(sessionId, unread, throughTurn, signal)
      return {}
    }

    if (request.type === 'session.rename') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      // The host normalizes the stored title and returns what it accepted; the
      // Webview shows that value so the row never claims a title the session
      // log does not hold.
      return {
        title: await backendService
          .requireBackend()
          .sessions.rename(request.payload.sessionId, request.payload.title, signal),
      }
    }

    if (request.type === 'session.deletionCapability') {
      const backend = backendService.requireBackend()
      const available = await backend.sessions.canRemoveSessions?.(signal)
      return { available: available === true && backendService.requireBackend() === backend }
    }

    if (request.type === 'session.remove') {
      const backend = backendService.requireBackend()
      if (backend.sessions.canRemoveSessions === undefined)
        throw new AppError({
          code: 'CAPABILITY_UNAVAILABLE',
          message: 'Permanent session deletion requires an active Archive Manager plugin.',
          retryable: false,
        })
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal, { allowArchived: true })
      signal.throwIfAborted()
      if (backendService.requireBackend() !== backend)
        throw new AppError({
          code: 'BACKEND_UNREACHABLE',
          message: 'The DSH connection changed before the session could be deleted.',
          retryable: true,
        })
      return sessionUseCases.remove(request.payload.sessionId, signal)
    }

    if (request.type === 'session.fork') {
      await requireCatalogOwnedSession(
        backendService.requireBackend(),
        request.payload.sessionId,
        await listCurrentWorkspaces(signal),
        currentWorkspaceFolders(),
        signal,
      )
      return publicValue(
        withSessionWorkspaceScope(
          await sessionUseCases.fork(request.payload.sessionId, request.payload.atSeq, signal),
        ),
      )
    }

    if (request.type === 'session.archive') {
      const { sessionId, archived } = request.payload
      const backend = backendService.requireBackend()
      const directory = hasLocalWorkspaceAuthority(backend.connection)
        ? await deps.readCurrentWorkspaceDirectory?.(signal)
        : undefined
      const registry = directory?.registry
      // Archive state belongs to the catalog. An unopened ungrouped session
      // has no editor scope and its original working directory may be gone.
      if (registry && registry.items.every((w) => w.sessionIds && !w.sessionIds.includes(sessionId))) {
        const matches = (row: SessionSummary): boolean =>
          row.id === sessionId && row.workspaceId === '' && row.origin !== 'subagent'
        const page = await backend.sessions.list({ archived: !archived }, signal, {
          workspaceSnapshot: registry,
          includeSession: matches,
        })
        if (registry.archivedSessionIds.has(sessionId) === archived || !page.items.some(matches))
          throw new AppError({
            code: 'PERMISSION_DENIED',
            message: 'The ungrouped session is no longer available for this operation.',
            retryable: false,
          })
      } else {
        await requireCurrentWorkspaceSession(sessionId, signal, archived ? {} : { allowArchived: true })
      }
      signal.throwIfAborted()
      if (!vscode.workspace.isTrusted || backendService.requireBackend() !== backend)
        throw new AppError({
          code: 'PERMISSION_DENIED',
          message: 'The workspace or connection changed before updating the session archive.',
          retryable: false,
        })
      return sessionUseCases.setArchived(sessionId, archived, signal)
    }

    if (request.type === 'session.sendPrompt') {
      const session = await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      // A restored/editor-tab session may send before an open/selection event.
      // Prepare optional editor access before the model can issue its first tool.
      if (sessionDirectoryRelation(session.cwd, currentWorkspaceFolders()) === undefined)
        await deps.prepareEditorSession?.(session.id, signal)
      const attachments = attachmentTokens.resolve(request.payload.attachments)
      const contextRefs = request.payload.contextRefs ?? []
      const contextOwner = contextOwnerForSession(
        session,
        request.payload.contextWorkspaceFolderId,
        contextRefs.length > 0,
      )
      const resolvedContext =
        contextRefs.length === 0
          ? []
          : await editorContextUseCases.resolveForPrompt(
              {
                ...contextOwner,
                ...currentFeatureSessionBinding(request.payload.sessionId),
                contextRefs,
              },
              signal,
            )
      await deps.captureTurnBaseline?.(request.payload.sessionId, session).catch(() => undefined)
      signal.throwIfAborted()
      const result = await sessionUseCases.sendPrompt(
        {
          requestId: request.requestId,
          sessionId: request.payload.sessionId,
          text: request.payload.text,
          attachments: [...attachments, ...resolvedContext.map((entry) => entry.attachment)],
        },
        request.payload.mode ?? 'queue',
        signal,
      )
      // The Webview keeps the chips after a failed send so the user can retry;
      // retain their opaque handles on that path as well. Successful admission
      // consumes them exactly once.
      attachmentTokens.release(request.payload.attachments)
      if (contextRefs.length > 0) await editorContextUseCases.release(contextRefs, contextOwner)
      deps.transcript.showLatest(request.payload.sessionId)
      return result
    }

    if (request.type === 'session.cancel') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal, { controlOnly: true })
      return sessionUseCases.cancel(request.payload.sessionId, signal)
    }

    if (request.type === 'session.queue.resume') {
      const backend = backendService.requireBackend()
      const { sessionId } = request.payload
      await requireCurrentWorkspaceSession(sessionId, signal, { controlOnly: true })
      if (
        backend !== backendService.requireBackend() ||
        !backend.connection.capabilities.queueResume ||
        !backend.sessions.resumeQueue
      )
        throw new AppError({
          code: 'CAPABILITY_UNAVAILABLE',
          message: 'Queue resume unavailable.',
          retryable: false,
        })
      return backend.sessions.resumeQueue(sessionId, signal)
    }
    if (request.type === 'session.queue.list') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      return publicList(
        await backendService.requireBackend().sessions.listQueue(request.payload.sessionId, signal),
      )
    }

    if (request.type === 'session.queue.update') {
      await requireOwnedQueuedInput(request.payload.inputId, signal)
      return backendService
        .requireBackend()
        .sessions.updateQueuedInput(request.payload.inputId, request.payload.text, signal)
    }

    if (request.type === 'session.queue.remove') {
      await requireOwnedQueuedInput(request.payload.inputId, signal, true)
      return backendService.requireBackend().sessions.removeQueuedInput(request.payload.inputId, signal)
    }

    if (request.type === 'session.queue.steer') {
      await requireOwnedQueuedInput(request.payload.inputId, signal)
      return backendService
        .requireBackend()
        .sessions.convertQueuedInputToSteer(request.payload.inputId, signal)
    }

    if (request.type === 'session.setAgentTeamMode') {
      const { sessionId, enabled } = request.payload
      const backend = backendService.requireBackend()
      const session = await requireCurrentWorkspaceSession(sessionId, signal)
      if (backend !== backendService.requireBackend())
        throw new AppError({
          code: 'STALE_INTERACTION',
          message: 'The DSH connection changed while opening this session.',
          retryable: true,
        })
      return sessionUseCases.setAgentTeamMode(session, enabled, signal)
    }

    if (request.type === 'session.configure') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      return modelUseCases.setSessionConfiguration(
        request.payload.sessionId,
        request.payload.configuration,
        signal,
      )
    }

    if (request.type === 'session.export') {
      await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
      const uri = await vscode.window.showSaveDialog({ saveLabel: 'Export DSH session' })
      if (uri === undefined) return { cancelled: true }
      const destinationExists = await pathExists(uri.fsPath)
      if (destinationExists) {
        const choice = await vscode.window.showWarningMessage(
          'The selected export file already exists. Replace it?',
          { modal: true, detail: 'The existing file will be recoverably replaced only after confirmation.' },
          'Overwrite',
        )
        if (choice !== 'Overwrite') return { cancelled: true }
      }
      return exportUseCases.exportSession(request.payload, uri.fsPath, signal, destinationExists)
    }
    return unsupportedRequest(request)
  }
}
