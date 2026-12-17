// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SegmentThumb } from './SegmentThumb.js'

function mockBox(
  element: HTMLElement,
  rect: { left: number; top: number; width: number; height: number },
): void {
  Object.defineProperty(element, 'offsetLeft', { configurable: true, get: () => rect.left })
  Object.defineProperty(element, 'offsetTop', { configurable: true, get: () => rect.top })
  Object.defineProperty(element, 'offsetWidth', { configurable: true, get: () => rect.width })
  Object.defineProperty(element, 'offsetHeight', { configurable: true, get: () => rect.height })
}

describe('SegmentThumb', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    cleanup()
  })

  it('positions immediately on mount, enables animation after first paint, and glides on selection change', () => {
    const frames: FrameRequestCallback[] = []
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      frames.push(callback)
      return frames.length
    })
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined)

    const renderGroup = (active: 'en' | 'zh'): ReturnType<typeof render> =>
      render(
        <div className="dsh-settings__segment" role="group">
          <SegmentThumb activeKey={active} />
          <button type="button" className="dsh-settings__segment-item" aria-pressed={active === 'en'}>
            English
          </button>
          <button type="button" className="dsh-settings__segment-item" aria-pressed={active === 'zh'}>
            中文
          </button>
        </div>,
      )

    const view = renderGroup('en')
    const group = view.container.querySelector<HTMLElement>('.dsh-settings__segment')!
    const thumb = view.container.querySelector<HTMLElement>('.dsh-settings__segment-thumb')!
    const [english, chinese] = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('.dsh-settings__segment-item'),
    )
    expect(english).toBeDefined()
    expect(chinese).toBeDefined()

    // Zero-size layout (unmeasured/hidden) keeps static button fallback active.
    expect(group.dataset.thumb).toBeUndefined()
    expect(thumb.dataset.visible).toBeUndefined()

    mockBox(english!, { left: 2, top: 2, width: 64, height: 24 })
    mockBox(chinese!, { left: 68, top: 2, width: 48, height: 24 })

    view.rerender(
      <div className="dsh-settings__segment" role="group">
        <SegmentThumb activeKey="zh" />
        <button type="button" className="dsh-settings__segment-item" aria-pressed={false}>
          English
        </button>
        <button type="button" className="dsh-settings__segment-item" aria-pressed={true}>
          中文
        </button>
      </div>,
    )

    expect(group.dataset.thumb).toBe('ready')
    expect(thumb.dataset.visible).toBe('true')
    expect(thumb.dataset.animated).toBeUndefined()
    expect(thumb.style.getPropertyValue('--dsh-segment-x')).toBe('68px')
    expect(thumb.style.getPropertyValue('--dsh-segment-y')).toBe('2px')
    expect(thumb.style.getPropertyValue('--dsh-segment-width')).toBe('48px')
    expect(thumb.style.getPropertyValue('--dsh-segment-height')).toBe('24px')

    // After first frame, smooth transitions arm for subsequent switches.
    frames.shift()?.(16)
    expect(thumb.dataset.animated).toBe('true')

    view.rerender(
      <div className="dsh-settings__segment" role="group">
        <SegmentThumb activeKey="en" />
        <button type="button" className="dsh-settings__segment-item" aria-pressed={true}>
          English
        </button>
        <button type="button" className="dsh-settings__segment-item" aria-pressed={false}>
          中文
        </button>
      </div>,
    )

    expect(thumb.dataset.animated).toBe('true')
    expect(thumb.style.getPropertyValue('--dsh-segment-x')).toBe('2px')
    expect(thumb.style.getPropertyValue('--dsh-segment-width')).toBe('64px')
  })

  it('tracks role="tab" items using aria-selected="true"', () => {
    const view = render(
      <div className="dsh-settings__segment" role="tablist">
        <SegmentThumb activeKey="installed" />
        <button type="button" role="tab" className="dsh-settings__segment-item" aria-selected={true}>
          Installed
        </button>
        <button type="button" role="tab" className="dsh-settings__segment-item" aria-selected={false}>
          Marketplace
        </button>
      </div>,
    )
    const group = view.container.querySelector<HTMLElement>('.dsh-settings__segment')!
    const thumb = view.container.querySelector<HTMLElement>('.dsh-settings__segment-thumb')!
    const [installed, market] = Array.from(
      view.container.querySelectorAll<HTMLButtonElement>('.dsh-settings__segment-item'),
    )
    mockBox(installed!, { left: 2, top: 2, width: 70, height: 24 })
    mockBox(market!, { left: 74, top: 2, width: 88, height: 24 })

    view.rerender(
      <div className="dsh-settings__segment" role="tablist">
        <SegmentThumb activeKey="market" />
        <button type="button" role="tab" className="dsh-settings__segment-item" aria-selected={false}>
          Installed
        </button>
        <button type="button" role="tab" className="dsh-settings__segment-item" aria-selected={true}>
          Marketplace
        </button>
      </div>,
    )

    expect(group.dataset.thumb).toBe('ready')
    expect(thumb.dataset.visible).toBe('true')
    expect(thumb.style.getPropertyValue('--dsh-segment-x')).toBe('74px')
    expect(thumb.style.getPropertyValue('--dsh-segment-width')).toBe('88px')
  })
})
