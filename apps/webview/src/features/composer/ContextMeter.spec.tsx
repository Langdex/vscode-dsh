// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n.js'
import { ContextMeter } from './ContextMeter.js'

afterEach(() => cleanup())

describe('ContextMeter', () => {
  it('shows the rc.8 context breakdown with bounded labels and segments', () => {
    render(
      <I18nProvider>
        <ContextMeter
          tokens={50_600}
          maximum={1_000_000}
          breakdown={{ systemTokens: 1_600, toolsTokens: 6_700, messageTokens: 19_500 }}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Context ~50\.6k \/ 1\.0m tokens/u }))

    const dialog = screen.getByRole('dialog')
    expect(dialog.parentElement).toBe(document.body)
    expect(dialog.textContent).toContain('5% of context used')
    expect(dialog.textContent).toContain('~50.6K / 1M')
    expect(dialog.textContent).toContain('System prompt')
    expect(dialog.textContent).toContain('~1.6K')
    expect(dialog.textContent).toContain('Tools')
    expect(dialog.textContent).toContain('~6.7K')
    expect(dialog.textContent).toContain('Conversation messages')
    expect(dialog.textContent).toContain('~19.5K')
    expect(document.querySelectorAll('.dsh-context-meter__segment')).toHaveLength(3)
  })

  it('warns when the estimate exceeds the window instead of clamping to a silent 100%', () => {
    render(
      <I18nProvider>
        <ContextMeter tokens={1_040_000} maximum={1_000_000} />
      </I18nProvider>,
    )

    // The ring saturates, but the trigger states the overflow and the meter
    // carries the overflow state for the failure tint.
    expect(
      screen.getByRole('button', {
        name: 'Context ~1.0m / 1.0m tokens, estimated above the window',
      }),
    ).toBeDefined()
    expect(document.querySelector('.dsh-context-meter')?.getAttribute('data-overflow')).toBe('true')

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByText('Estimated above the context window.')).toBeDefined()
    expect(within(screen.getByRole('dialog')).getByText('104%')).toBeDefined()
  })

  it('closes on Escape and outside pointer input', () => {
    render(
      <I18nProvider>
        <ContextMeter
          tokens={5_000}
          maximum={100_000}
          breakdown={{ systemTokens: 100, toolsTokens: 200, messageTokens: 300 }}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button'))
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.pointerDown(screen.getByRole('dialog'))
    expect(screen.getByRole('dialog')).toBeDefined()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    fireEvent.click(screen.getByRole('button'))
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('moves the keyboard into the details on open and back to the trigger on close', () => {
    render(
      <I18nProvider>
        <ContextMeter tokens={5_000} maximum={100_000} />
      </I18nProvider>,
    )

    const trigger = screen.getByRole('button')
    fireEvent.click(trigger)
    const details = screen.getByRole('dialog', { name: 'Context details' })
    expect(document.activeElement).toBe(details)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(details.isConnected).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('renders the donut view by default, switches to bar view, and runs compact when provided', () => {
    const onCompact = vi.fn()
    render(
      <I18nProvider>
        <ContextMeter
          tokens={320_300}
          maximum={512_000}
          modelLabel="DeepSeek-V4.1-Flash"
          breakdown={{ systemTokens: 3_200, toolsTokens: 9_300, messageTokens: 300_800 }}
          onCompact={onCompact}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Context ~320\.3k \/ 512\.0k tokens/u }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('DeepSeek-V4.1-Flash')
    expect(dialog.textContent).toContain('62.6%')
    expect(dialog.textContent).toContain('191.7K left')
    expect(document.querySelector('.dsh-context-meter__donut')).not.toBeNull()
    expect(document.querySelector('.dsh-context-meter__bar')).toBeNull()

    const chart = dialog.querySelector('.dsh-context-meter__chart')
    const toolbar = dialog.querySelector('.dsh-context-meter__toolbar')
    expect(chart?.nextElementSibling).toBe(toolbar)
    expect(toolbar?.querySelector('.dsh-settings__segment-thumb')).not.toBeNull()
    const bar = screen.getByRole('button', { name: 'Bar' })
    fireEvent.click(bar)
    expect(chart?.getAttribute('data-view')).toBe('bar')
    expect(bar.getAttribute('aria-pressed')).toBe('true')
    expect(document.querySelector('.dsh-context-meter__bar')).not.toBeNull()
    expect(document.querySelector('.dsh-context-meter__donut')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Ring' }))
    expect(chart?.getAttribute('data-view')).toBe('ring')
    expect(chart?.nextElementSibling).toBe(toolbar)
    expect(bar.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Compact' }))
    expect(onCompact).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('lazily reads session telemetry on open and renders turns, cache hit, trend sparkline, and usage breakdown', () => {
    const readTelemetry = vi.fn(() => ({
      turns: 9,
      steps: 24,
      cacheHitPercent: '95.4',
      pressureTokens: 5_900,
      decodeTokensPerSecond: 206,
      usage: {
        inputTokens: 1_200,
        outputTokens: 2_000,
        cacheReadTokens: 11_800,
        totalTokens: 15_000,
      },
      trendPoints: [2_400, 3_600, 5_900],
    }))
    render(
      <I18nProvider>
        <ContextMeter
          tokens={5_900}
          maximum={1_000_000}
          breakdown={{ systemTokens: 16, toolsTokens: 2_900, messageTokens: 246 }}
          readTelemetry={readTelemetry}
        />
      </I18nProvider>,
    )

    expect(readTelemetry).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Context ~5\.9k \/ 1\.0m tokens/u }))
    expect(readTelemetry).toHaveBeenCalledTimes(1)

    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('9 turns · 24 steps')
    expect(dialog.textContent).toContain('95.4%')
    expect(dialog.textContent).toContain('3 requests')
    expect(dialog.textContent).toContain('206 tok/s')
    expect(dialog.textContent).toContain('92%')
    expect(document.querySelector('.dsh-context-meter__sparkline')).not.toBeNull()
  })

  it('subdivides messageTokens across structured categories using largest-remainder allocation', () => {
    render(
      <I18nProvider>
        <ContextMeter
          tokens={99_500}
          maximum={1_000_000}
          breakdown={{ systemTokens: 1_700, toolsTokens: 9_000, messageTokens: 58_000 }}
          telemetry={{
            messageWeights: {
              user: 100,
              injected: 200,
              assistant: 800,
              reasoning: 400,
              toolResults: 4_300,
            },
          }}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /Context ~99\.5k \/ 1\.0m tokens/u }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('System prompt')
    expect(dialog.textContent).toContain('Tools')
    expect(dialog.textContent).toContain('User messages')
    expect(dialog.textContent).toContain('Injected context')
    expect(dialog.textContent).toContain('Assistant replies')
    expect(dialog.textContent).toContain('Reasoning')
    expect(dialog.textContent).toContain('Tool results')
    expect(document.querySelectorAll('.dsh-context-meter__segment')).toHaveLength(7)
    expect(document.querySelector('.dsh-context-meter__breakdown--grid')).not.toBeNull()
  })

  it('shows the percentage beside the trigger ring and sets 4-tier occupancy levels', () => {
    const cases = [
      { tokens: 200_000, expectedText: '20%', expectedLevel: 'low' },
      { tokens: 630_000, expectedText: '63%', expectedLevel: 'medium' },
      { tokens: 720_000, expectedText: '72%', expectedLevel: 'high' },
      { tokens: 940_000, expectedText: '94%', expectedLevel: 'critical' },
    ] as const
    for (const item of cases) {
      cleanup()
      render(
        <I18nProvider>
          <ContextMeter tokens={item.tokens} maximum={1_000_000} />
        </I18nProvider>,
      )
      const trigger = screen.getByRole('button')
      expect(trigger.textContent).toBe(item.expectedText)
      expect(document.querySelector('.dsh-context-meter')?.getAttribute('data-level')).toBe(
        item.expectedLevel,
      )
    }
  })
})
