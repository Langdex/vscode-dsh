import { useLayoutEffect, useRef, type ReactElement } from 'react'

/** Sliding background thumb that tracks the pressed button inside a segmented control. */
export function SegmentThumb({ activeKey }: { readonly activeKey: string | undefined }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null)
  const animatedRef = useRef(false)

  useLayoutEffect(() => {
    const thumb = ref.current
    if (thumb === null) return
    const group = thumb.parentElement
    if (group === null) return

    let frame: number | undefined
    const armAnimation = (): void => {
      if (animatedRef.current || frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        animatedRef.current = true
        thumb.dataset.animated = 'true'
      })
    }

    const align = (): void => {
      const active = group.querySelector<HTMLButtonElement>(
        '.dsh-settings__segment-item[aria-pressed="true"], .dsh-settings__segment-item[aria-selected="true"]',
      )
      if (active === null || active.offsetWidth <= 0 || active.offsetHeight <= 0) {
        delete group.dataset.thumb
        delete thumb.dataset.visible
        return
      }
      thumb.style.setProperty('--dsh-segment-x', `${active.offsetLeft}px`)
      thumb.style.setProperty('--dsh-segment-y', `${active.offsetTop}px`)
      thumb.style.setProperty('--dsh-segment-width', `${active.offsetWidth}px`)
      thumb.style.setProperty('--dsh-segment-height', `${active.offsetHeight}px`)
      group.dataset.thumb = 'ready'
      thumb.dataset.visible = 'true'
      armAnimation()
    }

    align()

    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(align)
    if (observer !== undefined) {
      observer.observe(group)
      for (const button of group.querySelectorAll<HTMLButtonElement>('.dsh-settings__segment-item'))
        observer.observe(button)
    }

    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [activeKey])

  return <span ref={ref} className="dsh-settings__segment-thumb" aria-hidden="true" />
}
