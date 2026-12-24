import { describe, expect, it, vi } from 'vitest'
import type { Automation } from '@dsh-vscode/domain'

import {
  automationDraftTiming,
  draftFromTask,
  editorDraftChanged,
  editorTimingChanged,
  editorValidation,
  initialEditorDraft,
  type EditorDraft,
} from './automation-editor-model.js'

vi.mock(import('./schedule-model.js'), async (original) => ({
  ...(await original()),
  systemTimeZone: () => 'Asia/Shanghai',
}))

const NOW = Date.parse('2026-12-22T13:01:40.000Z') // 21:01:40 in Asia/Shanghai
const ZONE = 'Asia/Shanghai'

function draft(overrides: Partial<EditorDraft> = {}): EditorDraft {
  return { ...initialEditorDraft(NOW, ZONE), title: 'Task', prompt: 'Prompt', ...overrides }
}

function task(record: Automation['record'], target: Automation['target'] = 'session'): Automation {
  return {
    record,
    status: 'active',
    revision: '2026-12-21T09:37:10.061Z',
    target,
    ...(target === 'session' ? { sessionId: 'session-linked' } : {}),
    running: false,
  }
}

describe('automation editor model', () => {
  it('defaults to a reusable one-shot task one hour ahead, truncated to the minute', () => {
    const initial = initialEditorDraft(NOW, ZONE)
    expect(initial).toEqual({
      title: '',
      prompt: '',
      target: 'new_once',
      sessionId: '',
      repeat: 'once',
      date: '2026-12-22',
      time: '22:01:00',
      timeZone: 'Asia/Shanghai',
      interval: '1',
      everySeconds: '60',
      afterSeconds: '300',
      weekdays: [2],
      monthDay: '22',
      cronExpression: '0 9 * * 1',
    })
    expect(initialEditorDraft(Date.parse('2026-12-31T15:30:10.000Z'), 'UTC')).toMatchObject({
      date: '2026-12-31',
      time: '16:30:00',
      weekdays: [4],
      monthDay: '31',
    })
  })

  it('builds each guided RRULE in the DSH shape', () => {
    const anchor = 'DTSTART;TZID=Asia/Shanghai:20261222T220100'
    const cases: ReadonlyArray<readonly [Partial<EditorDraft>, string]> = [
      [
        { repeat: 'once', date: '2026-12-23', time: '09:05:30' },
        'DTSTART;TZID=Asia/Shanghai:20261223T090530\nRRULE:FREQ=DAILY;COUNT=1',
      ],
      [{ repeat: 'minutely', interval: '5' }, `${anchor}\nRRULE:FREQ=MINUTELY;INTERVAL=5`],
      [{ repeat: 'hourly', interval: '2' }, `${anchor}\nRRULE:FREQ=HOURLY;INTERVAL=2`],
      [
        { repeat: 'daily', interval: '2', time: '09:30:00' },
        'DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;INTERVAL=2;BYHOUR=9;BYMINUTE=30',
      ],
      [
        { repeat: 'daily', interval: '2', time: '09:30:15' },
        'DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;INTERVAL=2;BYHOUR=9;BYMINUTE=30',
      ],
      [
        { repeat: 'weekly', interval: '3', time: '17:30:45', weekdays: [5, 1, 3, 5] },
        'DTSTART;TZID=Asia/Shanghai:20261222T173045\nRRULE:FREQ=WEEKLY;INTERVAL=3;BYDAY=MO,WE,FR',
      ],
      [
        { repeat: 'monthly', interval: '2', time: '17:30:00', monthDay: '22' },
        'DTSTART;TZID=Asia/Shanghai:20261222T173000\nRRULE:FREQ=MONTHLY;INTERVAL=2;BYMONTHDAY=22,-1;BYSETPOS=1',
      ],
    ]
    for (const [overrides, expected] of cases)
      expect(automationDraftTiming(draft(overrides))).toEqual({ kind: 'rrule', rrule: expected })
  })

  it('anchors minute and hour intervals to the current minute only when saving', () => {
    const minute = draft({ repeat: 'minutely', interval: '5' })
    const now = Date.parse('2026-12-22T13:07:45.000Z')
    expect(automationDraftTiming(minute, { intervalFromNow: true, now })).toEqual({
      kind: 'rrule',
      rrule: 'DTSTART;TZID=Asia/Shanghai:20261222T210700\nRRULE:FREQ=MINUTELY;INTERVAL=5',
    })
    expect(automationDraftTiming(minute, { now })).toEqual({
      kind: 'rrule',
      rrule: 'DTSTART;TZID=Asia/Shanghai:20261222T220100\nRRULE:FREQ=MINUTELY;INTERVAL=5',
    })
    expect(
      automationDraftTiming(draft({ repeat: 'hourly', interval: '2', timeZone: 'UTC' }), {
        intervalFromNow: true,
        now,
      }),
    ).toEqual({
      kind: 'rrule',
      rrule: 'DTSTART;TZID=UTC:20261222T130700\nRRULE:FREQ=HOURLY;INTERVAL=2',
    })
    expect(editorTimingChanged(minute, draft({ repeat: 'minutely', interval: '5' }))).toBe(false)
    expect(editorTimingChanged(minute, draft({ repeat: 'minutely', interval: '6' }))).toBe(true)
  })

  it('marks saved-field changes without counting hidden values from other repeat modes', () => {
    const base = draft({ everySeconds: '60' })
    expect(editorDraftChanged(base, { ...base })).toBe(false)
    expect(editorDraftChanged({ ...base, title: 'Renamed' }, base)).toBe(true)
    expect(editorDraftChanged({ ...base, prompt: 'Other' }, base)).toBe(true)
    expect(editorDraftChanged({ ...base, target: 'new' }, base)).toBe(true)
    expect(editorDraftChanged({ ...base, time: '23:00:00' }, base)).toBe(true)
    // Values that belong to another repeat mode do not count while the guided timing is unchanged.
    expect(editorDraftChanged({ ...base, everySeconds: '3600' }, base)).toBe(false)
    const interval = draft({ repeat: 'minutely', interval: '5' })
    expect(editorDraftChanged({ ...interval, interval: '6' }, interval)).toBe(true)
    expect(editorDraftChanged({ ...interval, interval: '5' }, interval)).toBe(false)
    const weekly = draft({ repeat: 'weekly', weekdays: [3, 5] })
    expect(editorDraftChanged({ ...weekly, weekdays: [5, 3] }, weekly)).toBe(false)
    expect(editorDraftChanged({ ...weekly, weekdays: [1, 3, 5] }, weekly)).toBe(true)
  })

  it('maps delay, fixed interval and cron to their typed wire selectors', () => {
    expect(automationDraftTiming(draft({ repeat: 'after', afterSeconds: '90' }))).toEqual({
      kind: 'after',
      seconds: 90,
    })
    expect(automationDraftTiming(draft({ repeat: 'every', everySeconds: '3600' }))).toEqual({
      kind: 'every',
      seconds: 3600,
    })
    expect(automationDraftTiming(draft({ repeat: 'cron', cronExpression: '  0   9 * *  1 ' }))).toEqual({
      kind: 'cron',
      expression: '0 9 * * 1',
      timeZone: 'Asia/Shanghai',
    })
  })

  it('seeds the linked weekly task from its stored RRULE and keeps it unchanged until edited', () => {
    const linked = task({
      id: 'schedule-1',
      kind: 'rrule',
      title: '推荐家常菜做法',
      prompt: 'Prompt',
      scheduledAt: '2026-12-23T09:30:00.000Z',
      rrule: 'DTSTART;TZID=Asia/Shanghai:20261221T173000\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=WE,FR',
    })
    const seed = draftFromTask(linked, NOW)
    expect(seed).toMatchObject({
      title: '推荐家常菜做法',
      repeat: 'weekly',
      date: '2026-12-21',
      time: '17:30:00',
      weekdays: [3, 5],
      interval: '1',
      timeZone: 'Asia/Shanghai',
      target: 'session',
      sessionId: 'session-linked',
    })
    expect(editorTimingChanged(seed, seed)).toBe(false)
    expect(editorTimingChanged({ ...seed, title: '其他标题' }, seed)).toBe(false)
    expect(editorTimingChanged({ ...seed, time: '17:45:00' }, seed)).toBe(true)
    expect(automationDraftTiming(seed)).toEqual({
      kind: 'rrule',
      rrule: linked.record.kind === 'rrule' ? linked.record.rrule : '',
    })
  })

  it('keeps daily tasks on minute precision and leaves second-level rules as custom', () => {
    const daily = (rrule: string): Automation =>
      task({
        id: 's',
        kind: 'rrule',
        title: 'Task',
        prompt: 'Prompt',
        scheduledAt: '2026-12-23T09:30:00.000Z',
        rrule,
      })
    const implicit = draftFromTask(
      daily('DTSTART;TZID=Asia/Shanghai:20261222T100000\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=0'),
      NOW,
    )
    expect(implicit).toMatchObject({ repeat: 'daily', time: '10:00:00', interval: '1' })
    expect(editorDraftChanged(implicit, implicit)).toBe(false)
    const edited = { ...implicit, time: '10:15:30' }
    expect(editorDraftChanged(edited, implicit)).toBe(true)
    expect(automationDraftTiming(edited)).toEqual({
      kind: 'rrule',
      rrule: 'DTSTART;TZID=Asia/Shanghai:20261222T101500\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=15',
    })
    expect(editorDraftChanged({ ...edited, time: '10:00:00' }, implicit)).toBe(false)

    for (const rrule of [
      'DTSTART;TZID=Asia/Shanghai:20261222T100000\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=0;BYSECOND=15',
      'DTSTART;TZID=Asia/Shanghai:20261222T100000\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=0;BYSECOND=0',
      'DTSTART;TZID=Asia/Shanghai:20261222T100030\nRRULE:FREQ=DAILY;INTERVAL=1',
    ]) {
      expect(draftFromTask(daily(rrule), NOW)).toMatchObject({ repeat: 'cron', cronExpression: rrule })
    }

    for (const bysecond of ['60', '15,30', '*']) {
      const rrule = `DTSTART;TZID=Asia/Shanghai:20261222T100000\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=0;BYSECOND=${bysecond}`
      expect(draftFromTask(daily(rrule), NOW)).toMatchObject({ repeat: 'cron', cronExpression: rrule })
    }
  })

  it('round-trips guided rules and raw records', () => {
    const roundTrips: ReadonlyArray<Partial<EditorDraft>> = [
      { repeat: 'once', date: '2026-12-23', time: '09:05:30' },
      { repeat: 'minutely', interval: '5' },
      { repeat: 'hourly', interval: '2' },
      { repeat: 'daily', interval: '2', time: '09:30:00' },
      { repeat: 'weekly', interval: '3', time: '17:30:45', weekdays: [1, 3, 5] },
      { repeat: 'monthly', interval: '2', time: '17:30:00', monthDay: '31' },
    ]
    for (const overrides of roundTrips) {
      const original = draft(overrides)
      const timing = automationDraftTiming(original)
      expect(timing.kind).toBe('rrule')
      if (timing.kind !== 'rrule') continue
      const seeded = draftFromTask(
        task({
          id: 's',
          kind: 'rrule',
          title: 'Task',
          prompt: 'Prompt',
          scheduledAt: '2026-12-23T09:30:00.000Z',
          rrule: timing.rrule,
        }),
        NOW,
      )
      expect(automationDraftTiming(seeded)).toEqual(timing)
      expect(seeded.repeat).toBe(original.repeat)
      expect(seeded.time).toBe(original.time)
      if (original.repeat === 'weekly')
        expect([...seeded.weekdays].sort()).toEqual([...original.weekdays].sort())
      if (original.repeat === 'monthly') expect(seeded.monthDay).toBe(original.monthDay)
    }
    const base = { id: 's', title: 'Task', prompt: 'Prompt', scheduledAt: '2026-12-23T09:30:00.000Z' }
    expect(draftFromTask(task({ ...base, kind: 'after', afterSeconds: 90 }), NOW)).toMatchObject({
      repeat: 'after',
      afterSeconds: '90',
    })
    expect(draftFromTask(task({ ...base, kind: 'every', everySeconds: 3600 }), NOW)).toMatchObject({
      repeat: 'every',
      everySeconds: '3600',
    })
    expect(
      draftFromTask(task({ ...base, kind: 'daily', time: '09:00:00.000', timeZone: ZONE }), NOW),
    ).toMatchObject({ repeat: 'daily', time: '09:00:00', interval: '1' })
    expect(
      draftFromTask(
        task({ ...base, kind: 'weekly', time: '17:45:00.000', timeZone: ZONE, weekdays: [5] }),
        NOW,
      ),
    ).toMatchObject({ repeat: 'weekly', time: '17:45:00', weekdays: [5], date: '2026-12-23' })
    expect(
      draftFromTask(task({ ...base, kind: 'cron', expression: '0 9 * * 1', timeZone: 'UTC' }), NOW),
    ).toMatchObject({ repeat: 'cron', cronExpression: '0 9 * * 1', timeZone: 'UTC' })
    expect(draftFromTask(task({ ...base, kind: 'at' }), NOW)).toMatchObject({
      repeat: 'once',
      date: '2026-12-23',
      time: '17:30:00',
      timeZone: ZONE,
    })
  })

  it('keeps an unsupported stored rule unchanged and rejects it only when timing is edited', () => {
    const custom = 'DTSTART;TZID=UTC:20261221T090000\nRRULE:FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=1'
    const seeded = draftFromTask(
      task(
        {
          id: 's',
          kind: 'rrule',
          title: 'Task',
          prompt: 'Prompt',
          scheduledAt: '2026-12-23T09:30:00.000Z',
          rrule: custom,
        },
        'new',
      ),
      NOW,
    )
    expect(seeded).toMatchObject({
      repeat: 'cron',
      cronExpression: custom,
      timeZone: 'UTC',
      target: 'new',
      sessionId: '',
    })
    expect(editorTimingChanged(seeded, seeded)).toBe(false)
    expect(
      editorValidation(
        { ...seeded, title: 'Renamed' },
        { timingChanged: editorTimingChanged({ ...seeded, title: 'Renamed' }, seeded), now: NOW },
      ),
    ).toBeUndefined()
    const edited = { ...seeded, timeZone: 'Asia/Shanghai' }
    expect(editorTimingChanged(edited, seeded)).toBe(true)
    expect(editorValidation(edited, { timingChanged: editorTimingChanged(edited, seeded), now: NOW })).toBe(
      'schedules.create.validation.cron',
    )
  })

  it('validates required fields and timing values', () => {
    const valid = draft()
    expect(editorValidation(valid, { now: NOW })).toBeUndefined()
    expect(editorValidation({ ...valid, title: ' ' }, { now: NOW })).toBe('schedules.create.validation.title')
    expect(editorValidation({ ...valid, title: 'x'.repeat(121) }, { now: NOW })).toBe(
      'schedules.create.validation.titleLength',
    )
    expect(editorValidation({ ...valid, prompt: '' }, { now: NOW })).toBe(
      'schedules.create.validation.prompt',
    )
    expect(editorValidation({ ...valid, target: 'session', sessionId: '' }, { now: NOW })).toBe(
      'automation.editor.validation.session',
    )
    expect(editorValidation({ ...valid, date: '2026-12-22', time: '21:00:00' }, { now: NOW })).toBe(
      'schedules.create.validation.future',
    )
    expect(
      editorValidation(
        { ...valid, date: '2026-12-23', time: '09:00:00', timeZone: 'Mars/Base' },
        { now: NOW },
      ),
    ).toBe('schedules.create.validation.timeZone')
    const gap = draft({ date: '2026-03-08', time: '02:30:00', timeZone: 'America/New_York' })
    expect(editorValidation(gap, { now: Date.parse('2026-03-07T00:00:00Z') })).toBe(
      'schedules.create.validation.dstGap',
    )
    expect(editorValidation({ ...valid, repeat: 'after', afterSeconds: '0' }, { now: NOW })).toBe(
      'schedules.create.validation.after',
    )
    expect(editorValidation({ ...valid, repeat: 'after', afterSeconds: '1.5' }, { now: NOW })).toBe(
      'schedules.create.validation.after',
    )
    expect(editorValidation({ ...valid, repeat: 'every', everySeconds: '59' }, { now: NOW })).toBe(
      'schedules.create.validation.every',
    )
    expect(editorValidation({ ...valid, repeat: 'every', everySeconds: '60' }, { now: NOW })).toBeUndefined()
    for (const repeat of ['minutely', 'hourly', 'daily', 'weekly', 'monthly'] as const) {
      expect(editorValidation({ ...valid, repeat, interval: '0' }, { now: NOW })).toBe(
        'automation.editor.validation.interval',
      )
      expect(editorValidation({ ...valid, repeat, interval: '1.5' }, { now: NOW })).toBe(
        'automation.editor.validation.interval',
      )
      expect(editorValidation({ ...valid, repeat, interval: '2' }, { now: NOW })).toBeUndefined()
    }
    expect(editorValidation({ ...valid, repeat: 'daily', time: '25:00:00' }, { now: NOW })).toBe(
      'schedules.create.validation.time',
    )
    expect(editorValidation({ ...valid, repeat: 'daily', time: '09:30:15' }, { now: NOW })).toBeUndefined()
    expect(editorValidation({ ...valid, repeat: 'weekly', time: '09:00', weekdays: [] }, { now: NOW })).toBe(
      'schedules.create.validation.weekdays',
    )
    expect(editorValidation({ ...valid, repeat: 'weekly', time: '09:00', weekdays: [8] }, { now: NOW })).toBe(
      'schedules.create.validation.weekdays',
    )
    expect(editorValidation({ ...valid, repeat: 'monthly', monthDay: '32' }, { now: NOW })).toBe(
      'automation.editor.validation.monthDay',
    )
    expect(editorValidation({ ...valid, repeat: 'monthly', monthDay: '0' }, { now: NOW })).toBe(
      'automation.editor.validation.monthDay',
    )
    expect(editorValidation({ ...valid, repeat: 'cron', cronExpression: 'bad' }, { now: NOW })).toBe(
      'schedules.create.validation.cron',
    )
    expect(
      editorValidation({ ...valid, repeat: 'cron', cronExpression: '*/5 * * * *' }, { now: NOW }),
    ).toBeUndefined()
    expect(
      editorValidation(
        { ...valid, date: '2026-01-01', time: '00:00:00' },
        { timingChanged: false, now: NOW },
      ),
    ).toBeUndefined()
  })
})
