export interface WorkspaceSummary {
  readonly id: string
  readonly name: string
  /** Host-only absolute path; the public Webview projection removes it. */
  readonly path?: string
  /** This window can use an explicitly pinned workspace for DSH sessions. */
  readonly pinnedFolder?: 'parent' | 'child'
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
  readonly items: readonly WorkspaceSummary[]
  readonly archivedSessionIds: ReadonlySet<string>
}
