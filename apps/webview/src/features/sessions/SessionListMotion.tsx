import { Component, createRef, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import { motionScale, subscribeToMotion } from '../../app/motion.js'

const items =
  '.dsh-session-switcher__list > li, .dsh-session-switcher__workspaces > div, ' +
  '.dsh-workspace-browser__current-header, .dsh-workspace-browser__heading, ' +
  '.dsh-workspace-browser__row, .dsh-workspace-browser__label, ' +
  '.dsh-session-switcher__group-header, .dsh-session-switcher__archived-toggle, ' +
  '.dsh-session-switcher__group-label, .dsh-session-switcher__empty'
const concealed = '.dsh-disclosure[data-open="false"], .dsh-session-switcher__list--leaving'

interface Position {
  readonly layoutTop: number
  readonly visualTop: number
  readonly left: number
  readonly width: number
  readonly visible: boolean
}

function layoutTop(element: HTMLElement, scroller: HTMLElement): number {
  let top = 0
  for (let node: HTMLElement | null = element; node !== null && node !== scroller;) {
    top += node.offsetTop
    const offsetParent: Element | null = node.offsetParent
    node = offsetParent instanceof HTMLElement ? offsetParent : null
  }
  return top
}

function measure(scroller: HTMLElement): Map<HTMLElement, Position> {
  const frame = scroller.getBoundingClientRect()
  const scale = (scroller.offsetWidth > 0 && frame.width / scroller.offsetWidth) || 1
  const positions = new Map<HTMLElement, Position>()
  for (const element of scroller.querySelectorAll<HTMLElement>(items)) {
    if (element.closest(concealed) !== null) continue
    const bounds = element.getBoundingClientRect()
    positions.set(element, {
      layoutTop: layoutTop(element, scroller),
      visualTop: (bounds.top - frame.top) / scale + scroller.scrollTop,
      left: (bounds.left - frame.left) / scale,
      width: bounds.width / scale,
      visible: bounds.height > 0 && bounds.bottom > frame.top && bounds.top < frame.bottom,
    })
  }
  return positions
}

/** Bridge list changes using the on-screen positions from before React updates the rows. */
export class SessionListMotion extends Component<
  { readonly children: ReactNode },
  object,
  Map<HTMLElement, Position> | null
> {
  private readonly scroller = createRef<HTMLDivElement>()
  private readonly animations = new Map<HTMLElement, Animation>()
  private unsubscribe: (() => void) | undefined

  override componentDidMount(): void {
    this.unsubscribe = subscribeToMotion(() => {
      if (motionScale() === 0) this.cancelMotion()
    })
  }

  override getSnapshotBeforeUpdate(): Map<HTMLElement, Position> | null {
    const scroller = this.scroller.current
    return scroller !== null && motionScale() > 0 && typeof scroller.animate === 'function'
      ? measure(scroller)
      : null
  }

  override componentDidUpdate(
    _props: { readonly children: ReactNode },
    _state: object,
    before: Map<HTMLElement, Position> | null,
  ): void {
    const scroller = this.scroller.current
    if (scroller === null || before === null) return
    const style = getComputedStyle(scroller)
    const duration = Number.parseFloat(style.getPropertyValue('--dsh-motion-base-disclosure')) * motionScale()
    if (!(duration > 0)) return
    const timing: KeyframeAnimationOptions = {
      duration,
      easing: style.getPropertyValue('--dsh-motion-ease-disclosure').trim() || 'ease',
      fill: 'backwards',
    }
    const after = measure(scroller)
    for (const [element, position] of after) {
      const previous = before.get(element)
      if (previous === undefined) {
        if (position.visible && element.closest('.dsh-disclosure[data-moving="true"]') === null)
          this.animate(element, [{ opacity: 0 }, { opacity: 1 }], timing)
        continue
      }
      if (previous.layoutTop === position.layoutTop || (!previous.visible && !position.visible)) continue
      // Normal layout positions ignore any animation that is still in progress.
      this.animations.get(element)?.cancel()
      const offset = previous.visualTop - position.layoutTop
      if (Math.abs(offset) >= 1)
        this.animate(element, [{ transform: `translateY(${offset}px)` }, { transform: 'none' }], timing)
    }
    for (const [element, position] of before) {
      if (element.isConnected || element.tagName !== 'LI' || !position.visible) continue
      // Keep a paint-only copy while the rows below slide into the gap.
      const overlay = document.createElement('ul')
      overlay.className = 'dsh-session-switcher__list dsh-session-switcher__list--leaving'
      overlay.setAttribute('aria-hidden', 'true')
      overlay.inert = true
      overlay.style.top = `${position.visualTop}px`
      overlay.style.left = `${position.left}px`
      overlay.style.width = `${position.width}px`
      overlay.append(element.cloneNode(true))
      scroller.append(overlay)
      this.animate(overlay, [{ opacity: 1 }, { opacity: 0 }], timing, () => overlay.remove())
    }
  }

  override componentWillUnmount(): void {
    this.unsubscribe?.()
    this.cancelMotion()
  }

  override render(): ReactElement {
    return (
      <div
        className="dsh-session-switcher__results"
        ref={this.scroller}
        onClickCapture={this.measureDisclosureViewport}
      >
        {this.props.children}
      </div>
    )
  }

  private readonly measureDisclosureViewport = (event: MouseEvent<HTMLDivElement>): void => {
    if (!(event.target instanceof Element) || motionScale() === 0) return
    const trigger = event.target.closest('button[aria-expanded][aria-controls]')
    const disclosure = document.getElementById(trigger?.getAttribute('aria-controls') ?? '')
    const scroller = event.currentTarget
    const panel = scroller.parentElement
    if (panel === null || !disclosure?.classList.contains('dsh-disclosure') || !scroller.contains(disclosure))
      return

    // A short popup can still grow to its limit. A docked list already has its final viewport.
    const maxPanelHeight = Number.parseFloat(getComputedStyle(panel).maxHeight)
    const panelGrowth = Number.isFinite(maxPanelHeight) ? Math.max(0, maxPanelHeight - panel.offsetHeight) : 0
    const frame = scroller.getBoundingClientRect()
    const scale = (scroller.offsetWidth > 0 && frame.width / scroller.offsetWidth) || 1
    const disclosureTop = (disclosure.getBoundingClientRect().top - frame.top) / scale
    const available = Math.max(0, scroller.clientHeight + panelGrowth - Math.max(0, disclosureTop))
    disclosure.style.setProperty('--dsh-session-disclosure-motion-height', `${available}px`)
  }

  private animate(
    element: HTMLElement,
    frames: Keyframe[],
    timing: KeyframeAnimationOptions,
    onFinished?: () => void,
  ): void {
    const animation = element.animate(frames, timing)
    this.animations.set(element, animation)
    const clear = (): void => {
      if (this.animations.get(element) === animation) this.animations.delete(element)
      onFinished?.()
    }
    void animation.finished.then(clear, clear)
  }

  private cancelMotion(): void {
    for (const animation of this.animations.values()) animation.cancel()
    this.animations.clear()
  }
}
