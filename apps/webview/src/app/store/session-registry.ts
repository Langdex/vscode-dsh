import type { MessageFeedbackItem, SessionSummary, WorkspaceSummary } from '@dsh-vscode/domain'
import type { WebviewRequest } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from '../protocol-client.js'
import { isMessageFeedbackItem } from './feature-parsers.js'
import { requestId } from './ids.js'
import { EMPTY_SUBAGENT_CATALOG } from './initial-state.js'
import {
  deduplicateSessionSummaries,
  mergeUniqueStrings,
  sameSessionSummaryList,
  sameWorkspaceSummaryList,
  strictListValues,
  stringList,
} from './list-equality.js'
import { isSessionSummary, isWorkspaceSummary } from './session-guards.js'
import type { DraftTarget, StateSetter } from './types.js'
import { object } from './unknown-record.js'

export interface RefreshSessionsResult {
  readonly resumeHandoffPending?: boolean
}

function parseDraftTargets(
  workspacePayload: Readonly<Record<string, unknown>> | undefined,
): DraftTarget[] | undefined {
  return Array.isArray(workspacePayload?.targets)
    ? workspacePayload.targets.filter((candidate: unknown): candidate is DraftTarget => {
        const item = object(candidate)
        return (
          typeof item?.id === 'string' &&
          typeof item.name === 'string' &&
          typeof item.preferred === 'boolean' &&
          (item.kind === 'managed' || item.kind === 'workspace' || item.kind === 'folder')
        )
      })
    : undefined
}

export async function refreshSessions(
  client: ProtocolClient,
  setState: StateSetter,
  refreshCatalogs: (isCurrent: () => boolean) => Promise<void>,
  isCurrent: () => boolean = () => true,
  awaitCatalogs = true,
  getObservedCompletedTurn?: (sessionId: string, connectionEpoch: number | undefined) => number | undefined,
  onWorkspacesReady?: (info: RefreshSessionsResult) => void,
): Promise<RefreshSessionsResult> {
  const rowsAtRead = new Map<string, SessionSummary>()
  if (isCurrent())
    setState((current) => {
      for (const session of current.sessions) rowsAtRead.set(session.id, session)
      return current.sessionDirectoryStatus === 'ready'
        ? current
        : { ...current, sessionDirectoryStatus: 'loading' }
    })
  let sessionsSettled = false
  const sessionPromise = client.request<unknown>({
    type: 'session.list',
    requestId: requestId(),
    payload: { archived: false },
  })
  void sessionPromise.then(
    () => {
      sessionsSettled = true
    },
    () => {
      sessionsSettled = true
    },
  )
  const workspacePromise = client.request<unknown>({ type: 'workspace.list', requestId: requestId() })
  // Publish workspace structure as soon as workspace.list returns so the sidebar
  // renders current workspaces immediately and startup can restore a remembered
  // session in parallel with a slower session.list.
  const workspaceEarly = workspacePromise.then(
    (workspaceValue) => {
      if (!isCurrent() || sessionsSettled) return
      const workspacePayload = object(workspaceValue)
      const targets = parseDraftTargets(workspacePayload)
      const archivedFromHost = stringList(workspacePayload?.archivedSessionIds)
      const rawWorkspaces = strictListValues(workspaceValue, isWorkspaceSummary)
      const resumeHandoffPending =
        typeof workspacePayload?.resumeHandoffPending === 'boolean'
          ? workspacePayload.resumeHandoffPending
          : undefined
      if (rawWorkspaces !== undefined || archivedFromHost !== undefined) {
        setState((current) => {
          const archivedSessionIds = mergeUniqueStrings(current.archivedSessionIds, archivedFromHost ?? [])
          const stableTargets =
            rawWorkspaces === undefined || JSON.stringify(targets) === JSON.stringify(current.targets)
              ? current.targets
              : targets
          const stableWorkspaces =
            rawWorkspaces === undefined
              ? current.workspaces
              : sameWorkspaceSummaryList(current.workspaces, rawWorkspaces)
                ? current.workspaces
                : rawWorkspaces
          if (
            archivedSessionIds === current.archivedSessionIds &&
            stableTargets === current.targets &&
            stableWorkspaces === current.workspaces
          )
            return current
          return {
            ...current,
            archivedSessionIds,
            targets: stableTargets,
            workspaces: stableWorkspaces,
          }
        })
      }
      onWorkspacesReady?.(resumeHandoffPending === undefined ? {} : { resumeHandoffPending })
    },
    () => undefined,
  )
  const criticalResults = Promise.allSettled([sessionPromise, workspacePromise])
  // Advisory catalogs must not turn a successful workspace/session read into
  // a rejected startup, nor leave a detached background rejection unhandled.
  const catalogRefresh = refreshCatalogs(isCurrent).catch(() => undefined)
  const [sessionResult, workspaceResult] = await criticalResults
  await workspaceEarly
  const value = (result: PromiseSettledResult<unknown>): unknown =>
    result.status === 'fulfilled' ? result.value : undefined
  const sessionItems = object(value(sessionResult))?.items
  const workspacePayload = object(value(workspaceResult))
  const resumeHandoffPending =
    typeof workspacePayload?.resumeHandoffPending === 'boolean'
      ? workspacePayload.resumeHandoffPending
      : undefined
  const targets = parseDraftTargets(workspacePayload)
  const archivedFromHost = stringList(workspacePayload?.archivedSessionIds)
  const rawSessions = strictListValues(sessionItems, isSessionSummary)
  const rawWorkspaces =
    workspaceResult.status === 'fulfilled'
      ? strictListValues(value(workspaceResult), isWorkspaceSummary)
      : undefined
  if (!isCurrent()) return resumeHandoffPending === undefined ? {} : { resumeHandoffPending }
  const sessionDirectoryStatus = rawSessions === undefined || rawWorkspaces === undefined ? 'error' : 'ready'
  setState((current) => {
    // Keep local archive knowledge monotonic while the host publishes the
    // archive-set echo. This prevents a stale concurrent session.list from
    // reintroducing the row that was just archived.
    const archivedSessionIds = mergeUniqueStrings(current.archivedSessionIds, archivedFromHost ?? [])
    const archived = new Set(archivedSessionIds)
    const sessions =
      rawSessions === undefined
        ? undefined
        : deduplicateSessionSummaries(rawSessions.filter((session) => !archived.has(session.id)))
    const listedSessions =
      sessions ?? deduplicateSessionSummaries(current.sessions.filter((session) => !archived.has(session.id)))
    // A DSH workspace attach and its session.list projection can commit in
    // adjacent turns. Do not discard the active conversation merely because a
    // refresh observed that short window without its row. The authoritative
    // archive set is the only refresh result that is allowed to remove it.
    const activeSession =
      current.activeSessionId === undefined
        ? undefined
        : current.sessions.find((session) => session.id === current.activeSessionId)
    const liveRows = new Map(current.sessions.map((session) => [session.id, session]))
    const nextSessions = deduplicateSessionSummaries(
      activeSession !== undefined &&
        !archived.has(activeSession.id) &&
        !listedSessions.some((session) => session.id === activeSession.id)
        ? [...listedSessions, activeSession]
        : listedSessions,
    ).map((session) => {
      const live = liveRows.get(session.id)
      if (
        live?.reading &&
        live.reading !== rowsAtRead.get(session.id)?.reading &&
        live.reading.throughTurn >= (session.reading?.throughTurn ?? 0)
      )
        session = { ...session, reading: live.reading }
      // A stale list must not repeat the open hint or override a confirmed migration.
      if (session.formatStatus === 'migration-required' && !session.openedLegacySession) {
        if (live?.openedLegacySession) session = { ...session, openedLegacySession: true }
        else if (live?.formatStatus === 'current') session = { ...session, formatStatus: 'current' }
      }
      // A late advisory list cannot roll back a newer runtime/Turn event.
      return live !== undefined && live !== rowsAtRead.get(session.id) && live.status !== session.status
        ? { ...session, status: live.status }
        : session
    })
    const stableSessions = sameSessionSummaryList(current.sessions, nextSessions)
      ? current.sessions
      : nextSessions
    // If DSH (e.g. via DSH Desktop or another window) already marked a session
    // read through the latest observed turn, clear any lingering local badge.
    let unreadCompletedSessionIds = current.unreadCompletedSessionIds
    if (rawSessions !== undefined && unreadCompletedSessionIds.size > 0) {
      let nextUnread: Set<string> | undefined
      for (const session of stableSessions) {
        if (
          session.reading !== undefined &&
          !session.reading.unread &&
          unreadCompletedSessionIds.has(session.id) &&
          session.reading.throughTurn >=
            (getObservedCompletedTurn?.(session.id, current.connectionEpoch) ?? 0)
        ) {
          nextUnread ??= new Set(unreadCompletedSessionIds)
          nextUnread.delete(session.id)
        }
      }
      if (nextUnread !== undefined) unreadCompletedSessionIds = nextUnread
    }
    const stableTargets =
      rawWorkspaces === undefined || JSON.stringify(targets) === JSON.stringify(current.targets)
        ? current.targets
        : targets
    const stableWorkspaces =
      rawWorkspaces === undefined
        ? current.workspaces
        : sameWorkspaceSummaryList(current.workspaces, rawWorkspaces)
          ? current.workspaces
          : rawWorkspaces
    const activeSessionIsArchived =
      current.activeSessionId !== undefined && archived.has(current.activeSessionId)
    const hasVisibilitySnapshot = rawSessions !== undefined || archivedFromHost !== undefined
    if (
      stableSessions === current.sessions &&
      unreadCompletedSessionIds === current.unreadCompletedSessionIds &&
      current.sessionDirectoryStatus === sessionDirectoryStatus &&
      archivedSessionIds === current.archivedSessionIds &&
      stableTargets === current.targets &&
      stableWorkspaces === current.workspaces &&
      !(hasVisibilitySnapshot && activeSessionIsArchived)
    )
      return current
    return {
      ...current,
      sessions: stableSessions,
      unreadCompletedSessionIds,
      sessionDirectoryStatus,
      archivedSessionIds,
      targets: stableTargets,
      workspaces: stableWorkspaces,
      ...(hasVisibilitySnapshot && activeSessionIsArchived
        ? {
            activeSessionId: undefined,
            timeline: {
              sessionId: undefined,
              nodes: [],
              lastSequence: -1,
              nodeChangeStart: 0,
              eventCount: 0,
            },
            historyHasMore: false,
            historyBeforeSequence: undefined,
            historyLoading: false,
            projections: {},
            configuration: undefined,
            sessionModels: [],
            sessionModelFailures: [],
            sessionModelCurrent: undefined,
            sessionModelRoutable: undefined,
            sessionModelDirectoryLoading: false,
            sessionModelDirectoryError: undefined,
            permissionPresets: [],
            queue: [],
            goals: [],
            todos: [],
            jobs: [],
            jobFollow: undefined,
            feedback: {},
            feedbackUnavailable: false,
            subagents: EMPTY_SUBAGENT_CATALOG,
            activeSubagent: undefined,
            commands: [],
          }
        : {}),
    }
  })
  if (awaitCatalogs) await catalogRefresh
  return resumeHandoffPending === undefined ? {} : { resumeHandoffPending }
}

/**
 * Restore the last explicit session when possible. A fresh Webview can lose
 * its persisted id while the DSH session registry is already populated, so
 * fall back to the most recent active root session and then the most recent
 * non-blank root session instead of presenting a misleading "new session"
 * posture. The workspace membership list is also an intentional fallback:
 * during an attach, workspace.list can know a durable session before the
 * session.list projection includes its summary.
 */
export function selectStartupSessionId(
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceSummary[],
  archivedSessionIds: readonly string[],
  rememberedSessionId: string | undefined,
): string | undefined {
  if (rememberedSessionId !== undefined && sessions.some((session) => session.id === rememberedSessionId))
    return rememberedSessionId
  const archived = new Set(archivedSessionIds)
  const workspaceSessionIds = new Set(
    workspaces
      .flatMap((workspace) => workspace.sessionIds ?? [])
      .filter((sessionId) => !archived.has(sessionId)),
  )
  if (rememberedSessionId !== undefined && workspaceSessionIds.has(rememberedSessionId))
    return rememberedSessionId

  const rootSessions = sessions
    .filter((session) => session.origin !== 'subagent' && !archived.has(session.id))
    .sort((left, right) => sessionRecency(right) - sessionRecency(left))
  const nonBlankRootSessions = rootSessions.filter((session) => !session.blank)
  const selected =
    nonBlankRootSessions.find(
      (session) => session.status === 'running' || session.status === 'awaiting-input',
    ) ??
    nonBlankRootSessions[0] ??
    rootSessions[0]
  if (selected !== undefined) return selected.id

  // sessionIds is the only durable membership evidence available when the
  // summary projection is temporarily empty. Do not synthesize a SessionSummary;
  // session.open will fetch the authoritative detail from DSH.
  return workspaceSessionIds.values().next().value
}

export function findReusableBlankSession(
  sessions: readonly SessionSummary[],
  archivedSessionIds: readonly string[],
  workspace: WorkspaceSummary,
): SessionSummary | undefined {
  const archived = new Set(archivedSessionIds)
  return sessions.find(
    (session) =>
      session.origin !== 'subagent' &&
      session.blank &&
      !archived.has(session.id) &&
      (workspace.sessionIds?.includes(session.id) === true || session.workspaceId === workspace.id),
  )
}

export function sessionRecency(session: SessionSummary): number {
  const timestamp = Date.parse(session.updatedAt)
  return Number.isFinite(timestamp) ? timestamp : 0
}

export async function safeList<T>(
  client: ProtocolClient,
  request: WebviewRequest,
  guard: (value: unknown) => value is T,
): Promise<readonly T[] | undefined> {
  try {
    const result = await client.request<unknown>(request)
    return strictListValues(result, guard)
  } catch {
    return undefined
  }
}

export interface FeedbackListResult {
  readonly items: readonly MessageFeedbackItem[] | undefined
  readonly unavailable: boolean | undefined
}

export async function safeFeedbackList(
  client: ProtocolClient,
  sessionId: string,
): Promise<FeedbackListResult> {
  try {
    const result = await client.request<unknown>({
      type: 'feedback.list',
      requestId: requestId(),
      payload: { sessionId },
    })
    const items = strictListValues(result, isMessageFeedbackItem)
    return items === undefined ? { items: undefined, unavailable: undefined } : { items, unavailable: false }
  } catch (error) {
    return {
      items: undefined,
      unavailable: isFeedbackCapabilityUnavailable(error) ? true : undefined,
    }
  }
}

export function isFeedbackCapabilityUnavailable(error: unknown): boolean {
  return object(error)?.code === 'CAPABILITY_UNAVAILABLE'
}
