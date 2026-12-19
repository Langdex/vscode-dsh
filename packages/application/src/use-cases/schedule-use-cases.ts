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

/** Scope both reads and writes to this window before exposing any task content. */
export class AutomationUseCases {
  constructor(
    private readonly repo: AutomationRepository,
    private readonly workspaces: readonly WorkspaceSummary[],
    private readonly samePath: (a: string, b: string) => boolean,
  ) {}
  async catalog(signal?: AbortSignal): Promise<Automation[]> {
    const sessions = new Set(this.workspaces.flatMap((w) => w.sessionIds ?? []))
    return (await this.repo.catalog(signal)).flatMap(({ cwd, ...task }) => {
      const visible =
        task.sessionId !== undefined
          ? sessions.has(task.sessionId)
          : cwd !== undefined &&
            this.workspaces.some((w) => w.path !== undefined && this.samePath(w.path, cwd))
      return visible ? [task] : []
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
    return this.repo.execute(action, undefined, signal)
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
