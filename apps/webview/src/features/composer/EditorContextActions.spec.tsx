// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { EditorContextActions } from './EditorContextActions.js'

describe('EditorContextActions', () => {
  afterEach(() => cleanup())

  it('pins the current selection from the pencil without capturing a second manual copy', async () => {
    const onCapture = vi.fn()
    const onPinSelection = vi.fn().mockResolvedValue(undefined)
    render(
      <EditorContextActions
        disabled={false}
        availableKinds={['selection', 'symbol']}
        onCapture={onCapture}
        onPinSelection={onPinSelection}
      />,
    )

    expect(screen.queryByRole('button', { name: 'Add current symbol to DSH context' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Add selected text to DSH context' })).toBeNull()
    const action = screen.getByRole('button', {
      name: 'Pin the current selection so it is sent with your prompt',
    })
    fireEvent.click(action)

    await waitFor(() => expect(onPinSelection).toHaveBeenCalledOnce())
    expect(onCapture).not.toHaveBeenCalled()
    expect(action.getAttribute('aria-busy')).toBe('false')
  })

  it('does not expose a toolbar shortcut when the Host only reports file capture or pinning is unavailable', () => {
    const { rerender } = render(
      <EditorContextActions disabled={false} availableKinds={['file']} onCapture={vi.fn()} />,
    )
    expect(screen.queryByRole('button')).toBeNull()

    rerender(<EditorContextActions disabled={false} availableKinds={['selection']} onCapture={vi.fn()} />)
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('reports pin failures without invoking capture and keeps explicit diagnostic capture', async () => {
    const onCapture = vi.fn().mockResolvedValue(undefined)
    const onPinSelection = vi.fn().mockRejectedValue(new Error('CONTEXT_STALE'))
    render(
      <EditorContextActions
        disabled={false}
        availableKinds={['selection', 'diagnostic']}
        onCapture={onCapture}
        onPinSelection={onPinSelection}
      />,
    )

    const pin = screen.getByRole('button', {
      name: 'Pin the current selection so it is sent with your prompt',
    })
    fireEvent.click(pin)
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('Selected text could not be pinned.'),
    )
    expect(onCapture).not.toHaveBeenCalled()
    expect(pin.getAttribute('aria-busy')).toBe('false')
    expect((pin as HTMLButtonElement).disabled).toBe(false)

    const diagnostic = screen.getByRole('button', { name: 'Add current diagnostic to DSH context' })
    fireEvent.click(diagnostic)
    await waitFor(() => expect(onCapture).toHaveBeenCalledWith('diagnostic'))
    expect(onPinSelection).toHaveBeenCalledOnce()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
