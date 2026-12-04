// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { SessionStatsProjection } from '@dsh-vscode/domain'
import { StatsLine } from './StatsLine.js'
import { StatsDetails } from './StatsDetails.js'
import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import type { ReactElement } from 'react'
afterEach(() => {
  cleanup()
  localStorage.clear()
})
it('omits an empty statistics disclosure when no measurements are reported', () => {
  render(
    <StatsDetails
      stats={{
        turns: 1,
        steps: 1,
        llmMs: 0,
        toolMs: 0,
        ttftMs: 0,
        ttftSteps: 0,
        decodeMs: 0,
        decodeTokens: 0,
      }}
      usage={undefined}
    />,
  )
  expect(document.querySelector('details')).toBeNull()
})
const stats: SessionStatsProjection = {
  turns: 2,
  steps: 4,
  llmMs: 1234,
  toolMs: 500,
  ttftMs: 420,
  ttftSteps: 2,
  decodeMs: 1000,
  decodeTokens: 333,
}
it('shows exact authoritative timings and disjoint billing buckets in detailed mode', () => {
  render(
    <StatsLine
      nodes={[]}
      sessionStats={stats}
      cacheHit={0}
      usage={{
        inputTokens: 1234,
        outputTokens: 333,
        cacheReadTokens: 222,
        cacheWriteTokens: 111,
        totalTokens: 1880,
      }}
    />,
  )
  fireEvent.click(screen.getByText('Statistics details'))
  expect(document.querySelector('details')?.open).toBe(true)
  expect(screen.getByText('1,234 ms')).toBeDefined()
  expect(screen.getByText('210 ms')).toBeDefined()
  expect(screen.getByText('333 tk/s')).toBeDefined()
  expect(screen.getByText('Uncached input tokens')).toBeDefined()
  expect(screen.getByText('Cache write tokens')).toBeDefined()
  expect(screen.getByText('1,880')).toBeDefined()
})
it('keeps compact mode compact and omits unreported totals from detail', () => {
  const view = render(
    <StatsLine
      nodes={[]}
      sessionStats={stats}
      performanceUsage="compact"
      cacheHit={0}
      usage={{ inputTokens: 10, outputTokens: 20 }}
    />,
  )
  expect(document.querySelector('details')).toBeNull()
  view.rerender(
    <StatsLine
      nodes={[]}
      sessionStats={stats}
      performanceUsage="detailed"
      cacheHit={0}
      usage={{ inputTokens: 10, outputTokens: 20 }}
    />,
  )
  expect(screen.queryByText('Total tokens')).toBeNull()
  expect(screen.queryByText('Cache read tokens')).toBeNull()
})

it('keeps focused readings stable while exclusive detail panels dismiss and return focus', () => {
  render(
    <ConversationLayoutProvider>
      <StatsLine
        nodes={[]}
        sessionStats={{ ...stats, llmMs: 3_681_030, toolMs: 1_234 }}
        cacheHit={0}
        usage={{
          inputTokens: 1234,
          outputTokens: 333,
          cacheReadTokens: 222,
          cacheWriteTokens: 0,
          totalTokens: 1789,
        }}
      />
    </ConversationLayoutProvider>,
  )
  const timeTrigger = screen.getByRole('button', { name: /^Session statistics/ })
  const tokenTrigger = screen.getByRole('button', { name: /^Token usage.*cache hit 15%/ })
  fireEvent.click(timeTrigger)
  const time = screen.getByRole('dialog', { name: 'Session statistics' })
  expect(time.closest('.dsh-stats-line')).toBeNull()
  expect(within(time).getByText('2 turns 4 steps')).toBeDefined()
  expect(within(time).getByText('61m 21s')).toBeDefined()
  expect(within(time).getByText('1.2s')).toBeDefined()
  expect(within(time).getByText('Avg. first-token time (TTFT)')).toBeDefined()
  expect(within(time).getByText('Output speed (TPS)')).toBeDefined()
  expect(within(time).queryByText('Uncached input tokens')).toBeNull()
  expect(document.activeElement).toBe(time)
  fireEvent.click(tokenTrigger)
  expect(screen.getAllByRole('dialog')).toHaveLength(1)
  const tokens = screen.getByRole('dialog', { name: 'Token usage' })
  expect(within(tokens).getByText('1,789 tok')).toBeDefined()
  expect(Array.from(tokens.querySelectorAll('dt'), (label) => label.textContent)).toEqual([
    'Cache hit rate',
    'Uncached input tokens',
    'Cache read tokens',
    'Output tokens',
  ])
  expect(within(tokens).queryByText('61m 21s')).toBeNull()
  fireEvent.keyDown(tokens, { key: 'Escape' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(tokens.isConnected).toBe(false)
  expect(document.activeElement).toBe(tokenTrigger)
  fireEvent.click(timeTrigger)
  fireEvent.pointerDown(document.body)
  expect(screen.queryByRole('dialog')).toBeNull()
})

it('keeps the composer statistics visible through closing and dismisses portaled details immediately', async () => {
  const content = (composerVisible: boolean): ReactElement => (
    <ConversationLayoutProvider>
      <StatsLine
        composerVisible={composerVisible}
        nodes={[]}
        sessionStats={stats}
        cacheHit={0}
        usage={{ inputTokens: 10, outputTokens: 20 }}
      />
    </ConversationLayoutProvider>
  )
  const view = render(content(true))
  const row = view.container.querySelector<HTMLElement>('.dsh-conversation-stats')!
  const trigger = within(row).getAllByRole('button')[0]!
  fireEvent.click(trigger)
  expect(screen.getByRole('dialog')).toBeDefined()

  let finishTransition!: () => void
  const transition = new Promise<void>((resolve) => {
    finishTransition = resolve
  })
  Object.defineProperty(row, 'getAnimations', {
    value: () => [{ finished: transition }],
  })
  view.rerender(content(false))
  expect(row.dataset.moving).toBe('true')
  expect(row.contains(trigger)).toBe(true)
  expect(row.hasAttribute('inert')).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()

  await act(async () => {
    finishTransition()
    await transition
  })
  expect(row.dataset.moving).toBe('false')
  expect(row.contains(trigger)).toBe(false)
})

it('dismisses focused details when changing sessions or switching to compact readings', () => {
  const content = (
    sessionId: string,
    performanceUsage: 'compact' | 'detailed' = 'detailed',
  ): ReactElement => (
    <ConversationLayoutProvider>
      <StatsLine
        sessionId={sessionId}
        performanceUsage={performanceUsage}
        nodes={[]}
        sessionStats={stats}
        cacheHit={0}
        usage={{ inputTokens: 10, outputTokens: 20 }}
      />
    </ConversationLayoutProvider>
  )
  const view = render(content('first'))
  fireEvent.click(screen.getAllByRole('button')[0]!)
  expect(screen.getByRole('dialog')).toBeDefined()
  view.rerender(content('second'))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getAllByRole('button')[0]!)
  view.rerender(content('second', 'compact'))
  expect(screen.queryByRole('dialog')).toBeNull()
  view.rerender(content('second'))
  expect(screen.queryByRole('dialog')).toBeNull()
})
