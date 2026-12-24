// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { TurnTokenUsage } from '@dsh-vscode/timeline'
import type { Translate } from '../../i18n.js'
import { TurnUsagePopover, formatCompactTokens, formatUsageCacheHitPercent } from './TurnUsagePopover.js'

const messages: Readonly<Record<string, string>> = {
  'timeline.turnUsage.consumed': 'Usage {total} tok',
  'timeline.turnUsage.title': 'Turn usage',
  'timeline.turnUsage.model': 'Model',
  'timeline.turnUsage.cacheHit': 'Cache hit',
  'timeline.turnUsage.input': 'Uncached input',
  'timeline.turnUsage.cacheRead': 'Cache read',
  'timeline.turnUsage.cacheWrite': 'Cache write',
  'timeline.turnUsage.output': 'Output',
  'timeline.turnUsage.reasoning': 'Reasoning',
}
const translate: Translate = (key, params = {}) =>
  (messages[key] ?? key).replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name] ?? ''))

describe('TurnUsagePopover', () => {
  afterEach(() => cleanup())

  it('formats compact token counts with DSH thresholds', () => {
    expect(formatCompactTokens(0)).toBe('0')
    expect(formatCompactTokens(999)).toBe('999')
    expect(formatCompactTokens(1_000)).toBe('1K')
    expect(formatCompactTokens(1_050)).toBe('1.1K')
    expect(formatCompactTokens(99_949)).toBe('99.9K')
    expect(formatCompactTokens(99_950)).toBe('100K')
    expect(formatCompactTokens(444_000)).toBe('444K')
    // DSH rounds the scaled K value at or above 100 to a whole number.
    expect(formatCompactTokens(999_949)).toBe('1000K')
    expect(formatCompactTokens(1_500_000)).toBe('1.5M')
    expect(formatCompactTokens(10_000_000)).toBe('10M')
  })

  it('rounds cache hit to at most one decimal place and omits a trailing zero', () => {
    const usage = (
      inputTokens: number,
      cacheReadTokens: number,
      cacheWriteTokens: number,
    ): TurnTokenUsage => ({
      inputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      outputTokens: 0,
      totalTokens: inputTokens + cacheReadTokens + cacheWriteTokens,
    })
    expect(formatUsageCacheHitPercent(usage(1, 2, 0))).toBe('66.7')
    expect(formatUsageCacheHitPercent(usage(1, 999, 0))).toBe('99.9')
    expect(formatUsageCacheHitPercent(usage(15, 1, 0))).toBe('6.3')
    expect(formatUsageCacheHitPercent(usage(3, 1, 0))).toBe('25')
    expect(formatUsageCacheHitPercent(usage(1, 4, 0))).toBe('80')
    expect(formatUsageCacheHitPercent(usage(0, 1, 3))).toBe('25')
    expect(formatUsageCacheHitPercent(usage(1, 1999, 0))).toBe('100')
    expect(formatUsageCacheHitPercent(usage(6, 0, 0))).toBe('0')
    expect(formatUsageCacheHitPercent({ inputTokens: 5, outputTokens: 2, totalTokens: 7 })).toBeNull()
    expect(formatUsageCacheHitPercent(usage(0, 0, 0))).toBeNull()
  })

  it('renders the inline consumption pill and opens exact ordered details', () => {
    const usage: TurnTokenUsage = {
      inputTokens: 10,
      outputTokens: 9,
      totalTokens: 25,
      cacheReadTokens: 4,
      cacheWriteTokens: 2,
      reasoningTokens: 3,
      routes: [
        { provider: 'provider-a', model: 'model-a' },
        { provider: 'provider-b', model: 'model-b' },
      ],
    }
    const view = render(<TurnUsagePopover usage={usage} translate={translate} />)
    const trigger = screen.getByRole('button', { name: 'Turn usage: Usage 25 tok' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.closest('.dsh-timeline__turn-usage')).not.toBeNull()
    expect(trigger.querySelector('.dsh-icon')).not.toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(view.container.contains(dialog)).toBe(false)
    expect(dialog.querySelector('.dsh-stats-dialog__summary')?.textContent).toBe('25 tok')
    const rows = Array.from(dialog.querySelectorAll('dl > div')).map((row) => [
      row.querySelector('dt')?.textContent,
      row.querySelector('dd')?.textContent,
    ])
    expect(rows).toEqual([
      ['Model', 'provider-a/model-a, provider-b/model-b'],
      ['Cache hit', '25%'],
      ['Uncached input', '10 tok'],
      ['Cache read', '4 tok'],
      ['Cache write', '2'],
      ['Output', '9 tok (Reasoning 3)'],
    ])
    expect(Array.from(dialog.querySelectorAll('dt')).map((term) => term.textContent)).not.toContain(
      'Reasoning',
    )
  })

  it('hides model and optional cache rows that the turn did not report', () => {
    render(
      <TurnUsagePopover
        usage={{ inputTokens: 1_000, outputTokens: 200, totalTokens: 1_200 }}
        translate={translate}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Turn usage: Usage 1.2K tok' })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(dialog.querySelector('.dsh-stats-dialog__summary')?.textContent).toBe('1,200 tok')
    expect(Array.from(dialog.querySelectorAll('dt')).map((term) => term.textContent)).toEqual([
      'Uncached input',
      'Output',
    ])
    expect(within(dialog).getByText('Uncached input').nextElementSibling?.textContent).toBe('1,000 tok')
    expect(within(dialog).getByText('Output').nextElementSibling?.textContent).toBe('200 tok')
  })

  it('renders a fractional cache hit and tok units on exact token rows', () => {
    render(
      <TurnUsagePopover
        usage={{ inputTokens: 1, cacheReadTokens: 2, outputTokens: 4, totalTokens: 7 }}
        translate={translate}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Turn usage: Usage 7 tok' }))
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(
      Array.from(dialog.querySelectorAll('dl > div'), (row) => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.textContent,
      ]),
    ).toEqual([
      ['Cache hit', '66.7%'],
      ['Uncached input', '1 tok'],
      ['Cache read', '2 tok'],
      ['Output', '4 tok'],
    ])
  })

  it('closes on Escape or an outside pointer and restores trigger focus', () => {
    render(
      <TurnUsagePopover
        usage={{ inputTokens: 10, outputTokens: 5, totalTokens: 15 }}
        translate={translate}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Turn usage: Usage 15 tok' })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(document.activeElement).toBe(dialog)
    act(() => dialog.focus())
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)

    fireEvent.click(trigger)
    const reopened = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(reopened).toBeDefined()
    expect(document.activeElement).toBe(reopened)
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })
})
