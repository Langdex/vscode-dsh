import type { Automation, AutomationTiming } from '@dsh-vscode/domain'

import {
  clockTime,
  parseWallClock,
  systemTimeZone,
  timeParts,
  validCron,
  validTimeZone,
  wallClockInstant,
} from './schedule-model.js'

/** Guided schedule choices offered by the DSH task editor. */
export type RepeatChoice =
  'after' | 'once' | 'every' | 'minutely' | 'hourly' | 'daily' | 'weekly' | 'monthly' | 'cron'

export type EditorTarget = 'session' | 'new_once' | 'new'

// `every` stays accepted for editing existing fixed-interval tasks, but is no longer offered for selection.
export const REPEAT_CHOICES: readonly RepeatChoice[] = [
  'after',
  'once',
  'minutely',
  'hourly',
  'daily',
  'weekly',
  'monthly',
  'cron',
]

/** Every editable value in the create and edit task drawer. */
export interface EditorDraft {
  readonly title: string
  readonly prompt: string
  readonly target: EditorTarget
  /** Bound Session retained while the destination stays `session`. */
  readonly sessionId: string
  readonly repeat: RepeatChoice
  readonly date: string
  readonly time: string
  readonly timeZone: string
  readonly interval: string
  readonly everySeconds: string
  readonly afterSeconds: string
  readonly weekdays: readonly number[]
  readonly monthDay: string
  readonly cronExpression: string
}

export interface DraftTimingOptions {
  readonly intervalFromNow?: boolean
  readonly now?: number
}

export interface EditorValidationOptions {
  /** False keeps an untouched stored rule authoritative during a content-only edit. */
  readonly timingChanged?: boolean
  readonly now?: number
}

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
const DTSTART =
  /^DTSTART(?:;TZID=([^:]+))?:([0-9]{4})([0-9]{2})([0-9]{2})T([0-9]{2})([0-9]{2})([0-9]{2})Z?$/mu
const RRULE_LINE = /^RRULE:([^\r\n]+)$/mu

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Normalize a guided clock value to `HH:MM:SS`. */
export function editorClock(value: string): string {
  return clockTime(value.trim()).slice(0, 8)
}

function weekdayOf(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  if (year === undefined || month === undefined || day === undefined) return 1
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return weekday === 0 ? 7 : weekday
}

function positiveInteger(value: string): boolean {
  return /^[1-9][0-9]*$/u.test(value) && Number.isSafeInteger(Number(value))
}

/** New-task defaults: one hour ahead, truncated to the minute in the device zone. */
export function initialEditorDraft(
  now: number = Date.now(),
  timeZone: string = systemTimeZone(),
): EditorDraft {
  const zone = validTimeZone(timeZone) ? timeZone : systemTimeZone()
  const parts = timeParts(new Date(now + 60 * 60_000).toISOString(), zone)
  const date = parts.date
  const time = `${parts.time.slice(0, 5)}:00`
  return {
    title: '',
    prompt: '',
    target: 'new_once',
    sessionId: '',
    repeat: 'once',
    date,
    time,
    timeZone: zone,
    interval: '1',
    everySeconds: '60',
    afterSeconds: '300',
    weekdays: [weekdayOf(date)],
    monthDay: String(Number(date.slice(8, 10))),
    cronExpression: '0 9 * * 1',
  }
}

interface ParsedRule {
  readonly zone: string
  readonly date: string
  readonly time: string
  readonly fields: ReadonlyMap<string, string>
}

function parseRule(rrule: string): ParsedRule | undefined {
  const start = DTSTART.exec(rrule.trim())
  if (start === null) return undefined
  const [, zone, year, month, day, hour, minute, second] = start
  if (year === undefined || month === undefined || day === undefined) return undefined
  if (hour === undefined || minute === undefined || second === undefined) return undefined
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined
  const line = RRULE_LINE.exec(rrule)?.[1]
  if (line === undefined) return undefined
  const fields = new Map<string, string>()
  for (const part of line.split(';')) {
    const separator = part.indexOf('=')
    if (separator <= 0 || separator === part.length - 1) return undefined
    const key = part.slice(0, separator)
    if (fields.has(key)) return undefined
    fields.set(key, part.slice(separator + 1))
  }
  return { zone: zone ?? 'UTC', date: `${year}-${month}-${day}`, time: `${hour}:${minute}:${second}`, fields }
}

function allowed(fields: ReadonlyMap<string, string>, names: readonly string[]): boolean {
  return [...fields.keys()].every((key) => names.includes(key))
}

function intervalField(fields: ReadonlyMap<string, string>): string | undefined {
  const value = fields.get('INTERVAL') ?? '1'
  return positiveInteger(value) ? value : undefined
}

function paddedClock(
  hour: string,
  minute: string,
): { readonly hour: string; readonly minute: string } | undefined {
  if (!/^[0-9]{1,2}$/u.test(hour) || !/^[0-9]{1,2}$/u.test(minute)) return undefined
  const hourValue = Number(hour)
  const minuteValue = Number(minute)
  if (hourValue > 23 || minuteValue > 59) return undefined
  return { hour: pad(hourValue), minute: pad(minuteValue) }
}

function fromRule(rrule: string): Partial<EditorDraft> & { readonly repeat: RepeatChoice } {
  const parsed = parseRule(rrule)
  if (parsed === undefined) return { repeat: 'cron', cronExpression: rrule }
  const { zone, date, time, fields } = parsed
  const custom: Partial<EditorDraft> & { readonly repeat: RepeatChoice } = {
    repeat: 'cron',
    cronExpression: rrule,
    timeZone: zone,
    date,
    time,
    weekdays: [weekdayOf(date)],
    monthDay: String(Number(date.slice(8, 10))),
  }
  const freq = fields.get('FREQ')
  if (fields.get('COUNT') === '1' && fields.size === 2 && freq === 'DAILY')
    return { ...custom, repeat: 'once', date, time, interval: '1' }
  if (fields.has('COUNT') || fields.has('UNTIL') || fields.has('BYSECOND')) return custom
  const interval = intervalField(fields)
  if (interval === undefined) return custom
  if (freq === 'MINUTELY' && allowed(fields, ['FREQ', 'INTERVAL']))
    return { ...custom, repeat: 'minutely', date, time, interval }
  if (freq === 'HOURLY' && allowed(fields, ['FREQ', 'INTERVAL']))
    return { ...custom, repeat: 'hourly', date, time, interval }
  if (freq === 'DAILY' && allowed(fields, ['FREQ', 'INTERVAL', 'BYHOUR', 'BYMINUTE', 'BYSETPOS'])) {
    const hasHour = fields.has('BYHOUR')
    const hasMinute = fields.has('BYMINUTE')
    const position = fields.get('BYSETPOS')
    if (hasHour !== hasMinute || (position !== undefined && position !== '1')) return custom
    // DSH's guided daily schedule only names hours and minutes; keep other anchors as custom rules.
    if (time.slice(6, 8) !== '00') return custom
    const hour = fields.get('BYHOUR') ?? time.slice(0, 2)
    const minute = fields.get('BYMINUTE') ?? time.slice(3, 5)
    const clock = paddedClock(hour, minute)
    if (clock === undefined) return custom
    return { ...custom, repeat: 'daily', time: `${clock.hour}:${clock.minute}:00`, interval }
  }
  if (freq === 'WEEKLY' && allowed(fields, ['FREQ', 'INTERVAL', 'BYDAY'])) {
    const codes = fields.get('BYDAY')?.split(',') ?? []
    const weekdays = codes.map((code) => WEEKDAY_CODES.indexOf(code as (typeof WEEKDAY_CODES)[number]) + 1)
    if (weekdays.length === 0 || weekdays.some((day) => day < 1)) return custom
    return { ...custom, repeat: 'weekly', time, interval, weekdays }
  }
  if (freq === 'MONTHLY' && allowed(fields, ['FREQ', 'INTERVAL', 'BYMONTHDAY', 'BYSETPOS'])) {
    if (fields.get('BYSETPOS') !== '1') return custom
    const byMonthDay = fields.get('BYMONTHDAY') ?? ''
    if (!/^[0-9]{1,2},-1$/u.test(byMonthDay)) return custom
    const day = Number(byMonthDay.split(',')[0])
    if (!Number.isInteger(day) || day < 1 || day > 31) return custom
    return { ...custom, repeat: 'monthly', time, interval, monthDay: String(day) }
  }
  return custom
}

/** Seed the editor from any stored timing without normalizing unsupported rules. */
export function draftFromTask(task: Automation, now: number = Date.now()): EditorDraft {
  const base = initialEditorDraft(now)
  const { record } = task
  const target: EditorTarget =
    task.target === 'session' && task.sessionId
      ? 'session'
      : task.target === 'session'
        ? 'new_once'
        : task.target
  const initial: EditorDraft = {
    ...base,
    title: record.title,
    prompt: record.prompt,
    target,
    sessionId: task.sessionId ?? '',
  }
  if (record.kind === 'rrule') return { ...initial, ...fromRule(record.rrule) }
  if (record.kind === 'after') {
    return { ...initial, repeat: 'after', afterSeconds: String(record.afterSeconds) }
  }
  if (record.kind === 'every') {
    return { ...initial, repeat: 'every', everySeconds: String(record.everySeconds) }
  }
  if (record.kind === 'at') {
    const zone = base.timeZone
    const parts = timeParts(record.scheduledAt, zone)
    return { ...initial, repeat: 'once', timeZone: zone, date: parts.date, time: parts.time.slice(0, 8) }
  }
  if (record.kind === 'cron') {
    return { ...initial, repeat: 'cron', cronExpression: record.expression, timeZone: record.timeZone }
  }
  const zone = record.timeZone
  const parts = timeParts(record.scheduledAt, zone)
  const date = parts.date
  const time = editorClock(record.time)
  const shared: EditorDraft = {
    ...initial,
    repeat: record.kind,
    timeZone: zone,
    date,
    time,
    interval: '1',
    weekdays: record.kind === 'weekly' ? [...record.weekdays] : [weekdayOf(date)],
    monthDay: String(Number(date.slice(8, 10))),
  }
  return shared
}

/** Convert the guided form into the typed timing sent to the Host. */
export function automationDraftTiming(
  draft: EditorDraft,
  options: DraftTimingOptions = {},
): AutomationTiming {
  const { intervalFromNow = false, now = Date.now() } = options
  switch (draft.repeat) {
    case 'after':
      return { kind: 'after', seconds: Number(draft.afterSeconds) }
    case 'every':
      return { kind: 'every', seconds: Number(draft.everySeconds) }
    case 'cron':
      return {
        kind: 'cron',
        expression: draft.cronExpression.trim().replace(/\s+/gu, ' '),
        timeZone: draft.timeZone,
      }
    case 'once':
    case 'minutely':
    case 'hourly':
    case 'daily':
    case 'weekly':
    case 'monthly':
      break
  }
  const zone = draft.timeZone
  let date = draft.date
  let time = editorClock(draft.time)
  if (intervalFromNow && (draft.repeat === 'minutely' || draft.repeat === 'hourly')) {
    const parts = timeParts(new Date(Math.floor(now / 60_000) * 60_000).toISOString(), zone)
    date = parts.date
    time = `${parts.time.slice(0, 5)}:00`
  }
  const interval = draft.interval.trim()
  let rule: string
  switch (draft.repeat) {
    case 'once':
      rule = 'FREQ=DAILY;COUNT=1'
      break
    case 'minutely':
      rule = `FREQ=MINUTELY;INTERVAL=${interval}`
      break
    case 'hourly':
      rule = `FREQ=HOURLY;INTERVAL=${interval}`
      break
    case 'daily':
      time = `${time.slice(0, 5)}:00`
      rule = `FREQ=DAILY;INTERVAL=${interval};BYHOUR=${Number(time.slice(0, 2))};BYMINUTE=${Number(time.slice(3, 5))}`
      break
    case 'weekly': {
      const days = [...new Set(draft.weekdays)].sort((left, right) => left - right)
      const codes = days.map((day) => WEEKDAY_CODES[day - 1] ?? '')
      rule = `FREQ=WEEKLY;INTERVAL=${interval};BYDAY=${codes.join(',')}`
      break
    }
    case 'monthly':
      rule = `FREQ=MONTHLY;INTERVAL=${interval};BYMONTHDAY=${Number(draft.monthDay.trim())},-1;BYSETPOS=1`
      break
    default:
      throw new Error('Unexpected guided repeat')
  }
  const start = `${date.replaceAll('-', '')}T${time.replaceAll(':', '')}`
  return { kind: 'rrule', rrule: `DTSTART;TZID=${zone}:${start}\nRRULE:${rule}` }
}

/** Stable comparison: saves re-anchor intervals, but an untouched interval is never rewritten. */
export function editorTimingChanged(draft: EditorDraft, baseline: EditorDraft): boolean {
  return JSON.stringify(automationDraftTiming(draft)) !== JSON.stringify(automationDraftTiming(baseline))
}

/** Whether the saved form fields differ from the snapshot captured when the editor opened. */
export function editorDraftChanged(draft: EditorDraft, baseline: EditorDraft): boolean {
  return (
    draft.title !== baseline.title ||
    draft.prompt !== baseline.prompt ||
    draft.target !== baseline.target ||
    editorTimingChanged(draft, baseline)
  )
}

/** Return the first user-facing correction key, or undefined when the draft may be saved. */
export function editorValidation(
  draft: EditorDraft,
  options: EditorValidationOptions = {},
): string | undefined {
  const { timingChanged = true, now = Date.now() } = options
  if (draft.title.trim() === '') return 'schedules.create.validation.title'
  if (draft.title.trim().length > 120) return 'schedules.create.validation.titleLength'
  if (draft.prompt.trim() === '') return 'schedules.create.validation.prompt'
  if (draft.target === 'session' && draft.sessionId.trim() === '')
    return 'automation.editor.validation.session'
  if (!timingChanged) return undefined
  if (draft.repeat === 'after') {
    const seconds = Number(draft.afterSeconds.trim())
    if (!/^[1-9][0-9]*$/u.test(draft.afterSeconds.trim()) || !Number.isSafeInteger(seconds))
      return 'schedules.create.validation.after'
    return undefined
  }
  if (draft.repeat === 'every') {
    const seconds = Number(draft.everySeconds.trim())
    if (!/^[1-9][0-9]*$/u.test(draft.everySeconds.trim()) || !Number.isSafeInteger(seconds) || seconds < 60)
      return 'schedules.create.validation.every'
    return undefined
  }
  if (!validTimeZone(draft.timeZone)) return 'schedules.create.validation.timeZone'
  if (draft.repeat === 'cron') {
    return validCron(draft.cronExpression) ? undefined : 'schedules.create.validation.cron'
  }
  if (draft.repeat !== 'once' && !positiveInteger(draft.interval.trim()))
    return 'automation.editor.validation.interval'
  const time = editorClock(draft.time)
  if (draft.repeat === 'once') {
    if (parseWallClock(draft.date, time) === undefined) return 'schedules.create.validation.dateTime'
    const instant = wallClockInstant(draft.date, time, draft.timeZone)
    if (instant === undefined) return 'schedules.create.validation.dstGap'
    if (instant.getTime() <= now) return 'schedules.create.validation.future'
    return undefined
  }
  if (draft.repeat === 'minutely' || draft.repeat === 'hourly') return undefined
  if (draft.repeat === 'daily' && parseWallClock('2000-01-01', `${time.slice(0, 5)}:00`) === undefined)
    return 'schedules.create.validation.time'
  if (draft.repeat === 'weekly') {
    if (parseWallClock('2000-01-01', time) === undefined) return 'schedules.create.validation.time'
    const days = draft.weekdays
    if (days.length === 0) return 'schedules.create.validation.weekdays'
    if (days.some((day) => !Number.isInteger(day) || day < 1 || day > 7))
      return 'schedules.create.validation.weekdays'
    return undefined
  }
  if (draft.repeat === 'monthly') {
    const day = Number(draft.monthDay.trim())
    if (!/^[1-9][0-9]?$/u.test(draft.monthDay.trim()) || !Number.isInteger(day) || day < 1 || day > 31)
      return 'automation.editor.validation.monthDay'
    if (parseWallClock('2000-01-01', time) === undefined) return 'schedules.create.validation.time'
    return undefined
  }
  return undefined
}
