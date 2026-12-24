// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { TimelineNode } from '@dsh-vscode/timeline'
import { StatsLine } from './StatsLine.js'

const nodes: readonly TimelineNode[] = [
  { kind: 'user-message', id: 'u1', markdown: 'Hello' },
  { kind: 'user-message', id: 'u2', markdown: 'Again' },
  {
    kind: 'tool',
    id: 't1',
    tool: {
      id: 't1',
      name: 'read',
      category: 'filesystem',
      title: 'Read',
      status: 'completed',
      metadata: {},
    },
  },
]

describe('StatsLine', () => {
  afterEach(() => cleanup())

  it('shows turns, steps, token totals, and cache hit', () => {
    render(
      <StatsLine
        nodes={nodes}
        usage={{
          inputTokens: 1_500,
          outputTokens: 2_400,
          cacheReadTokens: 500,
          cacheWriteTokens: 0,
        }}
        cacheHit={0.25}
      />,
    )

    expect(screen.getAllByText(/2 turns\b/u)[0]).toBeDefined()
    expect(screen.getAllByText(/1 step\b/u)[0]).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /^Token usage.*25%/u }))
    for (const count of ['1,500 tok', '500 tok', '2,400 tok']) expect(screen.getByText(count)).toBeDefined()
  })

  it('uses the exact reported total and hides it when the total is unavailable', () => {
    const { rerender } = render(
      <StatsLine
        nodes={nodes}
        usage={{ inputTokens: 100, outputTokens: 10, totalTokens: 125 }}
        cacheHit={0}
      />,
    )

    expect(screen.getByText(/125 tok ·/u)).toBeDefined()

    rerender(<StatsLine nodes={nodes} usage={{ inputTokens: 100, outputTokens: 10 }} cacheHit={0} />)
    expect(screen.queryByText(/125 tok/u)).toBeNull()
  })

  it('keeps compact performance usage to output speed and cache hit', () => {
    render(
      <StatsLine
        nodes={[
          { kind: 'user-message', id: 'u1', markdown: 'Run' },
          {
            kind: 'assistant-message',
            id: 'a1',
            markdown: 'Done',
            streaming: false,
            timing: { stepStartTime: 1_000, firstTokenTime: 1_800, completedTime: 4_800 },
            usage: { inputTokens: 20, outputTokens: 120 },
          },
        ]}
        usage={{ inputTokens: 1_000, outputTokens: 120, cacheReadTokens: 500, cacheWriteTokens: 0 }}
        cacheHit={0.5}
        performanceUsage="compact"
      />,
    )

    expect(screen.getByText('40 tk/s')).toBeDefined()
    expect(screen.getByText('cache hit 33%')).toBeDefined()
    expect(screen.queryByText('1 turn')).toBeNull()
    expect(screen.queryByText('↑1.0K')).toBeNull()
    expect(screen.queryByText('TTFT 0.8s')).toBeNull()
    expect(document.querySelector('.dsh-stats-line')?.getAttribute('data-performance-usage')).toBe('compact')
  })

  it('renders a placeholder row when nothing has happened yet', () => {
    const { container } = render(<StatsLine nodes={[]} usage={undefined} cacheHit={0} />)
    expect(container.querySelector('.dsh-stats-line')).toBeDefined()
    expect(screen.queryByText(/turns/u)).toBeNull()
  })

  it('renders the authoritative DSH wall-time projection', () => {
    render(
      <StatsLine
        nodes={[]}
        usage={undefined}
        cacheHit={0}
        sessionStats={{
          turns: 1,
          steps: 1,
          llmMs: 3_800,
          toolMs: 600,
          ttftMs: 800,
          ttftSteps: 1,
          decodeMs: 3_000,
          decodeTokens: 120,
        }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /^Session statistics/u }))
    expect(screen.getByText('3.8s')).toBeDefined()
    expect(screen.getByText('600 ms')).toBeDefined()
    expect(screen.getByText('800 ms')).toBeDefined()
    expect(screen.getByText('40 tok/s')).toBeDefined()
  })

  it('shows the first completed step before the turn count advances', () => {
    const firstStep = {
      turns: 0,
      steps: 1,
      llmMs: 1000,
      toolMs: 0,
      ttftMs: 0,
      ttftSteps: 0,
      decodeMs: 1000,
      decodeTokens: 20,
    }
    const view = render(<StatsLine nodes={[]} cacheHit={0} usage={undefined} sessionStats={firstStep} />)
    expect(screen.getAllByText(/0 turns\b/u)[0]).toBeDefined()
    expect(screen.getAllByText(/1 step\b/u)[0]).toBeDefined()
    expect(screen.getByText(/20 tok\/s/u)).toBeDefined()

    view.rerender(
      <StatsLine
        nodes={[]}
        cacheHit={0}
        usage={undefined}
        sessionStats={firstStep}
        performanceUsage="compact"
      />,
    )
    expect(screen.getByText('20 tk/s')).toBeDefined()
  })
  it('computes timing metrics from the fallback timeline fold', () => {
    render(
      <StatsLine
        nodes={[
          { kind: 'user-message', id: 'u1', markdown: 'Run' },
          {
            kind: 'assistant-message',
            id: 'a1',
            markdown: 'Done',
            streaming: false,
            timing: { stepStartTime: 1_000, firstTokenTime: 1_800, completedTime: 4_800 },
            usage: { inputTokens: 0, outputTokens: 120 },
          },
        ]}
        usage={undefined}
        cacheHit={0}
      />,
    )

    expect(screen.getAllByText(/1 step\b/u)[0]).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /^Session statistics/u }))
    expect(screen.getByText('3.8s')).toBeDefined()
    expect(screen.getByText('800 ms')).toBeDefined()
    expect(screen.getByText('40 tok/s')).toBeDefined()
  })

  it('refreshes fallback metrics from the hinted changed suffix', () => {
    const firstAssistant: TimelineNode = {
      kind: 'assistant-message',
      id: 'a1',
      markdown: 'First',
      streaming: false,
      timing: { stepStartTime: 1_000, firstTokenTime: 1_800, completedTime: 4_800 },
      usage: { inputTokens: 0, outputTokens: 120 },
    }
    const initialNodes: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'u1', markdown: 'Run' },
      firstAssistant,
    ]
    const changedAssistant: TimelineNode = {
      ...firstAssistant,
      id: 'a2',
      timing: { stepStartTime: 1_000, firstTokenTime: 2_000, completedTime: 6_000 },
    }
    const changedNodes: readonly TimelineNode[] = [initialNodes[0]!, changedAssistant]
    const { rerender } = render(<StatsLine nodes={initialNodes} usage={undefined} cacheHit={0} />)
    fireEvent.click(screen.getByRole('button', { name: /^Session statistics/u }))
    expect(screen.getByText('3.8s')).toBeDefined()

    rerender(
      <StatsLine
        nodes={changedNodes}
        nodeChangeStart={1}
        nodeChangeBase={initialNodes}
        usage={undefined}
        cacheHit={0}
      />,
    )

    expect(screen.getByText('5s')).toBeDefined()
    expect(screen.getByText('1s')).toBeDefined()
    expect(screen.getByText('30 tok/s')).toBeDefined()

    const appendedNodes: readonly TimelineNode[] = [
      ...changedNodes,
      { kind: 'user-message', id: 'u2', markdown: 'Next' },
    ]
    rerender(
      <StatsLine
        nodes={appendedNodes}
        nodeChangeStart={2}
        nodeChangeBase={changedNodes}
        usage={undefined}
        cacheHit={0}
      />,
    )
    expect(screen.getAllByText(/2 turns\b/u)[0]).toBeDefined()
    expect(screen.getAllByText(/1 step\b/u)[0]).toBeDefined()

    const shortenedNodes: readonly TimelineNode[] = [initialNodes[0]!]
    rerender(
      <StatsLine
        nodes={shortenedNodes}
        nodeChangeStart={1}
        nodeChangeBase={appendedNodes}
        usage={undefined}
        cacheHit={0}
      />,
    )
    expect(screen.getAllByText(/1 turn\b/u)[0]).toBeDefined()
    expect(screen.getAllByText(/0 steps\b/u)[0]).toBeDefined()
    expect(screen.queryByText('5s')).toBeNull()
  })

  it('keeps near-full cache hits below 100 percent and includes cache writes', () => {
    render(
      <StatsLine
        nodes={nodes}
        usage={{ inputTokens: 0, outputTokens: 2, cacheReadTokens: 999, cacheWriteTokens: 1 }}
        cacheHit={0}
      />,
    )

    expect(screen.getByText('cache hit 99.9%')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: /^Token usage/u }))
    expect(screen.getByText('999 tok')).toBeDefined()
    expect(screen.getByText('1 tok')).toBeDefined()
  })
})
