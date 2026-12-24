// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary } from '@dsh-vscode/domain'
import { SessionLineage } from './SessionLineage.js'

function session(partial: Partial<SessionSummary> & { id: string; title: string }): SessionSummary {
  return {
    workspaceId: 'w1',
    blank: false,
    status: 'completed',
    createdAt: '',
    updatedAt: '',
    ...partial,
  }
}

describe('SessionLineage', () => {
  afterEach(() => cleanup())

  it('edits only the current branch and leaves the parent as a navigation button', async () => {
    const onRename = vi.fn().mockResolvedValue(undefined)
    const onOpenSession = vi.fn()
    render(
      <SessionLineage
        active={session({ id: 'fork', title: 'Branch', parentSessionId: 'root' })}
        sessions={[session({ id: 'root', title: 'Root' })]}
        onOpenSession={onOpenSession}
        onRename={onRename}
      />,
    )
    const title = screen.getByRole('button', { name: 'Rename session Branch' })
    fireEvent.click(title)
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Rename session' })
    expect(document.activeElement).toBe(input)
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 6])
    fireEvent.change(input, { target: { value: 'Cancelled' } })
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(onRename).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Rename session Branch' }))
    const next = screen.getByRole('textbox')
    fireEvent.change(next, { target: { value: ' New title ' } })
    fireEvent.keyDown(next, { key: 'Enter', isComposing: true })
    expect(onRename).not.toHaveBeenCalled()
    fireEvent.keyDown(next, { key: 'Enter' })
    expect(onRename).toHaveBeenCalledExactlyOnceWith('fork', 'New title')
    expect(onOpenSession).not.toHaveBeenCalled()
    fireEvent.click(await screen.findByRole('button', { name: 'Open ancestor Root' }))
    expect(onOpenSession).toHaveBeenCalledWith('root')
  })

  it('shows a decorative spinner before the title only while the session is running', () => {
    const active = session({ id: 'root', title: 'VSCode extension' })
    const view = render(<SessionLineage active={active} sessions={[active]} onOpenSession={vi.fn()} />)
    const title = screen.getByTitle('VSCode extension')
    expect(document.querySelector('.dsh-session-running')).toBeNull()

    view.rerender(<SessionLineage running active={active} sessions={[active]} onOpenSession={vi.fn()} />)
    const indicator = document.querySelector('.dsh-session-running')
    expect(indicator).not.toBeNull()
    expect(indicator?.getAttribute('aria-hidden')).toBe('true')
    expect(indicator?.nextElementSibling).toBe(title)
    expect(indicator?.querySelector('svg.dsh-session-running__spinner')).not.toBeNull()
    expect(screen.getByTitle('VSCode extension')).toBe(title)

    view.rerender(
      <SessionLineage running={false} active={active} sessions={[active]} onOpenSession={vi.fn()} />,
    )
    expect(document.querySelector('.dsh-session-running')).toBeNull()
    expect(screen.getByTitle('VSCode extension')).toBe(title)
  })

  it('keeps the spinner before an editable root title while the title is being renamed', () => {
    const active = session({ id: 'root', title: 'VSCode extension' })
    render(
      <SessionLineage
        running
        active={active}
        sessions={[active]}
        onOpenSession={vi.fn()}
        onRename={vi.fn().mockResolvedValue(undefined)}
      />,
    )
    const indicator = document.querySelector('.dsh-session-running')
    const trigger = screen.getByRole('button', { name: 'Rename session VSCode extension' })
    expect(indicator?.nextElementSibling).toBe(trigger)
    expect(trigger.textContent).toBe('VSCode extension')
    fireEvent.click(trigger)
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Rename session' })
    expect(indicator?.nextElementSibling).toBe(input)
    expect(document.activeElement).toBe(input)
  })

  it('places the spinner on the active branch title, never on an ancestor', () => {
    const root = session({ id: 'root', title: 'Root' })
    render(
      <SessionLineage
        running
        active={session({ id: 'fork', title: 'Branch', parentSessionId: 'root' })}
        sessions={[root]}
        onOpenSession={vi.fn()}
        onRename={vi.fn().mockResolvedValue(undefined)}
      />,
    )
    const indicator = document.querySelector('.dsh-session-running')
    const ancestor = screen.getByRole('button', { name: 'Open ancestor Root' })
    expect(ancestor.parentElement?.querySelector('.dsh-session-running')).toBeNull()
    const trigger = screen.getByRole('button', { name: 'Rename session Branch' })
    expect(indicator?.parentElement).toBe(trigger.parentElement)
    expect(indicator?.nextElementSibling).toBe(trigger)
    fireEvent.click(trigger)
    const input = screen.getByRole<HTMLInputElement>('textbox', { name: 'Rename session' })
    expect(indicator?.nextElementSibling).toBe(input)
  })

  it('shows the spinner before a non-editable subagent name while it is running', () => {
    const active = session({ id: 'child', title: 'Child', origin: 'subagent', parentSessionId: 'root' })
    const view = render(
      <SessionLineage
        running
        active={active}
        onRename={vi.fn()}
        activeSubagent={{ id: 'child', label: 'Child', parentSessionId: 'root' }}
        sessions={[session({ id: 'root', title: 'Main session' })]}
        onOpenSession={vi.fn()}
      />,
    )
    const indicator = document.querySelector('.dsh-session-running')
    const current = screen.getByText('Child')
    expect(indicator?.nextElementSibling).toBe(current)
    expect(
      screen
        .getByRole('button', { name: 'Open ancestor Main session' })
        .parentElement?.querySelector('.dsh-session-running'),
    ).toBeNull()
    view.rerender(
      <SessionLineage
        active={active}
        onRename={vi.fn()}
        activeSubagent={{ id: 'child', label: 'Child', parentSessionId: 'root' }}
        sessions={[session({ id: 'root', title: 'Main session' })]}
        onOpenSession={vi.fn()}
      />,
    )
    expect(document.querySelector('.dsh-session-running')).toBeNull()
  })

  it('renders a clickable parent breadcrumb for an active subagent', () => {
    const onOpenSession = vi.fn()
    render(
      <SessionLineage
        active={session({ id: 'child', title: 'Child', origin: 'subagent', parentSessionId: 'root' })}
        onRename={vi.fn()}
        activeSubagent={{ id: 'child', label: 'Child', parentSessionId: 'root' }}
        sessions={[session({ id: 'root', title: 'Main session' })]}
        onOpenSession={onOpenSession}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Open ancestor Main session' }))
    expect(onOpenSession).toHaveBeenCalledWith('root')
    expect(screen.getByText('Child')).toBeDefined()
    expect(screen.queryByRole('button', { name: /Rename session/u })).toBeNull()
  })
})
