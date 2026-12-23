// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reduceTimeline, type TimelineNode, type TimelineState } from '@dsh-vscode/timeline'
import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import { I18nProvider, setActiveLocale } from '../../i18n.js'
import { Timeline } from './Timeline.js'

const originalLanguage = document.documentElement.lang
const firstNotice = '**Check the inbox** and report.'
const secondNotice = 'Run the evening summary.'
const firstTime = new Date(2026, 11, 21, 17, 30).getTime()
const secondTime = new Date(2026, 11, 22, 9, 5).getTime()

/** Two automated Turns as durable user/schedule notifications with their replies. */
function automatedSession(): TimelineState {
  const events = [
    {
      type: 'message.user',
      sessionId: 'automation',
      messageId: 'trigger-1',
      source: 'schedule',
      time: firstTime,
      markdown: firstNotice,
    },
    { type: 'turn.started', sessionId: 'automation', turn: 1, time: firstTime + 100 },
    {
      type: 'message.completed',
      sessionId: 'automation',
      messageId: 'reply-1',
      markdown: 'First report.',
      turn: 1,
      step: 1,
      time: firstTime + 1_000,
    },
    {
      type: 'turn.ended',
      sessionId: 'automation',
      turn: 1,
      reason: 'completed',
      time: firstTime + 10_000,
    },
    {
      type: 'message.user',
      sessionId: 'automation',
      messageId: 'trigger-2',
      source: 'schedule',
      time: secondTime,
      markdown: secondNotice,
    },
    { type: 'turn.started', sessionId: 'automation', turn: 2, time: secondTime + 100 },
    {
      type: 'message.completed',
      sessionId: 'automation',
      messageId: 'reply-2',
      markdown: 'Second report.',
      turn: 2,
      step: 1,
      time: secondTime + 1_000,
    },
    {
      type: 'turn.ended',
      sessionId: 'automation',
      turn: 2,
      reason: 'completed',
      time: secondTime + 8_000,
    },
  ] as const
  return events.reduce<TimelineState>(
    (state, event, sequence) => reduceTimeline(state, { event, sequence }),
    { sessionId: 'automation', nodes: [], lastSequence: -1 },
  )
}

function timeline(layout: 'classic' | 'focused', state: TimelineState): ReactElement {
  return (
    <ConversationLayoutProvider initialLayout={layout}>
      <I18nProvider>
        <Timeline
          sessionId="automation"
          nodes={state.nodes}
          streaming={false}
          turnDurations={state.turnDurations}
        />
      </I18nProvider>
    </ConversationLayoutProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  localStorage.clear()
  document.documentElement.lang = originalLanguage
  setActiveLocale('en')
})

describe('automation trigger cards', () => {
  it.each(['classic', 'focused'] as const)(
    'shows each automation trigger with its calendar clock before its reply in %s layout',
    (layout) => {
      vi.useFakeTimers()
      vi.setSystemTime(new Date(2026, 11, 23, 18, 0).getTime())
      document.documentElement.lang = 'en'
      const state = automatedSession()
      expect(state.nodes.filter((node) => node.kind === 'user-message')).toMatchObject([
        { id: 'trigger-1', source: 'schedule', messageTime: firstTime },
        { id: 'trigger-2', source: 'schedule', messageTime: secondTime },
      ])
      render(timeline(layout, state))

      const triggers = screen.getAllByRole('button', { name: /Automation task/u })
      expect(triggers).toHaveLength(2)
      const [first, second] = triggers
      if (first === undefined || second === undefined) throw new Error('Expected two triggers')
      const firstReply = screen.getByText('First report.')
      const secondReply = screen.getByText('Second report.')
      expect(first.getAttribute('aria-expanded')).toBe('false')
      expect(second.getAttribute('aria-expanded')).toBe('false')
      expect(within(first).getByText('Automation task')).toBeDefined()
      expect(within(second).getByText('Automation task')).toBeDefined()
      expect(first.querySelector('svg')).not.toBeNull()
      expect(first.querySelector('time')?.textContent).toBe('12/21 17:30')
      expect(first.querySelector('time')?.getAttribute('dateTime')).toBe(new Date(firstTime).toISOString())
      expect(second.querySelector('time')?.textContent).toBe('12/22 09:05')
      expect(first.closest('section')?.classList.contains('dsh-timeline__task-message--automation')).toBe(
        true,
      )
      expect(first.compareDocumentPosition(firstReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(firstReply.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(second.compareDocumentPosition(secondReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

      // The trigger content is disclosed on demand rather than injected as plain conversation text.
      expect(screen.queryByText('Check the inbox')).toBeNull()
      expect(screen.queryByText('Run the evening summary.')).toBeNull()
      fireEvent.click(first)
      expect(first.getAttribute('aria-expanded')).toBe('true')
      const panel = screen.getByRole('region', { name: 'Automation task' })
      expect(within(panel).getByText('This notification triggered this response.')).toBeDefined()
      expect(within(panel).getByText('Check the inbox').tagName).toBe('STRONG')
      const disclosure = document.getElementById(first.getAttribute('aria-controls') ?? '')
      expect(disclosure?.getAttribute('data-open')).toBe('true')
      expect(disclosure?.hasAttribute('inert')).toBe(false)
      expect(screen.queryByText('Run the evening summary.')).toBeNull()
      fireEvent.click(first)
      expect(first.getAttribute('aria-expanded')).toBe('false')
      expect(disclosure?.getAttribute('data-open')).toBe('false')
      expect(disclosure?.hasAttribute('inert')).toBe(true)
      expect(screen.queryByText('Check the inbox')).toBeNull()
    },
  )

  it('localizes the trigger title, explanation, and date in the Chinese transcript', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 23, 18, 0).getTime())
    document.documentElement.lang = 'zh-CN'
    render(timeline('focused', automatedSession()))
    const matches = screen.getAllByRole('button', { name: /自动化任务/u })
    expect(matches).toHaveLength(2)
    const first = matches[0]
    if (first === undefined) throw new Error('Expected an automation trigger')
    expect(within(first).getByText('自动化任务')).toBeDefined()
    expect(first.querySelector('time')?.textContent).toBe('12月21日 17:30')
    expect(screen.getByText('First report.')).toBeDefined()
    fireEvent.click(first)
    const panel = screen.getByRole('region', { name: '自动化任务' })
    expect(within(panel).getByText('这条通知触发了本轮回复。')).toBeDefined()
    expect(within(panel).getByText('Check the inbox').tagName).toBe('STRONG')
  })

  it.each([undefined, Number.NaN])('keeps a trigger readable when its timestamp is %s', (messageTime) => {
    const node: TimelineNode = {
      kind: 'user-message',
      id: 'trigger-undated',
      source: 'schedule',
      markdown: 'Run the backup.',
      ...(messageTime === undefined ? {} : { messageTime }),
    }
    render(<Timeline sessionId="automation" nodes={[node]} streaming={false} />)
    const trigger = screen.getByRole('button', { name: 'Automation task', expanded: false })
    expect(trigger.querySelector('time')).toBeNull()
    fireEvent.click(trigger)
    expect(screen.getByRole('region', { name: 'Automation task' }).textContent).toContain('Run the backup.')
  })
})
