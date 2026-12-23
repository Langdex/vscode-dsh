export interface WorkspaceSummary {
  readonly id: string
  readonly name: string
  /** Host-only absolute path; the public Webview projection removes it. */
  readonly path?: string
  /** An environment may change independently of a member session's cwd. */
  readonly membershipById?: true
  /** This window can use an explicitly pinned workspace for DSH sessions. */
  readonly pinnedFolder?: 'parent' | 'child' | 'other'
  /** Session membership is used to scope summaries when rc.6 omits workspaceId. */
  readonly sessionIds?: readonly string[]
  readonly createdAt: string
  readonly updatedAt: string
  readonly sessionCount: number
}

export interface WorkspaceCreateInput {
  readonly name: string
  readonly path: string
}

export interface WorkspaceDirectorySnapshot {
  readonly pinnedSessionIds?: readonly string[]
  readonly items: readonly WorkspaceSummary[]
  readonly archivedSessionIds: ReadonlySet<string>
}
