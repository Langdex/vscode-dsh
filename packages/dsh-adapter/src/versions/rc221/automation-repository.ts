import { z } from 'zod'
import {
  AppError,
  type AutomationAction,
  type AutomationRepository,
  type AutomationTiming,
  type Automation,
  type ScheduleHistoryResult,
} from '@dsh-vscode/domain'
import type { DshTransport } from '../../contracts.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import { scheduleRecord, historyPage, toRemoteTimingChange } from '../rc172/schedule-repository.js'

const stamp = z.string().datetime()
const id = z.string().min(1).max(256)
const create = z.object({ cwd: z.string().min(1).optional() })
const metadata = z.object({
  target: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('session'), sessionId: id }),
    z.object({ kind: z.literal('new_once'), sessionId: id, create }),
    z.object({ kind: z.literal('new'), create }),
  ]),
  status: z.enum(['active', 'paused', 'ended']),
  updatedAt: stamp.optional(),
  executionActive: z.boolean().optional(),
  lastDelivery: z.object({ deliveredAt: stamp }).optional(),
})
const recurrence = z.object({
  kind: z.literal('rrule'),
  id,
  title: z.string().min(1).max(120),
  prompt: z.string().min(1),
  scheduledAt: stamp,
  rrule: z.string().min(1).max(16384),
})
function malformed(): never {
  throw new AppError({ code: 'PROTOCOL_ERROR', message: 'Invalid automation response.', retryable: false })
}
function project(value: unknown): Automation & { cwd?: string } {
  const parsed = metadata.safeParse(value)
  if (!parsed.success) return malformed()
  const { target, status, updatedAt, executionActive, lastDelivery } = parsed.data
  const rule = recurrence.safeParse(value)
  return {
    record: rule.success ? rule.data : scheduleRecord(value),
    status,
    revision: updatedAt ?? null,
    running: executionActive === true,
    target: target.kind,
    ...(target.kind === 'session' ? { sessionId: target.sessionId } : {}),
    ...('create' in target && target.create.cwd !== undefined ? { cwd: target.create.cwd } : {}),
    ...(lastDelivery ? { lastDelivery: lastDelivery.deliveredAt } : {}),
  }
}
function wireTiming(value: AutomationTiming): Record<string, unknown> {
  return value.kind === 'after'
    ? { kind: 'after', after_seconds: value.seconds }
    : toRemoteTimingChange(value)
}
export class Rc221AutomationRepository implements AutomationRepository {
  constructor(private readonly transport: DshTransport) {}
  private async call(method: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    return unwrapRpcResultValue<unknown>(await this.transport.remoteRequest(method, args, signal), method)
  }
  async catalog(signal?: AbortSignal): Promise<readonly (Automation & { cwd?: string })[]> {
    const result = await this.call('schedule/catalog', {}, signal)
    if (!Array.isArray(result)) return malformed()
    return result.map(project)
  }
  async execute(
    action: AutomationAction,
    cwd: string | undefined,
    signal?: AbortSignal,
  ): Promise<ScheduleHistoryResult | 'changed' | 'pending' | 'conflict'> {
    if (action.action === 'create') {
      if (!cwd) return malformed()
      project(
        await this.call(
          'schedule/create',
          {
            request: {
              title: action.title,
              prompt: action.prompt,
              timing: wireTiming(action.timing),
              target: { kind: 'new', create: { cwd } },
            },
          },
          signal,
        ),
      )
      return 'changed'
    }
    const { id } = action
    const edit = { id, expectedUpdatedAt: 'revision' in action ? action.revision : null }
    const result =
      action.action === 'history'
        ? await this.call('schedule/history', { request: { id, limit: 30 } }, signal)
        : action.action === 'run'
          ? await this.call('schedule/run', { request: { id } }, signal)
          : await this.call(
              'schedule/edit',
              {
                request:
                  action.action === 'delete'
                    ? { ...edit, action: 'delete' }
                    : {
                        ...edit,
                        action: 'update',
                        patch:
                          action.action === 'update'
                            ? {
                                title: action.title,
                                prompt: action.prompt,
                                ...(action.timing ? { timing: wireTiming(action.timing) } : {}),
                              }
                            : { active: action.action === 'resume' },
                      },
              },
              signal,
            )
    if (!result || typeof result !== 'object' || !('id' in result) || result.id !== id) return malformed()
    if ('code' in result) {
      if (result.code === 'schedule_execution_pending') return 'pending'
      if (result.code === 'schedule_conflict' || result.code === 'schedule_not_found') return 'conflict'
      return malformed()
    }
    if (action.action === 'history') return historyPage({ ...result })
    if (action.action === 'delete') {
      if (!('deleted' in result) || result.deleted !== true) return malformed()
    } else project(result)
    return 'changed'
  }
}
