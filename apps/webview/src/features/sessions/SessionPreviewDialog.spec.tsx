// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppStore } from '../../app/store.js'
import { SessionPreviewDialog } from './SessionPreviewDialog.js'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('SessionPreviewDialog', () => {
  it('shows a cross-workspace transcript as read-only without pinning or opening actions', async () => {
    const onClose = vi.fn()
    const request = vi.fn<AppStore['workspaceBrowser']>((action) => {
      expect(action).toBe('preview')
      return Promise.resolve({
        items: [
          { id: 'user-1', role: 'user', text: 'Review the release checklist.' },
          { id: 'assistant-1', role: 'assistant', text: 'All checks look ready.' },
          { id: 'tool-1', role: 'tool', text: 'Internal tool record' },
        ],
        hasMore: false,
      })
    })
    render(
      <SessionPreviewDialog
        workspace={{ id: 'workspace-two', name: 'Other project', canOpen: true, canPin: false }}
        session={{ id: 'remote-session', title: 'Remote review' }}
        request={request}
        allowOpen={false}
        onClose={onClose}
      />,
    )

    const dialog = await screen.findByRole('dialog', { name: 'Remote review' })
    const notice = document.getElementById(dialog.getAttribute('aria-describedby') ?? '')
    expect(notice?.textContent).toContain('Read-only preview')
    expect(notice?.textContent).not.toContain('Pin to This Window')
    await within(dialog).findByText('Review the release checklist.')
    expect(within(dialog).getByText('All checks look ready.')).toBeDefined()
    expect(within(dialog).queryByText('Internal tool record')).toBeNull()
    expect(dialog.querySelector('footer')).toBeNull()
    expect(within(dialog).getAllByRole('button')).toHaveLength(1)
    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith('preview', 'workspace-two', 'remote-session', undefined)

    fireEvent.click(within(dialog).getByRole('button'))
    expect(onClose).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(request.mock.calls.some(([action]) => action === 'open')).toBe(false))
  })

  it('shows collapsed automation trigger cards with local clocks before each reply', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 11, 23, 18, 0).getTime())
    const firstTime = new Date(2026, 11, 21, 17, 30).getTime()
    const secondTime = new Date(2026, 11, 22, 9, 5).getTime()
    const request = vi.fn<AppStore['workspaceBrowser']>(() =>
      Promise.resolve({
        items: [
          {
            id: 'trigger-1',
            role: 'automation-trigger',
            time: firstTime,
            text: '**Plan dinner** and keep it simple.',
          },
          { id: 'reply-1', role: 'assistant', text: 'Tonight: garlic noodles.' },
          {
            id: 'trigger-2',
            role: 'automation-trigger',
            time: secondTime,
            text: 'Share the evening summary.',
          },
          { id: 'reply-2', role: 'assistant', text: 'Summary delivered.' },
        ],
        hasMore: false,
      }),
    )
    render(
      <SessionPreviewDialog
        workspace={{ id: 'workspace-two', name: 'Other project', canOpen: true }}
        session={{ id: 'automation-session', title: 'Automation dinner' }}
        request={request}
        onClose={() => undefined}
      />,
    )

    const dialog = await screen.findByRole('dialog', { name: 'Automation dinner' })
    const firstReply = await within(dialog).findByText('Tonight: garlic noodles.')
    const secondReply = within(dialog).getByText('Summary delivered.')
    const triggers = within(dialog).getAllByRole('button', { name: /Automation task/u })
    expect(triggers).toHaveLength(2)
    const [first, second] = triggers
    if (first === undefined || second === undefined) throw new Error('Expected two triggers')
    expect(first.getAttribute('aria-expanded')).toBe('false')
    expect(second.getAttribute('aria-expanded')).toBe('false')
    expect(within(first).getByText('Automation task')).toBeDefined()
    expect(first.querySelector('time')?.textContent).toBe('12/21 17:30')
    expect(first.querySelector('time')?.getAttribute('dateTime')).toBe(new Date(firstTime).toISOString())
    expect(second.querySelector('time')?.textContent).toBe('12/22 09:05')
    expect(first.closest('section')?.classList.contains('dsh-timeline__task-message--automation')).toBe(true)
    expect(first.compareDocumentPosition(firstReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(firstReply.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(second.compareDocumentPosition(secondReply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    // Only the assistant replies are conversation bubbles; trigger content waits for disclosure.
    expect(dialog.querySelectorAll('article')).toHaveLength(2)
    expect(within(dialog).queryByText('Plan dinner')).toBeNull()
    expect(within(dialog).queryByText('Share the evening summary.')).toBeNull()
    expect(within(dialog).queryByText('This notification triggered this response.')).toBeNull()
    fireEvent.click(first)
    expect(first.getAttribute('aria-expanded')).toBe('true')
    const panel = within(dialog).getByRole('region', { name: 'Automation task' })
    expect(within(panel).getByText('This notification triggered this response.')).toBeDefined()
    expect(within(panel).getByText('Plan dinner').tagName).toBe('STRONG')
    const disclosure = document.getElementById(first.getAttribute('aria-controls') ?? '')
    expect(disclosure?.getAttribute('data-open')).toBe('true')
    expect(disclosure?.hasAttribute('inert')).toBe(false)
    expect(within(dialog).queryByText('Share the evening summary.')).toBeNull()
    fireEvent.click(first)
    expect(first.getAttribute('aria-expanded')).toBe('false')
    expect(disclosure?.getAttribute('data-open')).toBe('false')
    expect(within(dialog).queryByText('Plan dinner')).toBeNull()
    expect(request).toHaveBeenCalledWith('preview', 'workspace-two', 'automation-session', undefined)
  })
})
