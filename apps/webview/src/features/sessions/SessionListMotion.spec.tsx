// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import { SessionListMotion } from './SessionListMotion.js'

const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalAnimate === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  else Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate)
})

function list(titles: readonly string[]): ReactElement {
  return (
    <SessionListMotion>
      <ul className="dsh-session-switcher__list">
        {titles.map((title) => (
          <li key={title}>{title}</li>
        ))}
      </ul>
    </SessionListMotion>
  )
}

it.each([false, true])('handles row removal with reduced motion set to %s', async (reduce) => {
  vi.stubGlobal('matchMedia', () => ({ matches: reduce }))
  let finish!: () => void
  const finished = new Promise<void>((resolve) => {
    finish = resolve
  })
  const animate = vi.fn((_frames: Keyframe[], _timing: KeyframeAnimationOptions) => ({
    cancel: vi.fn(),
    finished,
  }))
  Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })
  const view = render(list(['Archived chat', 'Remaining chat']))
  const scroller = view.container.querySelector<HTMLElement>('.dsh-session-switcher__results')!
  const removed = view.getByText('Archived chat')
  const remaining = view.getByText('Remaining chat')
  scroller.style.setProperty('--dsh-motion-base-disclosure', '180ms')
  const easing = 'cubic-bezier(0.2, 0.4, 0.3, 1)'
  scroller.style.setProperty('--dsh-motion-ease-disclosure', easing)
  vi.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 200))
  vi.spyOn(removed, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 40))
  vi.spyOn(remaining, 'offsetTop', 'get').mockImplementation(() => (removed.isConnected ? 40 : 0))
  vi.spyOn(remaining, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(0, remaining.offsetTop, 300, 40),
  )

  view.rerender(list(['Remaining chat']))
  expect(removed.isConnected).toBe(false)
  if (reduce) {
    expect(animate).not.toHaveBeenCalled()
    return
  }
  const overlay = scroller.querySelector('.dsh-session-switcher__list--leaving')
  expect(overlay?.getAttribute('aria-hidden')).toBe('true')
  expect(overlay?.textContent).toBe('Archived chat')
  expect(animate.mock.calls[0]?.[0]).toEqual([{ transform: 'translateY(40px)' }, { transform: 'none' }])
  expect(animate.mock.calls[0]?.[1].duration).toBeCloseTo(243)
  expect(animate.mock.calls[0]?.[1].easing).toBe(easing)
  expect(animate).toHaveBeenCalledWith([{ opacity: 1 }, { opacity: 0 }], expect.any(Object))
  finish()
  await finished
  expect(overlay?.isConnected).toBe(false)
})
