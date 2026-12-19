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
  vi.useRealTimers()
})
describe('sidebar cost meter', () => {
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
