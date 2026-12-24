// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BackendEvent } from '@dsh-vscode/domain'
import { reduceTimelineBatch, type TimelineNode } from '@dsh-vscode/timeline'
import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import { I18nProvider } from '../../i18n.js'
import { Timeline } from './Timeline.js'
import { FocusedToolActivity } from './FocusedToolActivity.js'
import type { TranscriptViewMode } from '../../app/ui-preferences.js'
import type { ReactElement } from 'react'

const nodes: readonly TimelineNode[] = [
  { kind: 'user-message', id: 'user', markdown: 'Investigate the project' },
  {
    kind: 'assistant-message',
    id: 'commentary',
    markdown: 'I am examining the implementation',
    streaming: false,
    turn: 1,
    step: 1,
    turnCompleted: true,
  },
  {
    kind: 'tool',
    id: 'tool',
    tool: {
      id: 'tool',
      name: 'read',
      title: 'Read source',
      category: 'read',
      turn: 1,
      step: 1,
      status: 'completed',
      metadata: {},
      inputSummary: 'src/example.ts',
    },
  },
  {
    kind: 'assistant-message',
    id: 'answer',
    markdown: 'The complete result',
    streaming: false,
    turn: 1,
    step: 2,
    turnCompleted: true,
    sequence: 42,
  },
]

function session(
  mode: TranscriptViewMode = 'standard',
  source = nodes,
  reveal?: string,
  requestId = 'reveal',
  turnDurations?: Readonly<Record<string, number>>,
): ReactElement {
  return (
    <ConversationLayoutProvider initialLayout="focused">
      <Timeline
        sessionId="fixture"
        nodes={source}
        turnDurations={turnDurations}
        streaming={false}
        transcriptView={mode}
        {...(reveal === undefined ? {} : { revealTarget: { nodeId: reveal, requestId } })}
      />
    </ConversationLayoutProvider>
  )
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('focused conversation interactions', () => {
  it.each([0, 8])('keeps 42 folded tool calls in normal flow with %i earlier prompts', (count) => {
    const tool = nodes[2]!
    if (tool.kind !== 'tool') throw new Error('Expected a tool fixture')
    const calls = Array.from({ length: 42 }, (_, index) => ({
      ...tool,
      id: 'call-' + index,
      tool: { ...tool.tool, id: 'call-' + index },
    }))
    const view = render(
      session('standard', [
        ...Array.from({ length: count }, (_, index) => ({
          kind: 'user-message' as const,
          id: 'past-' + index,
          markdown: 'Earlier prompt',
        })),
        nodes[0]!,
        ...calls,
        nodes[3]!,
        { kind: 'user-message', id: 'next', markdown: 'Follow up' },
        {
          kind: 'assistant-message',
          id: 'reply',
          turn: 2,
          streaming: false,
          turnCompleted: true,
          markdown: '| A | B |\n|---|---|\n| 1 | 2 |',
        },
      ]),
    )
    expect(view.container.querySelector('table')).not.toBeNull()
    expect(view.container.querySelector('.dsh-timeline__canvas--virtualized')).toBeNull()
  })

  it.each(['aborted', 'interrupted', 'error'] as const)(
    'folds detailed reasoning when reopening work after %s without a closing reply',
    (reason) => {
      localStorage.setItem('dsh-webview-reasoning', 'detailed')
      const source: TimelineNode[] = [
        nodes[0]!,
        {
          kind: 'assistant-message',
          id: 'partial',
          turn: 1,
          step: 1,
          markdown: '',
          streaming: false,
          reasoning: { markdown: 'Checking details', streaming: false },
        },
        nodes[2]!,
        { kind: 'turn-terminal', id: 'stop', turn: 1, sequence: 3, reason },
      ]
      const view = render(session('standard', source))
      const processToggle = view.container.querySelector('button.dsh-focused-turn__summary')!
      expect(processToggle.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(processToggle)
      const inner = view.container.querySelector('.dsh-timeline__reasoning-toggle')!
      expect(inner.getAttribute('aria-expanded')).toBe('false')
      fireEvent.click(inner)
      expect(inner.getAttribute('aria-expanded')).toBe('true')
    },
  )

  it('keeps detailed reasoning folded when reopening a completed turn', () => {
    localStorage.setItem('dsh-webview-reasoning', 'detailed')
    const message = {
      kind: 'assistant-message' as const,
      id: 'worked',
      turn: 1,
      markdown: 'Final answer',
      reasoning: { markdown: 'Checking details', streaming: false },
    }
    const view = render(session('standard', [{ ...message, streaming: true, turnCompleted: false }]))
    const reasoning = (): Element => view.container.querySelector('.dsh-timeline__reasoning-toggle')!
    expect(reasoning().getAttribute('aria-expanded')).toBe('true')
    view.rerender(session('standard', [{ ...message, streaming: false, turnCompleted: true }]))
    fireEvent.click(view.container.querySelector('.dsh-focused-turn__finish-summary')!)
    fireEvent.click(screen.getByRole('button', { name: /Analysis complete/u }))
    expect(reasoning().getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(reasoning())
    expect(reasoning().getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Final answer')).toBeDefined()
  })

  it('folds settled work behind one finished header and keeps a plain reply inline', () => {
    const closed: readonly TimelineNode[] = [
      {
        kind: 'assistant-message',
        id: 'worked',
        turn: 1,
        markdown: 'Answer after reasoning',
        streaming: false,
        turnCompleted: true,
        reasoning: { markdown: 'Checking the details', streaming: false },
      },
      {
        kind: 'assistant-message',
        id: 'plain',
        turn: 2,
        markdown: 'Plain answer',
        streaming: false,
        turnCompleted: true,
      },
    ]
    render(session('standard', closed, undefined, undefined, { 1: 95_000, 2: 2_000 }))
    const finished = screen.getByRole('button', { name: /Finished in 1m 35s/u })
    expect(screen.queryByText('Checking the details')).toBeNull()
    fireEvent.click(finished)
    // The reasoning keeps its own summary inside the finished Turn.
    fireEvent.click(screen.getByRole('button', { name: /Analysis complete/u }))
    expect(screen.getByText('Checking the details')).toBeDefined()
    expect(screen.getByText('Answer after reasoning')).toBeDefined()
    expect(screen.getByText('Took 2s').nextElementSibling?.textContent).toContain('Plain answer')
  })

  it.each([
    ['focused', 'aborted', false],
    ['classic', 'aborted', false],
    ['focused', 'interrupted', true],
    ['classic', 'interrupted', true],
  ] as const)(
    'shows the stop status beside the timer in %s layout for %s, even across team cards',
    (layout, reason, messageInterrupted) => {
      const sessionId = 'fixture'
      const events: BackendEvent[] = [
        { type: 'message.user', sessionId, messageId: 'prompt', markdown: 'Review the project' },
        { type: 'turn.started', sessionId, turn: 1, time: 1_000 },
        { type: 'tool.updated', sessionId, tool: nodes.find((node) => node.kind === 'tool')!.tool },
        {
          type: 'team.updated',
          sessionId,
          activity: {
            kind: 'task',
            id: 'review',
            teamId: 'team',
            taskId: 'review',
            subject: 'Review the changes',
            status: 'completed',
            blockedByCount: 0,
            writeScopeCount: 0,
          },
        },
        {
          type: 'message.completed',
          sessionId,
          turn: 1,
          step: 2,
          messageId: 'result',
          markdown: 'The review is ready',
          ...(messageInterrupted ? { interrupted: true } : {}),
        },
        { type: 'turn.ended', sessionId, turn: 1, reason, time: 435_000 },
        { type: 'turn.started', sessionId, turn: 2, time: 500_000 },
        {
          type: 'turn.ended',
          sessionId,
          turn: 2,
          reason: 'error',
          failure: { code: 'INSUFFICIENT_BALANCE', message: 'Insufficient balance' },
          time: 500_200,
        },
        { type: 'turn.started', sessionId, turn: 3, time: 600_000 },
        {
          type: 'turn.ended',
          sessionId,
          turn: 3,
          reason: 'error',
          failure: { message: 'Connection timed out' },
          time: 603_000,
        },
      ]
      const initial = { sessionId, nodes: [], lastSequence: -1 }
      const inputs = events.map((event, index) => ({ event, sequence: index + 1 }))
      const running = reduceTimelineBatch(initial, inputs.slice(0, 5))
      const settled = reduceTimelineBatch(running, inputs.slice(5, 6))
      const content = (source: typeof running, streaming: boolean): ReactElement => (
        <ConversationLayoutProvider initialLayout={layout}>
          <Timeline
            sessionId={sessionId}
            nodes={source.nodes}
            turnDurations={source.turnDurations}
            streaming={streaming}
          />
        </ConversationLayoutProvider>
      )
      const view = render(content(running, true))
      expect(screen.queryByText(/^Took /u)).toBeNull()
      if (!messageInterrupted) expect(screen.queryByText('Stopped')).toBeNull()
      view.rerender(content(settled, false))
      const duration = screen.getByText('Took 7m 14s')
      expect(duration.textContent).toBe('Took 7m 14s · Stopped')
      expect(screen.getAllByText('Stopped')).toHaveLength(1)
      const firstWorkRow = duration.closest('.dsh-timeline__row')
      expect(firstWorkRow?.previousElementSibling?.textContent).toContain('Review the project')
      expect(firstWorkRow?.nextElementSibling?.textContent).toContain('Review the changes')
      expect(duration.closest('button')).toBeNull()
      expect(screen.getAllByText(/^Took /u)).toHaveLength(1)

      const restored = reduceTimelineBatch(initial, inputs)
      view.unmount()
      render(content(restored, false))
      expect(screen.getByText('Turn failed: Insufficient balance')).toBeDefined()
      expect(screen.getByRole('button', { name: 'Turn failed', expanded: false })).toBeDefined()
      expect(screen.getAllByText(/^Took /u)).toHaveLength(1)
      expect(screen.getByText('Took 7m 14s').textContent).toBe('Took 7m 14s · Stopped')
    },
  )

  it('shows a standalone stopped status when the turn ended before any work appeared', () => {
    render(
      session('standard', [
        nodes[0]!,
        { kind: 'turn-terminal', id: 'turn-terminal:1', sequence: 2, turn: 1, reason: 'aborted' },
      ]),
    )
    expect(screen.getByText('Stopped').closest('[role="status"]')).not.toBeNull()
    expect(screen.queryByText(/^Took /u)).toBeNull()
  })

  for (const mode of ['compact', 'standard', 'detailed', 'verbose'] as const) {
    for (const level of ['folded', 'summary', 'detailed'] as const) {
      it('respects ' + level + ' reasoning with ' + mode + ' tools', () => {
        if (level !== 'summary') localStorage.setItem('dsh-webview-reasoning', level)
        const source: TimelineNode[] = [
          {
            kind: 'assistant-message',
            id: 'live',
            turn: 1,
            markdown: '',
            streaming: true,
            reasoning: { markdown: 'Checking logs', streaming: true },
          },
        ]
        const view = render(session(mode, source))
        const toggle = view.container.querySelector('button.dsh-focused-turn__summary')!
        expect(toggle.getAttribute('aria-expanded')).toBe(String(level !== 'folded'))
        if (level === 'folded') fireEvent.click(toggle)
        const inner = view.container.querySelector('.dsh-timeline__reasoning-toggle')!
        expect(inner.getAttribute('aria-expanded')).toBe(String(level === 'detailed'))
        fireEvent.click(inner)
        view.rerender(session(mode, [...source]))
        expect(inner.getAttribute('aria-expanded')).toBe(String(level !== 'detailed'))
      })
    }
  }
  it('keeps the live work log folded behind its newest reasoning until the reader opens it', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ): number {
      if (this.classList.contains('dsh-timeline')) return 200
      if (!this.classList.contains('dsh-timeline__row')) return 0
      const disclosure = this.querySelector('.dsh-focused-turn__disclosure')
      return disclosure?.getAttribute('data-open') === 'true' ? 296 : 96
    })
    const history: TimelineNode[] = Array.from({ length: 30 }, (_, index) => ({
      kind: 'user-message',
      id: `history-${index}`,
      markdown: `Earlier prompt ${index}`,
    }))
    // Only the tail process is live, so the newest reasoning belongs to it.
    const active = nodes.map((node) => {
      if (node.kind !== 'assistant-message') return node
      if (node.id === 'answer')
        return {
          ...node,
          markdown: '',
          streaming: true,
          turnCompleted: false,
          reasoning: { markdown: 'Read the entry\n\nSecond partial', streaming: true },
        }
      return { ...node, turnCompleted: false }
    })
    const content = (source: readonly TimelineNode[], streaming: boolean): ReactElement => (
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={[...history, ...source]} streaming={streaming} />
      </ConversationLayoutProvider>
    )
    const view = render(content(active, true))
    const canvas = view.container.querySelector<HTMLElement>('.dsh-timeline__canvas--virtualized-ready')!
    const folded = canvas.querySelector<HTMLElement>('.dsh-focused-turn__disclosure')!
    expect(folded.getAttribute('data-open')).toBe('false')
    expect(folded.hasAttribute('inert')).toBe(true)
    // A folded header still reports the sentence the run is producing.
    expect(canvas.querySelector('.dsh-focused-turn__summary')!.textContent).toContain('Second partial')
    // A folded body costs no height, so the canvas measures the header alone.
    expect(Number.parseFloat(canvas.style.height)).toBeGreaterThan(0)

    fireEvent.click(canvas.querySelector<HTMLElement>('.dsh-focused-turn__summary')!)

    const opened = canvas.querySelector<HTMLElement>('.dsh-focused-turn__disclosure')!
    expect(opened.getAttribute('data-open')).toBe('true')
    expect(opened.hasAttribute('inert')).toBe(false)
    expect(canvas.querySelector('.dsh-focused-turn__process')).not.toBeNull()

    fireEvent.click(canvas.querySelector<HTMLElement>('.dsh-focused-turn__summary')!)

    const recollapsed = canvas.querySelector<HTMLElement>('.dsh-focused-turn__disclosure')!
    expect(recollapsed.hasAttribute('inert')).toBe(true)
    expect(canvas.querySelector('.dsh-focused-turn__process')).toBeNull()
  })

  it('folds settled context compactions into the finished Turn that provoked them', () => {
    const betweenTurns: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'prompt', markdown: 'Investigate the project' },
      {
        kind: 'tool',
        id: 'read',
        tool: {
          id: 'read',
          name: 'read',
          title: 'Read source',
          category: 'read',
          turn: 1,
          step: 1,
          status: 'completed',
          metadata: {},
        },
      },
      {
        kind: 'assistant-message',
        id: 'worked',
        markdown: 'Looked through the sources',
        streaming: false,
        turn: 1,
        step: 1,
        turnCompleted: true,
        sequence: 2,
      },
      {
        kind: 'compaction',
        id: 'compaction:1',
        compaction: {
          id: 'compaction:1',
          phase: 'summary',
          summary: 'Collapsed the first half',
          replacedCount: 1,
          estimatedTokens: 3700,
        },
      },
      {
        kind: 'assistant-message',
        id: 'next',
        markdown: 'The next answer',
        streaming: false,
        turn: 2,
        step: 1,
        turnCompleted: true,
        sequence: 6,
      },
    ]
    const view = render(session('standard', betweenTurns))
    const turns = (): NodeListOf<HTMLElement> =>
      view.container.querySelectorAll<HTMLElement>('.dsh-focused-turn')
    expect(turns()).toHaveLength(2)
    // Neither the between-turn compaction nor its preview leaks outside the fold.
    expect(screen.queryByText('Context compaction')).toBeNull()
    expect(view.container.querySelector('.dsh-timeline__compaction')).toBeNull()
    expect(screen.getByText('The next answer')).toBeDefined()

    const first = turns()[0]!
    fireEvent.click(first.querySelector<HTMLElement>('.dsh-focused-turn__finish-summary')!)
    expect(first.querySelector('.dsh-focused-turn__finish-body')).not.toBeNull()
    // The inner work process stays folded after the finished header opens.
    expect(within(first).queryByText('Context compaction')).toBeNull()
    fireEvent.click(
      first.querySelector<HTMLElement>('.dsh-focused-turn__summary:not(.dsh-focused-turn__finish-summary)')!,
    )
    const compaction = within(first).getByText('Context compaction')
    expect(compaction.closest('.dsh-focused-turn__process')).not.toBeNull()
    expect(first.querySelector('.dsh-focused-turn__finish-body')?.contains(compaction)).toBe(true)
    expect(turns()[1]?.querySelector('.dsh-timeline__compaction')).toBeNull()

    fireEvent.click(within(first).getByRole('button', { name: 'Preview summary' }))
    const preview = screen.getByRole('dialog', { name: 'Context compaction summary' })
    expect(within(preview).getByText('Collapsed the first half')).toBeDefined()
    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('folds a trailing compaction after a reply-only Turn into its finished header', () => {
    const replyThenCompaction: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'prompt-reply', markdown: 'Summarize the project' },
      {
        kind: 'assistant-message',
        id: 'reply-only',
        markdown: 'The final answer stays visible',
        streaming: false,
        turn: 1,
        step: 1,
        turnCompleted: true,
        sequence: 2,
      },
      {
        kind: 'compaction',
        id: 'compaction:trailing',
        compaction: {
          id: 'compaction:trailing',
          phase: 'end',
          summary: 'Compacted after the answer',
          replacedCount: 1,
          estimatedTokens: 3100,
        },
      },
    ]
    render(session('standard', replyThenCompaction))
    expect(screen.getByText('The final answer stays visible')).toBeDefined()
    // The record is not a trailing row beside the finished Turn.
    expect(screen.queryByText('Context compaction')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Preview summary' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Work completed' }))
    // The inner process starts folded, so opening the finished header alone is not enough.
    expect(screen.queryByText('Context compaction')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Analysis complete' }))
    const compaction = screen.getByText('Context compaction')
    expect(compaction.closest('.dsh-focused-turn__finish-body')).not.toBeNull()
    expect(compaction.closest('.dsh-focused-turn__process')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Preview summary' })).toBeDefined()
    expect(screen.getByText('The final answer stays visible')).toBeDefined()
  })

  it('folds a mid-turn context compaction into the finished Turn and keeps its summary preview', () => {
    const midTurn: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'prompt-mid', markdown: 'Continue' },
      {
        kind: 'tool',
        id: 'read-mid',
        tool: {
          id: 'read-mid',
          name: 'read',
          title: 'Read source',
          category: 'read',
          turn: 1,
          step: 1,
          status: 'completed',
          metadata: {},
        },
      },
      {
        kind: 'compaction',
        id: 'compaction:mid',
        compaction: {
          id: 'compaction:mid',
          phase: 'end',
          summary: 'Compacted mid-turn context',
          replacedCount: 8,
          estimatedTokens: 12_000,
        },
      },
      {
        kind: 'assistant-message',
        id: 'answered-mid',
        markdown: 'Done after compaction',
        streaming: false,
        turn: 1,
        step: 2,
        turnCompleted: true,
        sequence: 4,
      },
    ]
    render(session('standard', midTurn))
    expect(screen.getByText('Done after compaction')).toBeDefined()
    expect(screen.queryByText('Context compaction')).toBeNull()
    const finished = screen.getByRole('button', { name: 'Work completed' })
    fireEvent.click(finished)
    expect(screen.queryByText('Context compaction')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Called 1 tools' }))
    const compaction = screen.getByText('Context compaction')
    expect(compaction.closest('.dsh-focused-turn__finish-body')).not.toBeNull()
    expect(compaction.closest('.dsh-focused-turn__process')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Preview summary' }))
    expect(
      within(screen.getByRole('dialog', { name: 'Context compaction summary' })).getByText(
        'Compacted mid-turn context',
      ),
    ).toBeDefined()
  })

  it('keeps live context compactions inside the thinking process', () => {
    const live: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'prompt-live', markdown: 'Keep going' },
      {
        kind: 'assistant-message',
        id: 'live-reasoning',
        markdown: '',
        streaming: true,
        turn: 1,
        step: 1,
        turnCompleted: false,
        reasoning: { markdown: 'Checking the context', streaming: true },
      },
      {
        kind: 'compaction',
        id: 'compaction:live',
        compaction: {
          id: 'compaction:live',
          phase: 'end',
          summary: 'Compacted while thinking',
          replacedCount: 2,
          estimatedTokens: 5000,
        },
      },
    ]
    render(session('standard', live))
    const toggle = screen.getByRole('button', { name: 'Thinking' })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.classList.contains('dsh-focused-turn__finish-summary')).toBe(false)
    const compaction = screen.getByText('Context compaction')
    expect(compaction.closest('.dsh-focused-turn__process')).not.toBeNull()
    expect(screen.getByRole('button', { name: 'Preview summary' })).toBeDefined()
  })

  it('hides a live context compaction behind the folded thinking header until it is opened', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const live: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'prompt-live-folded', markdown: 'Keep going' },
      {
        kind: 'assistant-message',
        id: 'live-reasoning-folded',
        markdown: '',
        streaming: true,
        turn: 1,
        step: 1,
        turnCompleted: false,
        reasoning: { markdown: 'Checking the context', streaming: true },
      },
      {
        kind: 'compaction',
        id: 'compaction:live-folded',
        compaction: { id: 'compaction:live-folded', phase: 'end', summary: 'Compacted while thinking' },
      },
    ]
    const view = render(session('standard', live))
    expect(screen.queryByText('Context compaction')).toBeNull()
    const toggle = view.container.querySelector<HTMLElement>('.dsh-focused-turn__summary')!
    expect(toggle.textContent).toContain('Thinking')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Context compaction').closest('.dsh-focused-turn__process')).not.toBeNull()
  })

  it.each([
    [false, 'folded'],
    [true, 'folded'],
    [false, 'detailed'],
    [true, 'detailed'],
  ] as const)(
    'follows streaming reasoning after the reader returns to the bottom (ResizeObserver: %s, level: %s)',
    async (observesSize, level) => {
      const detailed = level === 'detailed'
      localStorage.setItem('dsh-webview-reasoning', level)
      vi.stubGlobal('matchMedia', () => ({ matches: true }))
      let height = 500
      let resizeContent: (() => void) | undefined
      if (observesSize) {
        vi.stubGlobal(
          'ResizeObserver',
          class {
            constructor(private readonly onResize: ResizeObserverCallback) {}
            observe(target: Element): void {
              if (
                target.classList.contains(
                  detailed ? 'dsh-reasoning-body' : 'dsh-focused-turn__process-content',
                )
              )
                resizeContent = () => {
                  this.onResize(
                    [{ target, contentRect: new DOMRect(0, 0, 400, height) } as ResizeObserverEntry],
                    this,
                  )
                }
            }
            unobserve(): void {}
            disconnect(): void {}
          },
        )
      } else {
        vi.stubGlobal('ResizeObserver', undefined)
      }
      const content = (markdown: string): ReactElement => (
        <ConversationLayoutProvider initialLayout="focused">
          <Timeline
            sessionId="fixture"
            nodes={[
              nodes[0]!,
              {
                kind: 'assistant-message',
                id: 'thinking',
                markdown: '',
                reasoning: { markdown, streaming: true },
                streaming: true,
                turn: 1,
                step: 1,
              },
            ]}
            streaming
          />
        </ConversationLayoutProvider>
      )
      const view = render(content('Thinking'))
      if (!detailed)
        fireEvent.click(view.container.querySelector<HTMLButtonElement>('.dsh-focused-turn__summary')!)
      const process = view.container.querySelector<HTMLDivElement>(
        detailed ? '.dsh-timeline__reasoning-preview-content' : '.dsh-focused-turn__process',
      )!
      let top = 300
      Object.defineProperties(process, {
        clientHeight: { value: 200 },
        scrollHeight: { get: () => height },
        scrollTop: {
          get: () => top,
          set: (value: number) => {
            top = Math.min(value, height - 200)
          },
        },
      })

      fireEvent.scroll(process)
      fireEvent(process, new Event('scrollend'))

      const grow = async (nextHeight: number, markdown: string): Promise<void> => {
        height = nextHeight
        view.rerender(content(markdown))
        await act(async () => {
          if (observesSize) {
            expect(resizeContent).toBeDefined()
            resizeContent?.()
          }
          await Promise.resolve()
        })
      }
      await grow(600, 'Thinking about the first step')
      expect(process.scrollTop).toBe(400)

      const wheelTo = (nextTop: number): void => {
        expect(fireEvent.wheel(process, { deltaY: nextTop - process.scrollTop, cancelable: true })).toBe(true)
        process.scrollTop = nextTop
        fireEvent.scroll(process)
        fireEvent(process, new Event('scrollend'))
      }
      wheelTo(390)
      await grow(700, 'Thinking about the next two steps')
      expect(process.scrollTop).toBe(390)
      wheelTo(480)
      await grow(800, 'Thinking about the next three steps')
      expect(process.scrollTop).toBe(480)
      wheelTo(600)
      await grow(900, 'Thinking about the next four steps')
      expect(process.scrollTop).toBe(700)
    },
  )

  it.each(['compact', 'standard', 'detailed', 'verbose'] as const)(
    'keeps a streaming reply outside the work log, including when work is collapsed: %s',
    async (mode) => {
      const body = 'Streaming answer about the data'
      const source = nodes
        .slice(0, -1)
        .map((node) => (node.kind === 'assistant-message' ? { ...node, turnCompleted: false } : node))
      const answer: TimelineNode = {
        kind: 'assistant-message',
        id: 'live-answer',
        markdown: body,
        reasoning: { markdown: 'Inspecting the data', streaming: false },
        streaming: true,
        turn: 1,
        step: 2,
        turnCompleted: false,
      }
      const content = (reply: TimelineNode): ReactElement => (
        <ConversationLayoutProvider initialLayout="focused">
          <Timeline
            sessionId="fixture"
            nodes={[...source, reply]}
            streaming={reply.kind === 'assistant-message' && reply.streaming}
            transcriptView={mode}
          />
        </ConversationLayoutProvider>
      )
      const view = render(content(answer))
      const outside = screen.getByText(body).closest('.dsh-focused-turn__answer')!
      expect(outside).not.toBeNull()
      fireEvent.click(view.container.querySelector<HTMLButtonElement>('.dsh-focused-turn__summary')!)
      expect(screen.getByText(body).closest('.dsh-focused-turn__process')).toBeNull()
      view.rerender(content({ ...answer, markdown: body + ' continues' }))
      const streamedReply = await screen.findByText(body + ' continues')
      expect(outside.contains(streamedReply)).toBe(true)
      view.rerender(
        content({ ...answer, markdown: body + ' continues', streaming: false, turnCompleted: true }),
      )
      expect(screen.getByText(body + ' continues').closest('.dsh-focused-turn__answer')).toBe(outside)
    },
  )
  it('presents one disclosure for the whole continuous process and toggles it', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const source: TimelineNode[] = Array.from({ length: 55 }, (_, index) => ({
      kind: 'assistant-message',
      id: `continuous-${index}`,
      markdown: '',
      reasoning: { markdown: `Progress item ${index}`, streaming: false },
      streaming: false,
      turn: 1,
      step: index + 1,
      turnCompleted: false,
    }))
    const view = render(session('verbose', source))
    expect(screen.getAllByRole('button', { name: /Thinking/u })).toHaveLength(1)
    const summary = screen.getByRole<HTMLButtonElement>('button', { name: /Thinking/u })
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    // A folded live header carries the newest reasoning line and nothing else.
    expect(screen.getByText('Progress item 54')).toBeTruthy()
    expect(screen.queryByText('Progress item 0')).toBeNull()
    fireEvent.click(summary)
    expect(screen.getByText('Progress item 0')).toBeTruthy()
    fireEvent.click(summary)
    expect(screen.queryByText('Progress item 0')).toBeNull()
    view.rerender(
      session('verbose', [
        ...source,
        {
          kind: 'assistant-message',
          id: 'continuous-answer',
          markdown: 'Final continuous answer',
          streaming: false,
          turn: 1,
          step: 56,
          turnCompleted: true,
        },
      ]),
    )
    expect(screen.getByText('Final continuous answer')).toBeTruthy()
    expect(screen.queryByText('Progress item 0')).toBeNull()
    const finished = screen.getByRole('button', { name: 'Work completed' })
    expect(finished.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(finished)
    const process = screen.getByRole('button', { name: /Analysis complete/u })
    expect(process.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(process)
    expect(screen.getByText('Progress item 0')).toBeTruthy()
    expect(screen.getByText('Progress item 54')).toBeTruthy()
  })
  it('prepends live work on upward scroll without moving the reading position or showing a button', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const source: TimelineNode[] = Array.from({ length: 200 }, (_, index) => ({
      kind: 'assistant-message',
      id: `running-${index}`,
      markdown: '',
      reasoning: { markdown: `Running step ${index}`, streaming: false },
      streaming: false,
      turn: 1,
      step: index + 1,
      turnCompleted: false,
    }))
    const view = render(
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={source} streaming transcriptView="verbose" />
      </ConversationLayoutProvider>,
    )
    fireEvent.click(view.container.querySelector<HTMLButtonElement>('.dsh-focused-turn__summary')!)
    expect(screen.getByText('Running step 199')).toBeTruthy()
    expect(screen.queryByText('Running step 0')).toBeNull()
    const process = view.container.querySelector<HTMLElement>('.dsh-focused-turn__process')!
    const content = process.querySelector<HTMLElement>('.dsh-focused-turn__process-content')!
    expect(within(process).queryByRole('button', { name: 'Load earlier' })).toBeNull()
    Object.defineProperties(process, {
      clientHeight: { value: 200 },
      scrollHeight: { get: () => content.children.length * 20 },
    })
    const first = content.firstElementChild!
    vi.spyOn(first, 'getBoundingClientRect').mockImplementation(
      () => new DOMRect(0, Array.from(content.children).indexOf(first) * 20 - process.scrollTop, 100, 20),
    )
    const scrollTo = (top: number): void => {
      fireEvent.wheel(process, { deltaY: top - process.scrollTop })
      process.scrollTop = top
      fireEvent.scroll(process)
    }
    scrollTo(1000)
    scrollTo(120)
    expect(screen.queryByText('Running step 80')).toBeNull()
    scrollTo(30)
    expect(process.scrollTop).toBe(1230)
    expect(first.getBoundingClientRect().top).toBe(-30)
    expect(screen.getByText('Running step 80')).toBeTruthy()
    expect(screen.queryByText('Running step 79')).toBeNull()
    view.rerender(
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline
          sessionId="fixture"
          nodes={[
            ...source,
            {
              kind: 'assistant-message',
              id: 'new',
              markdown: '',
              reasoning: { markdown: 'New step', streaming: true },
              streaming: true,
              turn: 1,
              step: 201,
              turnCompleted: false,
            },
          ]}
          streaming
          transcriptView="verbose"
        />
      </ConversationLayoutProvider>,
    )
    expect(screen.getByText('Running step 80')).toBeTruthy()
    expect(first.getBoundingClientRect().top).toBe(-30)
    scrollTo(0)
    expect(screen.getByText('Running step 20')).toBeTruthy()
  })
  it('retains the reader close choice on updates and reopens the same process', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const live = nodes
      .slice(0, -1)
      .map((node) => (node.kind === 'assistant-message' ? { ...node, turnCompleted: false } : node))
    const view = render(session('standard', live))
    const summary = screen.getByRole<HTMLButtonElement>('button', { name: /Thinking/u })
    expect(summary.disabled).toBe(false)
    // A live run already starts folded, so opening is the reader's choice.
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    expect(
      screen.getByText('I am examining the implementation').closest('.dsh-focused-turn__process'),
    ).toBeNull()

    const updated = live.map((node) =>
      node.kind === 'assistant-message' ? { ...node, markdown: 'New progress from the same Turn' } : node,
    )
    view.rerender(session('standard', updated))
    expect(
      screen.getByText('New progress from the same Turn').closest('.dsh-focused-turn__process'),
    ).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Thinking/u }))
    expect(screen.getByText('New progress from the same Turn')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: /Thinking/u }))
    view.rerender(session('standard', [...updated, nodes.at(-1)!]))
    expect(screen.getByRole('button', { name: 'Work completed' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('New progress from the same Turn')).toBeNull()
    expect(screen.getByText('The complete result')).toBeDefined()
  })

  it('allows closing inspector-revealed work and reopens it for a new request to the same source', () => {
    const view = render(session('standard', nodes, 'tool'))
    const group = screen.getByRole('button', { name: /Called 1 tools/u })
    expect(group.getAttribute('aria-expanded')).toBe('true')
    const tool = screen.getByRole('button', { name: /Collapse Read source details/u })
    fireEvent.click(tool)
    expect(tool.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(group)
    expect(group.getAttribute('aria-expanded')).toBe('false')
    view.rerender(session('standard', nodes, 'tool', 'reveal-again'))
    expect(group.getAttribute('aria-expanded')).toBe('true')
    expect(
      screen.getByRole('button', { name: /Collapse Read source details/u }).getAttribute('aria-expanded'),
    ).toBe('true')
  })

  it('reports a failed command in the folded summary instead of hiding the failure', () => {
    const source = nodes.map((node) =>
      node.kind === 'tool'
        ? {
            ...node,
            tool: {
              ...node.tool,
              presentation: {
                phase: 'result' as const,
                card: 'terminal' as const,
                exitCode: 1,
                output: 'The check failed',
              },
            },
          }
        : node,
    )
    render(session('standard', source))
    expect(screen.getByText('The complete result')).toBeDefined()
    // A failed step still folds, so reach the failure through the header.
    const finished = screen.getByRole('button', { name: 'Work completed' })
    expect(screen.queryByText('I am examining the implementation')).toBeNull()
    fireEvent.click(finished)
    const summary = screen.getByRole('button', { name: /Called 1 tools · 1 failed/u })
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Failed')).toBeDefined()
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
  })
  it('opens produced files while the original tool process is collapsed', () => {
    const open = vi.fn()
    const source = nodes.map((node) =>
      node.kind === 'tool'
        ? { ...node, tool: { ...node.tool, category: 'edit', locations: [{ path: 'src/result.ts' }] } }
        : node,
    )
    render(
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={source} streaming={false} onOpenLink={open} />
      </ConversationLayoutProvider>,
    )
    // Produced files stay reachable while the process itself is folded.
    expect(screen.getByRole('button', { name: 'Work completed' })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Open src/result.ts' }))
    expect(open).toHaveBeenCalledWith('src/result.ts')
    // The chip already opens the file, so the row must not offer a second
    // folder action that only repeats it.
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull()
  })
  it('keeps the report readable inside an expanded finished Turn', () => {
    const source = nodes.map((node): TimelineNode =>
      node.kind === 'assistant-message' && node.id === 'commentary'
        ? {
            ...node,
            markdown: '## Review findings\n\n```text\nReport details\n```',
            reasoning: { markdown: 'Preparing the report', streaming: false },
            turnCompleted: false,
          }
        : node,
    )
    render(session('standard', source))
    const finished = screen.getByRole('button', { name: 'Work completed' })
    expect(screen.queryByRole('heading', { name: 'Review findings' })).toBeNull()
    expect(screen.getByText('The complete result')).toBeDefined()
    fireEvent.click(finished)
    const reasoning = screen.getByRole('button', { name: 'Analysis complete' })
    const tools = screen.getByRole('button', { name: /Called 1 tools/ })
    expect(reasoning.getAttribute('aria-expanded')).toBe('false')
    expect(tools.getAttribute('aria-expanded')).toBe('false')
    // The report is the Turn's middle reply, so it sits outside both summaries.
    const report = screen.getByRole('heading', { name: 'Review findings' })
    const followUp = screen.getByText('The complete result')
    expect(reasoning.compareDocumentPosition(report) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(report.compareDocumentPosition(tools) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(tools.compareDocumentPosition(followUp) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.queryByText('Preparing the report')).toBeNull()
    expect(screen.queryByRole('button', { name: /Tool calls: 1/ })).toBeNull()
    fireEvent.click(reasoning)
    expect(reasoning.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Preparing the report').closest('.dsh-focused-turn__process')).not.toBeNull()
    fireEvent.click(tools)
    expect(tools.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: /Tool calls: 1/ })).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Review findings' })).toBe(report)
    expect(screen.getByText('The complete result')).toBe(followUp)
  })

  it('keeps reasoning received after a visible reply below it during streaming', () => {
    const reply: TimelineNode = {
      kind: 'assistant-message',
      id: 'progress-reply',
      turn: 1,
      step: 1,
      markdown: 'Progress already shown',
      streaming: false,
      reasoning: { markdown: 'Earlier reasoning', streaming: false },
    }
    const content = (source: readonly TimelineNode[]): ReactElement => (
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={source} streaming transcriptView="standard" />
      </ConversationLayoutProvider>
    )
    const view = render(content([reply]))
    const body = screen.getByText('Progress already shown').closest('.dsh-focused-turn__answer')!
    view.rerender(
      content([
        reply,
        {
          kind: 'assistant-message',
          id: 'next-thinking',
          turn: 1,
          step: 2,
          markdown: '',
          streaming: false,
          reasoning: { markdown: 'Reasoning after the reply', streaming: true },
        },
        nodes[2]!,
      ]),
    )
    expect(screen.getByText('Progress already shown').closest('.dsh-focused-turn__answer')).toBe(body)
    const laterReasoning = screen.getByText('Reasoning after the reply')
    expect(body.compareDocumentPosition(laterReasoning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(laterReasoning.closest('.dsh-focused-turn__group')).toBe(body.nextElementSibling)
    fireEvent.click(screen.getByRole('button', { name: 'Analysis complete' }))
    expect(screen.getByText('Earlier reasoning').closest('.dsh-focused-turn__group')).toBe(
      body.previousElementSibling,
    )
  })

  it('keeps inherited replies visible through successive forks with incomplete turn metadata', () => {
    const inherited = nodes.map((node) =>
      node.kind === 'assistant-message' ? { ...node, turnCompleted: false } : node,
    )
    const notice: TimelineNode = {
      kind: 'notice',
      id: 'branch-notice',
      level: 'info',
      text: 'Branch connected',
    }
    const branchHistory: readonly TimelineNode[] = [
      ...inherited,
      { kind: 'assistant-message', id: 'empty-step', turn: 1, step: 3, markdown: '', streaming: false },
      { kind: 'turn-terminal', id: 'branch-terminal', turn: 1, sequence: 43, reason: 'unknown' },
      notice,
    ]
    const view = render(session('standard', branchHistory))
    const reply = screen.getByText('The complete result')
    expect(reply.closest('.dsh-focused-turn__answer')).not.toBeNull()
    expect(screen.getByText('I am examining the implementation')).toBeDefined()

    view.rerender(
      session('standard', [
        ...branchHistory,
        { kind: 'user-message', id: 'branch-prompt', markdown: 'Continue in the branch' },
        {
          kind: 'assistant-message',
          id: 'branch-reply',
          turn: 2,
          step: 1,
          markdown: 'A reply in the branch',
          streaming: false,
          turnCompleted: false,
        },
        { ...notice, id: 'second-branch-notice' },
      ]),
    )
    expect(screen.getByText('The complete result').closest('.dsh-focused-turn__answer')).not.toBeNull()
    expect(screen.getByText('A reply in the branch').closest('.dsh-focused-turn__answer')).not.toBeNull()
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
  })

  it.each(['detailed', 'compact'] as const)(
    'settles the live reply inside the existing %s tail footer',
    async (usageMode) => {
      const sentAt = new Date(2026, 11, 3, 23, 33, 12)
      const completedAt = new Date(2026, 11, 3, 23, 34, 45)
      const prompt: TimelineNode = {
        kind: 'user-message',
        id: 'user',
        markdown: 'Investigate the project',
        messageTime: sentAt.getTime(),
      }
      const answer = (streaming: boolean): TimelineNode => ({
        kind: 'assistant-message',
        id: 'answer',
        markdown: 'The complete result',
        streaming,
        turn: 1,
        step: 1,
        turnCompleted: !streaming,
        ...(streaming
          ? {}
          : {
              messageTime: completedAt.getTime(),
              turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
            }),
      })
      const viewFor = (streaming: boolean): ReactElement => (
        <ConversationLayoutProvider initialLayout="focused">
          <Timeline
            sessionId="fixture"
            nodes={[prompt, answer(streaming)]}
            turnDurations={streaming ? undefined : { 1: 3_000 }}
            streaming={streaming}
            performanceUsage={usageMode}
          />
        </ConversationLayoutProvider>
      )
      const view = render(viewFor(true))
      const footer = view.container.querySelector<HTMLElement>('.dsh-timeline__tail-footer')!
      expect(within(footer).getByRole('status')).toBeDefined()
      const fullTime = new Intl.DateTimeFormat(undefined, {
        dateStyle: 'long',
        timeStyle: 'medium',
        hourCycle: 'h23',
      })
      expect(screen.getByText('23:33').getAttribute('datetime')).toBe(sentAt.toISOString())
      fireEvent.mouseEnter(screen.getByText('23:33'))
      expect(screen.getByRole('tooltip').textContent).toBe(fullTime.format(sentAt))
      fireEvent.mouseLeave(screen.getByText('23:33'))
      expect(screen.queryByRole('tooltip')).toBeNull()
      expect(within(footer).queryByText('23:34')).toBeNull()

      view.rerender(viewFor(false))
      expect(view.container.querySelector('.dsh-timeline__tail-footer')).toBe(footer)
      expect(view.container.querySelector('.dsh-focused-turn__footer[data-open="true"]')).toBeNull()
      expect(within(footer).queryByRole('status')).toBeNull()
      const usageTrigger = within(footer).queryByRole('button', { name: 'Turn usage: Usage 15 tok' })
      expect(usageTrigger !== null).toBe(usageMode === 'detailed')
      const copy = within(footer).getByRole('button', { name: 'Copy' })
      if (usageTrigger !== null) {
        expect(usageTrigger.closest('.dsh-message-actions')).toBe(copy.closest('.dsh-message-actions'))
        expect(copy.compareDocumentPosition(usageTrigger) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
          Node.DOCUMENT_POSITION_FOLLOWING,
        )
        expect(
          usageTrigger.compareDocumentPosition(within(footer).getByText('23:34')) &
            Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
      }
      const duration = screen.getByText('Took 3s')
      expect(duration.classList.contains('dsh-timeline__turn-duration')).toBe(true)
      expect(duration.compareDocumentPosition(screen.getByText('The complete result'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
      expect(within(footer).queryByText('Took 3s')).toBeNull()
      expect(within(footer).getByRole('button', { name: 'Copy' })).toBeDefined()
      expect(within(footer).getByText('23:34').getAttribute('datetime')).toBe(completedAt.toISOString())
      fireEvent.mouseEnter(within(footer).getByText('23:34'))
      expect(screen.getByRole('tooltip').textContent).toBe(fullTime.format(completedAt))
      fireEvent.mouseLeave(within(footer).getByText('23:34'))
      expect(screen.queryByRole('tooltip')).toBeNull()
      expect(screen.getByText('The complete result').closest('[data-tail-message]')).not.toBeNull()

      const actions = footer.querySelector<HTMLElement>('.dsh-timeline__tail-actions')!
      let finishTransition!: () => void
      const transition = new Promise<void>((resolve) => {
        finishTransition = resolve
      })
      Object.defineProperty(actions, 'getAnimations', {
        value: () => [{ finished: transition }],
      })
      view.rerender(viewFor(true))
      expect(actions.dataset.moving).toBe('true')
      expect(actions.hasAttribute('inert')).toBe(true)
      expect(actions.querySelector('button')).not.toBeNull()
      expect(within(actions).queryByRole('button', { name: 'Copy' })).toBeNull()
      await act(async () => {
        finishTransition()
        await transition
      })
      expect(actions.dataset.moving).toBe('false')
      expect(actions.querySelector('button')).toBeNull()

      view.unmount()
      const history = render(viewFor(false))
      expect(history.container.querySelector('.dsh-timeline__tail-footer')).toBeNull()
      expect(screen.getByText('23:34').closest('[data-tail-message]')).not.toBeNull()
      expect(screen.getByText('23:33').closest('[data-tail-message]')).toBeNull()

      history.rerender(
        <ConversationLayoutProvider initialLayout="focused">
          <Timeline
            sessionId="fixture"
            nodes={[prompt, answer(false), { ...prompt, id: 'next', markdown: 'Continue' }]}
            streaming={false}
          />
        </ConversationLayoutProvider>,
      )
      const lastRow = screen.getByText('Continue').closest<HTMLElement>('[data-tail-message]')!
      expect(within(lastRow).getByRole('button', { name: 'Copy' })).toBeDefined()
      expect(within(lastRow).getByText('23:33')).toBeDefined()
      expect(screen.getByText('23:34').closest('[data-tail-message]')).toBeNull()
    },
  )

  it('keeps usage in the action row below produced files', () => {
    const source = nodes.map((node) =>
      node.kind === 'tool'
        ? { ...node, tool: { ...node.tool, category: 'edit', locations: [{ path: 'src/result.ts' }] } }
        : node.kind === 'assistant-message' && node.id === 'answer'
          ? { ...node, turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
          : node,
    )
    const view = render(session('standard', source))
    const turn = view.container.querySelector('.dsh-focused-turn')!
    const footer = turn.lastElementChild as HTMLElement
    const produced = turn.querySelector('.dsh-timeline__produced-files')!
    expect(footer.classList.contains('dsh-focused-turn__footer')).toBe(true)
    // The footer closes the Turn: produced files first, controls after them.
    expect(produced.compareDocumentPosition(footer) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    const usage = within(footer).getByRole('button', { name: 'Turn usage: Usage 15 tok' })
    const copy = within(footer).getByRole('button', { name: 'Copy' })
    expect(usage.closest('.dsh-message-actions')).toBe(copy.closest('.dsh-message-actions'))
    expect(copy.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
  })

  it('uses the turn end as the fork point for a focused reply', () => {
    const branch = vi.fn()
    const source = nodes.map((node) =>
      node.id === 'answer' && node.kind === 'assistant-message' ? { ...node, turnEndSequence: 44 } : node,
    )
    render(
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={source} streaming={false} onBranch={branch} />
      </ConversationLayoutProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Branch into a new conversation' }))
    expect(branch).toHaveBeenCalledWith(44)
  })

  it('folds the live tail, interrupted history and verbose history behind one summary', () => {
    localStorage.setItem('dsh-webview-reasoning', 'folded')
    const active = render(
      session(
        'standard',
        nodes.map((node) => (node.kind === 'assistant-message' ? { ...node, turnCompleted: false } : node)),
      ),
    )
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
    const liveSummary = screen.getByRole('button', { name: /Called 1 tools/ })
    expect(liveSummary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(liveSummary)
    expect(liveSummary.getAttribute('aria-expanded')).toBe('true')
    active.unmount()

    const interrupted = render(
      session(
        'standard',
        nodes.map((node) =>
          node.kind === 'assistant-message' ? { ...node, interrupted: true as const } : node,
        ),
      ),
    )
    // Settled history starts folded, whatever ended it.
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
    const folded = screen.getByRole('button', { name: /Work details|Called 1 tools/ })
    expect(folded.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(folded)
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
    interrupted.unmount()

    const verbose = render(session('verbose'))
    const verboseSummary = screen.getByRole('button', { name: 'Work completed' })
    expect(verboseSummary.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(verboseSummary)
    // Verbose history reopens as the same bounded log, behind the finished header.
    const body = verbose.container.querySelector('.dsh-focused-turn__finish-body')
    expect(body?.textContent).toContain('I am examining the implementation')
  })

  it('reveals an original source node behind a completed process for the inspector', async () => {
    const view = render(session('standard', nodes, 'commentary'))
    expect(screen.getByText('I am examining the implementation')).toBeDefined()
    await waitFor(() => expect(view.container.querySelector('.dsh-timeline__row:focus')).not.toBeNull())
  })

  it('uses the original final sequence for branching', () => {
    const onBranch = vi.fn()
    render(
      <ConversationLayoutProvider initialLayout="focused">
        <Timeline sessionId="fixture" nodes={nodes} streaming={false} onBranch={onBranch} />
      </ConversationLayoutProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: /branch/i }))
    expect(onBranch).toHaveBeenCalledWith(42)
  })

  it('separates final reasoning from the visible answer and reveals an original tool from the inspector', async () => {
    const source = nodes.map((node) =>
      node.kind === 'assistant-message' && node.id === 'answer'
        ? { ...node, reasoning: { markdown: 'Private reasoning', streaming: false } }
        : node,
    )
    const view = render(session('standard', source))
    expect(screen.getByText('The complete result')).toBeDefined()
    expect(screen.queryByText('Private reasoning')).toBeNull()
    view.rerender(session('standard', source, 'tool'))
    await waitFor(() => expect(view.container.querySelector('[data-tool-call-id="tool"]')).not.toBeNull())
    expect(screen.getAllByText('src/example.ts')).toHaveLength(2)
  })

  it('shows tool failure even when details are closed and distinguishes preparation from execution', () => {
    const tool = {
      kind: 'tool' as const,
      id: 'failed',
      tool: {
        id: 'failed',
        name: 'dynamic',
        title: 'Dynamic tool',
        category: 'other',
        status: 'failed' as const,
        metadata: {},
        error: 'The operation failed',
      },
    }
    const view = render(
      <I18nProvider>
        <FocusedToolActivity
          tools={[tool]}
          expanded={new Set()}
          onExpandedChange={() => undefined}
          translate={(key) => (key === 'toolcard.status.failed' ? 'Failed' : key)}
          transcriptView="standard"
        />
      </I18nProvider>,
    )
    const summary = screen.getByRole('button', { name: /timeline\.focused\.tools/ })
    expect(within(summary).getByText('Failed')).toBeDefined()
    expect(screen.queryByText('The operation failed')).toBeNull()
    view.unmount()
    render(
      session('standard', [
        {
          ...tool,
          tool: {
            id: 'preparing',
            name: 'dynamic',
            title: 'Preparing tool',
            category: 'other',
            metadata: {},
            status: 'queued',
            preparation: { attemptId: 'attempt', updateIndex: 1 },
          },
        },
      ]),
    )
    expect(screen.getByRole('button', { name: 'Preparing tool arguments…' })).toBeDefined()
    expect(screen.queryByText('Tool calls: 1')).toBeNull()
  })

  it('keeps localized sandbox guidance in expanded tool details', () => {
    const tool = {
      kind: 'tool' as const,
      id: 'sandbox',
      tool: {
        id: 'sandbox',
        name: 'pwsh',
        title: 'Pwsh',
        category: 'execution',
        status: 'failed' as const,
        failureKind: 'windows-sandbox-access-denied' as const,
        metadata: {},
      },
    }
    const translate = (key: string): string =>
      key === 'tool.sandbox.windowsAccessDenied' ? 'Sandbox permission guidance' : key
    const view = render(
      <ConversationLayoutProvider>
        <FocusedToolActivity
          tools={[tool]}
          expanded={new Set(['focused-tools:sandbox', 'sandbox'])}
          onExpandedChange={() => undefined}
          translate={translate}
          transcriptView="standard"
        />
      </ConversationLayoutProvider>,
    )
    expect(within(screen.getByRole('alert')).getByText('Sandbox permission guidance')).toBeDefined()
    expect(view.container.textContent).not.toContain('SetNamedSecurityInfoW')
  })

  it('limits mounted details to one tool page and makes every call reachable', () => {
    const tools = Array.from({ length: 55 }, (_, index) => ({
      kind: 'tool' as const,
      id: `tool-${index}`,
      tool: {
        id: `tool-${index}`,
        name: `tool-${index}`,
        title: `Tool ${index}`,
        category: 'other',
        status: 'completed' as const,
        metadata: {},
      },
    }))
    const view = render(
      <FocusedToolActivity
        tools={tools}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={(key) => key}
        transcriptView="standard"
      />,
    )
    expect(view.container.querySelectorAll('[data-tool-call-id]').length).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: /timeline.focused.tools/ }))
    expect(view.container.querySelectorAll('[data-tool-call-id]').length).toBe(20)
    fireEvent.click(screen.getByRole('button', { name: 'timeline.focused.next' }))
    expect(view.container.querySelector('[data-tool-call-id="tool-20"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'timeline.focused.next' }))
    expect(view.container.querySelectorAll('[data-tool-call-id]').length).toBe(15)
    expect(view.container.querySelector('[data-tool-call-id="tool-54"]')).not.toBeNull()
  })
})
