import type { WorkspaceSummary } from '@dsh-vscode/domain'

/** VS Code configuration key holding the user's Session-id filter. */
export const SESSION_FILTER_NAMESPACE = 'dsh.sessions'
export const SESSION_FILTER_KEY = 'filter'
/** Fragments hidden before the user edits the setting in Plugin settings. */
export const DEFAULT_SESSION_FILTER = 'mnemon-'

/**
 * DSH names a Session's store directory after its identifier, so background
 * automation leaves recognizably named throwaway Sessions there (the
 * `mnemon-*` scratch Sessions other tools create). Nobody in this window
 * starts or continues them, so they stay out of the session list instead of
 * reading as resumable work. The user owns the fragment list; an empty list
 * hides nothing.
 */
export function parseSessionFilters(raw: string | undefined): readonly string[] {
  const value = raw === undefined ? DEFAULT_SESSION_FILTER : raw
  return value
    .split(',')
    .map((fragment) => fragment.trim().toLowerCase())
    .filter((fragment) => fragment !== '')
}

/** Store one canonical spelling so the setting and the filter agree. */
export function normalizeSessionFilter(raw: string): string {
  return parseSessionFilters(raw).join(',')
}

/**
 * A payload that holds no fragment while still carrying text is a typo, not a
 * request to stop filtering: storing it would silently drop the whole list.
 */
export function isSessionFilterTypo(raw: string): boolean {
  return raw !== '' && parseSessionFilters(raw).length === 0
}

export function isFilteredSessionId(id: string, filters: readonly string[]): boolean {
  if (filters.length === 0) return false
  const normalized = id.toLowerCase()
  return filters.some((fragment) => normalized.includes(fragment))
}

/** Group counts follow the same visibility rule as the rows loaded on demand. */
export function visibleSessionCount(
  workspace: Pick<WorkspaceSummary, 'sessionCount' | 'sessionIds'>,
  filters: readonly string[],
): number {
  const { sessionIds } = workspace
  return sessionIds === undefined
    ? workspace.sessionCount
    : sessionIds.filter((id) => !isFilteredSessionId(id, filters)).length
}
