import { describe, expect, it } from 'vitest'
import type { ScheduleRecord } from '@dsh-vscode/domain'
import type { DshTransport } from '../src/contracts.js'
import { Rc221AutomationRepository } from '../src/versions/rc221/automation-repository.js'
import { Rc172ScheduleRepository } from '../src/versions/rc172/schedule-repository.js'

interface RemoteCall {
  readonly endpoint: string
  readonly args: Readonly<Record<string, unknown>>
  readonly signal: AbortSignal | undefined
}

function recordingTransport(responses: readonly unknown[]): {
  readonly transport: DshTransport
  readonly calls: RemoteCall[]
} {
  const pending = [...responses]
  const calls: RemoteCall[] = []
  const transport: DshTransport = {
    request: <TResponse>() => Promise.reject<TResponse>(new Error('Schedule tests issue no ordinary RPC')),
    remoteRequest: <TResponse>(
      endpoint: string,
      args: Readonly<Record<string, unknown>>,
      signal?: AbortSignal,
    ): Promise<TResponse> =>
      Promise.resolve().then(() => {
        calls.push({ endpoint, args, signal })
        signal?.throwIfAborted()
        if (pending.length === 0) throw new Error('unexpected Schedule Remote request')
        return pending.shift() as TResponse
      }),
    openEventStream: async function* () {
      /* Schedule queries do not open their own streams. */
    },
    close: () => Promise.resolve(),
  }
  return { transport, calls }
}

const at = {
  id: 'schedule-at',
  kind: 'at',
  title: 'One time',
  prompt: '[redacted prompt]',
  scheduledAt: '2026-10-02T09:00:00.000Z',
} as const satisfies ScheduleRecord
describe('Host automation migration', () => {
  const task = { ...at, status: 'active', target: { kind: 'new', create: { cwd: '/example' } } }
  it('binds new and edited environment tasks by id, never by the shared path', async () => {
    const bound = { ...task, target: { kind: 'new', create: { workspaceId: 'w2' } } }
    const { transport, calls } = recordingTransport(
      [[bound, task], bound, bound].map((value) => ({ ok: true, value })),
    )
    const repo = new Rc221AutomationRepository(transport, 'workspaceId')
    const catalog = await repo.catalog()
    expect(catalog[0]?.workspaceId).toBe('w2')
    expect(catalog[1]).not.toHaveProperty('cwd')
    const fields = { title: task.title, prompt: task.prompt, target: 'new' as const, workspaceId: 'w2' }
    await repo.execute({ ...fields, action: 'create', timing: { kind: 'after', seconds: 60 } }, '/example')
    await repo.execute({ ...fields, action: 'update', id: task.id, revision: null }, '/example')
    expect(calls[1]?.args).toMatchObject({ request: { target: bound.target } })
    expect(calls[2]?.args).toMatchObject({ request: { patch: { target: bound.target } } })
    expect(JSON.stringify(calls)).not.toContain('/example')
  })
  it('uses typed create and optimistic edit requests without session-bound writes', async () => {
    const { transport, calls } = recordingTransport([
      { ok: true, value: task },
      { ok: true, value: { id: task.id, code: 'schedule_conflict' } },
    ])
    const repo = new Rc221AutomationRepository(transport)
    await repo.execute(
      {
        action: 'create',
        workspaceId: 'w',
        title: task.title,
        prompt: task.prompt,
        timing: { kind: 'daily', time: '09:00:00', timeZone: 'UTC' },
        target: 'new',
      },
      '/example',
    )
    expect(calls[0]).toMatchObject({
      endpoint: 'schedule/create',
      args: {
        request: {
          target: task.target,
          timing: { kind: 'daily', daily: { time: '09:00:00', time_zone: 'UTC' } },
        },
      },
    })
    expect(await repo.execute({ action: 'pause', id: task.id, revision: null }, undefined)).toBe('conflict')
    expect(calls[1]).toMatchObject({
      endpoint: 'schedule/edit',
      args: { request: { id: task.id, action: 'update', expectedUpdatedAt: null, patch: { active: false } } },
    })
  })
  it('creates a reusable new_once task with the selected workspace', async () => {
    const { transport, calls } = recordingTransport([
      {
        ok: true,
        value: { ...task, target: { kind: 'new_once', sessionId: 'reserved', create: { cwd: '/example' } } },
      },
    ])
    const repo = new Rc221AutomationRepository(transport)
    await expect(
      repo.execute(
        {
          action: 'create',
          workspaceId: 'w',
          title: task.title,
          prompt: task.prompt,
          timing: { kind: 'weekly', weekdays: [3, 5], time: '17:30:00', timeZone: 'Asia/Shanghai' },
          target: 'new_once',
        },
        '/example',
      ),
    ).resolves.toBe('changed')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      endpoint: 'schedule/create',
      args: { request: { target: { kind: 'new_once', create: { cwd: '/example' } } } },
    })
  })

  it('projects RRULE tasks and rejects a malformed target', async () => {
    const { transport } = recordingTransport([
      {
        ok: true,
        value: [
          {
            ...task,
            kind: 'rrule',
            rrule: 'RRULE:FREQ=DAILY',
            target: { ...task.target, kind: 'new_once', sessionId: 'reserved' },
          },
        ],
      },
      { ok: true, value: [{ ...task, target: null }] },
    ])
    const repo = new Rc221AutomationRepository(transport)
    const tasks = await repo.catalog()
    expect(tasks).toMatchObject([{ record: { kind: 'rrule' }, target: 'new_once', cwd: '/example' }])
    expect(tasks[0]).not.toHaveProperty('sessionId')
    await expect(repo.catalog()).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' })
  })

  const rrule = 'DTSTART;TZID=Asia/Shanghai:20261221T173000\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO,FR'
  const ruleTask = { ...task, kind: 'rrule', rrule }

  it('creates guided RRULE timing and sends it verbatim', async () => {
    const { transport, calls } = recordingTransport([
      {
        ok: true,
        value: {
          ...ruleTask,
          target: { kind: 'new_once', sessionId: 'reserved', create: { cwd: '/example' } },
        },
      },
    ])
    const repo = new Rc221AutomationRepository(transport)
    await expect(
      repo.execute(
        {
          action: 'create',
          workspaceId: 'w',
          title: task.title,
          prompt: task.prompt,
          timing: { kind: 'rrule', rrule },
          target: 'new_once',
        },
        '/example',
      ),
    ).resolves.toBe('changed')
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ endpoint: 'schedule/create' })
    expect(calls[0]?.args).toEqual({
      request: {
        title: task.title,
        prompt: task.prompt,
        timing: { kind: 'rrule', rrule },
        target: { kind: 'new_once', create: { cwd: '/example' } },
      },
    })
  })

  it('sends the destination workspace and guided RRULE timing in an optimistic edit', async () => {
    const revision = '2026-10-01T08:00:00.000Z'
    const { transport, calls } = recordingTransport([
      {
        ok: true,
        value: {
          ...ruleTask,
          title: 'Edited',
          updatedAt: '2026-12-22T00:00:00.000Z',
          target: { kind: 'new_once', sessionId: 'reserved', create: { cwd: '/second' } },
        },
      },
    ])
    const repo = new Rc221AutomationRepository(transport)
    await expect(
      repo.execute(
        {
          action: 'update',
          id: task.id,
          revision,
          title: 'Edited',
          prompt: task.prompt,
          timing: { kind: 'rrule', rrule },
          target: 'new_once',
          workspaceId: 'w',
        },
        '/second',
      ),
    ).resolves.toBe('changed')
    expect(calls).toHaveLength(1)
    expect(calls[0]?.endpoint).toBe('schedule/edit')
    expect(calls[0]?.args).toEqual({
      request: {
        id: task.id,
        action: 'update',
        expectedUpdatedAt: revision,
        patch: {
          title: 'Edited',
          prompt: task.prompt,
          timing: { kind: 'rrule', rrule },
          target: { kind: 'new_once', create: { cwd: '/second' } },
        },
      },
    })
  })

  it('maps new and linked-session destinations to their typed edit target', async () => {
    const { transport, calls } = recordingTransport([
      { ok: true, value: { ...task, title: 'Fresh every run' } },
      {
        ok: true,
        value: { ...task, title: 'Keep linked', target: { kind: 'session', sessionId: 'session-bound' } },
      },
    ])
    const repo = new Rc221AutomationRepository(transport)
    const base = {
      action: 'update',
      id: task.id,
      revision: null,
      title: 'Fresh every run',
      prompt: task.prompt,
    } as const
    await expect(repo.execute({ ...base, target: 'new' }, '/another-workspace')).resolves.toBe('changed')
    expect(calls[0]?.args).toEqual({
      request: {
        id: task.id,
        action: 'update',
        expectedUpdatedAt: null,
        patch: {
          title: base.title,
          prompt: base.prompt,
          target: { kind: 'new', create: { cwd: '/another-workspace' } },
        },
      },
    })
    await expect(
      repo.execute(
        { ...base, title: 'Keep linked', target: 'session', sessionId: 'session-bound' },
        undefined,
      ),
    ).resolves.toBe('changed')
    expect(calls[1]?.args).toEqual({
      request: {
        id: task.id,
        action: 'update',
        expectedUpdatedAt: null,
        patch: {
          title: 'Keep linked',
          prompt: task.prompt,
          target: { kind: 'session', sessionId: 'session-bound' },
        },
      },
    })
  })

  it('keeps destination and timing out of text-only edits', async () => {
    const { transport, calls } = recordingTransport([{ ok: true, value: { ...task, title: 'Renamed' } }])
    const repo = new Rc221AutomationRepository(transport)
    await expect(
      repo.execute(
        { action: 'update', id: task.id, revision: null, title: 'Renamed', prompt: task.prompt },
        undefined,
      ),
    ).resolves.toBe('changed')
    expect(calls[0]?.args).toEqual({
      request: {
        id: task.id,
        action: 'update',
        expectedUpdatedAt: null,
        patch: { title: 'Renamed', prompt: task.prompt },
      },
    })
  })

  it('rejects destination edits without a workspace path or linked session id', async () => {
    const { transport, calls } = recordingTransport([])
    const repo = new Rc221AutomationRepository(transport)
    const base = {
      action: 'update',
      id: task.id,
      revision: null,
      title: 'Edited',
      prompt: task.prompt,
    } as const
    await expect(repo.execute({ ...base, target: 'new_once' }, undefined)).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })
    await expect(repo.execute({ ...base, target: 'new' }, '')).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })
    await expect(repo.execute({ ...base, target: 'session' }, undefined)).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })
    await expect(
      repo.execute({ ...base, target: 'session', sessionId: '' }, undefined),
    ).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })
    expect(calls).toHaveLength(0)
  })
})
const after = {
  ...at,
  id: 'schedule-after',
  kind: 'after',
  afterSeconds: 120,
} as const satisfies ScheduleRecord
const every = {
  ...at,
  id: 'schedule-every',
  kind: 'every',
  everySeconds: 60,
} as const satisfies ScheduleRecord
const daily = {
  ...at,
  id: 'schedule-daily',
  kind: 'daily',
  time: '09:00:00',
  timeZone: 'UTC',
} as const satisfies ScheduleRecord
const weekly = {
  ...at,
  id: 'schedule-weekly',
  kind: 'weekly',
  time: '09:00:00',
  timeZone: 'Europe/Paris',
  weekdays: [1, 3, 5],
} as const satisfies ScheduleRecord
const cron = {
  ...at,
  id: 'schedule-cron',
  kind: 'cron',
  expression: '0 9 * * 1',
  timeZone: 'UTC',
} as const satisfies ScheduleRecord

describe('DSH 0.1.7-rc.2 Schedule Remote contract', () => {
  it('projects all catalog record variants, original bindings, and delivery receipts', async () => {
    const { transport, calls } = recordingTransport([
      {
        ok: true,
        value: [
          { ...at, sessionId: 'session-1', status: 'active' },
          { ...after, sessionId: 'session-1', status: 'active' },
          { ...every, sessionId: 'session-2', status: 'active' },
          { ...daily, sessionId: 'session-2', status: 'active' },
          { ...weekly, sessionId: 'session-3', status: 'inactive' },
          {
            ...cron,
            sessionId: 'session-4',
            status: 'inactive',
            lastDelivery: {
              scheduledAt: '2026-10-01T09:00:00.000Z',
              deliveredAt: '2026-10-01T09:00:01.000Z',
              messageId: 'message-1',
            },
          },
        ],
      },
    ])
    const signal = new AbortController().signal

    await expect(new Rc172ScheduleRepository(transport).catalog(signal)).resolves.toMatchObject([
      { id: 'schedule-at', kind: 'at', sessionId: 'session-1', status: 'active' },
      { id: 'schedule-after', kind: 'after', afterSeconds: 120 },
      { id: 'schedule-every', kind: 'every', everySeconds: 60 },
      { id: 'schedule-daily', kind: 'daily', timeZone: 'UTC' },
      { id: 'schedule-weekly', kind: 'weekly', weekdays: [1, 3, 5], status: 'inactive' },
      { id: 'schedule-cron', kind: 'cron', lastDelivery: { messageId: 'message-1' } },
    ])
    expect(calls).toEqual([{ endpoint: 'schedule/catalog', args: {}, signal }])
  })

  it('reads active Session records without a Host catalog binding', async () => {
    const { transport, calls } = recordingTransport([{ ok: true, value: [every] }])
    const signal = new AbortController().signal

    await expect(new Rc172ScheduleRepository(transport).list('session-7', signal)).resolves.toEqual([every])
    expect(calls).toEqual([{ endpoint: 'schedule/list', args: { sessionId: 'session-7' }, signal }])
  })

  it('enforces the RC2 one-minute minimum when reading and writing recurring rules', async () => {
    const invalidCatalog = recordingTransport([{ ok: true, value: [{ ...every, everySeconds: 59 }] }])
    await expect(new Rc172ScheduleRepository(invalidCatalog.transport).catalog()).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })

    const invalidChange = recordingTransport([])
    await expect(
      new Rc172ScheduleRepository(invalidChange.transport).update({
        sessionId: 'session-1',
        id: every.id,
        expected: every,
        change: { kind: 'every', seconds: 59 },
      }),
    ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(invalidChange.calls).toEqual([])

    const invalidExpected = recordingTransport([])
    await expect(
      new Rc172ScheduleRepository(invalidExpected.transport).update({
        sessionId: 'session-1',
        id: every.id,
        expected: { ...every, everySeconds: 59 },
      }),
    ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(invalidExpected.calls).toEqual([])

    const invalidReceipt = recordingTransport([
      { ok: true, value: { id: every.id, updated: true, record: { ...every, everySeconds: 59 } } },
    ])
    await expect(
      new Rc172ScheduleRepository(invalidReceipt.transport).update({
        sessionId: 'session-1',
        id: every.id,
        expected: every,
      }),
    ).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' })
  })

  it('loads bounded history pages with exclusive cursors and preserves retention facts', async () => {
    const { transport, calls } = recordingTransport([
      {
        ok: true,
        value: {
          id: 'schedule-weekly',
          records: [
            {
              scheduledAt: '2026-10-01T09:00:00.000Z',
              deliveredAt: '2026-10-01T09:00:01.000Z',
              messageId: 'message-9',
              prompt: '[redacted saved prompt]',
            },
          ],
          earlierRecordsUnavailable: true,
          earlierRecordsPruned: false,
          retention: { days: 30, records: 500 },
          nextBefore: 'message-9',
        },
      },
    ])
    const signal = new AbortController().signal

    await expect(
      new Rc172ScheduleRepository(transport).history(
        { sessionId: 'session-3', id: 'schedule-weekly', limit: 20, before: 'message-10' },
        signal,
      ),
    ).resolves.toMatchObject({
      id: 'schedule-weekly',
      earlierRecordsUnavailable: true,
      retention: { days: 30, records: 500 },
      nextBefore: 'message-9',
    })
    expect(calls).toEqual([
      {
        endpoint: 'schedule/history',
        args: { sessionId: 'session-3', id: 'schedule-weekly', limit: 20, before: 'message-10' },
        signal,
      },
    ])
  })

  it('maps an update to the complete expected record and the exact rc.2 timing selector', async () => {
    const updated = { ...weekly, time: '10:30:00', weekdays: [2, 4] }
    const request = {
      sessionId: 'session-3',
      id: 'schedule-weekly',
      expected: weekly,
      title: 'Updated title',
      prompt: '[redacted replacement prompt]',
      change: {
        kind: 'weekly' as const,
        time: '10:30:00',
        timeZone: 'Europe/Paris',
        weekdays: [2, 4],
      },
    }
    const { transport, calls } = recordingTransport([
      { ok: true, value: { id: request.id, updated: true, record: updated } },
    ])
    const signal = new AbortController().signal

    await expect(new Rc172ScheduleRepository(transport).update(request, signal)).resolves.toEqual({
      id: request.id,
      updated: true,
      record: updated,
    })
    expect(calls).toEqual([
      {
        endpoint: 'schedule/update',
        args: {
          sessionId: 'session-3',
          id: 'schedule-weekly',
          expected: weekly,
          title: 'Updated title',
          prompt: '[redacted replacement prompt]',
          change: {
            kind: 'weekly',
            weekly: { time: '10:30:00', time_zone: 'Europe/Paris', weekdays: [2, 4] },
          },
        },
        signal,
      },
    ])
  })

  it('forwards a compare-only update and maps the unchanged current record', async () => {
    const request = {
      sessionId: 'session-3',
      id: weekly.id,
      expected: weekly,
    }
    const { transport, calls } = recordingTransport([
      { ok: true, value: { id: weekly.id, updated: false, record: weekly } },
    ])

    await expect(new Rc172ScheduleRepository(transport).update(request)).resolves.toEqual({
      id: weekly.id,
      updated: false,
      record: weekly,
    })
    expect(calls).toEqual([
      {
        endpoint: 'schedule/update',
        args: { sessionId: 'session-3', id: weekly.id, expected: weekly },
        signal: undefined,
      },
    ])
  })

  it('translates local-time input and every-seconds selectors without inventing create', async () => {
    const atTransport = recordingTransport([
      { ok: true, value: { id: 'schedule-at', updated: true, record: at } },
    ])
    const atRepository = new Rc172ScheduleRepository(atTransport.transport)
    await atRepository.update({
      sessionId: 'session-1',
      id: 'schedule-at',
      expected: at,
      change: { kind: 'at', at: { date: '2026-10-03', time: '10:15:00', timeZone: 'Europe/Paris' } },
    })
    expect(atTransport.calls[0]?.args).toMatchObject({
      change: { kind: 'at', at: { date: '2026-10-03', time: '10:15:00', time_zone: 'Europe/Paris' } },
    })

    const everyTransport = recordingTransport([
      { ok: true, value: { id: 'schedule-every', updated: true, record: every } },
    ])
    await new Rc172ScheduleRepository(everyTransport.transport).update({
      sessionId: 'session-2',
      id: 'schedule-every',
      expected: every,
      change: { kind: 'every', seconds: 60 },
    })
    expect(everyTransport.calls[0]?.args).toMatchObject({
      change: { kind: 'every', every_seconds: 60 },
    })
    expect([...atTransport.calls, ...everyTransport.calls].map(({ endpoint }) => endpoint)).not.toContain(
      'schedule/create',
    )
  })

  it('maps daily and cron timing changes with explicit IANA zones', async () => {
    const dailyTransport = recordingTransport([
      { ok: true, value: { id: 'schedule-daily', updated: true, record: daily } },
    ])
    await new Rc172ScheduleRepository(dailyTransport.transport).update({
      sessionId: 'session-daily',
      id: daily.id,
      expected: daily,
      change: { kind: 'daily', time: '08:45:00', timeZone: 'Asia/Shanghai' },
    })
    expect(dailyTransport.calls[0]?.args).toMatchObject({
      change: { kind: 'daily', daily: { time: '08:45:00', time_zone: 'Asia/Shanghai' } },
    })

    const cronTransport = recordingTransport([
      { ok: true, value: { id: 'schedule-cron', updated: true, record: cron } },
    ])
    await new Rc172ScheduleRepository(cronTransport.transport).update({
      sessionId: 'session-cron',
      id: cron.id,
      expected: cron,
      change: { kind: 'cron', expression: '30 8 * * 1-5', timeZone: 'America/New_York' },
    })
    expect(cronTransport.calls[0]?.args).toMatchObject({
      change: { kind: 'cron', cron: { expression: '30 8 * * 1-5', time_zone: 'America/New_York' } },
    })
  })

  it("deletes through the task's original Session binding", async () => {
    const { transport, calls } = recordingTransport([
      { ok: true, value: { id: 'schedule-cron', deleted: true } },
    ])
    const signal = new AbortController().signal

    await expect(
      new Rc172ScheduleRepository(transport).delete('session-4', 'schedule-cron', signal),
    ).resolves.toEqual({
      id: 'schedule-cron',
      deleted: true,
    })
    expect(calls).toEqual([
      { endpoint: 'schedule/delete', args: { sessionId: 'session-4', id: 'schedule-cron' }, signal },
    ])
  })

  it('preserves non-mutating misses and validates remote result ownership', async () => {
    const { transport } = recordingTransport([
      { ok: true, value: { id: 'schedule-1', updated: false, record: { ...at, id: 'schedule-1' } } },
      { ok: true, value: { id: 'schedule-1', updated: false, code: 'schedule_not_found' } },
      { ok: true, value: { id: 'schedule-1', updated: false, code: 'schedule_ended' } },
      { ok: true, value: { id: 'schedule-1', updated: false, code: 'schedule_conflict' } },
      { ok: true, value: { id: 'schedule-other', deleted: true } },
      { ok: true, value: { id: 'schedule-1', code: 'delivery_cursor_not_found' } },
    ])
    const repository = new Rc172ScheduleRepository(transport)
    const request = {
      sessionId: 'session-1',
      id: 'schedule-1',
      expected: { ...at, id: 'schedule-1' },
      title: 'x',
    }

    await expect(repository.update(request)).resolves.toEqual({
      id: 'schedule-1',
      updated: false,
      record: { ...at, id: 'schedule-1' },
    })
    await expect(repository.update(request)).resolves.toEqual({
      id: 'schedule-1',
      updated: false,
      code: 'schedule_not_found',
    })
    await expect(repository.update(request)).resolves.toEqual({
      id: 'schedule-1',
      updated: false,
      code: 'schedule_ended',
    })
    await expect(repository.update(request)).resolves.toEqual({
      id: 'schedule-1',
      updated: false,
      code: 'schedule_conflict',
    })
    await expect(repository.delete('session-1', 'schedule-1')).rejects.toMatchObject({
      code: 'PROTOCOL_ERROR',
    })
    await expect(
      repository.history({ sessionId: 'session-1', id: 'schedule-1', limit: 20 }),
    ).resolves.toEqual({
      id: 'schedule-1',
      code: 'delivery_cursor_not_found',
    })
  })

  it('rejects invalid identifiers before transport and forwards cancellation', async () => {
    const { transport, calls } = recordingTransport([{ ok: true, value: [] }])
    const repository = new Rc172ScheduleRepository(transport)

    await expect(repository.list(' ')).rejects.toMatchObject({ code: 'INVALID_CONFIGURATION' })
    expect(calls).toEqual([])

    const controller = new AbortController()
    controller.abort()
    await expect(repository.catalog(controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls[0]?.signal).toBe(controller.signal)
  })

  it('rejects malformed variants, history pages, and update records without exposing response data', async () => {
    const { transport } = recordingTransport([
      { ok: true, value: [{ ...at, kind: 'weekly' }] },
      {
        ok: true,
        value: {
          id: 'schedule-1',
          records: [],
          earlierRecordsUnavailable: false,
          earlierRecordsPruned: false,
          retention: { days: -1, records: 20 },
        },
      },
      { ok: true, value: { id: 'schedule-1', updated: true, record: { ...at, id: 'schedule-other' } } },
    ])
    const repository = new Rc172ScheduleRepository(transport)

    const catalogError = await repository.catalog().catch((error: unknown) => error)
    expect(catalogError).toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(catalogError).toHaveProperty('message', 'DSH returned a malformed rc172 Schedule catalog entry.')
    const historyError = await repository
      .history({ sessionId: 'session-1', id: 'schedule-1', limit: 20 })
      .catch((error: unknown) => error)
    expect(historyError).toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(historyError).toHaveProperty('message', 'DSH returned a malformed rc172 Schedule history page.')
    const updateError = await repository
      .update({
        sessionId: 'session-1',
        id: 'schedule-1',
        expected: { ...at, id: 'schedule-1' },
        title: 'New',
      })
      .catch((error: unknown) => error)
    expect(updateError).toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(updateError).toHaveProperty('message', 'DSH returned a malformed rc172 Schedule update result.')
  })

  it('maps a failed Remote envelope to a safe AppError without copying DSH details', async () => {
    const { transport } = recordingTransport([
      {
        ok: false,
        error: {
          code: 'invalid-time-zone',
          message: 'private upstream diagnostic',
          details: { prompt: '[redacted]' },
        },
      },
    ])

    const error = await new Rc172ScheduleRepository(transport).catalog().catch((reason: unknown) => reason)
    expect(error).toMatchObject({
      code: 'INVALID_CONFIGURATION',
      context: { rpcCode: 'invalid-time-zone' },
    })
    expect(error).toHaveProperty(
      'message',
      'The DSH time zone is invalid. Details: private upstream diagnostic',
    )
    expect((error as Error).message).not.toContain('sensitive prompt')
  })
})
