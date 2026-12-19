// @vitest-environment jsdom
import type { ReactElement } from 'react'
import { afterEach, describe, it, expect, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { I18nProvider } from '../../i18n.js'
import { SidebarCostMeter } from './SidebarCostMeter.js'

const summary = {
  cost: 0.0469,
  tokens: 900000,
  currency: 'CNY',
  decimals: 4,
  balance: { amount: 4, currency: 'CNY', quickHide: true },
  phase: {
    kind: 'weekend',
    start: Date.parse('2026-12-18T16:00Z'),
    end: Date.parse('2026-12-21T01:00Z'),
    timeZone: 'Asia/Shanghai',
  },
}
const response = { kind: 'plugin.costMeter', summary }
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})
describe('sidebar cost meter', () => {
  it('delays previews, supports direct opening and keeps a selected date after hover', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T09:20Z'))
    const total = { input: 100, output: 300, cacheRead: 200, cacheWrite: 400, calls: 6 }
    const calendar = {
      today: '2026-12-19',
      total,
      days: [
        { ...total, date: '2026-12-18', cost: 0.05 },
        { ...total, date: '2026-12-19', input: 200, cost: 0.18 },
      ],
    }
    const request = vi.fn().mockResolvedValue({ ...response, summary: { ...summary, calendar } })
    render(
      <I18nProvider>
        <SidebarCostMeter request={request} openLink={vi.fn()} />
      </I18nProvider>,
    )
    await act(() => Promise.resolve())
    const trigger = screen.getByRole('button', { name: /Token/ })
    expect(trigger.previousElementSibling?.textContent).toBe('900K tokens')
    expect(trigger.nextElementSibling).toBeNull()
    fireEvent.mouseEnter(trigger)
    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.mouseLeave(trigger)
    act(() => {
      vi.advanceTimersByTime(10)
    })
    expect(screen.queryByRole('dialog')).toBeNull()
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.2)
    fireEvent.mouseEnter(trigger)
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    const dialog = screen.getByRole('dialog')
    const grid = dialog.querySelector('.dsh-usage__grid')
    expect(grid?.getAttribute('data-entrance')).toBe('wave')
    expect(grid?.querySelector('button')?.style.getPropertyValue('--cell-delay')).toBe('0')
    random.mockReturnValue(0.8)
    fireEvent.mouseLeave(trigger)
    fireEvent.mouseEnter(dialog)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(dialog.isConnected).toBe(true)
    expect(dialog.querySelectorAll('[data-date]')).toHaveLength(181)
    const date = screen.getByRole('button', { name: /2026-12-18/ })
    const detail = dialog.querySelector('.dsh-usage__detail')
    fireEvent.mouseEnter(date)
    expect(detail?.textContent).toContain('1,000 tokens')
    expect(detail?.textContent).toContain('0.05')
    fireEvent.pointerDown(date)
    fireEvent.click(date)
    fireEvent.mouseLeave(date)
    fireEvent.mouseLeave(dialog)
    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(date.getAttribute('aria-pressed')).toBe('true')
    expect(dialog.querySelector('.dsh-usage__grid')).toBe(grid)
    expect(grid?.getAttribute('data-entrance')).toBe('wave')
    fireEvent.keyDown(date, { key: 'ArrowUp' })
    expect(document.activeElement?.getAttribute('data-date')).toBe('2026-12-17')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(trigger)
    const reopened = screen.getByRole('dialog')
    expect(reopened.querySelector('.dsh-usage__grid')?.getAttribute('data-entrance')).toBe('ripple')
    expect(
      reopened.querySelector<HTMLElement>('[aria-current="date"]')?.style.getPropertyValue('--cell-delay'),
    ).toBe('0')
    fireEvent.pointerDown(document.body)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('shows a compact summary, masks the balance and removes a disabled plugin', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T09:20Z'))
    const request = vi
      .fn()
      .mockResolvedValueOnce(response)
      .mockResolvedValue({ kind: 'plugin.costMeter', summary: null })
    const openLink = vi.fn().mockResolvedValue(undefined)
    render(
      <I18nProvider>
        <SidebarCostMeter request={request} openLink={openLink} />
      </I18nProvider>,
    )
    await act(() => Promise.resolve())
    expect(screen.getByText(/0\.0469/)).toBeTruthy()
    expect(screen.getByText('900K tokens')).toBeTruthy()
    expect(screen.getByRole('progressbar')).toBeTruthy()
    expect(screen.getByTitle(/09:00/)).toBeTruthy()
    expect(screen.queryByText(/09:00/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }))
    expect(openLink).toHaveBeenCalledWith('https://platform.deepseek.com/usage')
    fireEvent.click(screen.getByText('••••'))
    expect(screen.getByText(/¥4/)).toBeTruthy()
    const about = screen.getByRole('button', { name: /About usage|关于用量/ })
    expect(about.previousElementSibling?.textContent).toMatch(/¥4/)
    fireEvent.click(about)
    expect(screen.getByRole('dialog').textContent).toContain('dsh-cost-meter')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(about)
    fireEvent.click(about)
    fireEvent.click(screen.getByRole('button', { name: /GitHub/ }))
    expect(openLink).toHaveBeenLastCalledWith('https://github.com/han-1413141/dsh-cost-meter')
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => vi.advanceTimersByTimeAsync(60000))
    expect(screen.queryByText('900K tokens')).toBeNull()
  })
  it('keeps two rows and the usage link when the footer already shows the balance', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-19T09:20Z'))
    const request = vi.fn().mockResolvedValue({
      ...response,
      summary: { ...summary, balance: { ...summary.balance, quickHide: false } },
    })
    const openLink = vi.fn().mockResolvedValue(undefined)
    const card = (balance: string): ReactElement => (
      <I18nProvider>
        <SidebarCostMeter request={request} openLink={openLink} wallets={[{ currency: 'CNY', balance }]} />
      </I18nProvider>
    )
    const view = render(card('4.00'))
    await act(() => Promise.resolve())
    expect(view.container.querySelectorAll('.dsh-meter__row')).toHaveLength(2)
    expect(screen.getByRole('button', { name: /About usage|关于用量/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }))
    expect(openLink).toHaveBeenCalledWith('https://platform.deepseek.com/usage')
    view.rerender(card('5.00'))
    expect(screen.getByText(/¥4/)).toBeTruthy()
  })
  it('discards a late response from a previous connection', async () => {
    let complete: (value: unknown) => void = () => {}
    const pending = new Promise((resolve) => {
      complete = resolve
    })
    const request = vi
      .fn()
      .mockReturnValueOnce(pending)
      .mockResolvedValue({ kind: 'plugin.costMeter', summary: null })
    const card = (key: string): ReactElement => (
      <I18nProvider>
        <SidebarCostMeter key={key} request={request} openLink={vi.fn()} />
      </I18nProvider>
    )
    const view = render(card('a'))
    view.rerender(card('b'))
    await act(async () => {
      complete(response)
      await pending
    })
    expect(view.container.textContent).toBe('')
    expect(request).toHaveBeenCalledTimes(2)
  })
})
