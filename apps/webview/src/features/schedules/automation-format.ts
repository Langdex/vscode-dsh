import type { Automation } from '@dsh-vscode/domain'

import type { Locale, Translate } from '../../i18n.js'
import { formatRule, systemTimeZone } from './schedule-model.js'

type AutomationRecord = Automation['record']

export interface AutomationNextRun {
  readonly absolute: string
  readonly relative: string
}

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
const DTSTART = /^DTSTART(?:;TZID=([^:]+))?:(\d{8})T(\d{2})(\d{2})(\d{2})Z?$/mu
const RRULE_LINE = /^RRULE:([^\r\n]+)$/mu
const UNIT_SECONDS = [
  { unit: 'day', seconds: 86_400 },
  { unit: 'hour', seconds: 3_600 },
  { unit: 'minute', seconds: 60 },
  { unit: 'second', seconds: 1 },
] as const

interface ParsedRrule {
  readonly fields: ReadonlyMap<string, string>
  readonly timeZone: string
  readonly hour: string
  readonly minute: string
  readonly second: string
}

function parseRrule(rrule: string): ParsedRrule | undefined {
  const anchor = DTSTART.exec(rrule)
  if (anchor === null) return undefined
  const [, timeZone, , hour, minute, second] = anchor
  if (hour === undefined || minute === undefined || second === undefined) return undefined
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) return undefined
  const line = RRULE_LINE.exec(rrule)?.[1]
  if (line === undefined) return undefined
  const fields = new Map<string, string>()
  for (const part of line.split(';')) {
    const separator = part.indexOf('=')
    if (separator <= 0 || separator === part.length - 1) return undefined
    fields.set(part.slice(0, separator), part.slice(separator + 1))
  }
  return { fields, timeZone: timeZone ?? 'UTC', hour, minute, second }
}

function allowed(fields: ReadonlyMap<string, string>, names: readonly string[]): boolean {
  return [...fields.keys()].every((key) => names.includes(key))
}

function intervalOf(fields: ReadonlyMap<string, string>): number | undefined {
  const value = Number(fields.get('INTERVAL') ?? '1')
  return Number.isSafeInteger(value) && value >= 1 ? value : undefined
}

function timeLabel(hour: string, minute: string, second: string): string {
  return second === '00' ? `${hour}:${minute}` : `${hour}:${minute}:${second}`
}

function paddedClock(
  hour: string,
  minute: string,
): { readonly hour: string; readonly minute: string } | undefined {
  if (!/^\d{1,2}$/u.test(hour) || !/^\d{1,2}$/u.test(minute)) return undefined
  const hourValue = Number(hour)
  const minuteValue = Number(minute)
  if (hourValue > 23 || minuteValue > 59) return undefined
  return { hour: String(hourValue).padStart(2, '0'), minute: String(minuteValue).padStart(2, '0') }
}

/** Drop stored sub-minute precision and zero seconds from a legacy time-of-day value. */
function storedClockLabel(value: string): string {
  return value.replace(/\.\d+$/u, '').replace(/:00$/u, '')
}

function formatStoredRecord(
  record: Exclude<AutomationRecord, { readonly kind: 'rrule' }>,
  t: Translate,
  systemZone: string,
): string {
  const withZone = (rule: string, timeZone: string): string =>
    timeZone === systemZone ? rule : t('automation.frequency.withZone', { rule, timeZone })
  switch (record.kind) {
    case 'at':
    case 'after':
      return t('automation.frequency.once')
    case 'daily':
      return withZone(
        t('automation.frequency.daily', { time: storedClockLabel(record.time) }),
        record.timeZone,
      )
    case 'weekly': {
      const labels = [...record.weekdays]
        .sort((left, right) => left - right)
        .map((day) => t(`automation.frequency.weekday.${day}`))
        .join(t('automation.frequency.weekday.join'))
      return withZone(
        t('automation.frequency.weekly', { weekdays: labels, time: storedClockLabel(record.time) }),
        record.timeZone,
      )
    }
    case 'every': {
      const selected = UNIT_SECONDS.find((candidate) => record.everySeconds % candidate.seconds === 0) ?? {
        unit: 'second' as const,
        seconds: 1,
      }
      const interval = Math.max(1, Math.floor(record.everySeconds / selected.seconds))
      if (selected.unit === 'minute')
        return t(interval === 1 ? 'automation.frequency.minutely' : 'automation.frequency.minutelyInterval', {
          interval,
        })
      if (selected.unit === 'hour')
        return t(interval === 1 ? 'automation.frequency.hourly' : 'automation.frequency.hourlyInterval', {
          interval,
        })
      const unit = t(`automation.unit.${selected.unit}.${interval === 1 ? 'one' : 'other'}`)
      return t('automation.frequency.everyInterval', { interval, unit })
    }
    case 'cron':
      return formatRule(record, t)
  }
}

/**
 * Render one automation trigger frequency the way the DSH task list does.
 *
 * Stored RRULE records are read without changing their precision: weekly
 * `BYDAY` sets become localized weekday lists and the DTSTART clock is the
 * trigger time. The rule's IANA zone is named only when it differs from this
 * device's zone. Unsupported or malformed rules read as a custom schedule.
 */
export function formatAutomationFrequency(
  record: AutomationRecord,
  t: Translate,
  systemZone: string = systemTimeZone(),
): string {
  if (record.kind !== 'rrule') return formatStoredRecord(record, t, systemZone)
  const parsed = parseRrule(record.rrule)
  if (parsed === undefined) return t('automation.frequency.custom')
  const { fields, timeZone, hour: anchorHour, minute: anchorMinute, second } = parsed
  const freq = fields.get('FREQ')
  const custom = t('automation.frequency.custom')
  const withZone = (rule: string): string =>
    timeZone === systemZone ? rule : t('automation.frequency.withZone', { rule, timeZone })
  if (freq === 'DAILY' && fields.get('COUNT') === '1' && fields.size === 2) {
    return t('automation.frequency.once')
  }
  if (fields.has('COUNT') || fields.has('UNTIL') || fields.has('BYSECOND')) return custom
  const interval = intervalOf(fields)
  if (interval === undefined) return custom
  if (freq === 'MINUTELY' && allowed(fields, ['FREQ', 'INTERVAL'])) {
    return t(interval === 1 ? 'automation.frequency.minutely' : 'automation.frequency.minutelyInterval', {
      interval,
    })
  }
  if (freq === 'HOURLY' && allowed(fields, ['FREQ', 'INTERVAL'])) {
    return t(interval === 1 ? 'automation.frequency.hourly' : 'automation.frequency.hourlyInterval', {
      interval,
    })
  }
  if (
    freq === 'DAILY' &&
    second === '00' &&
    allowed(fields, ['FREQ', 'INTERVAL', 'BYHOUR', 'BYMINUTE', 'BYSETPOS'])
  ) {
    const shifted = fields.has('BYHOUR') || fields.has('BYMINUTE') || fields.has('BYSETPOS')
    if (shifted && (fields.get('BYHOUR') === undefined || fields.get('BYMINUTE') === undefined)) {
      return custom
    }
    if (fields.has('BYSETPOS') && fields.get('BYSETPOS') !== '1') return custom
    const clock = paddedClock(fields.get('BYHOUR') ?? anchorHour, fields.get('BYMINUTE') ?? anchorMinute)
    if (clock === undefined) return custom
    const time = timeLabel(clock.hour, clock.minute, second)
    return withZone(
      t(interval === 1 ? 'automation.frequency.daily' : 'automation.frequency.dailyInterval', {
        time,
        interval,
      }),
    )
  }
  if (freq === 'WEEKLY' && allowed(fields, ['FREQ', 'INTERVAL', 'BYDAY'])) {
    const byday = fields.get('BYDAY')
    if (byday === undefined) return custom
    const weekdays = byday
      .split(',')
      .map((code) => WEEKDAY_CODES.indexOf(code as (typeof WEEKDAY_CODES)[number]) + 1)
    if (weekdays.some((day) => day < 1)) return custom
    const labels = weekdays
      .map((day) => t(`automation.frequency.weekday.${day}`))
      .join(t('automation.frequency.weekday.join'))
    const time = timeLabel(anchorHour, anchorMinute, second)
    return withZone(
      t(interval === 1 ? 'automation.frequency.weekly' : 'automation.frequency.weeklyInterval', {
        weekdays: labels,
        time,
        interval,
      }),
    )
  }
  if (
    freq === 'MONTHLY' &&
    allowed(fields, ['FREQ', 'INTERVAL', 'BYMONTHDAY', 'BYSETPOS']) &&
    fields.get('BYSETPOS') === '1' &&
    /^\d{1,2},-1$/u.test(fields.get('BYMONTHDAY') ?? '')
  ) {
    const days = fields.get('BYMONTHDAY')?.split(',')[0] ?? ''
    const time = timeLabel(anchorHour, anchorMinute, second)
    return withZone(
      t(interval === 1 ? 'automation.frequency.monthly' : 'automation.frequency.monthlyInterval', {
        days,
        time,
        interval,
      }),
    )
  }
  return custom
}

/** Absolute next occurrence plus its localized countdown, or undefined for an invalid instant. */
export function formatAutomationNextRun(
  scheduledAt: string,
  locale: Locale,
  t: Translate,
  now: number = Date.now(),
): AutomationNextRun | undefined {
  const instant = Date.parse(scheduledAt)
  if (Number.isNaN(instant)) return undefined
  const absolute = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
    ...(locale === 'zh' ? {} : { year: 'numeric' as const }),
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(instant)
  const difference = instant - now
  if (difference === 0) return { absolute, relative: t('automation.relative.now') }
  const seconds = Math.abs(difference) / 1_000
  const selected = UNIT_SECONDS.find((candidate) => seconds >= candidate.seconds) ?? {
    unit: 'second',
    seconds: 1,
  }
  const value = Math.max(
    1,
    difference > 0 ? Math.ceil(seconds / selected.seconds) : Math.floor(seconds / selected.seconds),
  )
  const unit = t(`automation.unit.${selected.unit}.${value === 1 ? 'one' : 'other'}`)
  return {
    absolute,
    relative: t(difference > 0 ? 'automation.relative.future' : 'automation.relative.overdue', {
      value,
      unit,
    }),
  }
}
