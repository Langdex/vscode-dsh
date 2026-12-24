// @vitest-environment jsdom

import { useState, type ReactElement } from 'react'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { I18nProvider } from '../../i18n.js'
import { ClockPicker } from './ClockPicker.js'

afterEach(cleanup)

interface HarnessProps {
  readonly initial?: string
  readonly showSeconds?: boolean
}

function Harness({ initial = '14:04:00', showSeconds = true }: HarnessProps): ReactElement {
  const [value, setValue] = useState(initial)
  return (
    <>
      <ClockPicker label="Time" value={value} showSeconds={showSeconds} onChange={setValue} />
      <span data-testid="clock-value">{value}</span>
    </>
  )
}

function renderClock(props: HarnessProps = {}): void {
  render(
    <I18nProvider>
      <Harness {...props} />
    </I18nProvider>,
  )
}

function displayedValue(): string | null {
  return screen.getByTestId('clock-value').textContent
}

describe('ClockPicker', () => {
  it('opens above a low trigger and closes if the editor becomes busy', () => {
    const picker = (disabled: boolean): ReactElement => (
      <I18nProvider>
        <ClockPicker label="Time" value="14:04:00" disabled={disabled} onChange={() => undefined} />
      </I18nProvider>
    )
    const view = render(picker(false))
    const trigger = screen.getByRole('button', { name: 'Time: 14:04:00' })
    trigger.getBoundingClientRect = () => new DOMRect(40, window.innerHeight - 40, 100, 30)
    fireEvent.click(trigger)
    const popup = screen.getByRole('dialog')
    expect(popup.style.position).toBe('fixed')
    expect(popup.dataset.flipY).toBe('true')
    expect(popup.style.bottom).toBe('48px')
    view.rerender(picker(true))
    expect(screen.queryByRole('dialog')).toBeNull()
    view.rerender(picker(false))
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('opens a three-column clock and updates hours, minutes and seconds without closing', () => {
    renderClock()
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: 'Time: 14:04:00' })
    expect(trigger.getAttribute('aria-haspopup')).toBe('dialog')
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(trigger.getAttribute('aria-controls')).toBeNull()
    expect(trigger.querySelector('.dsh-automation-clock__icon')).not.toBeNull()
    expect(document.querySelector('input[type="time"]')).toBeNull()

    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const dialog = screen.getByRole('dialog', { name: 'Time' })
    expect(trigger.getAttribute('aria-controls')).toBe(dialog.id)
    const hour = within(dialog).getByRole('listbox', { name: 'Hour' })
    const minute = within(dialog).getByRole('listbox', { name: 'Minute' })
    const second = within(dialog).getByRole('listbox', { name: 'Second' })
    expect(within(hour).getAllByRole('option')).toHaveLength(24)
    expect(within(minute).getAllByRole('option')).toHaveLength(60)
    expect(within(second).getAllByRole('option')).toHaveLength(60)
    expect(within(hour).getByRole('option', { name: '14' }).getAttribute('aria-selected')).toBe('true')
    expect(within(minute).getByRole('option', { name: '04' }).getAttribute('aria-selected')).toBe('true')
    expect(within(second).getByRole('option', { name: '00' }).getAttribute('aria-selected')).toBe('true')
    expect(document.activeElement).toBe(within(hour).getByRole('option', { name: '14' }))

    fireEvent.click(within(second).getByRole('option', { name: '15' }))
    expect(displayedValue()).toBe('14:04:15')
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('button', { name: 'Time: 14:04:15' })).toBe(trigger)
    expect(within(second).getByRole('option', { name: '15' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(within(hour).getByRole('option', { name: '09' }))
    expect(displayedValue()).toBe('09:04:15')
    fireEvent.click(within(minute).getByRole('option', { name: '30' }))
    expect(displayedValue()).toBe('09:30:15')
    expect(screen.getByRole('button', { name: 'Time: 09:30:15' })).toBe(trigger)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Time' })).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })

  it('omits the seconds column for daily tasks and keeps their stored seconds at zero', () => {
    renderClock({ initial: '14:04:30', showSeconds: false })
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: 'Time: 14:04:00' })
    expect(trigger.querySelector('.dsh-automation-clock__value')?.textContent).toBe('14:04:00')

    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Time' })
    const columns = within(dialog).getAllByRole('listbox')
    expect(columns.map((column) => column.getAttribute('aria-label'))).toEqual(['Hour', 'Minute'])
    expect(within(dialog).queryByRole('listbox', { name: 'Second' })).toBeNull()
    const hour = within(dialog).getByRole('listbox', { name: 'Hour' })
    const minute = within(dialog).getByRole('listbox', { name: 'Minute' })
    expect(within(hour).getAllByRole('option')).toHaveLength(24)
    expect(within(minute).getAllByRole('option')).toHaveLength(60)
    expect(within(hour).getByRole('option', { name: '14' }).getAttribute('aria-selected')).toBe('true')
    expect(within(minute).getByRole('option', { name: '04' }).getAttribute('aria-selected')).toBe('true')

    fireEvent.click(within(hour).getByRole('option', { name: '09' }))
    expect(displayedValue()).toBe('09:04:00')
    expect(screen.getByRole('button', { name: 'Time: 09:04:00' })).toBe(trigger)
    fireEvent.click(within(minute).getByRole('option', { name: '15' }))
    expect(displayedValue()).toBe('09:15:00')
    expect(screen.queryByRole('listbox', { name: 'Second' })).toBeNull()

    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog', { name: 'Time' })).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('moves through a column with arrow, Home and End keys and keeps focus on the chosen option', () => {
    renderClock({ initial: '23:59:00' })
    const trigger = screen.getByRole<HTMLButtonElement>('button', { name: 'Time: 23:59:00' })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: 'Time' })
    const hour = within(dialog).getByRole('listbox', { name: 'Hour' })
    const selected = within(hour).getByRole('option', { name: '23' })
    expect(document.activeElement).toBe(selected)

    fireEvent.keyDown(selected, { key: 'ArrowDown' })
    expect(displayedValue()).toBe('00:59:00')
    expect(document.activeElement).toBe(within(hour).getByRole('option', { name: '00' }))

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'ArrowUp' })
    expect(displayedValue()).toBe('23:59:00')
    expect(document.activeElement).toBe(selected)

    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Home' })
    expect(displayedValue()).toBe('00:59:00')
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'End' })
    expect(displayedValue()).toBe('23:59:00')
    expect(screen.getByRole('button', { name: 'Time: 23:59:00' })).toBe(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })
})
