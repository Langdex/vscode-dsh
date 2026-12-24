import { afterEach, describe, expect, it } from 'vitest'
import type { Automation } from '@dsh-vscode/domain'

import { setActiveLocale, translate } from '../../i18n.js'
import { formatAutomationFrequency, formatAutomationNextRun } from './automation-format.js'

type AutomationRecord = Automation['record']

function rrule(value: string): AutomationRecord {
  return {
    id: 'schedule-1',
    kind: 'rrule',
    title: '推荐家常菜做法',
    prompt: '[redacted prompt]',
    scheduledAt: '2026-12-23T09:30:00.000Z',
    rrule: value,
  }
}

afterEach(() => setActiveLocale('en'))

describe('automation schedule formatting', () => {
  it('reads the stored weekly RRULE as Wednesday and Friday at 17:30 in Chinese', () => {
    const record = rrule(
      'DTSTART;TZID=Asia/Shanghai:20261221T173000\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=WE,FR',
    )
    setActiveLocale('zh')
    expect(formatAutomationFrequency(record, translate, 'Asia/Shanghai')).toBe('每周三、五 17:30')
    setActiveLocale('en')
    expect(formatAutomationFrequency(record, translate, 'Asia/Shanghai')).toBe('Weekly on Wed, Fri at 17:30')
  })

  it('formats single-day, interval, daily, hourly, once and custom rules', () => {
    setActiveLocale('zh')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261120T173000\nRRULE:FREQ=WEEKLY;BYDAY=FR'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('每周五 17:30')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261221T090000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('每 2 周的周一、四 09:00')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261221T090000\nRRULE:FREQ=DAILY'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('每天 09:00')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART:20261221T000000Z\nRRULE:FREQ=HOURLY;INTERVAL=2'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('每 2 小时')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=UTC:20261221T090000\nRRULE:FREQ=DAILY;COUNT=1'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('单次')
    expect(formatAutomationFrequency(rrule('RRULE:FREQ=WEEKLY;BYDAY=XX'), translate, 'Asia/Shanghai')).toBe(
      '自定义',
    )
  })

  it('keeps guided daily schedules on minutes and formats second-level rules as custom', () => {
    setActiveLocale('zh')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;INTERVAL=2;BYHOUR=9;BYMINUTE=30'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('每 2 天 09:30')
    setActiveLocale('en')
    for (const rule of [
      'DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;INTERVAL=2;BYHOUR=9;BYMINUTE=30;BYSECOND=15',
      'DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=30;BYSECOND=0',
      'DTSTART;TZID=Asia/Shanghai:20261222T093015\nRRULE:FREQ=DAILY',
      'DTSTART;TZID=Asia/Shanghai:20261222T093015\nRRULE:FREQ=DAILY;BYSECOND=0',
    ]) {
      expect(formatAutomationFrequency(rrule(rule), translate, 'Asia/Shanghai')).toBe('Custom')
    }
    for (const bysecond of ['60', '15,30', '*']) {
      expect(
        formatAutomationFrequency(
          rrule(
            `DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=30;BYSECOND=${bysecond}`,
          ),
          translate,
          'Asia/Shanghai',
        ),
      ).toBe('Custom')
    }
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261222T093000\nRRULE:FREQ=WEEKLY;BYDAY=MO;BYSECOND=15'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('Custom')
  })

  it('names the rule zone only when it differs from the device zone and localizes English intervals', () => {
    const monday = rrule('DTSTART;TZID=UTC:20261221T080000\nRRULE:FREQ=WEEKLY;BYDAY=MO,WE')
    setActiveLocale('zh')
    expect(formatAutomationFrequency(monday, translate, 'Asia/Shanghai')).toBe('每周一、三 08:00（UTC）')
    setActiveLocale('en')
    expect(
      formatAutomationFrequency(
        rrule('DTSTART;TZID=Asia/Shanghai:20261221T090000\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH'),
        translate,
        'Asia/Shanghai',
      ),
    ).toBe('Every 2 weeks on Mon, Thu at 09:00')
    expect(formatAutomationFrequency(monday, translate, 'Asia/Shanghai')).toBe(
      'Weekly on Mon, Wed at 08:00 (UTC)',
    )
  })

  it('formats stored weekly and daily records as short DSH-style trigger times', () => {
    const weekly: AutomationRecord = {
      id: 'schedule-bouquet',
      kind: 'weekly',
      title: '推荐花束',
      prompt: '[redacted prompt]',
      scheduledAt: '2026-12-25T09:45:00.000Z',
      time: '17:45:00.000',
      timeZone: 'Asia/Shanghai',
      weekdays: [5],
    }
    const weekdays: AutomationRecord = {
      ...weekly,
      id: 'schedule-brief',
      time: '09:00:00',
      weekdays: [5, 1, 3, 2, 4],
    }
    const daily: AutomationRecord = {
      id: 'schedule-daily',
      kind: 'daily',
      title: '每日简报',
      prompt: '[redacted prompt]',
      scheduledAt: '2026-12-23T01:00:00.000Z',
      time: '09:00:00',
      timeZone: 'Asia/Shanghai',
    }
    setActiveLocale('zh')
    expect(formatAutomationFrequency(weekly, translate, 'Asia/Shanghai')).toBe('每周五 17:45')
    expect(formatAutomationFrequency(weekdays, translate, 'Asia/Shanghai')).toBe(
      '每周一、二、三、四、五 09:00',
    )
    expect(formatAutomationFrequency(daily, translate, 'Asia/Shanghai')).toBe('每天 09:00')
    expect(
      formatAutomationFrequency({ ...weekly, timeZone: 'Europe/Paris' }, translate, 'Asia/Shanghai'),
    ).toBe('每周五 17:45（Europe/Paris）')
    setActiveLocale('en')
    expect(formatAutomationFrequency(weekly, translate, 'Asia/Shanghai')).toBe('Weekly on Fri at 17:45')
  })
  it('formats the next run with a localized countdown and overdue text', () => {
    // The absolute label uses the device clock. Keep the countdown independent of its offset.
    const run = new Date(2026, 11, 23, 17, 30)
    const scheduledAt = run.toISOString()
    const twoDays = 48 * 60 * 60 * 1000
    const before = run.getTime() - twoDays + 30 * 60 * 1000
    setActiveLocale('zh')
    const zh = formatAutomationNextRun(scheduledAt, 'zh', translate, before)
    expect(zh).toEqual({ absolute: '12月23日 17:30', relative: '2天后' })
    setActiveLocale('en')
    const en = formatAutomationNextRun(scheduledAt, 'en', translate, before)
    expect(en).toEqual({ absolute: 'Dec 23, 2026, 17:30', relative: 'in 2 days' })
    setActiveLocale('zh')
    expect(formatAutomationNextRun(scheduledAt, 'zh', translate, run.getTime() + twoDays)).toEqual({
      absolute: '12月23日 17:30',
      relative: '已逾期 2天',
    })
    expect(formatAutomationNextRun('not-a-date', 'en', translate)).toBeUndefined()
  })
})
