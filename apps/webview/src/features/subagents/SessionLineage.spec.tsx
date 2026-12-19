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
