// @vitest-environment jsdom

import { act, cleanup, render, screen } from '@testing-library/react'
import type { CSSProperties, ReactElement } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { ConversationBody } from './ConversationBody.js'

const originalAnimate = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate')

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  if (originalAnimate === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'animate')
  else Object.defineProperty(HTMLElement.prototype, 'animate', originalAnimate)
})

it.each([false, true])(
  'hands off the greeting at a fixed input position (reduced motion: %s)',
  async (reduce) => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduce }))
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 400, 140))
    let finish = (): void => {}
    const finished = new Promise<void>((resolve) => {
      finish = resolve
    })
    const animate = vi.fn(() => ({ cancel: vi.fn(), finished }))
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate })

    const view = (posture: 'draft' | 'session'): ReactElement => (
      <ConversationBody posture={posture}>
        <section
          className="dsh-conversation"
          style={{ '--dsh-motion-base-standard': '180ms' } as CSSProperties}
        >
          {posture === 'draft' ? (
            <div className="dsh-new-chat">
              <h2>Welcome</h2>
            </div>
          ) : (
            <div>Conversation</div>
          )}
          <div className="dsh-compose-area">
            <form className="dsh-unified-composer" key={posture} />
          </div>
        </section>
      </ConversationBody>
    )
    const { container, rerender } = render(view('draft'))
    rerender(view('session'))

    expect(screen.getByText('Conversation')).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Welcome' })).toBeNull()
    expect(animate).toHaveBeenCalledTimes(reduce ? 0 : 1)
    const leaving = container.querySelector('.dsh-new-chat--leaving')
    expect(leaving?.getAttribute('aria-hidden')).toBe(reduce ? undefined : 'true')
    expect(leaving?.textContent).toBe(reduce ? undefined : 'Welcome')
    await act(() => {
      finish()
      return finished
    })
    expect(container.querySelector('.dsh-new-chat--leaving')).toBeNull()
  },
)
