import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useMotionScale } from '../../app/motion.js'

// Keep streamed text on its own clock so panel motion does not stretch the visible steps.
const FADE_DURATION_MS = 500
const FADE_STAGE_COUNT = 30 // Keep in sync with the highlight rules in 03-markdown.css.
const INITIAL_TAIL_LENGTH = 160
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const FADE_STAGES = Array.from({ length: FADE_STAGE_COUNT }, (_, index) => `dsh-stream-fade-${index}`)

interface FadeBatch {
  readonly start: number
  readonly end: number
  readonly arrivedAt: number
}

interface TimedRange {
  readonly range: AbstractRange
  readonly arrivedAt: number
}

export function useStreamingTextFade(
  contentRef: RefObject<HTMLDivElement | null>,
  renderedTail: string,
  streaming: boolean,
  enabled: boolean,
): void {
  const reduceMotion = useMotionScale() === 0
  const previous = useRef<
    | {
        readonly element: Element
        readonly text: string
        readonly batches: readonly FadeBatch[]
        readonly streaming: boolean
      }
    | undefined
  >(undefined)

  useLayoutEffect(() => {
    if (!streaming && previous.current === undefined) return

    const registry = globalThis.CSS?.highlights
    if (
      !enabled ||
      reduceMotion ||
      registry === undefined ||
      typeof Highlight !== 'function' ||
      window.matchMedia?.('(forced-colors: active)').matches === true
    ) {
      previous.current = undefined
      return
    }

    let paragraph = contentRef.current?.lastElementChild ?? null
    if (paragraph?.matches('[data-dsh-markdown-tail]') && paragraph.lastElementChild === null) {
      paragraph = paragraph.previousElementSibling
    }
    while (
      paragraph?.matches(
        '[data-dsh-markdown-tail], [data-dsh-markdown-frozen], blockquote, ul, ol, li:has(> :last-child:is(p, ul, ol))',
      )
    ) {
      paragraph = paragraph.lastElementChild
    }
    if (!paragraph?.matches('p, li')) {
      previous.current = undefined
      return
    }

    const text = paragraph.textContent ?? ''
    const prior = previous.current
    const now = performance.now()
    const append = prior !== undefined && text.startsWith(prior.text)
    const batches = append ? prior.batches.filter(({ arrivedAt }) => now - arrivedAt < FADE_DURATION_MS) : []
    let start = append ? prior.text.length : text.length
    const precedingParagraph =
      prior?.streaming === true && !append
        ? (paragraph.previousElementSibling ??
          paragraph.closest('[data-dsh-markdown-tail]')?.previousElementSibling?.lastElementChild)
        : undefined
    const appendedParagraph =
      precedingParagraph?.matches('p, li') === true &&
      prior !== undefined &&
      prior.text !== '' &&
      precedingParagraph.textContent?.startsWith(prior.text) === true

    if ((streaming && prior === undefined) || appendedParagraph) {
      // Bound the fade when a reply first mounts or a new paragraph arrives.
      const tailStart = Math.max(0, text.length - INITIAL_TAIL_LENGTH)
      start = graphemes.segment(text).containing(tailStart)?.index ?? tailStart
    }
    // A completed Markdown parse can remount the final paragraph while it is
    // still fading. Keep its original times, and only fade new text at the
    // transition out of streaming, not on later decoration updates.
    if (start < text.length && (streaming || prior?.streaming === true))
      batches.push({ start, end: text.length, arrivedAt: now })
    const playback =
      streaming || batches.length > 0 ? { element: paragraph, text, batches, streaming } : undefined
    previous.current = playback
    if (batches.length === 0) return

    // Streaming Markdown may replace the paragraph DOM. Remap the pending
    // ranges to the new text nodes without restarting their fade.
    const ranges = collectBatchRanges(paragraph, batches)
    if (ranges.length === 0) return

    const active = new Map<AbstractRange, Highlight>()
    let frame: number | undefined
    const paint = (timestamp: number): void => {
      for (const { range, arrivedAt } of ranges) {
        const elapsed = Math.max(0, timestamp - arrivedAt)
        const stage = isRangeStillValid(contentRef.current, range)
          ? FADE_STAGES[Math.floor((elapsed * FADE_STAGE_COUNT) / FADE_DURATION_MS)]
          : undefined
        let highlight = stage === undefined ? undefined : registry.get(stage)
        if (stage !== undefined && highlight === undefined) {
          highlight = new Highlight()
          registry.set(stage, highlight)
        }
        const current = active.get(range)
        if (current === highlight) continue
        current?.delete(range)
        active.delete(range)
        if (highlight !== undefined) {
          highlight.add(range)
          active.set(range, highlight)
        }
      }
      frame = active.size > 0 ? window.requestAnimationFrame(paint) : undefined
      if (frame === undefined && !streaming && previous.current === playback) previous.current = undefined
    }
    paint(now)
    return () => {
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      for (const [range, highlight] of active) highlight.delete(range)
    }
  }, [contentRef, renderedTail, streaming, enabled, reduceMotion])
}

function isRangeStillValid(root: HTMLElement | null, range: AbstractRange): boolean {
  if (root === null || !root.contains(range.startContainer)) return false
  const len = range.endContainer.textContent?.length ?? 0
  return range.endOffset <= len
}

function collectBatchRanges(container: Element, batches: readonly FadeBatch[]): TimedRange[] {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
  const ranges: TimedRange[] = []
  const canUseStaticRange = typeof StaticRange === 'function'
  let offset = 0
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const length = node.textContent?.length ?? 0
    if (node.parentElement?.closest('a, code, .katex, [data-dsh-link]') === null) {
      for (const batch of batches) {
        const startInNode = Math.max(batch.start - offset, 0)
        const endInNode = Math.min(batch.end - offset, length)
        if (startInNode >= endInNode) continue
        let range: AbstractRange
        if (canUseStaticRange) {
          range = new StaticRange({
            startContainer: node,
            startOffset: startInNode,
            endContainer: node,
            endOffset: endInNode,
          })
        } else {
          const live = new Range()
          live.setStart(node, startInNode)
          live.setEnd(node, endInNode)
          range = live
        }
        ranges.push({ range, arrivedAt: batch.arrivedAt })
      }
    }
    offset += length
  }
  return ranges
}
