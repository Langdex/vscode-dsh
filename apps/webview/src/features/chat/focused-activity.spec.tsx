// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ReactElement } from 'react'
import type { TimelineNode } from '@dsh-vscode/timeline'
import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import { Timeline } from './Timeline.js'
import { createFocusedTimelineProjector, summarizeFocusedWork } from './focused-timeline-projection.js'
import type { AssistantTurnNode, DisplayTimelineNode } from './timeline-shared.js'
import type { ToolTimelineNode } from './ToolCallCollection.js'

const answer = {
  kind: 'assistant-message',
  id: 'reply',
  markdown: 'The result is ready.',
  turn: 1,
  streaming: false,
  turnCompleted: true,
} as const
const call = (id: string, category = 'execution'): ToolTimelineNode => ({
  kind: 'tool',
  id,
  tool: { id, name: 'dynamic', title: 'Fixture tool', turn: 1, category, status: 'completed', metadata: {} },
})
function conversation(nodes: readonly TimelineNode[]): ReactElement {
  return (
    <ConversationLayoutProvider>
      <Timeline sessionId="fixture" nodes={nodes} streaming={false} />
    </ConversationLayoutProvider>
  )
}
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('quiet process summaries', () => {
  it('opens command details while retaining the final reply and distinguishes other tool categories', () => {
    const view = render(conversation([call('a'), call('b'), answer]))
    const finished = screen.getByRole('button', { name: 'Work completed' })
    expect(finished.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Executed 2 commands' })).toBeNull()
    fireEvent.click(finished)
    const disclosure = screen.getByRole('button', { name: 'Executed 2 commands' })
    expect(disclosure.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(disclosure)
    expect(disclosure.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(answer.markdown).closest('article')?.getAttribute('title')).toBeNull()
    expect(view.container.querySelector('.dsh-focused-turn__count')).toBeNull()
    expect(screen.getByRole('button', { name: /Tool calls: 2/u })).toBeTruthy()
    view.rerender(conversation([call('a'), call('b', 'read'), answer]))
    expect(screen.getByRole('button', { name: 'Called 2 tools' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Executed [0-9]+ commands/u })).toBeNull()
  })

  it('shows analysis only for real reasoning and removes empty placeholders and repeated metrics', () => {
    const reply = {
      ...answer,
      modelLabel: 'Fixture model',
      timing: { stepStartTime: 1000, firstTokenTime: 2000, completedTime: 3000 },
      reasoning: { markdown: 'Actual reasoning content.', streaming: false },
    }
    const view = render(conversation([reply]))
    fireEvent.click(screen.getByRole('button', { name: 'Work completed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Analysis complete' }))
    fireEvent.click(screen.getByRole('button', { name: 'Show reasoning' }))
    expect(screen.getByText(reply.reasoning.markdown)).toBeTruthy()
    expect(view.container.querySelector('.dsh-timeline__assistant-metrics')).toBeNull()
    expect(screen.queryByText('Fixture model')).toBeNull()
    const replyHint = screen.getByText(answer.markdown).closest('article')?.getAttribute('title')
    expect(replyHint).toContain('TTFT 1s')
    expect(replyHint).not.toContain('Fixture model')
    view.rerender(
      conversation([
        { ...answer, id: 'empty', markdown: '', reasoning: { markdown: ' ', streaming: false } },
        { ...reply, reasoning: { markdown: '', streaming: false } },
      ]),
    )
    expect(view.container.querySelector('.dsh-focused-turn__summary')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Show reasoning' })).toBeNull()
    expect(screen.getByText(answer.markdown)).toBeTruthy()
  })

  it('keeps empty history steps out of the chat and shows the first real work when it arrives', () => {
    const placeholder = {
      kind: 'assistant-message',
      id: 'empty',
      turn: 1,
      markdown: ' ',
      streaming: true,
      reasoning: { markdown: ' ', streaming: true },
    } as const
    const firstPrompt = { kind: 'user-message', id: 'first', markdown: 'First user message' } as const
    const history: readonly TimelineNode[] = [
      placeholder,
      { ...placeholder, id: 'interrupted', turn: 2, interrupted: true, streaming: false },
      {
        ...placeholder,
        id: 'usage-only',
        turn: 3,
        streaming: false,
        reasoning: { markdown: '', streaming: false },
      },
      firstPrompt,
      { ...answer, turn: 4 },
    ]
    const view = render(conversation(history))
    expect(view.container.querySelector('.dsh-timeline__row')?.textContent).toContain(firstPrompt.markdown)
    expect(screen.queryByRole('button', { name: 'Work details' })).toBeNull()
    expect(screen.getByText(answer.markdown)).toBeTruthy()

    const restored = { ...placeholder, reasoning: { markdown: 'Actual work arrived.', streaming: false } }
    view.rerender(conversation([restored, ...history.slice(1)]))
    const disclosure = screen.getByRole('button', { name: 'Work details' })
    fireEvent.click(disclosure)
    fireEvent.click(screen.getByRole('button', { name: 'Show reasoning' }))
    expect(screen.getByText(restored.reasoning.markdown)).toBeTruthy()
  })

  it('folds failed work behind a summary that still reports the failures', () => {
    const tool = call('failed')
    const view = render(
      conversation([{ ...tool, tool: { ...tool.tool, status: 'failed', error: 'Fixture failure' } }, answer]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Work completed' }))
    const summary = screen.getByRole('button', { name: 'Executed 1 commands · 1 failed' })
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Failed')).toBeTruthy()
    view.rerender(
      conversation([
        { ...answer, interrupted: true, reasoning: { markdown: 'Interrupted reasoning', streaming: false } },
      ]),
    )
    // An interrupted turn is settled history: it folds like any other turn.
    expect(screen.getByRole('button', { name: 'Work details' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Analysis complete')).toBeNull()
    const stopped = screen.getByText('Stopped')
    expect(stopped.parentElement?.classList.contains('dsh-timeline__turn-duration')).toBe(true)
    expect(stopped.parentElement?.textContent).toBe('Stopped')
    fireEvent.click(screen.getByRole('button', { name: 'Work details' }))
    expect(screen.getByRole('button', { name: 'Work details' }).getAttribute('aria-expanded')).toBe('true')
  })

  it('folds an unclosed turn until the reader opens it and keeps structured history folded', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const source = [call('incomplete'), { ...answer, turnCompleted: false }]
    const view = render(conversation(source))
    // An unclosed Turn also starts folded: only its summary is on the page.
    expect(screen.getByRole('button', { name: 'Executed 1 commands' }).getAttribute('aria-expanded')).toBe(
      'false',
    )
    view.rerender(conversation([source[0]!, answer]))
    // A reconnect closes the Turn, so its work moves behind the finished header.
    fireEvent.click(screen.getByRole('button', { name: 'Work completed' }))
    expect(screen.getByRole('button', { name: 'Executed 1 commands' }).getAttribute('aria-expanded')).toBe(
      'false',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Executed 1 commands' }))
    expect(screen.getByRole('button', { name: 'Executed 1 commands' }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    view.rerender(
      <ConversationLayoutProvider>
        <Timeline
          sessionId="fixture"
          nodes={[source[0]!, answer]}
          streaming={false}
          transcriptView="verbose"
        />
      </ConversationLayoutProvider>,
    )
    // The open choice survives the view change, so the header starts expanded.
    const header = screen.getByRole('button', { name: 'Work completed' })
    expect(header.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(header)
    expect(header.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('button', { name: 'Executed 1 commands' })).toBeNull()
  })

  it('counts the complete process in one row and refreshes its summary after later category changes', () => {
    const project = createFocusedTimelineProjector()
    const source: DisplayTimelineNode[] = [
      ...Array.from({ length: 55 }, (_, index) => call(`tool-${index}`)),
      answer,
    ]
    const before = project(source)
    expect(before).toHaveLength(1)
    for (const row of before) {
      expect(row.kind === 'focused-turn' && row.processSummary).toEqual({
        toolCount: 55,
        commandCount: 55,
        failedCount: 0,
        settled: true,
      })
    }
    const updated = [...source]
    updated[50] = call('tool-50', 'read')
    const after = project(updated)
    expect(after[0]?.kind === 'focused-turn' && after[0].processSummary?.commandCount).toBe(54)
    expect(after.at(-1)?.kind === 'focused-turn' && after.at(-1)?.id).toBe(before.at(-1)?.id)
  })

  it('deduplicates aggregated tool references and excludes argument preparation from execution counts', () => {
    const tool = call('call')
    const aggregate: AssistantTurnNode = {
      kind: 'assistant-turn',
      id: 'aggregate',
      markdown: '',
      streaming: false,
      tools: [tool],
      blocks: [],
    }
    const preview = call('preview')
    const result = summarizeFocusedWork([
      aggregate,
      tool,
      { ...preview, tool: { ...preview.tool, preparation: { attemptId: 'attempt', updateIndex: 1 } } },
    ])
    expect(result.toolCount).toBe(1)
    expect(result.commandCount).toBe(1)
    expect(result.settled).toBe(false)
  })
})
