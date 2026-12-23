import type {
  Automation,
  AutomationRepository,
  AutomationAction,
  WorkspaceSummary,
  ScheduleCatalogEntry,
  ScheduleDeleteResult,
  ScheduleHistoryRequest,
  ScheduleHistoryResult,
  ScheduleRecord,
  ScheduleRepository,
  ScheduleUpdateRequest,
  ScheduleUpdateResult,
} from '@dsh-vscode/domain'

/** Scope reads and writes to the DSH workspaces the Host supplies before exposing task content. */
export class AutomationUseCases {
  constructor(
    private readonly repo: AutomationRepository,
    private readonly workspaces: readonly WorkspaceSummary[],
    private readonly samePath: (a: string, b: string) => boolean,
  ) {}
  async catalog(signal?: AbortSignal): Promise<Automation[]> {
    const sessions = new Set(this.workspaces.flatMap((w) => w.sessionIds ?? []))
    return (await this.repo.catalog(signal)).flatMap(({ cwd, ...task }) => {
      if (this.repo.binding === 'workspaceId' && task.sessionId === undefined) {
        // A directory-only target is ungrouped. Never infer its ownership from a matching path.
        return task.workspaceId !== undefined ? [task] : []
      }
      const workspace =
        cwd === undefined
          ? undefined
          : this.workspaces.find((w) => w.path !== undefined && this.samePath(w.path, cwd))
      const visible = task.sessionId !== undefined ? sessions.has(task.sessionId) : workspace !== undefined
      return visible ? [{ ...task, ...(workspace ? { workspaceId: workspace.id } : {}) }] : []
    })
  }
  async execute(action: AutomationAction, signal?: AbortSignal): ReturnType<AutomationRepository['execute']> {
    if (action.action === 'create') {
      const cwd = this.workspaces.find((w) => w.id === action.workspaceId)?.path
      if (!cwd) return 'conflict'
      return this.repo.execute(action, cwd, signal)
    }
    const task = (await this.catalog(signal)).find((item) => item.record.id === action.id)
    if (!task || ('revision' in action && task.revision !== action.revision)) return 'conflict'
    if (action.action !== 'update' || action.target === undefined)
      return this.repo.execute(action, undefined, signal)
    if (action.target === 'session') {
      return task.sessionId
        ? this.repo.execute({ ...action, sessionId: task.sessionId }, undefined, signal)
        : 'conflict'
    }
    const workspaceId = action.workspaceId ?? task.workspaceId
    if (workspaceId === undefined) return 'conflict'
    const cwd = this.workspaces.find((w) => w.id === workspaceId)?.path
    return cwd ? this.repo.execute({ ...action, workspaceId }, cwd, signal) : 'conflict'
  }
}

/** Application boundary for the Host-owned Schedule Remote. */
export class ScheduleUseCases {
  public constructor(private readonly schedules: ScheduleRepository) {}

  public catalog(signal?: AbortSignal): Promise<readonly ScheduleCatalogEntry[]> {
    return this.schedules.catalog(signal)
  }

  public list(sessionId: string, signal?: AbortSignal): Promise<readonly ScheduleRecord[]> {
    return this.schedules.list(sessionId, signal)
  }

  public history(request: ScheduleHistoryRequest, signal?: AbortSignal): Promise<ScheduleHistoryResult> {
    return this.schedules.history(request, signal)
  }

  public update(request: ScheduleUpdateRequest, signal?: AbortSignal): Promise<ScheduleUpdateResult> {
    return this.schedules.update(request, signal)
  }

  public delete(sessionId: string, id: string, signal?: AbortSignal): Promise<ScheduleDeleteResult> {
    return this.schedules.delete(sessionId, id, signal)
  }
}
