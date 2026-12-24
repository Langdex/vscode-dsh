// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  reduceTimeline,
  reduceTimelineBatch,
  type TimelineNode,
  type TimelineState,
} from '@dsh-vscode/timeline'
import { transcriptNodeSchema, type TranscriptIndexPage } from '@dsh-vscode/webview-protocol'
import { ReasoningProvider } from '../../app/ReasoningProvider.js'
import { I18nProvider, setActiveLocale } from '../../i18n.js'
import { ConversationEventToggle } from '../shell/ConversationEventToggle.js'
import { TrajectoryView } from '../trajectory/TrajectoryView.js'
import { Timeline } from './Timeline.js'

function expandTools(): void {
  for (const selector of [
    '.dsh-focused-turn__finish-summary',
    '.dsh-focused-turn__summary:not(.dsh-focused-turn__finish-summary)',
    '.dsh-focused-tools__summary',
  ]) {
    for (const button of document.querySelectorAll<HTMLButtonElement>(selector))
      if (button.getAttribute('aria-expanded') === 'false' && !button.disabled) fireEvent.click(button)
  }
}
describe('Timeline', () => {
  it('shows the inherited history boundary without displaying raw notice text', () => {
    const state = reduceTimeline(
      { sessionId: 'child', nodes: [], lastSequence: -1 },
      {
        sequence: 0,
        event: {
          type: 'notice',
          sessionId: 'child',
          level: 'info',
          inheritedBoundary: true,
          text: 'source marker',
        },
      },
    )
    expect(transcriptNodeSchema.safeParse(state.nodes[0]).success).toBe(true)
    render(<Timeline sessionId="child" nodes={state.nodes} streaming={false} />)
    expect(screen.getByRole('separator', { name: 'Inherited history ends here' })).toBeDefined()
    expect(screen.queryByText('source marker')).toBeNull()
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('keeps a long goal objective fully readable beside its status in the timeline', () => {
    const title =
      '为会话中的目标事件与顶部目标浮层完整显示长标题：自动换行、提高浮层最大高度并保持单一滚动区域，同时保留状态、操作与键盘访问。'
    const { container } = render(
      <Timeline
        sessionId="goal-session"
        nodes={[
          {
            kind: 'goal',
            id: 'goal:goal-session',
            goals: [{ id: 'g1', title, status: 'in-progress' }],
          },
        ]}
        streaming={false}
      />,
    )
    const titleNode = container.querySelector<HTMLElement>('.dsh-timeline__goal-title')
    expect(titleNode?.textContent).toBe(title)
    expect(titleNode?.closest('li')?.classList.contains('dsh-timeline__goal-row')).toBe(true)
    expect(titleNode?.nextElementSibling?.classList.contains('dsh-status-pill')).toBe(true)
  })

  it('shows the child task before its reply, live and after reopening', () => {
    const initial: TimelineState = { sessionId: 'child', nodes: [], lastSequence: -1 }
    const events = [
      {
        type: 'message.user',
        sessionId: 'child',
        messageId: 'task',
        source: 'agent-message',
        sourceForm: 'relay',
        time: 1_000,
        markdown: 'Agent lead sent a message:\n\nInspect **the project**.',
      },
      { type: 'turn.started', sessionId: 'child', turn: 1, time: 1_001 },
      {
        type: 'message.completed',
        sessionId: 'child',
        messageId: 'reply',
        markdown: 'Task finished.',
        turn: 1,
        step: 1,
      },
      { type: 'turn.ended', sessionId: 'child', turn: 1, reason: 'completed', time: 3_001 },
      {
        type: 'message.user',
        sessionId: 'child',
        messageId: 'follow-up',
        source: 'user',
        markdown: 'Show the result.',
      },
    ] as const
    const sequenced = events.map((event, sequence) => ({ event, sequence }))
    const view = (state: TimelineState): ReactElement => (
      <ReasoningProvider>
        <Timeline
          sessionId="child"
          nodes={state.nodes}
          streaming={false}
          turnDurations={state.turnDurations}
        />
      </ReasoningProvider>
    )
    const assertTask = (): void => {
      const toggle = screen.getByRole('button', { name: /Task message received/u, expanded: true })
      const panel = screen.getByRole('region', { name: 'Task message received' })
      expect(within(panel).getByText('the project').tagName).toBe('STRONG')
      expect(toggle.querySelector('time')?.dateTime).toBe(new Date(1_000).toISOString())
      expect(
        toggle.compareDocumentPosition(screen.getByText('Task finished.')) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        within(screen.getByRole('article', { name: 'Your message' })).getByText('Show the result.'),
      ).toBeDefined()
      fireEvent.click(toggle)
      const disclosure = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
      expect(toggle.getAttribute('aria-expanded')).toBe('false')
      expect(disclosure?.getAttribute('data-open')).toBe('false')
      expect(disclosure?.hasAttribute('inert')).toBe(true)
      fireEvent.click(toggle)
      expect(disclosure?.getAttribute('data-open')).toBe('true')
      expect(disclosure?.hasAttribute('inert')).toBe(false)
    }
    let state = initial
    const live = render(view(state))
    for (const event of sequenced) {
      state = reduceTimeline(state, event)
      live.rerender(view(state))
    }
    assertTask()
    live.unmount()
    const replay = reduceTimelineBatch(initial, sequenced)
    expect(transcriptNodeSchema.safeParse(replay.nodes[0]).success).toBe(true)
    render(view(replay))
    assertTask()
  })

  it('keeps the newlines a user typed in the sent message', () => {
    render(
      <ReasoningProvider>
        <Timeline
          sessionId="typed"
          nodes={[
            {
              kind: 'user-message',
              id: 'typed',
              markdown: '1、第一行\n2、第二行\n3、第三行',
            },
          ]}
          streaming={false}
        />
      </ReasoningProvider>,
    )

    const card = screen.getByRole('article', { name: 'Your message' })
    expect(card.querySelectorAll('br')).toHaveLength(2)
    expect(card.textContent).toContain('2、第二行')
  })

  it('shows a collapsed child result before the next reply, live and after reopening', () => {
    const initial: TimelineState = { sessionId: 'parent', nodes: [], lastSequence: -1 }
    const events = [
      {
        type: 'message.user',
        sessionId: 'parent',
        messageId: 'settlement',
        source: 'subagent-settled',
        sourceForm: 'notice',
        subagentSettlementReason: 'completed',
        time: 1_000,
        markdown: 'Child returned **the result**.',
      },
      { type: 'turn.started', sessionId: 'parent', turn: 1, time: 1_001 },
      {
        type: 'message.completed',
        sessionId: 'parent',
        messageId: 'reply',
        markdown: 'I received the result.',
        turn: 1,
        step: 1,
      },
      { type: 'turn.ended', sessionId: 'parent', turn: 1, reason: 'completed', time: 3_001 },
      {
        type: 'message.user',
        sessionId: 'parent',
        messageId: 'older-format',
        source: 'subagent-settled',
        markdown: 'An older notice without a reason.',
      },
    ] as const
    const sequenced = events.map((event, sequence) => ({ event, sequence }))
    const view = (state: TimelineState): ReactElement => {
      for (const node of state.nodes) expect(transcriptNodeSchema.safeParse(node).success).toBe(true)
      return (
        <ReasoningProvider>
          <Timeline
            sessionId="parent"
            nodes={state.nodes}
            streaming={false}
            turnDurations={state.turnDurations}
          />
        </ReasoningProvider>
      )
    }
    const assertNotice = (): void => {
      const toggle = screen.getByRole('button', {
        name: /Subagent completed the task/u,
        expanded: false,
      })
      expect(toggle.querySelector('time')?.dateTime).toBe(new Date(1_000).toISOString())
      expect(
        toggle.compareDocumentPosition(screen.getByText('Took 2s')) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(screen.getByText('I received the result.')).toBeDefined()
      expect(screen.getByRole('button', { name: 'Subagent task ended' })).toBeDefined()
      const disclosure = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
      expect(disclosure?.hasAttribute('inert')).toBe(true)
      fireEvent.click(toggle)
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      const panel = screen.getByRole('region', { name: 'Subagent completed the task' })
      expect(within(panel).getByText('the result').tagName).toBe('STRONG')
      fireEvent.click(toggle)
      expect(disclosure?.hasAttribute('inert')).toBe(true)
    }

    let state = initial
    const live = render(view(state))
    for (const event of sequenced) {
      state = reduceTimeline(state, event)
      live.rerender(view(state))
    }
    assertNotice()
    live.unmount()
    render(view(reduceTimelineBatch(initial, sequenced)))
    assertNotice()
  })

  it('shows durable context injections live and after replay', () => {
    const initial: TimelineState = { sessionId: 's1', nodes: [], lastSequence: -1 }
    const entries = [
      { type: 'turn.started', sessionId: 's1', turn: 1, time: 1_000 },
      { type: 'message.user', sessionId: 's1', messageId: 'prompt', markdown: 'Question' },
      {
        type: 'message.user',
        sessionId: 's1',
        messageId: 'instructions',
        source: 'agent-instructions',
        markdown: '# Workspace instructions\n\n- Read `README.md` first.\n- Follow **project conventions**.',
        contextInjectionLabels: ['AGENTS.md'],
      },
      {
        type: 'message.user',
        sessionId: 's1',
        messageId: 'runtime',
        source: 'runtime-context',
        markdown: '',
        contextInjectionLabels: ['runtime-context'],
      },
      {
        type: 'message.user',
        sessionId: 's1',
        messageId: 'hidden',
        source: 'session-reference',
        markdown: 'Existing hidden reference',
      },
      {
        type: 'message.completed',
        sessionId: 's1',
        messageId: 'answer',
        markdown: 'Assistant reply',
        turn: 1,
        step: 1,
      },
      { type: 'turn.ended', sessionId: 's1', turn: 1, reason: 'aborted', time: 3_000 },
    ] as const
    const events = entries.map((event, sequence) => ({ event, sequence }))
    const view = (state: TimelineState): ReactElement => (
      <ReasoningProvider>
        <Timeline sessionId="s1" nodes={state.nodes} streaming={false} turnDurations={state.turnDurations} />
      </ReasoningProvider>
    )
    let state = initial
    const live = render(view(state))
    for (const event of events) {
      state = reduceTimeline(state, event)
      live.rerender(view(state))
    }
    const assertContext = (): void => {
      const disclosure = screen.getByRole('button', { name: 'Context injected', expanded: false })
      expect(screen.queryByText('Existing hidden reference')).toBeNull()
      const stopped = screen.getByText('Stopped')
      expect(stopped.compareDocumentPosition(disclosure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      fireEvent.click(disclosure)
      expect(disclosure.getAttribute('aria-expanded')).toBe('true')
      const instructions = screen.getByRole('button', {
        name: 'Context injection · AGENTS.md',
        expanded: false,
      })
      const runtime = screen.getByRole('button', {
        name: 'Context injection · runtime-context',
        expanded: false,
      })
      const panel = document.getElementById(instructions.getAttribute('aria-controls') ?? '')
      expect(panel?.getAttribute('data-open')).toBe('false')
      fireEvent.click(instructions)
      expect(instructions.getAttribute('aria-expanded')).toBe('true')
      expect(panel?.getAttribute('data-open')).toBe('true')
      expect(runtime.getAttribute('aria-expanded')).toBe('false')
      const preview = within(screen.getByRole('region', { name: 'Context injection · AGENTS.md' }))
      expect(preview.getByRole('heading', { name: 'Workspace instructions' })).toBeDefined()
      expect(preview.getAllByRole('listitem')).toHaveLength(2)
      expect(preview.getByText('README.md').tagName).toBe('CODE')
      expect(preview.getByText('project conventions').tagName).toBe('STRONG')
      fireEvent.click(instructions)
      expect(instructions.getAttribute('aria-expanded')).toBe('false')
      expect(panel?.getAttribute('data-open')).toBe('false')
      expect(screen.queryByRole('region', { name: 'Context injection · AGENTS.md' })).toBeNull()
      fireEvent.click(runtime)
      expect(runtime.getAttribute('aria-expanded')).toBe('true')
      expect(screen.getByText('No text was recorded for this entry.')).toBeDefined()
      const reply = screen.getByText('Assistant reply')
      expect(disclosure.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
    assertContext()
    live.unmount()
    const replay = reduceTimelineBatch(initial, events)
    for (const node of replay.nodes) expect(transcriptNodeSchema.safeParse(node).success).toBe(true)
    render(view(replay))
    assertContext()
  })

  it('shows earlier markers and their previews before fetching the associated transcript rows', async () => {
    const recent: TimelineNode = { kind: 'user-message', id: 'recent', markdown: 'Recent question' }
    const read = vi.fn((_sessionId: string, before: number): Promise<TranscriptIndexPage> =>
      before === 9
        ? Promise.resolve({
            items: [{ id: 'middle', sequence: 6, prompt: 'Middle question', reply: '' }],
            nextBeforeSequence: 5,
          })
        : Promise.resolve({
            items: [{ id: 'old', sequence: 2, prompt: 'Earlier question', reply: 'Earlier response' }],
          }),
    )
    const load = vi.fn(
      (_sessionId: string, _nodeId: string, _sequence: number, _signal: AbortSignal): Promise<boolean> =>
        Promise.resolve(false),
    )
    const older = vi.fn()
    const props = {
      sessionId: 'indexed',
      nodes: [recent],
      streaming: false,
      hasMoreHistory: true,
      historyBeforeSequence: 9,
      pagedHistory: true,
      onLoadOlderHistory: older,
      readTranscriptIndex: read,
      loadTranscriptThrough: load,
    }
    const { container, rerender } = render(<Timeline {...props} navigationId="navigation" />)
    const nav = within(screen.getByRole('navigation', { name: 'Timeline navigation' }))
    const marker = await nav.findByRole('button', { name: 'Earlier question' })
    expect(nav.getAllByRole('button').map((button) => button.getAttribute('aria-label'))).toEqual([
      'Earlier question',
      'Middle question',
      'Recent question',
    ])
    expect(read.mock.calls.map(([, cursor]) => cursor)).toEqual([9, 5])
    expect(container.querySelector('[data-node-id="old"]')).toBeNull()
    expect(older).not.toHaveBeenCalled()
    expect(load).not.toHaveBeenCalled()
    const railScroller = container.querySelector('.dsh-conversation-navigation__scroll')
    if (railScroller === null) throw new Error('Missing marker scroll container')
    vi.spyOn(railScroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 34, 100))
    vi.spyOn(marker, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 34, 12))
    fireEvent.pointerOver(marker)
    expect(nav.getByText('Earlier response')).toBeDefined()
    fireEvent.click(marker)
    expect(load).toHaveBeenCalledExactlyOnceWith('indexed', 'old', 2, expect.any(AbortSignal))
    await nav.findByText('Could not load the selected message. Select its marker to retry.')
    rerender(<Timeline {...props} />)
    expect(screen.queryByRole('navigation', { name: 'Timeline navigation' })).toBeNull()
    rerender(<Timeline {...props} navigationId="navigation" />)
    expect(await screen.findByRole('button', { name: 'Earlier question' })).toBeDefined()
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('quotes only text selected inside one eligible message', async () => {
    const onQuoteText = vi.fn(() => true)
    const { container } = render(
      <Timeline
        sessionId="quotes"
        nodes={[
          { kind: 'user-message', id: 'question', markdown: 'My question' },
          { kind: 'assistant-message', id: 'answer', markdown: 'A settled reply', streaming: false },
        ]}
        streaming={false}
        onQuoteText={onQuoteText}
      />,
    )
    const viewport = container.querySelector<HTMLDivElement>('.dsh-timeline')
    const question = screen.getByText('My question').firstChild
    const answer = screen.getByText('A settled reply').firstChild
    const selection = document.getSelection()
    if (viewport === null || question === null || answer === null || selection === null)
      throw new Error('Missing selection test fixture')
    vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 300))
    const select = (start: Node, end: Node): void => {
      const range = document.createRange()
      range.setStart(start, 0)
      range.setEnd(end, 9)
      Object.defineProperty(range, 'getClientRects', { value: () => [new DOMRect(40, 80, 150, 20)] })
      selection.removeAllRanges()
      selection.addRange(range)
      fireEvent(document, new Event('selectionchange'))
    }

    select(answer, answer)
    await screen.findByRole('button', { name: 'Quote text' })
    select(question, answer)
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Quote text' })).toBeNull())
    select(answer, answer)
    fireEvent.click(await screen.findByRole('button', { name: 'Quote text' }))
    expect(onQuoteText).toHaveBeenCalledExactlyOnceWith('A settled')
    expect(selection.isCollapsed).toBe(true)
  })

  it('announces a quote disclosure before changing its height', () => {
    render(
      <Timeline
        sessionId="quote-disclosure"
        nodes={[{ kind: 'user-message', id: 'quoted', markdown: '> Quoted excerpt\n\nMy reply' }]}
        streaming={false}
      />,
    )
    const button = screen.getByRole('button', { name: 'Quoted excerpt', expanded: false })
    const panel = document.getElementById(button.getAttribute('aria-controls') ?? '')
    if (panel === null) throw new Error('Missing quote disclosure panel')
    const beforeToggle: (string | undefined)[] = []
    button.addEventListener('dsh:scroll-disclosure', () => {
      beforeToggle.push(panel.dataset.open)
    })

    const focus = vi.spyOn(button, 'focus')
    expect(fireEvent.mouseDown(button, { button: 0, cancelable: true })).toBe(false)
    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
    expect(panel.dataset.open).toBe('false')
    fireEvent.click(button)
    expect(panel.dataset.open).toBe('true')
    expect(panel.querySelector('blockquote')?.textContent).toBe('Quoted excerpt')
    fireEvent.click(button)
    expect(panel.dataset.open).toBe('false')
    expect(beforeToggle).toEqual(['false', 'true'])
  })

  it.each([
    { rows: 24, initialHeight: 5707, offset: 4992, virtual: true },
    { rows: 1, initialHeight: 1021, offset: 322.4, virtual: false },
  ])(
    'follows late footer growth only while pinned (virtual=$virtual)',
    ({ rows, initialHeight, offset, virtual }) => {
      let resizeFooter: (() => void) | undefined
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(private readonly callback: ResizeObserverCallback) {}
          observe(target: Element): void {
            if (target.matches('.dsh-timeline__tail-footer'))
              resizeFooter = () => this.callback([resizeEntry(target, 420, 55)], this)
          }
          unobserve(): void {}
          disconnect(): void {}
        },
      )
      const history = Array.from({ length: rows }, (_, index) => ({
        kind: 'user-message' as const,
        id: `user-${index}`,
        markdown: 'hello',
      }))
      const reply = { kind: 'assistant-message', id: 'answer', markdown: 'ok', turn: 1 } as const
      const { container, rerender } = render(
        <Timeline
          sessionId="session"
          nodes={[...history, { ...reply, streaming: true }]}
          streaming
          activeTurn={1}
        />,
      )
      rerender(
        <Timeline
          sessionId="session"
          nodes={[...history, { ...reply, streaming: false, turnCompleted: true }]}
          streaming={false}
        />,
      )
      const viewport = container.querySelector<HTMLDivElement>('.dsh-timeline')!
      const shell = container.querySelector<HTMLElement>('.dsh-timeline-shell')!
      expect(Boolean(container.querySelector('.dsh-timeline__canvas--virtualized'))).toBe(virtual)
      let height = initialHeight
      const bottom = height - 696
      Object.defineProperty(viewport, 'scrollHeight', { configurable: true, get: () => height })
      Object.defineProperty(viewport, 'clientHeight', { configurable: true, value: 696 })
      viewport.scrollTop = offset
      shell.dataset.fadeBottom = 'true'
      act(() => resizeFooter!())
      expect(viewport.scrollTop).toBe(bottom)
      expect(shell.dataset.fadeBottom).toBe('false')

      fireEvent.wheel(viewport, { deltaY: -100 })
      viewport.scrollTop = bottom - 100
      fireEvent.scroll(viewport)
      height += 19
      act(() => resizeFooter!())
      expect(viewport.scrollTop).toBe(bottom - 100)
      expect(shell.dataset.fadeBottom).toBe('true')
    },
  )

  it('keeps the same tail slot when generation stops before usage arrives', () => {
    const reply = {
      kind: 'assistant-message',
      id: 'answer',
      markdown: 'First line',
      turn: 1,
      streaming: true,
    } as const
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={[reply]} streaming activeTurn={1} />,
    )
    const canvas = container.querySelector('.dsh-timeline > .dsh-timeline__content > .dsh-timeline__canvas')
    const shell = container.querySelector('.dsh-timeline-shell')
    const status = container.querySelector('.dsh-timeline__streaming-status')
    const footer = status?.closest<HTMLElement>('.dsh-timeline__tail-footer')
    expect(canvas?.nextElementSibling).toBe(footer)
    expect(footer?.getAttribute('data-running')).toBe('true')
    expect(shell?.getAttribute('data-tail-footer-pinned')).toBe('true')

    rerender(<Timeline sessionId="session-1" nodes={[reply]} streaming running={false} />)
    expect(canvas?.nextElementSibling).toBe(footer)
    expect(footer?.getAttribute('data-running')).toBe('false')
    expect(status?.parentElement?.hasAttribute('inert')).toBe(true)
    expect(screen.queryByRole('button', { name: /^Turn usage:/ })).toBeNull()

    const completed = {
      ...reply,
      streaming: false,
      turnCompleted: true,
      turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }
    rerender(<Timeline sessionId="session-1" nodes={[completed]} streaming={false} />)
    const usage = within(footer!).getByRole('button', { name: 'Turn usage: Usage 15 tok' })
    expect(usage.getAttribute('aria-expanded')).toBe('false')
    expect(usage.closest('.dsh-message-actions')).not.toBeNull()
    expect(within(footer!).getByRole('button', { name: 'Copy' })).toBeDefined()
    const copy = within(footer!).getByRole('button', { name: 'Copy' })
    expect(copy.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    fireEvent.click(usage)
    expect(usage.getAttribute('aria-expanded')).toBe('true')
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(dialog.textContent).toContain('15 tok')
    expect(footer?.contains(dialog)).toBe(false)

    const nextPrompt: TimelineNode = { kind: 'user-message', id: 'next', markdown: 'Next question' }
    rerender(<Timeline sessionId="session-1" nodes={[completed, nextPrompt]} streaming activeTurn={2} />)
    const rowUsage = screen.getByRole('button', { name: 'Turn usage: Usage 15 tok' })
    expect(canvas?.contains(rowUsage)).toBe(true)
    expect(footer?.querySelector('.dsh-timeline__turn-usage')).toBeNull()
  })

  it('keeps completed reply actions usable while a later turn is running', async () => {
    const branch = vi.fn()
    const feedback = vi.fn()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const firstPrompt: TimelineNode = { kind: 'user-message', id: 'first-prompt', markdown: 'First question' }
    const completed: TimelineNode = {
      kind: 'assistant-message',
      id: 'completed-answer',
      markdown: 'Completed answer',
      streaming: false,
      turn: 1,
      step: 1,
      turnCompleted: true,
      sequence: 3,
      messageTime: new Date(2026, 11, 3, 23, 34, 0).getTime(),
      turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }
    const nextPrompt: TimelineNode = { kind: 'user-message', id: 'next-prompt', markdown: 'Do more work' }
    const working: TimelineNode = {
      kind: 'assistant-message',
      id: 'working',
      markdown: 'Still working',
      streaming: true,
      turn: 2,
      step: 1,
      turnCompleted: false,
    }
    const view = render(
      <Timeline
        sessionId="session-1"
        nodes={[firstPrompt, completed, nextPrompt, working]}
        streaming
        running
        activeTurn={2}
        performanceUsage="detailed"
        onBranch={branch}
        onFeedback={feedback}
      />,
    )

    const completedTurn = screen.getByText('Completed answer').closest<HTMLElement>('.dsh-focused-turn')
    expect(completedTurn).not.toBeNull()
    const toolbar = within(completedTurn!).getByRole('toolbar', { name: 'Message actions' })
    const copy = within(toolbar).getByRole('button', { name: 'Copy' })
    fireEvent.click(copy)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Completed answer'))
    const good = within(toolbar).getByRole('button', { name: 'Good response' })
    const bad = within(toolbar).getByRole('button', { name: 'Bad response' })
    expect(good).toHaveProperty('disabled', false)
    expect(bad).toHaveProperty('disabled', false)
    fireEvent.click(good)
    fireEvent.click(bad)
    expect(feedback.mock.calls).toEqual([
      ['completed-answer', 'positive'],
      ['completed-answer', 'negative'],
    ])
    const fork = within(toolbar).getByRole('button', { name: 'Branch into a new conversation' })
    expect(fork.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(fork)
    expect(branch).toHaveBeenCalledExactlyOnceWith(3)
    const usage = within(toolbar).getByRole('button', { name: 'Turn usage: Usage 15 tok' })
    expect(copy.compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(toolbar.querySelector('time')).not.toBeNull()
    const answerToolbars = (): readonly HTMLElement[] =>
      screen
        .getAllByRole('toolbar', { name: 'Message actions' })
        .filter(
          (element) => element.closest('.dsh-focused-turn__footer, .dsh-timeline__tail-footer') !== null,
        )
    expect(answerToolbars()).toEqual([toolbar])
    const workingRow = screen.getByText('Still working').closest<HTMLElement>('[data-node-id]')
    expect(workingRow).not.toBeNull()
    expect(within(workingRow!).queryByRole('toolbar', { name: 'Message actions' })).toBeNull()

    view.rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          firstPrompt,
          completed,
          nextPrompt,
          { ...working, markdown: 'Finished answer', streaming: false, turnCompleted: true, sequence: 6 },
        ]}
        streaming={false}
        running={false}
        performanceUsage="detailed"
        onBranch={branch}
        onFeedback={feedback}
      />,
    )
    expect(answerToolbars()).toHaveLength(2)
    expect(
      within(view.container.querySelector<HTMLElement>('.dsh-timeline__tail-footer')!).getByRole('button', {
        name: 'Copy',
      }),
    ).toBeDefined()
  })

  it('keeps a completed reply actions visible below live activity until its turn ends', () => {
    const branch = vi.fn()
    const feedback = vi.fn()
    const prompt: TimelineNode = { kind: 'user-message', id: 'prompt', markdown: 'Investigate' }
    const interim: TimelineNode = {
      kind: 'assistant-message',
      id: 'interim',
      markdown: 'Interim result',
      streaming: false,
      turn: 1,
      step: 1,
      turnCompleted: true,
      sequence: 2,
      messageTime: new Date(2026, 11, 3, 23, 34, 0).getTime(),
      turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }
    const viewFor = (running: boolean): ReactElement => (
      <Timeline
        sessionId="session-1"
        nodes={[prompt, interim]}
        streaming={running}
        running={running}
        {...(running ? { activeTurn: 1 } : {})}
        performanceUsage="detailed"
        onBranch={branch}
        onFeedback={feedback}
      />
    )
    const view = render(viewFor(true))
    const footer = view.container.querySelector<HTMLElement>('.dsh-timeline__tail-footer')!
    expect(footer.getAttribute('data-running')).toBe('true')
    const status = within(footer).getByRole('status')
    expect(status.textContent).toContain('Responding')
    expect(status.closest('[inert]')).toBeNull()
    const toolbar = within(footer).getByRole('toolbar', { name: 'Message actions' })
    expect(toolbar.closest('[inert]')).toBeNull()
    expect(within(toolbar).getByRole('button', { name: 'Copy' })).toHaveProperty('disabled', false)
    expect(within(toolbar).getByRole('button', { name: 'Good response' })).toHaveProperty('disabled', false)
    const fork = within(toolbar).getByRole('button', { name: 'Branch into a new conversation' })
    expect(fork.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(fork)
    expect(branch).toHaveBeenCalledExactlyOnceWith(2)
    expect(within(toolbar).getByRole('button', { name: 'Turn usage: Usage 15 tok' })).toBeDefined()
    expect(toolbar.querySelector('time')).not.toBeNull()
    expect(
      screen
        .getAllByRole('toolbar', { name: 'Message actions' })
        .filter(
          (element) => element.closest('.dsh-focused-turn__footer, .dsh-timeline__tail-footer') !== null,
        ),
    ).toEqual([toolbar])

    view.rerender(viewFor(false))
    expect(view.container.querySelector('.dsh-timeline__tail-footer')).toBe(footer)
    expect(footer.getAttribute('data-running')).toBe('false')
    expect(within(footer).queryByRole('status')).toBeNull()
    expect(within(footer).getByRole('button', { name: 'Copy' })).toBeDefined()
    expect(within(footer).getByRole('button', { name: 'Branch into a new conversation' })).toBeDefined()
  })

  it('preserves mounted Markdown DOM and suppresses entrance flash when a durable ID replaces a live attempt ID', () => {
    const liveReply: TimelineNode = {
      kind: 'assistant-message',
      id: 'live-attempt-1',
      liveAttemptId: 'attempt-1',
      markdown: 'First paragraph.\n\nSecond paragraph.',
      turn: 1,
      step: 1,
      streaming: true,
    }
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={[liveReply]} streaming running activeTurn={1} />,
    )
    const markdownBefore = container.querySelector('.dsh-markdown')
    const paragraphBefore = container.querySelector('.dsh-markdown p')
    expect(markdownBefore).not.toBeNull()

    // Step 1: running ends while the transient attempt ID is still mounted.
    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[{ ...liveReply, streaming: false }]}
        streaming={false}
        running={false}
      />,
    )
    expect(container.querySelector('.dsh-markdown')).toBe(markdownBefore)

    // Step 2: durable message replaces the attempt ID for the same turn/step.
    const durableReply: TimelineNode = {
      kind: 'assistant-message',
      id: 'durable-seq-10',
      markdown: liveReply.markdown,
      turn: 1,
      step: 1,
      sequence: 10,
      streaming: false,
      turnCompleted: true,
      turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
    }
    rerender(<Timeline sessionId="session-1" nodes={[durableReply]} streaming={false} running={false} />)
    expect(container.querySelector('.dsh-markdown')).toBe(markdownBefore)
    expect(container.querySelector('.dsh-markdown p')).toBe(paragraphBefore)
    const row = container.querySelector('.dsh-timeline__row')
    expect(row?.classList.contains('dsh-timeline__row--enter')).toBe(false)
  })

  it('opens sent selection references at their captured file and exact range without a code panel', () => {
    const openLink = vi.fn()
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'selection',
            markdown: 'Review this',
            attachments: [
              {
                name: 'main.ts:14-22',
                previewText: 'const captured = true',
                sourceLink: 'src/main.ts#L14C3-L22C7',
              },
            ],
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /main.ts#14–22/u }))
    expect(openLink).toHaveBeenCalledWith('src/main.ts#L14C3-L22C7')
    expect(container.querySelector('.dsh-message-context')).toBeNull()
    expect(container.querySelector('pre')).toBeNull()
  })

  it.each(['sync', 'async'] as const)(
    'expands captured code when its source fails to open (%s)',
    async (failure) => {
      const onOpenLink = vi.fn(() => {
        if (failure === 'sync') throw new Error('Source file no longer exists')
        return Promise.reject(new Error('Source file no longer exists'))
      })
      const { container } = render(
        <Timeline
          sessionId="session-1"
          nodes={[
            {
              kind: 'user-message',
              id: 'missing-source',
              markdown: 'Review this',
              attachments: [
                {
                  name: 'deleted.ts:1-2',
                  sourceLink: 'src/deleted.ts#L1C1-L2C3',
                  previewText: 'const captured = true\n// original code',
                },
              ],
            },
          ]}
          streaming={false}
          onOpenLink={onOpenLink}
        />,
      )
      fireEvent.click(screen.getByRole('button', { name: /deleted.ts#1–2/u }))
      await waitFor(() =>
        expect(container.querySelector<HTMLDetailsElement>('.dsh-message-context')?.open).toBe(true),
      )
      expect(container.querySelector('pre')?.textContent).toBe('const captured = true\n// original code')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(document.activeElement).toBe(container.querySelector('.dsh-message-context > summary'))
      fireEvent.click(screen.getByLabelText('deleted.ts#1–2'))
      await waitFor(() =>
        expect(container.querySelector<HTMLDetailsElement>('.dsh-message-context')?.open).toBe(false),
      )
      expect(onOpenLink).toHaveBeenCalledTimes(1)
    },
  )

  it('keeps legacy context without a source target readable as captured text', () => {
    const openLink = vi.fn()
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'with-selection',
            markdown: 'Review this',
            attachments: [{ name: 'README.md:41-41', previewText: '<script>captured text</script>' }],
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )
    const details = container.querySelector<HTMLDetailsElement>('.dsh-message-context')!
    expect(details.open).toBe(false)
    expect(details.querySelector('summary [data-file-icon="info"]')).not.toBeNull()
    fireEvent.click(within(details).getByText('README.md:41-41'))
    expect(details.open).toBe(true)
    expect(details.querySelector('pre')?.textContent).toBe('<script>captured text</script>')
    expect(details.querySelector('script')).toBeNull()
    expect(openLink).not.toHaveBeenCalled()
  })

  it('keeps a bottom-pinned conversation at the latest item when the sidebar narrows', async () => {
    vi.useFakeTimers()
    let resize: ResizeObserverCallback = () => undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback
        }
        observe(): void {}
        disconnect(): void {}
      },
    )
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'user-1', markdown: 'A long message' }]}
        streaming={false}
      />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    const canvas = container.querySelector<HTMLDivElement>('.dsh-timeline__canvas')!
    let scrollHeight = 1_000
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })
    timeline.scrollTop = 700
    fireEvent.scroll(timeline)

    act(() => resize([resizeEntry(canvas, 420, 420)], {} as ResizeObserver))
    scrollHeight = 1_600
    act(() => resize([resizeEntry(canvas, 420, 240)], {} as ResizeObserver))
    await act(async () => {
      await vi.runAllTimersAsync()
    })

    expect(timeline.scrollTop).toBe(1_300)
    expect(screen.queryByRole('button', { name: 'Jump to latest' })).toBeNull()
  })

  it('resumes following the streaming reply when a downward wheel reaches the current tail', async () => {
    const content = (markdown: string): ReactElement => (
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'assistant-message', id: 'reply', markdown, streaming: true }]}
        streaming
      />
    )
    const view = render(content('Streaming reply'))
    const timeline = view.container.querySelector<HTMLDivElement>('.dsh-timeline')!
    let height = 900
    Object.defineProperties(timeline, {
      scrollHeight: { get: () => height },
      clientHeight: { value: 300 },
    })
    timeline.scrollTop = 550
    fireEvent.wheel(timeline, { deltaY: -24 })
    fireEvent.scroll(timeline)
    expect(timeline.scrollTop).toBe(550)

    expect(fireEvent.wheel(timeline, { deltaY: 50, cancelable: true })).toBe(true)
    timeline.scrollTop = 600
    fireEvent.scroll(timeline)
    expect(timeline.dataset.scrollFollow).toBe('pinned')
    fireEvent(timeline, new Event('scrollend'))

    height = 1_100
    view.rerender(content('Streaming reply with more content'))
    await act(async () => {
      await Promise.resolve()
    })
    expect(timeline.scrollTop).toBe(600)
    await waitFor(() => expect(timeline.scrollTop).toBe(800))
  })

  it('shows tool activity when a live tool is present in the transcript tail', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'run it' },
          {
            kind: 'tool',
            id: 'tool-1',
            tool: {
              id: 'tool-1',
              name: 'shell',
              category: 'execution',
              title: 'Shell',
              status: 'running',
              metadata: {},
            },
          },
        ]}
        streaming
        running
      />,
    )

    expect(screen.getByText('Using a tool')).toBeDefined()
  })

  it('applies the selected transcript presentation to reasoning, step metadata, and turn grouping', () => {
    const nodes: readonly TimelineNode[] = [
      {
        kind: 'reasoning',
        id: 'reasoning-1',
        markdown: 'Private reasoning preview',
        streaming: false,
      },
      {
        kind: 'assistant-message',
        id: 'assistant-1',
        markdown: 'First answer',
        streaming: false,
        turn: 1,
        step: 1,
        turnCompleted: true,
      },
      {
        kind: 'assistant-message',
        id: 'assistant-2',
        markdown: 'Second answer',
        streaming: false,
        turn: 2,
        step: 0,
        turnCompleted: true,
      },
    ]
    const view = render(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} transcriptView="standard" />,
    )

    expect(document.querySelector('.dsh-timeline')?.getAttribute('data-transcript-view')).toBe('standard')
    expect(document.querySelectorAll('.dsh-focused-turn')).toHaveLength(2)
    expect(document.querySelector('.dsh-timeline__reasoning-preview')).not.toBeNull()

    view.rerender(<Timeline sessionId="session-1" nodes={nodes} streaming={false} transcriptView="compact" />)
    expect(document.querySelector('.dsh-timeline')?.getAttribute('data-transcript-view')).toBe('compact')
    expect(document.querySelector('.dsh-timeline__reasoning-preview')).toBeNull()
    expect(document.querySelector('.dsh-timeline__reasoning-summary')).toBeNull()

    view.rerender(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} transcriptView="detailed" />,
    )
    expect(screen.getByText('Turn 1 · step 1')).toBeDefined()

    view.rerender(<Timeline sessionId="session-1" nodes={nodes} streaming={false} transcriptView="verbose" />)
    expect(document.querySelectorAll('.dsh-focused-turn')).toHaveLength(2)
  })

  it('keeps completed reasoning hidden in compact mode and inspectable in standard mode', () => {
    const { container, rerender } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'reasoning',
            id: 'reasoning-compact',
            markdown: 'A completed step that can be opened on demand.',
            streaming: false,
          },
          {
            kind: 'assistant-message',
            id: 'assistant-compact',
            markdown: 'The answer is ready.',
            streaming: false,
            turn: 1,
            step: 2,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        transcriptView="compact"
      />,
    )

    expect(container.querySelector('.dsh-timeline__reasoning-preview')).toBeNull()
    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'reasoning',
            id: 'reasoning-compact',
            markdown: 'A completed step that can be opened on demand.',
            streaming: false,
          },
        ]}
        streaming={false}
        transcriptView="standard"
      />,
    )
    const toggle = screen.getByRole('button', { name: 'Show reasoning' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector('.dsh-timeline__reasoning-summary')?.textContent).toContain(
      'A completed step',
    )
    expect(container.querySelector('.dsh-timeline__reasoning-preview-content')).toBeNull()

    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide reasoning' }).getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelector('.dsh-timeline__reasoning-preview-content')?.textContent).toContain(
      'A completed step that can be opened on demand.',
    )
  })

  it('shows exact completed Turn usage only in detailed mode', () => {
    const nodes: readonly TimelineNode[] = [
      {
        kind: 'assistant-message',
        id: 'assistant-usage',
        markdown: 'A completed answer.',
        streaming: false,
        turn: 3,
        turnCompleted: true,
        turnUsage: {
          inputTokens: 10,
          outputTokens: 9,
          totalTokens: 25,
          cacheReadTokens: 4,
          cacheWriteTokens: 2,
          reasoningTokens: 3,
        },
      },
    ]
    const view = render(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} performanceUsage="detailed" />,
    )

    const trigger = screen.getByRole('button', { name: 'Turn usage: Usage 25 tok' })
    expect(trigger.textContent).toBe('Usage 25 tok')
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Turn usage' })
    expect(dialog.querySelector('.dsh-stats-dialog__summary')?.textContent).toBe('25 tok')
    expect(
      Array.from(dialog.querySelectorAll('dl > div'), (row) => [
        row.querySelector('dt')?.textContent,
        row.querySelector('dd')?.textContent,
      ]),
    ).toEqual([
      ['Cache hit', '25%'],
      ['Uncached input', '10 tok'],
      ['Cache read', '4 tok'],
      ['Cache write', '2'],
      ['Output', '9 tok (Reasoning 3)'],
    ])

    view.rerender(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} performanceUsage="compact" />,
    )
    expect(screen.queryByRole('button', { name: /^Turn usage:/ })).toBeNull()
    expect(screen.queryByRole('dialog', { name: 'Turn usage' })).toBeNull()

    const completedNode = nodes[0]
    if (completedNode === undefined || completedNode.kind !== 'assistant-message')
      throw new Error('The usage fixture needs an assistant message')
    view.rerender(
      <Timeline
        sessionId="session-1"
        nodes={[{ ...completedNode, turnCompleted: false }]}
        streaming={false}
        performanceUsage="detailed"
      />,
    )
    expect(screen.queryByRole('button', { name: /^Turn usage:/ })).toBeNull()
  })

  it('projects hidden session-reference context onto the preceding user turn', () => {
    const onOpenLink = vi.fn()
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'user-1',
            markdown: '检查 @src/index.ts 和 @Earlier debugging',
            source: 'user',
          },
          {
            kind: 'user-message',
            id: 'context-1',
            markdown: 'hidden recalled context',
            source: 'session-reference',
            sourceForm: 'recall',
            sessionReferenceLabels: ['Earlier debugging'],
          },
        ]}
        streaming={false}
        onOpenLink={onOpenLink}
      />,
    )

    expect(screen.getByText('Recalled sessions: Earlier debugging')).toBeDefined()
    expect(screen.queryByText('hidden recalled context')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'src/index.ts' }))
    expect(onOpenLink).toHaveBeenCalledWith('src/index.ts')
  })

  it('refreshes incremental activity and event facts at the hinted raw boundary', () => {
    const runningTool: TimelineNode = {
      kind: 'tool',
      id: 'tool-1',
      tool: {
        id: 'tool-1',
        name: 'shell',
        category: 'execution',
        title: 'Shell',
        status: 'running',
        metadata: {},
      },
    }
    const completedTool: TimelineNode = {
      ...runningTool,
      tool: { ...runningTool.tool, status: 'completed' },
    }
    const initialNodes: readonly TimelineNode[] = [runningTool]
    const completedNodes: readonly TimelineNode[] = [completedTool]
    const eventNodes: readonly TimelineNode[] = [
      { kind: 'event', id: 'event-1', name: 'connection.snapshot', payload: { ok: true } },
    ]
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={initialNodes} streaming running showDshEvents={false} />,
    )

    expect(screen.getByText('Using a tool')).toBeDefined()

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={completedNodes}
        nodeChangeStart={0}
        nodeChangeBase={initialNodes}
        streaming
        running
        showDshEvents={false}
      />,
    )
    expect(screen.queryByText('Using a tool')).toBeNull()

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={eventNodes}
        nodeChangeStart={0}
        nodeChangeBase={completedNodes}
        streaming={false}
        showDshEvents={false}
      />,
    )
    // Raw DSH events are hidden from the chat surface, so they must not
    // suppress the empty-state guidance for the user-visible timeline.
    expect(container.querySelector('.dsh-timeline__empty')).not.toBeNull()

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[]}
        nodeChangeStart={0}
        nodeChangeBase={eventNodes}
        streaming={false}
        showDshEvents={false}
      />,
    )
    expect(container.querySelector('.dsh-timeline__empty')).not.toBeNull()
  })

  it('starts the session entrance when the delayed first message arrives', () => {
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={[]} streaming={false} awaitingFirstPrompt />,
    )
    const content = container.querySelector('.dsh-timeline__content')
    expect(content?.classList.contains('dsh-timeline__content--session-enter')).toBe(false)
    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'first', markdown: 'Hello' }]}
        streaming={false}
      />,
    )
    expect(content?.classList.contains('dsh-timeline__content--session-enter')).toBe(true)
  })

  it('windows a medium history of long messages but keeps compact messages in flow', () => {
    const nodes: readonly TimelineNode[] = Array.from({ length: 20 }, (_, index) => ({
      kind: 'user-message' as const,
      id: `user-${index}`,
      markdown: 'message '.repeat(125),
    }))
    const { container, rerender } = render(<Timeline sessionId="long" nodes={nodes} streaming={false} />)
    const virtualCanvas = '.dsh-timeline__canvas--virtualized'
    expect(container.querySelector(virtualCanvas)).not.toBeNull()
    const compact = nodes.map((node) => ({ ...node, markdown: 'short' }))
    rerender(<Timeline sessionId="short" nodes={compact} streaming={false} />)
    expect(container.querySelector(virtualCanvas)).toBeNull()
  })

  it('drops count-based virtualization when the hinted history window shrinks', () => {
    const initialNodes: readonly TimelineNode[] = Array.from({ length: 24 }, (_, index) => ({
      kind: 'user-message' as const,
      id: `user-${index}`,
      markdown: `message ${index}`,
    }))
    const shortenedNodes = initialNodes.slice(0, 1)
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={initialNodes} streaming={false} />,
    )

    expect(
      container
        .querySelector('.dsh-timeline__canvas')
        ?.classList.contains('dsh-timeline__canvas--virtualized'),
    ).toBe(true)

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={shortenedNodes}
        nodeChangeStart={1}
        nodeChangeBase={initialNodes}
        streaming={false}
      />,
    )

    expect(
      container
        .querySelector('.dsh-timeline__canvas')
        ?.classList.contains('dsh-timeline__canvas--virtualized'),
    ).toBe(false)
  })

  it('keeps a long conversation visible before the virtualizer has a viewport rect', () => {
    const nodes: readonly TimelineNode[] = Array.from({ length: 24 }, (_, index) => ({
      kind: 'user-message' as const,
      id: `user-${index}`,
      markdown: `message ${index}`,
    }))

    const { container } = render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)

    expect(container.querySelectorAll('.dsh-timeline__row').length).toBeGreaterThan(0)
  })

  it('keeps keyboard focus on a row action when scrolling it outside the virtual window', () => {
    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement): number {
        if (this.classList.contains('dsh-timeline')) return 200
        if (this.classList.contains('dsh-timeline__row')) return 96
        return 0
      },
    })
    const nodes: readonly TimelineNode[] = Array.from({ length: 48 }, (_, index) => ({
      kind: 'assistant-message' as const,
      id: `assistant-${index}`,
      markdown: `Answer ${index}`,
      streaming: false,
    }))
    const view = render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)
    try {
      const { container } = view
      const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
      Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 200 })
      Object.defineProperty(timeline, 'offsetWidth', { configurable: true, value: 500 })
      Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 4_800 })

      expect(
        container
          .querySelector('.dsh-timeline__canvas')
          ?.classList.contains('dsh-timeline__canvas--virtualized-ready'),
      ).toBe(true)
      expect(container.querySelector('.dsh-timeline__row[data-index="47"]')).not.toBeNull()
      expect(container.querySelectorAll('.dsh-timeline__row').length).toBeLessThan(nodes.length)
      const firstVisibleRow = container.querySelector<HTMLElement>('.dsh-timeline__row[data-index="0"]')
      expect(firstVisibleRow).not.toBeNull()
      const copyButton = within(firstVisibleRow!).getByRole('button', { name: 'Copy' })
      copyButton.focus()
      expect(document.activeElement).toBe(copyButton)

      timeline.scrollTop = 4_600
      fireEvent.scroll(timeline)
      fireEvent.wheel(timeline, { deltaY: -4_400 })
      timeline.scrollTop = 200
      fireEvent.scroll(timeline)
      expect(container.querySelector('.dsh-timeline__row[data-index="47"]')).toBeNull()
      view.rerender(
        <Timeline
          sessionId="session-1"
          nodes={[{ kind: 'user-message', id: 'older-user', markdown: 'Earlier message' }, ...nodes]}
          streaming={false}
        />,
      )
      expect(document.activeElement).toBe(copyButton)
      expect(copyButton.closest<HTMLElement>('.dsh-timeline__row')?.dataset.nodeId).toBe('assistant-0')

      fireEvent.wheel(timeline, { deltaY: 120 })
      timeline.scrollTop = 2_400
      fireEvent.scroll(timeline)

      expect(container.querySelector('.dsh-timeline__row[data-index="24"]')).not.toBeNull()
      expect(
        container.querySelector('.dsh-timeline__row[data-node-id="assistant-0"][data-index="1"]'),
      ).not.toBeNull()
      expect(document.activeElement).toBe(copyButton)
      expect(copyButton.isConnected).toBe(true)
    } finally {
      view.unmount()
      if (offsetHeightDescriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
      else Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeightDescriptor)
    }
  })

  it('exposes a keyboard-scrollable named region and preserves row-control key behavior', () => {
    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement): number {
        if (this.classList.contains('dsh-timeline')) return 200
        if (this.classList.contains('dsh-timeline__row')) return 96
        return 0
      },
    })
    const nodes: readonly TimelineNode[] = Array.from({ length: 48 }, (_, index) => ({
      kind: 'assistant-message' as const,
      id: `assistant-${index}`,
      markdown: `Answer ${index}`,
      streaming: false,
    }))
    const view = render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)
    try {
      const { container } = view
      const timeline = screen.getByRole('region', { name: 'Conversation timeline' })
      Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 200 })
      Object.defineProperty(timeline, 'offsetWidth', { configurable: true, value: 500 })
      Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 4_800 })
      let scrollTop = 300
      const scrollRequests: number[] = []
      Object.defineProperty(timeline, 'scrollTop', {
        configurable: true,
        get: () => scrollTop,
        set: (next: number) => {
          scrollTop = next
          scrollRequests.push(next)
        },
      })
      timeline.style.lineHeight = '20px'

      expect(timeline.tabIndex).toBe(0)
      expect(
        container
          .querySelector('.dsh-timeline__canvas')
          ?.classList.contains('dsh-timeline__canvas--virtualized-ready'),
      ).toBe(true)
      const initialIndexes = Array.from(
        container.querySelectorAll<HTMLElement>('.dsh-timeline__row'),
        (row) => row.dataset.index,
      )
      timeline.focus()
      expect(document.activeElement).toBe(timeline)

      const scrollWithKey = (key: string, modifiers: KeyboardEventInit = {}): KeyboardEvent => {
        const event = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
          ...modifiers,
        })
        fireEvent(timeline, event)
        fireEvent.scroll(timeline)
        expect(document.activeElement).toBe(timeline)
        return event
      }

      expect(scrollWithKey('ArrowDown').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(320)
      expect(scrollWithKey('ArrowUp').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(300)

      expect(scrollWithKey('PageDown').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(500)
      expect(timeline.dataset.scrollFollow).toBe('free')
      const pageDownIndexes = Array.from(
        container.querySelectorAll<HTMLElement>('.dsh-timeline__row'),
        (row) => row.dataset.index,
      )
      expect(pageDownIndexes).not.toEqual(initialIndexes)
      expect(scrollWithKey('PageUp').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(300)

      expect(scrollWithKey(' ').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(500)
      expect(scrollWithKey(' ', { shiftKey: true }).defaultPrevented).toBe(true)
      expect(scrollTop).toBe(300)

      expect(scrollWithKey('Home').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(0)
      expect(scrollWithKey('ArrowUp').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(0)
      expect(scrollWithKey('End').defaultPrevented).toBe(true)
      expect(scrollTop).toBe(4_600)
      expect(timeline.dataset.scrollFollow).toBe('pinned')
      expect(scrollWithKey(' ', { shiftKey: true }).defaultPrevented).toBe(true)
      expect(scrollTop).toBe(4_400)
      expect(scrollRequests).toContain(4_600)

      expect(scrollWithKey('Home', { ctrlKey: true }).defaultPrevented).toBe(false)
      expect(scrollTop).toBe(4_400)

      expect(scrollWithKey('Home').defaultPrevented).toBe(true)
      const firstRow = container.querySelector<HTMLElement>('.dsh-timeline__row[data-index="0"]')
      expect(firstRow).not.toBeNull()
      const copyButton = within(firstRow!).getByRole('button', { name: 'Copy' })
      copyButton.focus()
      const beforeControlKey = scrollTop
      for (const key of ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', ' ', 'Home', 'End']) {
        const controlKey = new KeyboardEvent('keydown', {
          key,
          bubbles: true,
          cancelable: true,
        })
        fireEvent(copyButton, controlKey)
        expect(controlKey.defaultPrevented).toBe(false)
        expect(scrollTop).toBe(beforeControlKey)
        expect(document.activeElement).toBe(copyButton)
      }
    } finally {
      view.unmount()
      if (offsetHeightDescriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight')
      else Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeightDescriptor)
    }
  })

  it('does not reset the reader position when virtualization is enabled after a short history', () => {
    vi.useFakeTimers()
    const initialNodes: readonly TimelineNode[] = [{ kind: 'user-message', id: 'user-0', markdown: 'first' }]
    const longNodes: readonly TimelineNode[] = Array.from({ length: 24 }, (_, index) => ({
      kind: 'user-message' as const,
      id: `user-${index}`,
      markdown: `message ${index}`,
    }))
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={initialNodes} streaming={false} />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    let scrollTop = 0
    let writes = 0
    Object.defineProperty(timeline, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        writes += 1
        scrollTop = value
      },
    })
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 2_000 })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 400 })
    fireEvent.wheel(timeline, { deltaY: -30 })
    timeline.scrollTop = 640
    fireEvent.scroll(timeline)

    rerender(<Timeline sessionId="session-1" nodes={longNodes} streaming={false} />)

    expect(timeline.scrollTop).toBe(640)
    expect(writes).toBe(1)
  })

  it('restores a middle reader position when a long timeline layout clamps to the top', () => {
    vi.useFakeTimers()
    const nodes: readonly TimelineNode[] = [
      ...Array.from({ length: 23 }, (_, index) => ({
        kind: 'user-message' as const,
        id: `user-${index}`,
        markdown: `message ${index}`,
      })),
      { kind: 'assistant-message', id: 'assistant-23', markdown: 'answer', streaming: true },
    ]
    const updatedNodes = nodes.map((node, index) =>
      index === nodes.length - 1 && node.kind === 'assistant-message'
        ? { ...node, markdown: `${node.markdown} updated` }
        : node,
    )
    const { container, rerender } = render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    let scrollTop = 640
    Object.defineProperty(timeline, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 2_000 })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 400 })
    fireEvent.wheel(timeline, { deltaY: -30 })
    fireEvent.scroll(timeline)

    // Simulate the browser clamp that can happen while the virtualized canvas
    // is replaced. The next streamed update must restore the middle position.
    timeline.scrollTop = 0
    rerender(<Timeline sessionId="session-1" nodes={updatedNodes} streaming={false} />)

    expect(timeline.scrollTop).toBe(640)
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeDefined()
  })

  it('offers the bounded older-history page and invokes the host-backed loader', () => {
    const loadOlder = vi.fn(() => Promise.resolve())
    render(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'user-1', markdown: 'latest' }]}
        streaming={false}
        hasMoreHistory
        onLoadOlderHistory={loadOlder}
      />,
    )

    const button = screen.getByRole('button', { name: 'Load earlier' })
    fireEvent.click(button)

    expect(loadOlder).toHaveBeenCalledTimes(1)
  })

  it('keeps older-history requests scoped to the session when an earlier request settles late', async () => {
    let finishFirst!: () => void
    let finishSecond!: () => void
    const loadFirst = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishFirst = resolve
        }),
    )
    const loadSecond = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishSecond = resolve
        }),
    )
    const view = render(
      <Timeline
        sessionId="session-first"
        nodes={[{ kind: 'user-message', id: 'first', markdown: 'first' }]}
        streaming={false}
        hasMoreHistory
        onLoadOlderHistory={loadFirst}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    expect(loadFirst).toHaveBeenCalledOnce()

    view.rerender(
      <Timeline
        sessionId="session-second"
        nodes={[{ kind: 'user-message', id: 'second', markdown: 'second' }]}
        streaming={false}
        hasMoreHistory
        onLoadOlderHistory={loadSecond}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    expect(loadSecond).toHaveBeenCalledOnce()

    await act(async () => {
      finishFirst()
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    expect(loadSecond).toHaveBeenCalledOnce()

    await act(async () => {
      finishSecond()
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    expect(loadSecond).toHaveBeenCalledTimes(2)
  })

  it('preserves the newer reading position when a page arrives during the same wheel gesture', async () => {
    let finishPage!: () => void
    const loadOlder = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishPage = resolve
        }),
    )
    const current = { kind: 'user-message', id: 'current', markdown: 'Current' } as const
    const earlier = { kind: 'user-message', id: 'earlier', markdown: 'Earlier' } as const
    const pendingNodes = [current]
    const props = {
      sessionId: 'session-1',
      streaming: false,
      hasMoreHistory: true,
      pagedHistory: true,
      onLoadOlderHistory: loadOlder,
    }
    const view = render(<Timeline {...props} nodes={pendingNodes} />)
    const timeline = screen.getByRole('region', { name: 'Conversation timeline' })
    let height = 1_000
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, get: () => height })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })

    fireEvent.wheel(timeline, { deltaY: -30 })
    timeline.scrollTop = 280
    fireEvent.scroll(timeline)
    fireEvent.click(screen.getByRole('button', { name: 'Load earlier' }))
    view.rerender(<Timeline {...props} nodes={pendingNodes} loadingOlderHistory />)

    fireEvent.wheel(timeline, { deltaY: -80 })
    timeline.scrollTop = 180
    fireEvent.scroll(timeline)
    height = 1_300
    view.rerender(<Timeline {...props} nodes={[earlier, current]} loadingOlderHistory={false} />)

    expect(loadOlder).toHaveBeenCalledOnce()
    expect(timeline.scrollTop).toBe(480)
    expect(timeline.dataset.scrollFollow).toBe('free')
    await act(async () => {
      finishPage()
      await Promise.resolve()
    })
  })

  it('keeps memoized row actions wired to the latest parent callback', () => {
    const nodes = [
      {
        kind: 'assistant-message' as const,
        id: 'assistant-1',
        markdown: 'answer',
        streaming: false,
      },
    ]
    const firstFeedback = vi.fn()
    const latestFeedback = vi.fn()
    const view = render(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} onFeedback={firstFeedback} />,
    )

    view.rerender(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} onFeedback={latestFeedback} />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Good response' }))

    expect(firstFeedback).not.toHaveBeenCalled()
    expect(latestFeedback).toHaveBeenCalledWith('assistant-1', 'positive')
  })

  it('loads an older page when the user scrolls to the top', () => {
    const loadOlder = vi.fn(() => Promise.resolve())
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'user-1', markdown: 'latest' }]}
        streaming={false}
        hasMoreHistory
        onLoadOlderHistory={loadOlder}
      />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 1_000 })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })
    timeline.scrollTop = 0
    fireEvent.wheel(timeline, { deltaY: -30 })
    fireEvent.scroll(timeline)

    expect(loadOlder).toHaveBeenCalledTimes(1)
  })

  it('keeps the top anchor when wheel input continues at the boundary during an automatic page load', () => {
    const current = { kind: 'user-message', id: 'current', markdown: 'Current' } as const
    const earlier = { kind: 'user-message', id: 'earlier', markdown: 'Earlier' } as const
    const loadOlder = vi.fn()
    const props = {
      sessionId: 'session-1',
      streaming: false,
      hasMoreHistory: true,
      onLoadOlderHistory: loadOlder,
    }
    const view = render(<Timeline {...props} nodes={[current]} />)
    const timeline = screen.getByRole('region', { name: 'Conversation timeline' })
    let height = 1000
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, get: () => height })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })
    timeline.scrollTop = 80
    fireEvent.wheel(timeline, { deltaY: -60 })
    timeline.scrollTop = 20
    fireEvent.scroll(timeline)
    expect(loadOlder).toHaveBeenCalledOnce()
    view.rerender(<Timeline {...props} nodes={[current]} loadingOlderHistory />)
    fireEvent.wheel(timeline, { deltaY: -60 })
    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    // At the boundary Chromium delivers wheels without any further scroll event.
    for (let i = 0; i < 6; i++) fireEvent.wheel(timeline, { deltaY: -80 })
    height += 600
    view.rerender(<Timeline {...props} nodes={[earlier, current]} loadingOlderHistory={false} />)
    expect(timeline.scrollTop).toBe(600)
    expect(loadOlder).toHaveBeenCalledOnce()
    fireEvent.wheel(timeline, { deltaY: -600 })
    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    expect(loadOlder).toHaveBeenCalledTimes(2)
  })

  it('does not load older history when layout temporarily clamps a pinned reader to the top', () => {
    vi.useFakeTimers()
    const loadOlder = vi.fn(() => Promise.resolve())
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-0', markdown: 'previous question' },
          { kind: 'assistant-message', id: 'answer-0', markdown: 'previous answer', streaming: false },
          { kind: 'user-message', id: 'user-1', markdown: 'latest' },
          { kind: 'assistant-message', id: 'answer-1', markdown: 'latest answer', streaming: false },
        ]}
        streaming={false}
        hasMoreHistory
        onLoadOlderHistory={loadOlder}
      />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    let scrollTop = 600
    Object.defineProperty(timeline, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = value
      },
    })
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, value: 1_000 })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 400 })

    // Simulate the browser's transient clamp while the content layout is
    // being replaced. It must not be mistaken for a request to load history.
    timeline.scrollTop = 0
    fireEvent.scroll(timeline)
    act(() => {
      vi.runAllTimers()
    })

    expect(loadOlder).not.toHaveBeenCalled()
    expect(timeline.scrollTop).toBe(600)
  })

  it('keeps the DSH event visibility control in conversation chrome, outside the scroll owner', () => {
    const onPressedChange = vi.fn()
    const { container } = render(
      <>
        <Timeline
          sessionId="session-1"
          nodes={[{ kind: 'event', id: 'event-1', name: 'connection.snapshot', payload: { ok: true } }]}
          streaming={false}
          showDshEvents={false}
        />
        <ConversationEventToggle count={1} pressed={false} onPressedChange={onPressedChange} />
      </>,
    )

    const timeline = container.querySelector('.dsh-timeline')!
    expect(timeline.querySelector('.dsh-conversation__events-toggle')).toBeNull()
    expect(container.querySelector('.dsh-timeline__toolbar')).toBeNull()

    const toggle = screen.getByRole('button', { name: 'Show DSH events' })
    fireEvent.click(toggle)
    expect(onPressedChange).toHaveBeenCalledWith(true)
  })

  it('keeps unreadable DSH frames out of the default transcript', () => {
    const nodes: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'user-1', markdown: 'Please continue' },
      { kind: 'event', id: 'event-1', name: 'agent/inbox/spliced', payload: { count: 2 } },
      { kind: 'assistant-message', id: 'assistant-1', markdown: 'Continuing.', streaming: false },
    ]
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} showDshEvents={false} />,
    )

    expect(screen.getByText('Please continue')).toBeDefined()
    expect(screen.getByText('Continuing.')).toBeDefined()
    expect(container.querySelectorAll('.dsh-timeline__event-group')).toHaveLength(0)
    expect(screen.queryByText('agent/inbox/spliced')).toBeNull()

    rerender(<Timeline sessionId="session-1" nodes={nodes} streaming={false} showDshEvents />)

    expect(container.querySelectorAll('.dsh-timeline__event-group-item')).toHaveLength(1)
    expect(screen.getByText('agent/inbox/spliced')).toBeDefined()
  })

  it('uses a labeled event action in the conversation tools menu', () => {
    render(<ConversationEventToggle count={2} pressed={false} onPressedChange={() => undefined} />)

    expect(screen.getByText('Show DSH events')).toBeDefined()
    expect(screen.getByText('(2)')).toBeDefined()
  })

  it('groups adjacent DSH events without duplicating the group card', () => {
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'event', id: 'event-1', name: 'first', payload: { index: 1 } },
          { kind: 'event', id: 'event-2', name: 'second', payload: { index: 2 } },
          { kind: 'event', id: 'event-3', name: 'third', payload: { index: 3 } },
        ]}
        streaming={false}
        showDshEvents
      />,
    )

    expect(container.querySelectorAll('.dsh-timeline__event-group')).toHaveLength(1)
    expect(container.querySelectorAll('.dsh-timeline__event-group-item')).toHaveLength(3)
  })

  it('reuses formatted payloads for existing event rows as the group grows', () => {
    const toJSON = vi.fn(() => ({ ok: true }))
    const payload = { toJSON }
    const firstEvent: TimelineNode = {
      kind: 'event',
      id: 'event-1',
      name: 'first',
      payload,
    }
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={[firstEvent]} streaming={false} showDshEvents />,
    )

    expect(toJSON).toHaveBeenCalledTimes(1)
    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[firstEvent, { kind: 'event', id: 'event-2', name: 'second', payload: { ok: true } }]}
        streaming={false}
        showDshEvents
      />,
    )

    expect(container.querySelectorAll('.dsh-timeline__event-group-item')).toHaveLength(2)
    expect(toJSON).toHaveBeenCalledTimes(1)
  })

  it('reuses an event prefix while an assistant response streams after it', () => {
    const toJSON = vi.fn(() => ({ ok: true }))
    const payload = { toJSON }
    const event: TimelineNode = { kind: 'event', id: 'event-1', name: 'first', payload }
    const assistant: TimelineNode = {
      kind: 'assistant-message',
      id: 'assistant-1',
      markdown: 'a',
      streaming: true,
    }
    const { container, rerender } = render(
      <Timeline sessionId="session-1" nodes={[event, assistant]} streaming showDshEvents />,
    )

    expect(container.querySelectorAll('.dsh-timeline__event-group-item')).toHaveLength(1)
    expect(toJSON).toHaveBeenCalledTimes(1)
    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[event, { ...assistant, markdown: 'answer' }]}
        streaming
        showDshEvents
      />,
    )

    expect(container.querySelectorAll('.dsh-timeline__event-group-item')).toHaveLength(1)
    expect(toJSON).toHaveBeenCalledTimes(1)
  })

  it('does not force the latest item after a resize when the user scrolled upward', () => {
    let resize: ResizeObserverCallback = () => undefined
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          resize = callback
        }
        observe(): void {}
        disconnect(): void {}
      },
    )
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'user-1', markdown: 'A long message' }]}
        streaming={false}
      />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    const canvas = container.querySelector<HTMLDivElement>('.dsh-timeline__canvas')!
    let scrollHeight = 1_000
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })
    act(() => resize([resizeEntry(canvas, 420, 420)], {} as ResizeObserver))
    fireEvent.wheel(timeline, { deltaY: -24 })
    timeline.scrollTop = 180
    fireEvent.scroll(timeline)
    scrollHeight = 1_600

    act(() => resize([resizeEntry(canvas, 420, 240)], {} as ResizeObserver))

    expect(timeline.scrollTop).toBe(180)
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeDefined()
  })

  it('does not snap a reader back after a small intentional scroll away from the tail', () => {
    vi.useFakeTimers()
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[{ kind: 'user-message', id: 'user-1', markdown: 'A long message' }]}
        streaming={false}
      />,
    )
    const timeline = container.querySelector<HTMLDivElement>('.dsh-timeline')!
    let scrollHeight = 1_000
    Object.defineProperty(timeline, 'scrollHeight', { configurable: true, get: () => scrollHeight })
    Object.defineProperty(timeline, 'clientHeight', { configurable: true, value: 300 })
    timeline.scrollTop = 700
    fireEvent.scroll(timeline)

    fireEvent.wheel(timeline, { deltaY: -24 })
    timeline.scrollTop = 676
    fireEvent.scroll(timeline)
    scrollHeight = 1_200
    act(() => {
      vi.advanceTimersByTime(500)
    })

    expect(timeline.scrollTop).toBe(676)
    expect(screen.getByRole('button', { name: 'Jump to latest' })).toBeDefined()
  })

  it('animates only an appended tail row, never the initial, prepended, or switched collection', () => {
    const { container, rerender } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'first' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'answer', streaming: false },
        ]}
        streaming={false}
      />,
    )

    expect(container.querySelectorAll('.dsh-timeline__row--enter')).toHaveLength(0)
    const firstContent = container.querySelector('.dsh-timeline__content')

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-0', markdown: 'older' },
          { kind: 'user-message', id: 'user-1', markdown: 'first' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'answer', streaming: false },
        ]}
        streaming={false}
      />,
    )
    expect(container.querySelectorAll('.dsh-timeline__row--enter')).toHaveLength(0)

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-0', markdown: 'older' },
          { kind: 'user-message', id: 'user-1', markdown: 'first' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'answer', streaming: false },
          { kind: 'assistant-message', id: 'assistant-2', markdown: 'new answer', streaming: false },
        ]}
        streaming={false}
      />,
    )
    expect(container.querySelectorAll('.dsh-timeline__row--enter')).toHaveLength(1)
    expect(screen.getByText('new answer')).toBeDefined()

    rerender(
      <Timeline
        sessionId="session-2"
        nodes={[{ kind: 'assistant-message', id: 'assistant-3', markdown: 'switched', streaming: false }]}
        streaming={false}
      />,
    )
    expect(container.querySelector('.dsh-timeline__content')).not.toBe(firstContent)
    expect(
      container
        .querySelector('.dsh-timeline__content')
        ?.classList.contains('dsh-timeline__content--session-enter'),
    ).toBe(true)
    expect(container.querySelectorAll('.dsh-timeline__row--enter')).toHaveLength(0)
  })

  it('animates a locally sent user bubble even while streaming and staggers the first draft message', () => {
    const onConsume = vi.fn()
    const { container, rerender } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'first' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'answer', streaming: false },
        ]}
        streaming={false}
        onConsumeLocalSendPulse={onConsume}
      />,
    )
    expect(container.querySelectorAll('.dsh-timeline__row--user-enter')).toHaveLength(0)

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'first' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'answer', streaming: false },
          { kind: 'user-message', id: 'user-2', markdown: 'follow up' },
        ]}
        streaming
        running
        localSendPulse={{ seq: 1, fromDraft: false }}
        onConsumeLocalSendPulse={onConsume}
      />,
    )
    const entered = container.querySelectorAll('.dsh-timeline__row--user-enter')
    expect(entered).toHaveLength(1)
    expect(entered[0]?.getAttribute('data-node-id')).toBe('user-2')
    expect(entered[0]?.classList.contains('dsh-timeline__row--user-enter-staggered')).toBe(false)
    expect(onConsume).toHaveBeenCalledExactlyOnceWith(1)

    rerender(
      <Timeline
        sessionId="session-2"
        nodes={[{ kind: 'user-message', id: 'user-draft', markdown: 'brand new' }]}
        streaming
        running
        localSendPulse={{ seq: 2, fromDraft: true }}
        onConsumeLocalSendPulse={onConsume}
      />,
    )
    const draftEntered = container.querySelector('.dsh-timeline__row--user-enter')
    expect(draftEntered?.getAttribute('data-node-id')).toBe('user-draft')
    expect(draftEntered?.classList.contains('dsh-timeline__row--user-enter-staggered')).toBe(true)
    expect(onConsume).toHaveBeenLastCalledWith(2)

    rerender(
      <Timeline
        sessionId="session-3"
        nodes={[{ kind: 'user-message', id: 'user-history', markdown: 'opened from list' }]}
        streaming={false}
        localSendPulse={{ seq: 2, fromDraft: true }}
        onConsumeLocalSendPulse={onConsume}
      />,
    )
    expect(container.querySelectorAll('.dsh-timeline__row--user-enter')).toHaveLength(0)
  })

  it('keeps completed reasoning collapsed until the reader opens it', () => {
    const nodes: readonly TimelineNode[] = [
      {
        kind: 'reasoning',
        id: 'reasoning-1',
        markdown: 'A long private chain that should not take over the conversation.',
        streaming: false,
      },
      {
        kind: 'assistant-message',
        id: 'assistant-1',
        markdown: '## Done\n\nThe **result** is ready.',
        streaming: false,
        timing: { stepStartTime: 1_000, firstTokenTime: 2_000, completedTime: 189_000 },
      },
    ]

    const { container } = render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)

    const reasoningToggle = screen.getByRole('button', { name: 'Show reasoning' })
    const collapsedContent = container.querySelector<HTMLElement>('.dsh-timeline__reasoning-preview-content')
    expect(collapsedContent).toBeNull()
    expect(reasoningToggle.getAttribute('aria-expanded')).toBe('false')

    expect(screen.getByRole('heading', { name: 'Done' })).toBeDefined()
    expect(screen.getByText('result')).toBeDefined()
    expect(screen.queryByText('Ran for 3m 08s')).toBeNull()

    fireEvent.click(reasoningToggle)
    expect(container.querySelector('.dsh-timeline__reasoning-preview-content')?.textContent).toContain(
      'A long private chain that should not take over the conversation.',
    )
    expect(screen.getByRole('button', { name: 'Hide reasoning' })).toBeDefined()
  })

  it('previews the latest reasoning paragraph heading while streaming', () => {
    const { container, rerender } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: 'The answer is ready.',
            streaming: true,
            reasoning: {
              markdown: 'old line\n\nlatest one\nlatest two\nlatest three',
              streaming: true,
            },
          },
        ]}
        streaming
      />,
    )

    const preview = container.querySelector<HTMLElement>('.dsh-timeline__reasoning-summary')
    expect(container.querySelector('.dsh-timeline__reasoning-icon.dsh-activity-icon--active')).not.toBeNull()
    expect(preview?.textContent).toBe('latest one')
    expect(preview?.textContent).not.toContain('old line')
    const answer = screen.getByText('The answer is ready.')
    expect(answer.compareDocumentPosition(preview!)).toBe(Node.DOCUMENT_POSITION_PRECEDING)

    rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: 'The answer is ready.',
            streaming: false,
            reasoning: {
              markdown: 'old line\nlatest one\nlatest two\nlatest three',
              streaming: false,
            },
          },
        ]}
        streaming={false}
      />,
    )

    expect(container.querySelector('.dsh-timeline__reasoning-preview-content')).toBeNull()
    expect(container.querySelector('.dsh-timeline__reasoning-icon.dsh-activity-icon--active')).toBeNull()
  })

  it('shows one retry row before live activity and keeps its details with the failed turn', () => {
    const prompt: TimelineNode = { kind: 'user-message', id: 'prompt', markdown: 'Try the model' }
    const retry: TimelineNode = {
      kind: 'retry',
      id: 'retry:one',
      turn: 1,
      step: 1,
      attempt: 4,
      maxRetries: 5,
      state: 'scheduled',
      delayMs: 8_617,
      message: 'fetch failed',
    }
    const view = (nodes: readonly TimelineNode[], running: boolean): ReactElement => (
      <ReasoningProvider>
        <Timeline sessionId="session-1" nodes={nodes} streaming={false} running={running} activeTurn={1} />
      </ReasoningProvider>
    )
    const { rerender } = render(view([prompt, retry], true))
    const scheduled = screen.getByRole('button', {
      name: 'Waiting to retry model request (4/5)',
      expanded: false,
    })
    expect(scheduled.compareDocumentPosition(screen.getByText(/^Responding/))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    fireEvent.click(scheduled)
    expect(screen.getByText('Retry delay 8617 ms')).toBeDefined()
    expect(screen.getByText('Failure reason: fetch failed')).toBeDefined()

    const started = { ...retry, attempt: 5, state: 'started' } as const
    const failure: TimelineNode = {
      kind: 'turn-terminal',
      id: 'turn-terminal:1',
      sequence: 3,
      turn: 1,
      reason: 'error',
    }
    rerender(view([prompt, started, failure], false))
    expect(screen.queryByRole('button', { name: /Waiting to retry/ })).toBeNull()
    const settled = screen.getByRole('button', { name: 'Retried model request (5/5)', expanded: true })
    expect(settled.compareDocumentPosition(screen.getByText('Turn failed'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(screen.getByText('Failure reason: fetch failed')).toBeDefined()
  })

  it('shows collapsible terminal failures in turn order', () => {
    const failureMessage = `Provider unavailable: ${'diagnostic detail '.repeat(25)}end of message`
    const nodes: readonly TimelineNode[] = [
      { kind: 'user-message', id: 'user-1', markdown: 'The failed request' },
      {
        kind: 'turn-terminal',
        id: 'turn-terminal:1',
        turn: 1,
        sequence: 3,
        reason: 'error',
        failure: { code: 'PROVIDER_UNAVAILABLE', message: failureMessage },
      },
      { kind: 'user-message', id: 'user-2', markdown: 'The next request' },
      {
        kind: 'turn-terminal',
        id: 'turn-terminal:2',
        turn: 2,
        sequence: 5,
        reason: 'aborted',
      },
    ]
    render(
      <ReasoningProvider>
        <Timeline sessionId="session-1" nodes={nodes} streaming={false} />
      </ReasoningProvider>,
    )

    const title = screen.getByRole('button', { name: 'Turn failed', expanded: false })
    const panel = document.getElementById(title.getAttribute('aria-controls') ?? '')
    if (panel === null) throw new Error('Missing turn failure details')
    expect(panel.textContent).toBe('')
    expect(screen.getByText('The failed request').compareDocumentPosition(title)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(panel.compareDocumentPosition(screen.getByText('The next request'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(screen.queryByText('Turn was aborted')).toBeNull()

    const beforeToggle: (string | undefined)[] = []
    title.addEventListener('dsh:scroll-disclosure', () => beforeToggle.push(panel.dataset.open))
    fireEvent.click(title)
    expect(title.getAttribute('aria-expanded')).toBe('true')
    expect(panel.textContent).toContain(failureMessage)
    expect(within(panel).getByText('PROVIDER_UNAVAILABLE')).toBeDefined()

    fireEvent.click(title)
    expect(title.getAttribute('aria-expanded')).toBe('false')
    expect(panel.getAttribute('aria-hidden')).toBe('true')
    expect(beforeToggle).toEqual(['false', 'true'])
  })

  it('keeps a token-limit stop visible with its details folded and a plain error without a button', () => {
    render(
      <Timeline
        sessionId="session-1"
        streaming={false}
        nodes={[
          {
            kind: 'turn-terminal',
            id: 'turn-terminal:1',
            turn: 1,
            sequence: 3,
            reason: 'max-tokens',
          },
          {
            kind: 'turn-terminal',
            id: 'turn-terminal:2',
            turn: 2,
            sequence: 5,
            reason: 'error',
          },
        ]}
      />,
    )

    const tokenLimit = screen.getByText('Turn stopped at the token limit')
    expect(tokenLimit.tagName).toBe('SPAN')
    expect(tokenLimit.closest('[data-reason="max-tokens"]')).not.toBeNull()
    expect(tokenLimit.querySelector('svg')).toBeNull()
    const failed = screen.getByText('Turn failed')
    expect(failed.tagName).toBe('SPAN')
    expect(screen.queryByRole('button', { name: /Turn/ })).toBeNull()
  })

  it('shows localized payment reasons and discloses the structured diagnostic JSON when expanded', () => {
    const diagnostic = '{"message":"Insufficient balance","code":"ACCOUNT_QUOTA","status":402}'
    const failureNode: TimelineNode = {
      kind: 'turn-terminal',
      id: 'turn-terminal:1',
      turn: 1,
      sequence: 3,
      reason: 'error',
      failure: { code: 'INSUFFICIENT_BALANCE', message: 'Insufficient balance', diagnostic },
    }
    expect(transcriptNodeSchema.parse(failureNode)).toEqual(failureNode)
    const originalLanguage = document.documentElement.lang
    document.documentElement.lang = 'zh-CN'
    try {
      render(
        <I18nProvider>
          <Timeline
            sessionId="session-1"
            streaming={false}
            nodes={[
              failureNode,
              {
                kind: 'turn-terminal',
                id: 'turn-terminal:2',
                turn: 2,
                sequence: 5,
                reason: 'error',
                failure: { code: 'PAYMENT_REQUIRED', message: 'Payment required (HTTP 402)' },
              },
            ]}
          />
        </I18nProvider>,
      )

      const balance = screen.getByRole('button', { name: '本轮运行失败：余额不足', expanded: false })
      expect(screen.queryByText(diagnostic)).toBeNull()
      fireEvent.click(balance)
      expect(screen.getByText(diagnostic)).toBeDefined()
      expect(
        screen.getByRole('button', { name: '本轮运行失败：需要付款（HTTP 402）', expanded: false }),
      ).toBeDefined()
    } finally {
      document.documentElement.lang = originalLanguage
      setActiveLocale('en')
    }
  })

  it.each([
    ['RATE_LIMIT', 'Turn failed: The provider is limiting request frequency'],
    ['CONTEXT_WINDOW_EXCEEDED', 'Turn failed: The request exceeds the model’s context window'],
    ['HTTP_403', 'Turn failed: The provider denied access (HTTP 403)'],
    ['HTTP_507', 'Turn failed: The provider request failed (HTTP 507)'],
    ['CUSTOM_PROVIDER_CODE', 'Turn failed'],
  ])('shows the summary for %s and keeps the available diagnostics accessible', (code, label) => {
    const message = 'Provider diagnostic detail'
    render(
      <Timeline
        sessionId="session-1"
        streaming={false}
        nodes={[
          {
            kind: 'turn-terminal',
            id: 'turn-terminal:1',
            turn: 1,
            sequence: 3,
            reason: 'error',
            failure: { code, message },
          },
        ]}
      />,
    )

    const title = screen.getByRole('button', { name: label, expanded: false })
    expect(screen.queryByText(message)).toBeNull()
    fireEvent.click(title)
    expect(screen.getByText(message)).toBeDefined()
    expect(screen.getByText(code)).toBeDefined()
  })

  it('shows the provider failure code and message verbatim once expanded', () => {
    const message = 'workbuddy upstream failed: quota exhausted (http 429)'
    render(
      <Timeline
        sessionId="session-1"
        streaming={false}
        nodes={[
          {
            kind: 'turn-terminal',
            id: 'turn-terminal:1',
            turn: 1,
            sequence: 3,
            reason: 'error',
            failure: { code: 'PI_AI_ERROR', message },
          },
        ]}
      />,
    )

    const label = 'Turn failed: The model request failed in the provider adapter'
    const title = screen.getByRole('button', { name: label, expanded: false })
    // The chevron is decorative; it must not widen the accessible name.
    expect(title.querySelector('svg.dsh-disclosure-chevron')?.getAttribute('aria-hidden')).toBe('true')
    expect(title.textContent).toBe(label)
    const panel = document.getElementById(title.getAttribute('aria-controls') ?? '')
    if (panel === null) throw new Error('Missing turn failure details')
    expect(panel.textContent).toBe('')

    fireEvent.click(title)
    expect(within(panel).getByText(message)).toBeDefined()
    expect(within(panel).getByText('PI_AI_ERROR')).toBeDefined()
    expect(title.closest('[data-reason="error"]')).not.toBeNull()
  })

  it('renders compact message actions and branches from any completed answer', () => {
    const branch = vi.fn()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'First', streaming: false, sequence: 2 },
          { kind: 'assistant-message', id: 'assistant-2', markdown: 'Latest', streaming: false, sequence: 4 },
        ]}
        streaming={false}
        onBranch={branch}
      />,
    )

    const branchButtons = screen.getAllByRole('button', { name: 'Branch into a new conversation' })
    expect(branchButtons).toHaveLength(2)
    expect(branchButtons[0]?.getAttribute('aria-disabled')).toBeNull()
    expect(branchButtons[1]?.getAttribute('aria-disabled')).toBeNull()
    fireEvent.click(branchButtons[0]!)
    fireEvent.click(branchButtons[1]!)
    fireEvent.click(screen.getAllByRole('button', { name: 'Copy' })[1]!)

    expect(branch).toHaveBeenCalledTimes(2)
    expect(branch).toHaveBeenNthCalledWith(1, 2)
    expect(branch).toHaveBeenNthCalledWith(2, 4)
    expect(writeText).toHaveBeenCalledWith('Latest')
  })

  it('keeps a tool call inside one assistant turn and branches through the turn end', () => {
    const branch = vi.fn()
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-before',
            markdown: 'Before the tool.',
            streaming: false,
            sequence: 3,
            turn: 1,
            step: 0,
            turnCompleted: false,
          },
          {
            kind: 'tool',
            id: 'tool:call-1',
            tool: {
              id: 'call-1',
              turn: 1,
              step: 0,
              name: 'read',
              category: 'filesystem',
              title: 'Read',
              status: 'completed',
              inputSummary: 'README.md',
              outputSummary: 'file contents',
              metadata: {},
            },
          },
          {
            kind: 'assistant-message',
            id: 'assistant-after',
            markdown: 'After the tool.',
            streaming: false,
            sequence: 7,
            turnEndSequence: 8,
            turn: 1,
            step: 1,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        onBranch={branch}
      />,
    )

    expect(document.querySelectorAll('.dsh-timeline__card--assistant')).toHaveLength(1)
    expandTools()
    expect(screen.getByText('Before the tool.')).toBeDefined()
    expect(screen.getByText('After the tool.')).toBeDefined()
    const tool = screen.getByRole('button', { name: 'Expand Read details' })
    expect(tool).toBeDefined()
    expect(screen.getByText('Before the tool.').compareDocumentPosition(tool)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(tool.compareDocumentPosition(screen.getByText('After the tool.'))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Branch into a new conversation' }))
    expect(branch).toHaveBeenCalledWith(8)
  })

  it('preserves the order of replies, reasoning, and tools inside one assistant answer', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-before',
            markdown: 'Before the tools.',
            streaming: false,
            turn: 1,
            step: 0,
            turnCompleted: false,
          },
          {
            kind: 'reasoning',
            id: 'reasoning-1',
            markdown: 'First understand the request.',
            streaming: false,
          },
          {
            kind: 'tool',
            id: 'tool:call-1',
            tool: {
              id: 'call-1',
              turn: 1,
              step: 0,
              name: 'read',
              category: 'filesystem',
              title: 'Read',
              status: 'completed',
              inputSummary: 'one',
              metadata: {},
            },
          },
          {
            kind: 'tool',
            id: 'tool:call-2',
            tool: {
              id: 'call-2',
              turn: 1,
              step: 0,
              name: 'search',
              category: 'filesystem',
              title: 'Search',
              status: 'completed',
              inputSummary: 'two',
              metadata: {},
            },
          },
          {
            kind: 'assistant-message',
            id: 'assistant-after',
            markdown: 'After the tools.',
            streaming: false,
            turn: 1,
            step: 1,
            turnCompleted: true,
          },
        ]}
        streaming={false}
      />,
    )

    expect(document.querySelectorAll('.dsh-timeline__card--assistant')).toHaveLength(3)
    const reasoning = screen.getByRole('button', { name: 'Show reasoning' })
    const before = screen.getByText('Before the tools.')
    const tools = screen.getByRole('button', { name: /Called 2 tools/u })
    const after = screen.getByText('After the tools.')
    expect(before.compareDocumentPosition(reasoning)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(reasoning.compareDocumentPosition(tools)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(tools.compareDocumentPosition(after)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('does not merge a later turn into the completed answer before it', () => {
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-turn-1',
            markdown: 'First answer',
            streaming: false,
            turn: 1,
            step: 0,
            turnCompleted: true,
          },
          {
            kind: 'tool',
            id: 'tool:turn-2',
            tool: {
              id: 'call-turn-2',
              turn: 2,
              step: 0,
              name: 'read',
              category: 'filesystem',
              title: 'Read',
              status: 'completed',
              inputSummary: 'next.json',
              metadata: {},
            },
          },
          {
            kind: 'assistant-message',
            id: 'assistant-turn-2',
            markdown: 'Second answer',
            streaming: false,
            turn: 2,
            step: 1,
            turnCompleted: true,
          },
        ]}
        streaming={false}
      />,
    )

    expect(container.querySelectorAll('.dsh-timeline__card--assistant')).toHaveLength(2)
    expect(screen.getByText('First answer')).toBeDefined()
    expect(screen.getByText('Second answer')).toBeDefined()
    expandTools()
    expect(screen.getByRole('button', { name: 'Expand Read details' })).toBeDefined()
  })

  it('sends feedback for the durable message id after collapsing a tool turn', () => {
    const onFeedback = vi.fn()
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-message-real-1',
            markdown: 'Before the tool.',
            streaming: false,
            turn: 1,
            step: 0,
            turnCompleted: true,
          },
          {
            kind: 'tool',
            id: 'tool:call-1',
            tool: {
              id: 'call-1',
              turn: 1,
              step: 0,
              name: 'read',
              category: 'filesystem',
              title: 'Read',
              status: 'completed',
              metadata: {},
            },
          },
          {
            kind: 'assistant-message',
            id: 'final-answer',
            turn: 1,
            step: 1,
            markdown: 'Finished',
            streaming: false,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        onFeedback={onFeedback}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Good response' }))
    expect(onFeedback).toHaveBeenCalledWith('final-answer', 'positive')
  })

  it('closes only the feedback dialog when Escape lands on a message action above the refusal modal', async () => {
    const onFeedbackSubmit = vi.fn()
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-message-feedback-stack',
            markdown: 'Before the tool.',
            streaming: false,
            turn: 1,
            step: 0,
            turnCompleted: true,
          },
          {
            kind: 'tool',
            id: 'tool:read-feedback-stack',
            tool: {
              id: 'call-read-feedback-stack',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
          {
            kind: 'assistant-message',
            id: 'final-answer',
            turn: 1,
            step: 1,
            markdown: 'Finished',
            streaming: false,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
        onFeedbackSubmit={onFeedbackSubmit}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    await screen.findByRole('dialog', { name: 'Unable to open tool output' })

    // The refusal modal declares `aria-modal` but owns no focus trap, so the
    // keyboard can still reach a message action behind it; the feedback dialog
    // is then the innermost surface.
    fireEvent.click(screen.getByRole('button', { name: 'Good response' }))
    await screen.findByRole('dialog', { name: 'Submit feedback' })

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Submit feedback' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Unable to open tool output' })).toBeDefined()
  })

  it('renders a specialized skill row and reveals only its visible result text', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:skill-1',
            tool: {
              id: 'call-skill-1',
              name: 'skill',
              category: 'tool',
              title: 'Tool',
              status: 'completed',
              inputSummary: JSON.stringify({ name: 'editing-cordis-compositions' }),
              outputSummary: JSON.stringify({
                source: { kind: 'tool', callId: 'call-secret' },
                content: [
                  {
                    type: 'tool-result',
                    toolCallId: 'call-secret',
                    content: [
                      { type: 'text', text: '<skill_content>Use the editing workflow.</skill_content>' },
                    ],
                  },
                ],
              }),
              metadata: {},
            },
          },
        ]}
        streaming={false}
      />,
    )

    expandTools()
    const row = document.querySelector<HTMLElement>('[data-tool="skill"]')
    expect(row?.getAttribute('data-variant')).toBe('skill')
    expect(screen.getByText('Skill')).toBeDefined()
    expect(screen.getByText('editing-cordis-compositions')).toBeDefined()
    expect(screen.queryByText('<skill_content>Use the editing workflow.</skill_content>')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Expand Skill details' }))

    expect(screen.getByText('<skill_content>Use the editing workflow.</skill_content>')).toBeDefined()
    expect(document.body.textContent).not.toContain('call-secret')
  })

  it('renders a real-shaped read card and delegates file opening to the host', () => {
    const openLink = vi.fn()
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:read-1',
            tool: {
              id: 'call-read-1',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    expect(screen.getByText('11: export const answer = 42')).toBeDefined()
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    expect(openLink).toHaveBeenCalledWith('src/feature.ts')
  })

  it.each([[false], [true]] as const)(
    'keeps deliveries between the answer and usage (history: %s)',
    (history) => {
      const nodes = [
        {
          kind: 'deliverables',
          id: 'delivery',
          callId: 'present',
          turn: 1,
          files: [
            { path: 'inside.md' },
            { path: '.dsh-artifacts/11111111-1111-4111-8111-111111111111/outside.html' },
          ],
        },
      ] as const
      const { rerender } = render(
        <ReasoningProvider>
          <Timeline nodes={nodes} streaming={true} sessionId="session-1" />
        </ReasoningProvider>,
      )
      rerender(
        <ReasoningProvider key={history ? 'history' : undefined}>
          <Timeline
            nodes={[
              ...nodes,
              {
                kind: 'assistant-message',
                id: 'reply',
                turn: 1,
                markdown: 'Final reply',
                streaming: false,
                turnCompleted: true,
                turnUsage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
              },
            ]}
            streaming={false}
            sessionId="session-1"
          />
        </ReasoningProvider>,
      )
      const reply = screen.getByText('Final reply')
      const usage = within(screen.getByRole('toolbar', { name: 'Message actions' })).getByRole('button', {
        name: 'Turn usage: Usage 15 tok',
      })
      for (const name of ['inside.md', 'outside.html']) {
        expect(
          screen.getByText(name).compareDocumentPosition(usage) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
        expect(
          reply.compareDocumentPosition(screen.getByText(name)) & Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
      }
    },
  )

  it.each([false, true])(
    'offers only a unique same-turn delivery for a missing diff file (ambiguous: %s)',
    async (ambiguous) => {
      const oldPath = '.dsh-artifacts/11111111-1111-4111-8111-111111111111/extract.py'
      const delivered = '.dsh-artifacts/22222222-2222-4222-8222-222222222222/extract.py'
      const openLink = vi.fn().mockRejectedValueOnce(new Error('Missing', { cause: 'fileMissing' }))
      const view = (published: boolean): ReactElement => (
        <ReasoningProvider>
          <Timeline
            changes={
              published
                ? [
                    {
                      changeId: 'upstream:session-1:1:0',
                      sessionId: 'session-1',
                      workspaceFolderId: 'ws',
                      relativePath: oldPath,
                      status: 'modified',
                      additions: 3,
                      deletions: 2,
                      locations: [],
                      evidence: 'filesystemObserved',
                      applicationState: 'appliedObserved',
                      reviewState: 'unreviewed',
                      sourceIds: ['workspace/changes:77'],
                      sourceInteractionIds: [],
                      sourceToolCallIds: [],
                      firstSeenAt: 1,
                      lastSeenAt: 2,
                      identity: {
                        stream: 'mux',
                        sessionId: 'session-1',
                        serverSeq: 77,
                        backendInstanceId: 'host',
                        connectionGeneration: 1,
                      },
                      diffAvailable: true,
                      turn: 1,
                    },
                  ]
                : []
            }
            nodes={[
              {
                kind: 'tool',
                id: 'tool:edit',
                tool: {
                  id: 'edit',
                  name: 'edit',
                  title: 'edit',
                  category: 'edit',
                  status: 'completed',
                  turn: 1,
                  metadata: { card: 'diff' },
                  locations: [{ path: 'tmp.py' }],
                  presentation: {
                    phase: 'result',
                    card: 'diff',
                    title: 'edit',
                    diffs: [{ path: oldPath, oldText: 'a', newText: 'b' }],
                  },
                },
              },
              {
                kind: 'deliverables',
                id: 'delivery',
                callId: 'present',
                turn: 1,
                files: [{ path: delivered }, ...(ambiguous ? [{ path: 'other/extract.py' }] : [])],
              },
              {
                kind: 'assistant-message',
                id: 'reply',
                turn: 1,
                markdown: 'Done',
                streaming: false,
                turnCompleted: true,
              },
            ]}
            streaming={false}
            sessionId="session-1"
            onOpenLink={openLink}
          />
        </ReasoningProvider>
      )
      const { rerender } = render(view(false))
      expect(screen.queryByRole('button', { name: /file.*changed/i })).toBeNull()
      expect(screen.queryByText('tmp.py')).toBeNull()
      expect(screen.getAllByText('extract.py')).toHaveLength(ambiguous ? 2 : 1)
      rerender(view(true))
      fireEvent.click(screen.getByRole('button', { name: /1 file.*changed/i }))
      fireEvent.click(screen.getByRole('button', { name: 'Open current file extract.py' }))
      const dialog = await screen.findByRole('dialog')
      expect(dialog.textContent).not.toContain('.dsh-artifacts')
      expect(openLink.mock.calls).toEqual([[oldPath]])
      const action = within(dialog).queryByRole('button', { name: /Open matching delivery/ })
      if (ambiguous) expect(action).toBeNull()
      else {
        fireEvent.click(action!)
        expect(openLink.mock.calls).toEqual([[oldPath], [delivered]])
      }
    },
  )

  it('renders explicitly delivered files with open and reveal actions', () => {
    const openLink = vi.fn()
    const showInFolder = vi.fn()
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'deliverables',
            id: 'deliverables:call-present',
            sequence: 4,
            turn: 1,
            callId: 'call-present',
            files: [{ path: 'artifacts/report.txt', description: 'Generated report' }],
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
        onShowInFolder={showInFolder}
      />,
    )

    expect(screen.getByRole('region', { name: 'Files ready to open' })).toBeDefined()
    expect(screen.getByText('Generated report')).toBeDefined()
    const open = screen.getByRole('button', { name: 'Open delivered file report.txt' })
    expect(open.title).toBe('artifacts/report.txt\nGenerated report')
    fireEvent.click(open.querySelector('svg')!)
    fireEvent.click(screen.getByRole('button', { name: 'Show delivered file report.txt in folder' }))
    expect(openLink).toHaveBeenCalledWith('artifacts/report.txt')
    expect(showInFolder).toHaveBeenCalledWith('artifacts/report.txt')
  })

  it('keeps a Host file-open refusal in a retryable modal', async () => {
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
      .mockResolvedValueOnce(undefined)
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:read-open-error',
            tool: {
              id: 'call-read-open-error',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeDefined())
    expect(screen.getByText('The editor refused this path.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(openLink).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('returns focus to the tool link after the Host file-open refusal closes', async () => {
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:read-open-focus',
            tool: {
              id: 'call-read-open-focus',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    const trigger = screen.getByTitle('src/feature.ts')
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog')
    // The modal takes the keyboard in the commit that inserts it: an outside
    // click or an Escape must not be able to land behind it.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Dismiss error' }))

    // The modal is `aria-modal`, so the keyboard has to come back to the link
    // the user was on — the timeline can recycle that row while it is up.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('returns focus to the tool link after a second refusal, not to the retry control', async () => {
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('first refusal'))
      .mockRejectedValueOnce(new Error('second refusal'))
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:read-open-retry-focus',
            tool: {
              id: 'call-read-open-retry-focus',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    const trigger = screen.getByTitle('src/feature.ts')
    fireEvent.click(trigger)
    await screen.findByRole('dialog')

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('second refusal')).toBeDefined())

    // The retry remounts the dialog; the row control that started the open is
    // still the element the keyboard belongs to once the refusal is dismissed.
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps the keyboard on the control the user chose when the timeline re-renders under the modal', async () => {
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
    const node: TimelineNode = {
      kind: 'tool',
      id: 'tool:read-open-rerender',
      tool: {
        id: 'call-read-open-rerender',
        name: 'read',
        category: 'read',
        title: 'Read feature.ts',
        status: 'completed',
        presentation: {
          phase: 'result',
          card: 'read',
          path: 'src/feature.ts',
          offset: 11,
          lines: [{ number: 11, text: 'export const answer = 42' }],
          totalLines: 42,
          lang: 'ts',
        },
        metadata: {},
      },
    }
    const view = render(
      <Timeline sessionId="session-1" nodes={[node]} streaming={false} onOpenLink={openLink} />,
    )
    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    const dialog = await screen.findByRole('dialog')
    const retry = within(dialog).getByRole('button', { name: 'Retry' })
    retry.focus()
    expect(document.activeElement).toBe(retry)

    // The agent keeps streaming behind the modal, so the timeline re-renders
    // while it is up. The dialog's own focus handling belongs to its mount:
    // re-running it would drag the keyboard off whatever the user had reached.
    view.rerender(<Timeline sessionId="session-1" nodes={[node]} streaming={true} onOpenLink={openLink} />)

    expect(document.activeElement).toBe(retry)
  })

  it('keeps the refusal modal when a nested surface already consumed the Escape key', async () => {
    const consumed = vi.fn()
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
    render(
      // Models the composer's slash menu and the other React-level Escape
      // consumers: their handler runs at the root container, before the window
      // listener the refusal modal owns, and marks the key as consumed.
      <div
        onKeyDown={(event) => {
          if (event.key !== 'Escape') return
          consumed()
          event.preventDefault()
        }}
      >
        <Timeline
          sessionId="session-1"
          nodes={[
            {
              kind: 'tool',
              id: 'tool:read-open-consumed',
              tool: {
                id: 'call-read-open-consumed',
                name: 'read',
                category: 'read',
                title: 'Read feature.ts',
                status: 'completed',
                presentation: {
                  phase: 'result',
                  card: 'read',
                  path: 'src/feature.ts',
                  offset: 11,
                  lines: [{ number: 11, text: 'export const answer = 42' }],
                  totalLines: 42,
                  lang: 'ts',
                },
                metadata: {},
              },
            },
          ]}
          streaming={false}
          onOpenLink={openLink}
        />
      </div>,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    await screen.findByRole('dialog')

    fireEvent.keyDown(screen.getByRole('button', { name: 'Dismiss error' }), { key: 'Escape' })

    expect(consumed).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('dialog')).toBeDefined()
  })

  it('leaves the refusal modal unmounted while a retry the Host has not answered yet is in flight', async () => {
    // Falsified hypothesis: Escape could tear down the modal during an
    // in-flight retry. The retry itself clears the refusal, so there is no
    // surface for Escape to dismiss; the failure comes back with the second
    // message and the keyboard still dismisses that one.
    let settle: (() => void) | undefined
    const openLink = vi
      .fn<(_: string) => Promise<void>>()
      .mockRejectedValueOnce(new Error('The editor refused this path.'))
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            settle = () => reject(new Error('second refusal'))
          }),
      )
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:read-open-busy',
            tool: {
              id: 'call-read-open-busy',
              name: 'read',
              category: 'read',
              title: 'Read feature.ts',
              status: 'completed',
              presentation: {
                phase: 'result',
                card: 'read',
                path: 'src/feature.ts',
                offset: 11,
                lines: [{ number: 11, text: 'export const answer = 42' }],
                totalLines: 42,
                lang: 'ts',
              },
              metadata: {},
            },
          },
        ]}
        streaming={false}
        onOpenLink={openLink}
      />,
    )

    expandTools()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Read details' }))
    fireEvent.click(screen.getByTitle('src/feature.ts'))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()

    await act(async () => {
      settle?.()
      await Promise.resolve()
    })
    expect(screen.getByText('second refusal')).toBeDefined()

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('shows a compact activity phrase instead of message actions while an answer is streaming', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: 'In progress',
            streaming: true,
            sequence: 2,
          },
        ]}
        streaming={true}
        onBranch={() => undefined}
      />,
    )

    expect(screen.getByRole('status')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Branch into a new conversation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()
  })

  it('keeps a settled step in activity state until the durable turn end arrives', () => {
    const nodes: readonly TimelineNode[] = [
      {
        kind: 'assistant-message',
        id: 'assistant-1',
        markdown: 'Waiting for the turn boundary',
        streaming: false,
        sequence: 2,
        turn: 1,
        step: 0,
      },
    ]
    const view = render(
      <Timeline
        sessionId="session-1"
        nodes={nodes}
        streaming={true}
        activeTurn={1}
        onBranch={() => undefined}
      />,
    )

    expect(screen.getByRole('status')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Branch into a new conversation' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()

    view.rerender(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: 'Waiting for the turn boundary',
            streaming: false,
            sequence: 2,
            turn: 1,
            step: 0,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        onBranch={() => undefined}
      />,
    )
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Branch into a new conversation' })).toBeDefined()
  })

  it('does not treat a settled answer as active when the session is idle', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: 'Completed answer',
            streaming: false,
            sequence: 4,
            turn: 1,
            step: 1,
            turnCompleted: true,
          },
        ]}
        streaming={false}
        running={false}
        activeTurn={1}
        onBranch={() => undefined}
      />,
    )

    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('button', { name: 'Copy' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Branch into a new conversation' })).toBeDefined()
  })

  it('opens the matching retry in the trajectory inspector', () => {
    const nodes: TimelineNode[] = [
      { kind: 'user-message', id: 'user', markdown: 'Run' },
      {
        kind: 'retry',
        id: 'retry:abc',
        turn: 1,
        step: 2,
        attempt: 1,
        state: 'scheduled',
        message: 'Unavailable',
      },
    ]
    const openRetry = vi.fn<(id: string) => void>()
    const view = render(<Timeline sessionId="s1" nodes={nodes} streaming={false} onOpenRetry={openRetry} />)
    fireEvent.click(screen.getByRole('button', { name: 'View retry in trajectory' }))
    expect(openRetry).toHaveBeenCalledWith('retry:abc')
    view.rerender(
      <TrajectoryView
        sessionId="s1"
        nodes={nodes}
        streaming={false}
        initialRecordId={openRetry.mock.calls[0]?.[0]}
      />,
    )
    expect(screen.getByLabelText('Record #2 details').textContent).toContain('Unavailable')
  })

  it('shows compact results inline with expandable summaries and keeps retries in toolbar notifications', () => {
    const nodes: readonly TimelineNode[] = [
      {
        kind: 'retry',
        id: 'retry:retry-1',
        turn: 1,
        step: 1,
        attempt: 3,
        state: 'scheduled',
        message: 'rate limited',
      },
      {
        kind: 'compaction',
        id: 'compaction:c1',
        compaction: {
          id: 'c1',
          phase: 'end',
          summary: 'Kept the task list.',
          replacedCount: 12,
          estimatedTokens: 8_400,
        },
      },
      {
        kind: 'compaction',
        id: 'compaction:c2',
        compaction: { id: 'c2', phase: 'end' },
      },
      {
        kind: 'notice',
        id: 'notice:compact',
        commandName: 'compact',
        level: 'error',
        text: 'Compaction could not produce a useful summary.',
      },
    ]

    render(<Timeline sessionId="session-1" nodes={nodes} streaming={false} />)

    expect(screen.queryByText(/Retrying \(attempt 3\)/u)).toBeNull()
    expect(screen.queryByText(/rate limited/u)).toBeNull()
    expect(screen.getByText('12 entries · ~8.4K tokens')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Preview summary' }))
    const preview = screen.getByRole('dialog', { name: 'Context compaction summary' })
    expect(within(preview).getByText('Kept the task list.')).toBeDefined()
    fireEvent.click(within(preview).getByRole('button', { name: 'Close' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText('end')).toBeNull()
    expect(screen.getAllByText('Context compaction')).toHaveLength(2)
    expect(screen.getByRole('alert').textContent).toContain('Compaction could not produce a useful summary.')
    const toggle = screen.getByRole('button', { name: /Context compaction/u, expanded: false })
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Kept the task list.')).toBeDefined()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })

  it('renders text attachments as compact file items instead of Markdown bodies', () => {
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'user-1',
            markdown: '概括文件内容',
            attachments: [{ name: '思路4.md' }],
          },
        ]}
        streaming={false}
      />,
    )

    expect(screen.getByText('概括文件内容')).toBeDefined()
    expect(screen.getByText('思路4.md')).toBeDefined()
    expect(container.querySelector('[data-file-icon="markdown"]')).not.toBeNull()
    expect(screen.queryByText('Attached file: 思路4.md')).toBeNull()
  })

  it('uses file type icons for sent file and captured contexts, keeping generic icons for images and unknown files', () => {
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'user-1',
            markdown: 'Use these files',
            attachments: [
              { name: 'src/AutomationEditor.tsx' },
              { name: 'notes.unknown' },
              { name: 'photo.png', mimeType: 'image/png' },
              { name: 'src/main.ts:14-22', previewText: 'const captured = true' },
              { name: 'captured.unknown:1-2', previewText: 'unknown captured text' },
            ],
          },
        ]}
        streaming={false}
      />,
    )

    const staticItems = [...container.querySelectorAll<HTMLElement>('.dsh-timeline__attachment--static')]
    expect(staticItems).toHaveLength(3)
    expect(staticItems[0]?.querySelector('[data-file-icon="react"]')).not.toBeNull()
    expect(staticItems[0]?.textContent).toBe('src/AutomationEditor.tsx')
    expect(staticItems[0]?.title).toBe('src/AutomationEditor.tsx')
    for (const fallback of [staticItems[1], staticItems[2]]) {
      expect(fallback?.querySelector('[data-file-icon]')).toBeNull()
      expect(fallback?.querySelector('.dsh-icon')).not.toBeNull()
    }

    const legacyItems = [...container.querySelectorAll<HTMLElement>('.dsh-message-context')]
    expect(legacyItems).toHaveLength(2)
    expect(legacyItems[0]?.querySelector('summary [data-file-icon="typescript"]')).not.toBeNull()
    expect(legacyItems[0]?.querySelector('summary .dsh-code-context__name')).toBeNull()
    expect(legacyItems[0]?.querySelector('summary > span:not(.dsh-file-icon)')?.textContent).toBe(
      'src/main.ts:14-22',
    )
    expect(legacyItems[1]?.querySelector('summary [data-file-icon]')).toBeNull()
    expect(legacyItems[1]?.querySelector('summary .dsh-icon')).not.toBeNull()
  })

  it('renders subagent tool details as labeled content instead of raw protocol JSON', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'tool',
            id: 'tool:call-1',
            tool: {
              id: 'call-1',
              name: 'subagent',
              category: 'tool',
              title: 'Tool',
              status: 'completed',
              inputSummary: JSON.stringify({
                description: '子代理功能演示任务',
                prompt: '列出喜欢的语言并完成计算。',
              }),
              outputSummary: JSON.stringify({
                source: { kind: 'tool', callId: 'call-secret' },
                content: [
                  {
                    type: 'tool-result',
                    toolCallId: 'call-secret',
                    content: [{ type: 'text', text: 'started subagent child-secret-id' }],
                  },
                ],
                role: 'user',
              }),
              metadata: {},
            },
          },
        ]}
        streaming={false}
      />,
    )

    expandTools()
    expect(screen.getByText('Subagent')).toBeDefined()
    expect(screen.getByText('Task · 子代理功能演示任务')).toBeDefined()
    expect(screen.getByText('Completed')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Expand Subagent details' }))
    expect(screen.getByText('Instructions')).toBeDefined()
    expect(screen.getByText('列出喜欢的语言并完成计算。')).toBeDefined()
    expect(screen.getByText('Subagent started successfully.')).toBeDefined()
    expect(screen.queryByText(/call-secret/u)).toBeNull()
    expect(screen.queryByText(/"source"/u)).toBeNull()
  })

  it('keeps producer-owned context out of the Chat surface', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'user-message',
            id: 'context-1',
            markdown: 'Injected context should not appear as a chat bubble.',
            source: 'plugin',
          },
        ]}
        streaming={false}
      />,
    )

    expect(screen.queryByText('Injected context should not appear as a chat bubble.')).toBeNull()
  })

  it('labels Agent Team activity states instead of printing the protocol values', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'team',
            id: 'team:member:team-1:member-1',
            activity: {
              kind: 'member',
              id: 'team:member:team-1:member-1',
              teamId: 'team-1',
              memberId: 'member-1',
              name: 'Planner',
              phase: 'provisioning',
            },
          },
          {
            kind: 'team',
            id: 'team:task:team-1:task-1',
            activity: {
              kind: 'task',
              id: 'team:task:team-1:task-1',
              teamId: 'team-1',
              taskId: 'task-1',
              subject: 'Inspect the contract',
              status: 'in_progress',
              blockedByCount: 0,
              writeScopeCount: 1,
            },
          },
          {
            kind: 'team',
            id: 'team:message:queued:team-1:message-1',
            activity: {
              kind: 'message.queued',
              id: 'team:message:queued:team-1:message-1',
              teamId: 'team-1',
              messageId: 'message-1',
              senderName: 'Planner',
              targetId: 'member-2',
              delivery: 'wakeup',
              content: 'Take the next task',
            },
          },
        ]}
        streaming={false}
      />,
    )

    // `provisioning`, `in_progress` and `wakeup` are wire identifiers, not
    // labels: rendering them verbatim puts the raw protocol value (and an
    // English-only string) into both interfaces.
    expect(screen.queryByText('provisioning')).toBeNull()
    expect(screen.queryByText('in_progress')).toBeNull()
    expect(screen.queryByText('wakeup')).toBeNull()
    expect(screen.getByText('Provisioning')).toBeDefined()
    expect(screen.getByText('In progress')).toBeDefined()
    expect(screen.getByText('Queued')).toBeDefined()
    expect(screen.getByText('Wakes the target')).toBeDefined()
  })

  it('shows a delivered peer message with its body, target and mode', () => {
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'team',
            id: 'team:message:team-1:team-message-1',
            activity: {
              kind: 'message.delivered',
              id: 'team:message:delivered:team-1:team-message-1',
              teamId: 'team-1',
              messageId: 'team-message-1',
              senderName: 'Planner',
              targetId: 'member-2',
              delivery: 'quiet',
              content: 'Take the next task',
            },
          },
        ]}
        streaming={false}
      />,
    )

    // The receipt acknowledges a message that was already shown; the row keeps
    // the body it carried, names the target, and reports the delivery mode as a
    // label instead of leaving the internal message id as the card's text.
    expect(screen.getByText('Delivered')).toBeDefined()
    expect(screen.getByText('Take the next task')).toBeDefined()
    expect(screen.getByText('To member-2')).toBeDefined()
    expect(screen.getByText('Delivered quietly')).toBeDefined()
    expect(screen.queryByText('team-message-1')).toBeNull()
  })

  it('renders a peer message body as prose and names its sender', () => {
    const body = 'Rebase the branch on main and report back.\nLeave the migration scripts alone.'
    render(
      <Timeline
        sessionId="session-1"
        nodes={[
          {
            kind: 'team',
            id: 'team:message:team-1:team-message-1',
            activity: {
              kind: 'message.queued',
              id: 'team:message:queued:team-1:team-message-1',
              teamId: 'team-1',
              messageId: 'team-message-1',
              senderName: 'planner',
              targetId: 'member-1',
              content: body,
            },
          },
        ]}
        streaming={false}
      />,
    )

    // The host admits a peer body far past one line, so the row renders it as
    // prose — the event title style ends every line in an ellipsis — and names
    // the sender, since the id and the target alone leave the reader guessing
    // who asked for what.
    const rendered = screen.getByText(/Rebase the branch on main/u)
    expect(rendered.className).toBe('dsh-timeline__event-body')
    expect(rendered.textContent).toBe(body)
    expect(screen.getByText('From planner')).toBeDefined()
    expect(screen.getByText('To member-1')).toBeDefined()
  })
})

function resizeEntry(target: Element, width: number, height: number): ResizeObserverEntry {
  return {
    target,
    contentRect: { width, height } as DOMRectReadOnly,
  } as ResizeObserverEntry
}

describe('Timeline transcript copy fallback', () => {
  afterEach(cleanup)

  it('copies the addressed row as Markdown when the menu Copy has no selection', () => {
    const { container } = render(
      <Timeline
        sessionId="session-1"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'run it' },
          {
            kind: 'assistant-message',
            id: 'assistant-1',
            markdown: '## Done\n\n- one',
            streaming: false,
            turn: 1,
          },
        ]}
        streaming={false}
      />,
    )

    const row = container.querySelector<HTMLElement>('[data-transcript-message-id="assistant-1"]')
    expect(row).not.toBeNull()
    fireEvent.contextMenu(row!)

    const written: string[] = []
    const event = new Event('copy', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', {
      value: { setData: (type: string, text: string): void => void written.push(`${type}:${text}`) },
    })
    act(() => {
      document.dispatchEvent(event)
    })

    expect(written).toEqual(['text/plain:## Done\n\n- one'])
    expect(event.defaultPrevented).toBe(true)
    expect(screen.getByRole('status').textContent).toBe('Copied')
  })
})

describe('Timeline viewport edge fades', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    cleanup()
  })

  it('tracks top and bottom overflow edges across scroll and resize changes', () => {
    const observers: { callback: ResizeObserverCallback; targets: Element[] }[] = []
    class FakeResizeObserver {
      readonly #record: { callback: ResizeObserverCallback; targets: Element[] }
      constructor(callback: ResizeObserverCallback) {
        this.#record = { callback, targets: [] }
        observers.push(this.#record)
      }
      observe(target: Element): void {
        this.#record.targets.push(target)
      }
      unobserve(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal('ResizeObserver', FakeResizeObserver)

    const { container } = render(
      <Timeline
        sessionId="session-fade"
        nodes={[
          { kind: 'user-message', id: 'user-1', markdown: 'hello' },
          { kind: 'assistant-message', id: 'assistant-1', markdown: 'world', streaming: false, turn: 1 },
        ]}
        streaming={false}
      />,
    )

    const shell = container.querySelector<HTMLElement>('.dsh-timeline-shell')
    const viewport = container.querySelector<HTMLElement>('.dsh-timeline')
    expect(shell).not.toBeNull()
    expect(viewport).not.toBeNull()

    const clientHeight = 300
    let scrollHeight = 200
    Object.defineProperty(viewport!, 'clientHeight', { configurable: true, get: () => clientHeight })
    Object.defineProperty(viewport!, 'scrollHeight', { configurable: true, get: () => scrollHeight })

    const triggerResize = (): void => {
      for (const observer of observers) {
        if (observer.targets.includes(viewport!))
          observer.callback([resizeEntry(viewport!, 320, clientHeight)], {} as ResizeObserver)
      }
    }

    // No overflow: both edge fades stay hidden.
    viewport!.scrollTop = 0
    triggerResize()
    expect(shell!.dataset.fadeTop).toBe('false')
    expect(shell!.dataset.fadeBottom).toBe('false')

    // Overflowing at top: only bottom fades.
    scrollHeight = 900
    viewport!.scrollTop = 0
    triggerResize()
    expect(shell!.dataset.fadeTop).toBe('false')
    expect(shell!.dataset.fadeBottom).toBe('true')

    // Scrolled into the middle: both edges fade.
    viewport!.scrollTop = 240
    fireEvent.scroll(viewport!)
    expect(shell!.dataset.fadeTop).toBe('true')
    expect(shell!.dataset.fadeBottom).toBe('true')

    // Scrolled to the bottom: only top fades.
    viewport!.scrollTop = 600
    fireEvent.scroll(viewport!)
    expect(shell!.dataset.fadeTop).toBe('true')
    expect(shell!.dataset.fadeBottom).toBe('false')
  })
})
