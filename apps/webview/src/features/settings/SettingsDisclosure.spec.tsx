// @vitest-environment jsdom

import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { SettingsDisclosure } from './SettingsDisclosure.js'

it('keeps the closing panel visible for the transition and resets the draft on reopen', () => {
  const { container, rerender } = render(
    <SettingsDisclosure id="panel" open>
      <input aria-label="Draft" />
    </SettingsDisclosure>,
  )
  const panel = container.querySelector<HTMLDivElement>('#panel')!
  panel.style.transitionDuration = '200ms'
  const draft = screen.getByRole('textbox', { name: 'Draft' })
  fireEvent.change(draft, { target: { value: 'Unsaved value' } })

  rerender(
    <SettingsDisclosure id="panel" open={false}>
      {null}
    </SettingsDisclosure>,
  )
  expect(panel.getAttribute('data-moving')).toBe('true')
  expect(panel.hasAttribute('inert')).toBe(true)
  expect(panel.contains(draft)).toBe(true)
  expect(screen.queryByRole('textbox', { name: 'Draft' })).toBeNull()

  rerender(
    <SettingsDisclosure id="panel" open>
      <input aria-label="Draft" />
    </SettingsDisclosure>,
  )
  const reopenedDraft = screen.getByRole('textbox', { name: 'Draft' })
  expect(reopenedDraft).not.toBe(draft)
  expect(reopenedDraft).toHaveProperty('value', '')
})

it('reveals the open form only after its height transition finishes', async () => {
  const onOpened = vi.fn()
  const { container, rerender } = render(
    <SettingsDisclosure id="panel" open={false} onOpened={onOpened}>
      <input aria-label="Form field" />
    </SettingsDisclosure>,
  )
  const panel = container.querySelector<HTMLDivElement>('#panel')!
  let finishTransition!: () => void
  const transition = new Promise<void>((resolve) => {
    finishTransition = resolve
  })
  Object.defineProperty(panel, 'getAnimations', {
    value: () => [{ finished: transition }],
  })

  rerender(
    <SettingsDisclosure id="panel" open onOpened={onOpened}>
      <input aria-label="Form field" />
    </SettingsDisclosure>,
  )
  expect(onOpened).not.toHaveBeenCalled()
  await act(async () => {
    finishTransition()
    await transition
  })
  expect(onOpened).toHaveBeenCalledTimes(1)
})
