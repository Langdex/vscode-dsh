import { afterEach, describe, expect, it } from 'vitest'
import { setActiveLocale, translate } from '../../i18n.js'
import { formatTriggerClock } from './timeline-labels.js'

const now = new Date(2026, 11, 23, 18, 0).getTime()

afterEach(() => setActiveLocale('en'))

describe('formatTriggerClock', () => {
  it('shows only the clock for a trigger from today', () => {
    expect(formatTriggerClock(new Date(2026, 11, 23, 8, 7).getTime(), translate, now)).toBe('08:07')
  })

  it('adds the month and day for an earlier trigger in the same year', () => {
    expect(formatTriggerClock(new Date(2026, 11, 21, 17, 30).getTime(), translate, now)).toBe('12/21 17:30')
    setActiveLocale('zh')
    expect(formatTriggerClock(new Date(2026, 11, 21, 17, 30).getTime(), translate, now)).toBe(
      '12月21日 17:30',
    )
  })

  it('adds the year for a trigger from an earlier year', () => {
    expect(formatTriggerClock(new Date(2025, 0, 2, 3, 4).getTime(), translate, now)).toBe('2025-1-2 03:04')
    setActiveLocale('zh')
    expect(formatTriggerClock(new Date(2025, 0, 2, 3, 4).getTime(), translate, now)).toBe(
      '2025年1月2日 03:04',
    )
  })

  it('omits an unusable time and falls back to the clock when the current date is invalid', () => {
    expect(formatTriggerClock(undefined, translate, now)).toBeUndefined()
    expect(formatTriggerClock(Number.NaN, translate, now)).toBeUndefined()
    expect(formatTriggerClock(new Date(2026, 11, 21, 17, 30).getTime(), translate, Number.NaN)).toBe('17:30')
  })
})
