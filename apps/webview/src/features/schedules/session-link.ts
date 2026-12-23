import type { SessionSummary, WorkspaceSummary } from '@dsh-vscode/domain'

export type SessionDirectoryStatus = 'loading' | 'ready' | 'error'

export type ScheduleSessionLink =
  | {
      readonly status: 'available'
      readonly title: string
      /** Present when the original Session lives in another registered Workspace. */
      readonly preview?: { readonly workspaceId: string; readonly workspaceName: string }
    }
  | { readonly status: 'error'; readonly retryable?: boolean }
  | { readonly status: 'loading' | 'archived' | 'missing' }

/** Resolve a schedule's original Session only from a complete, current roster. */
export function resolveScheduleSessionLink(
  sessionId: string,
  directoryStatus: SessionDirectoryStatus,
  sessions: readonly SessionSummary[],
  workspaces: readonly WorkspaceSummary[],
  archivedSessionIds: readonly string[],
): ScheduleSessionLink {
  if (directoryStatus === 'loading') return { status: 'loading' }
  if (directoryStatus === 'error') return { status: 'error' }
  if (archivedSessionIds.includes(sessionId)) return { status: 'archived' }

  const session = sessions.find((candidate) => candidate.id === sessionId)
  if (session === undefined) return { status: 'missing' }

  const workspace = workspaces.find((candidate) => candidate.id === session.workspaceId)
  if (
    workspace === undefined ||
    (workspace.sessionIds !== undefined && !workspace.sessionIds.includes(sessionId))
  )
    return { status: 'missing' }

  const title = session.title.trim()
  return { status: 'available', title: title === '' ? session.id : title }
}

/** Validate the Host's cross-Workspace lookup without trusting arbitrary remote payloads. */
export function parseLinkedSessionLookup(value: unknown, sessionId: string): ScheduleSessionLink {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { status: 'error' }
  const result = value as Record<string, unknown>
  if (result.status === 'archived' || result.status === 'missing') return { status: result.status }
  if (
    result.status !== 'available' ||
    typeof result.workspaceId !== 'string' ||
    result.workspaceId.trim() === '' ||
    typeof result.workspaceName !== 'string' ||
    result.workspaceName.trim() === ''
  )
    return { status: 'error' }
  const title = typeof result.title === 'string' ? result.title.trim() : ''
  return {
    status: 'available',
    title: title === '' ? sessionId : title,
    preview: {
      workspaceId: result.workspaceId.trim(),
      workspaceName: result.workspaceName.trim(),
    },
  }
}
