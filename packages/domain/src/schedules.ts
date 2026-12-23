/** Host-wide automations use revision checks and may create a new Session per run. */
export interface Automation {
  readonly record: ScheduleRecord | (ScheduleBaseRecord & { readonly kind: 'rrule'; readonly rrule: string })
  readonly status: 'active' | 'paused' | 'ended'
  readonly revision: string | null
  readonly target: 'session' | 'new' | 'new_once'
  readonly sessionId?: string
  /** Workspace binding resolved by the application layer for new-session tasks. */
  readonly workspaceId?: string
  readonly lastDelivery?: string
  readonly running: boolean
}
export type AutomationTiming =
  | ScheduleTimingChange
  | { readonly kind: 'after'; readonly seconds: number }
  | { readonly kind: 'rrule'; readonly rrule: string }
/** Destination chosen when an automation is created. */
export type AutomationTargetKind = 'new_once' | 'new'
export type AutomationAction =
  | {
      action: 'create'
      workspaceId: string
      title: string
      prompt: string
      timing: AutomationTiming
      /** `new_once` reuses the Session created by the first run; `new` starts one per run. */
      target: AutomationTargetKind
    }
  | {
      action: 'update'
      id: string
      revision: string | null
      title: string
      prompt: string
      timing?: AutomationTiming | undefined
      /** Changing the destination is optional; an omitted target preserves the existing binding. */
      target?: AutomationTargetKind | 'session' | undefined
      /** Bound Session, required when keeping a `session` target through an update. */
      sessionId?: string | undefined
      /** Selected workspace when switching an existing task to a new-session target. */
      workspaceId?: string | undefined
    }
  | { action: 'pause' | 'resume' | 'delete' | 'run'; id: string; revision: string | null }
  | { action: 'history'; id: string }
export interface AutomationRepository {
  readonly binding?: 'cwd' | 'workspaceId'
  catalog(signal?: AbortSignal): Promise<readonly (Automation & { readonly cwd?: string })[]>
  execute(
    action: AutomationAction,
    cwd: string | undefined,
    signal?: AbortSignal,
  ): Promise<ScheduleHistoryResult | 'changed' | 'conflict' | 'pending'>
}

/** Host-owned scheduled tasks exposed by the pinned DSH Schedule Remote. */

export interface ScheduleBaseRecord {
  readonly id: string
  readonly title: string
  readonly prompt: string
  /** Canonical UTC timestamp selected by the Host. */
  readonly scheduledAt: string
}

export type ScheduleRecord =
  | (ScheduleBaseRecord & { readonly kind: 'at' })
  | (ScheduleBaseRecord & { readonly kind: 'after'; readonly afterSeconds: number })
  | (ScheduleBaseRecord & { readonly kind: 'every'; readonly everySeconds: number })
  | (ScheduleBaseRecord & { readonly kind: 'daily'; readonly time: string; readonly timeZone: string })
  | (ScheduleBaseRecord & {
      readonly kind: 'weekly'
      readonly time: string
      readonly timeZone: string
      /** ISO weekdays, Monday 1 through Sunday 7. */
      readonly weekdays: readonly number[]
    })
  | (ScheduleBaseRecord & {
      readonly kind: 'cron'
      readonly expression: string
      readonly timeZone: string
    })

export interface ScheduleDeliveryReceipt {
  readonly scheduledAt: string
  readonly deliveredAt: string
  readonly messageId: string
}

export interface ScheduleDeliveryRecord extends ScheduleDeliveryReceipt {
  /** Older saved receipts may not retain the prompt sent to the Session. */
  readonly prompt?: string
}

export type ScheduleCatalogEntry = ScheduleRecord & {
  /** The Session binding is authoritative and is retained for every mutation. */
  readonly sessionId: string
  readonly status: 'active' | 'inactive'
  readonly lastDelivery?: ScheduleDeliveryReceipt
}

export interface ScheduleAtInput {
  readonly date: string
  readonly time: string
  readonly timeZone: string
}

export type ScheduleAtValue = string | ScheduleAtInput

export type ScheduleTimingChange =
  | { readonly kind: 'at'; readonly at: ScheduleAtValue }
  | { readonly kind: 'every'; readonly seconds: number }
  | { readonly kind: 'daily'; readonly time: string; readonly timeZone: string }
  | {
      readonly kind: 'weekly'
      readonly time: string
      readonly timeZone: string
      readonly weekdays: readonly number[]
    }
  | { readonly kind: 'cron'; readonly expression: string; readonly timeZone: string }

export interface ScheduleHistoryRequest {
  readonly sessionId: string
  readonly id: string
  readonly limit: number
  readonly before?: string
}

export interface ScheduleHistoryPage {
  readonly id: string
  readonly records: readonly ScheduleDeliveryRecord[]
  readonly earlierRecordsUnavailable: boolean
  readonly earlierRecordsPruned: boolean
  readonly retention: { readonly days: number; readonly records: number }
  readonly nextBefore?: string
}

export type ScheduleHistoryResult =
  | ScheduleHistoryPage
  | { readonly id: string; readonly code: 'schedule_not_found' | 'delivery_cursor_not_found' }

export interface ScheduleUpdateRequest {
  readonly sessionId: string
  readonly id: string
  /** Complete rule snapshot captured when the user began editing. */
  readonly expected: ScheduleRecord
  readonly change?: ScheduleTimingChange
  readonly title?: string
  readonly prompt?: string
}

export type ScheduleMutationFailure =
  | { readonly id: string; readonly code: 'schedule_not_found' }
  | { readonly id: string; readonly code: 'schedule_ended' }
  | { readonly id: string; readonly code: 'schedule_conflict' }
  | {
      readonly code:
        | 'invalid_prompt'
        | 'invalid_selector'
        | 'invalid_rule'
        | 'invalid_time_zone'
        | 'not_future'
        | 'time_out_of_range'
        | 'frequency_too_high'
        | 'subagent_session'
        | 'internal_error'
      readonly message: string
    }

export type ScheduleUpdateResult =
  | { readonly id: string; readonly updated: boolean; readonly record: ScheduleRecord }
  | {
      readonly id: string
      readonly updated: false
      readonly code: 'schedule_not_found' | 'schedule_ended' | 'schedule_conflict'
    }
  | Exclude<ScheduleMutationFailure, { readonly id: string }>

export type ScheduleDeleteResult =
  | { readonly id: string; readonly deleted: true }
  | { readonly id: string; readonly deleted: false; readonly code: 'schedule_not_found' }
  | {
      readonly code:
        | 'invalid_prompt'
        | 'invalid_selector'
        | 'invalid_rule'
        | 'invalid_time_zone'
        | 'not_future'
        | 'time_out_of_range'
        | 'frequency_too_high'
        | 'internal_error'
      readonly message: string
    }

/** Domain port for the DSH Host's read, update, and delete Schedule surface. */
export interface ScheduleRepository {
  /** All retained tasks, including inactive tasks, bound to their original Sessions. */
  catalog(signal?: AbortSignal): Promise<readonly ScheduleCatalogEntry[]>
  /** Active tasks for one Session, without activating its Agent. */
  list(sessionId: string, signal?: AbortSignal): Promise<readonly ScheduleRecord[]>
  history(request: ScheduleHistoryRequest, signal?: AbortSignal): Promise<ScheduleHistoryResult>
  update(request: ScheduleUpdateRequest, signal?: AbortSignal): Promise<ScheduleUpdateResult>
  delete(sessionId: string, id: string, signal?: AbortSignal): Promise<ScheduleDeleteResult>
}
