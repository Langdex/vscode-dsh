import { useEffect, useRef, useState, type CSSProperties, type ReactElement, type RefObject } from 'react'

const sourceSelector = '[data-quote-source]'
const controlSelector = 'button, summary, [data-reference-kind], [inert], [aria-hidden="true"]'
const edge = 6
const buttonHeight = 32

function quoteSource(node: Node): Element | null {
  const element = node instanceof Element ? node : node.parentElement
  if (element === null || element.closest(controlSelector) !== null) return null
  return element.closest(sourceSelector)
}

function readQuote(
  viewport: HTMLElement,
): { readonly range: Range; readonly source: Element; readonly text: string } | undefined {
  const selection = viewport.ownerDocument.getSelection()
  if (selection === null || selection.isCollapsed || selection.rangeCount !== 1) return undefined
  const range = selection.getRangeAt(0)
  const source = quoteSource(range.startContainer)
  if (source === null || !viewport.contains(source) || quoteSource(range.endContainer) !== source)
    return undefined
  const text = selection.toString()
  return text.trim() === '' ? undefined : { range, source, text }
}

interface QuotePosition {
  readonly left: number
  readonly top: number
}

export function SelectionQuoteAction({
  viewportRef,
  label,
  onQuote,
}: {
  readonly viewportRef: RefObject<HTMLDivElement | null>
  readonly label: string
  readonly onQuote: (text: string) => boolean
}): ReactElement | null {
  const [position, setPosition] = useState<QuotePosition>()
  const buttonRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    if (viewport === null) return
    const shell = viewport.parentElement
    if (shell === null) return
    const document = viewport.ownerDocument
    const window = document.defaultView
    if (window === null) return
    let frame = 0
    let selecting = false
    let dismissed = false

    const measure = (): void => {
      frame = 0
      const quote = selecting || dismissed ? undefined : readQuote(viewport)
      if (quote === undefined) {
        setPosition(undefined)
        return
      }
      const bounds = viewport.getBoundingClientRect()
      const origin = shell.getBoundingClientRect()
      const workLog = quote.source.closest('.dsh-focused-turn__process')?.getBoundingClientRect()
      const top = Math.max(bounds.top, workLog?.top ?? bounds.top, 0)
      const bottom = Math.min(bounds.bottom, workLog?.bottom ?? bounds.bottom, window.innerHeight)
      const left = Math.max(bounds.left, workLog?.left ?? bounds.left, 0)
      const right = Math.min(bounds.right, workLog?.right ?? bounds.right, window.innerWidth)
      const rect = Array.from(quote.range.getClientRects()).find(
        (item) =>
          item.width > 0 && item.top < bottom && item.bottom > top && item.left < right && item.right > left,
      )
      if (rect === undefined || bottom - top < buttonHeight + edge * 2) {
        setPosition(undefined)
        return
      }
      const above = rect.top - edge - buttonHeight
      const next = {
        left: (Math.max(left, rect.left) + Math.min(right, rect.right)) / 2 - origin.left,
        top: (above >= top ? above : Math.min(rect.bottom + edge, bottom - buttonHeight - edge)) - origin.top,
      }
      setPosition((current) => (current?.left === next.left && current.top === next.top ? current : next))
    }
    const schedule = (): void => {
      if (frame === 0) frame = window.requestAnimationFrame(measure)
    }
    const selectionChange = (): void => {
      dismissed = false
      schedule()
    }
    const pointerDown = (event: PointerEvent): void => {
      if (!(event.target instanceof Node) || buttonRef.current?.contains(event.target) === true) return
      selecting = viewport.contains(event.target)
      dismissed = true
      setPosition(undefined)
    }
    const pointerEnd = (): void => {
      selecting = false
      schedule()
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || buttonRef.current === null || event.defaultPrevented) return
      dismissed = true
      if (document.activeElement === buttonRef.current) viewport.focus({ preventScroll: true })
      setPosition(undefined)
      event.preventDefault()
    }
    document.addEventListener('selectionchange', selectionChange)
    document.addEventListener('pointerdown', pointerDown, true)
    document.addEventListener('pointerup', pointerEnd, true)
    document.addEventListener('pointercancel', pointerEnd, true)
    document.addEventListener('keydown', escape)
    viewport.addEventListener('scroll', schedule, { capture: true, passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    observer?.observe(viewport)
    return () => {
      window.cancelAnimationFrame(frame)
      observer?.disconnect()
      document.removeEventListener('selectionchange', selectionChange)
      document.removeEventListener('pointerdown', pointerDown, true)
      document.removeEventListener('pointerup', pointerEnd, true)
      document.removeEventListener('pointercancel', pointerEnd, true)
      document.removeEventListener('keydown', escape)
      viewport.removeEventListener('scroll', schedule, true)
    }
  }, [viewportRef])

  if (position === undefined) return null
  return (
    <button
      ref={buttonRef}
      type="button"
      className="dsh-selection-quote"
      style={{ '--quote-anchor': `${position.left}px`, top: position.top } as CSSProperties}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        const viewport = viewportRef.current
        const quote = viewport === null ? undefined : readQuote(viewport)
        if (quote !== undefined && onQuote(quote.text))
          viewport?.ownerDocument.getSelection()?.removeAllRanges()
        setPosition(undefined)
      }}
    >
      {label}
    </button>
  )
}
