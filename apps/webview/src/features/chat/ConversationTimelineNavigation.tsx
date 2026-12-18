import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from 'react'
import type { TranscriptIndexEntry } from '@dsh-vscode/webview-protocol'
import { DEFAULT_UNMEASURED_ROW_WINDOW, useVirtualizedCollection } from '../../components/common/index.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import type { PresentedTimelineNode } from './focused-timeline-projection.js'
import { isInjectedUserTimelineNode } from './timeline-user-text-facts.js'

const MAX_MARKER_HEIGHT = 12
const MIN_MARKER_HEIGHT = 10
// The tick area keeps the height it had when 60 ticks still fit at the old 8 px
// spacing, so a larger minimum spacing shows fewer ticks instead of a taller rail.
// A hovered tick can be 3 px tall, hence the room for partial ticks at either edge.
const MAX_VIEWPORT_HEIGHT = 60 * 8 - 3
const READING_INSET = 24

interface Marker {
  readonly id: string
  readonly rowIndex: number
  readonly prompt: string
  readonly sequence?: number
  reply: string
}

interface Props {
  readonly id: string
  readonly open: boolean
  readonly railRef: RefObject<HTMLElement | null>
  readonly nodes: readonly PresentedTimelineNode[]
  readonly transcriptRef: RefObject<HTMLDivElement | null>
  readonly contentRef: RefObject<HTMLDivElement | null>
  readonly indexEntries: readonly TranscriptIndexEntry[]
  readonly indexLoading: boolean
  readonly indexFailed: boolean
  readonly onRetryIndex: () => void
  readonly jumpState: 'loading' | 'failed' | undefined
  readonly jumpTargetId: string | undefined
  readonly onJump: (nodeId: string, sequence?: number) => void
}

function excerpt(markdown: string): string {
  const text = markdown.trimStart().slice(0, 600).replace(/\s+/gu, ' ').trimEnd()
  return text.length > 220 ? `${text.slice(0, 219).trimEnd()}…` : text
}

function collectMarkers(nodes: readonly PresentedTimelineNode[]): readonly Marker[] {
  const markers: Marker[] = []
  for (const [rowIndex, node] of nodes.entries()) {
    if (node.kind === 'user-message' && !isInjectedUserTimelineNode(node)) {
      markers.push({ id: node.id, rowIndex, prompt: excerpt(node.markdown), reply: '' })
      continue
    }
    const marker = markers.at(-1)
    if (marker === undefined || marker.reply !== '') continue
    const answer = node.kind === 'focused-turn' ? node.answer : node
    if (answer?.kind === 'assistant-message' || answer?.kind === 'assistant-turn')
      marker.reply = excerpt(answer.markdown)
  }
  return markers
}

function nearestMarker(markers: readonly Marker[], rowIndex: number): string | undefined {
  let low = 0
  let high = markers.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (markers[middle]!.rowIndex <= rowIndex) low = middle + 1
    else high = middle
  }
  return markers[Math.max(0, low - 1)]?.id
}

function readingMarker(viewport: HTMLDivElement, markers: readonly Marker[]): string | undefined {
  if (viewport.dataset.scrollFollow === 'pinned') return markers.at(-1)?.id
  const maxOffset = viewport.scrollHeight - viewport.clientHeight
  if (maxOffset > 1 && maxOffset - viewport.scrollTop <= 1) return markers.at(-1)?.id
  const fold = viewport.getBoundingClientRect().top + Math.min(READING_INSET, viewport.clientHeight / 2)
  const rows = viewport.querySelectorAll<HTMLElement>('.dsh-timeline__row[data-index]')
  // Mounted rows are in reading order, but virtualized indexes can have gaps.
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >>> 1
    if (rows[middle]!.getBoundingClientRect().top > fold) high = middle
    else low = middle + 1
  }
  const rowIndex = low === 0 ? -1 : Number(rows[low - 1]!.dataset.index)
  return nearestMarker(markers, rowIndex)
}

function markerKey(marker: Marker): string {
  return marker.id
}

function estimateOverflowMarkerHeight(): number {
  return MIN_MARKER_HEIGHT
}

function sameMarkers(left: readonly Marker[], right: readonly Marker[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i]!
    const b = right[i]!
    if (a.id !== b.id || a.rowIndex !== b.rowIndex || a.prompt !== b.prompt || a.reply !== b.reply) {
      return false
    }
  }
  return true
}

export const ConversationTimelineNavigation = memo(function ConversationTimelineNavigation({
  id,
  open,
  railRef,
  nodes,
  transcriptRef,
  contentRef,
  indexEntries,
  indexLoading,
  indexFailed,
  onRetryIndex,
  jumpState,
  jumpTargetId,
  onJump,
}: Props): ReactElement {
  const { t } = useI18n()
  const stableLoadedMarkersRef = useRef<readonly Marker[]>([])
  const loadedMarkers = useMemo(() => {
    const next = collectMarkers(nodes)
    if (sameMarkers(stableLoadedMarkersRef.current, next)) return stableLoadedMarkersRef.current
    stableLoadedMarkersRef.current = next
    return next
  }, [nodes])
  const loadedMarkersRef = useRef(loadedMarkers)
  loadedMarkersRef.current = loadedMarkers
  const markers = useMemo(() => {
    if (indexEntries.length === 0) return loadedMarkers
    const seen = new Set(loadedMarkers.map((marker) => marker.id))
    const older: Marker[] = []
    for (const entry of indexEntries) {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
      older.push({ ...entry, rowIndex: -1 })
    }
    return [...older, ...loadedMarkers]
  }, [indexEntries, loadedMarkers])
  const markerIndexes = useMemo(() => new Map(markers.map((marker, index) => [marker.id, index])), [markers])
  const scrollRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  const pendingFocus = useRef<string>(undefined)
  const [activeId, setActiveId] = useState<string>()
  const [focusedId, setFocusedId] = useState<string>()
  const [preview, setPreview] = useState<{ id: string; trigger: 'focus' | 'pointer' }>()
  const [availableHeight, setAvailableHeight] = useState(0)
  const [hasMoreAbove, setHasMoreAbove] = useState(false)
  const [hasMoreBelow, setHasMoreBelow] = useState(false)
  const overflow = availableHeight > 0 && markers.length * MIN_MARKER_HEIGHT > availableHeight
  const markerHeight =
    availableHeight === 0 || markers.length === 0
      ? MAX_MARKER_HEIGHT
      : Math.max(MIN_MARKER_HEIGHT, Math.min(MAX_MARKER_HEIGHT, availableHeight / markers.length))
  const activeIndex = activeId === undefined ? -1 : (markerIndexes.get(activeId) ?? -1)
  const jumpIndex = jumpTargetId === undefined ? -1 : (markerIndexes.get(jumpTargetId) ?? -1)
  const focusedIndex = focusedId === undefined ? -1 : (markerIndexes.get(focusedId) ?? -1)
  const previewIndex = preview === undefined ? -1 : (markerIndexes.get(preview.id) ?? -1)
  const getPinnedItemIndex = useCallback(() => focusedIndex, [focusedIndex])
  const virtualized = useVirtualizedCollection({
    items: markers,
    scrollRef,
    enabled: overflow,
    getItemKey: markerKey,
    estimateSize: estimateOverflowMarkerHeight,
    getPinnedItemIndex,
  })
  const renderedIndexes =
    overflow && virtualized.ready
      ? virtualized.virtualItems.map((item) => item.index)
      : (overflow || availableHeight === 0 ? markers.slice(0, DEFAULT_UNMEASURED_ROW_WINDOW) : markers).map(
          (_marker, index) => index,
        )
  const tabStop = renderedIndexes.includes(focusedIndex)
    ? focusedIndex
    : renderedIndexes.includes(activeIndex)
      ? activeIndex
      : renderedIndexes[0]

  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (scroller === null) return
    const measure = (): void => setAvailableHeight(scroller.clientHeight)
    measure()
    let frame: number | undefined
    const observer =
      typeof ResizeObserver === 'undefined'
        ? undefined
        : new ResizeObserver(() => {
            if (frame !== undefined) return
            frame = window.requestAnimationFrame(() => {
              frame = undefined
              measure()
            })
          })
    if (scroller.parentElement !== null) observer?.observe(scroller.parentElement)
    return () => {
      observer?.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [])

  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const hasLoadedMarkers = loadedMarkers.length > 0
  useLayoutEffect(() => {
    const transcript = transcriptRef.current
    const content = contentRef.current
    if (transcript === null || !hasLoadedMarkers) return
    let frame: number | undefined
    const measure = (): void => {
      if (transcript.dataset.scrollFollow === 'pinned') {
        const latestId = loadedMarkersRef.current.at(-1)?.id
        if (latestId === activeIdRef.current) return
        activeIdRef.current = latestId
        setActiveId(latestId)
        return
      }
      if (frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        const currentMarkers = loadedMarkersRef.current
        if (currentMarkers.length > 0) {
          const next = readingMarker(transcript, currentMarkers)
          activeIdRef.current = next
          setActiveId(next)
        }
      })
    }
    measure()
    transcript.addEventListener('scroll', measure, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(transcript)
    if (content !== null) observer?.observe(content)
    return () => {
      transcript.removeEventListener('scroll', measure)
      observer?.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
    }
  }, [contentRef, hasLoadedMarkers, transcriptRef])

  const updateScrollHints = useCallback((): void => {
    const scroller = scrollRef.current
    if (scroller === null) return
    const { scrollTop, scrollHeight, clientHeight } = scroller
    setHasMoreAbove(scrollTop > 1)
    setHasMoreBelow(scrollHeight - clientHeight - scrollTop > 1)
  }, [])

  const scrollMarkerIntoView = useCallback(
    (index: number): void => {
      const scroller = scrollRef.current
      if (scroller === null || index < 0 || !overflow) return
      if (index === markers.length - 1) {
        scroller.scrollTop = scroller.scrollHeight
      } else {
        const top = index * MIN_MARKER_HEIGHT
        if (top < scroller.scrollTop) scroller.scrollTop = top
        else if (top + MIN_MARKER_HEIGHT > scroller.scrollTop + scroller.clientHeight)
          scroller.scrollTop = top + MIN_MARKER_HEIGHT - scroller.clientHeight
      }
      updateScrollHints()
    },
    [markers.length, overflow, updateScrollHints],
  )

  const previousActive = useRef<{ index: number; height: number }>(undefined)
  const previousJump = useRef<{ id: string; index: number; overflow: boolean }>(undefined)
  useLayoutEffect(() => {
    const activeChanged =
      activeIndex !== previousActive.current?.index || availableHeight !== previousActive.current.height
    previousActive.current = { index: activeIndex, height: availableHeight }
    if (jumpTargetId !== undefined && jumpIndex >= 0) {
      const previous = previousJump.current
      const scroller = scrollRef.current
      if (scroller !== null && overflow && previous?.overflow === true && previous.id === jumpTargetId)
        scroller.scrollTop += (jumpIndex - previous.index) * MIN_MARKER_HEIGHT
      previousJump.current = { id: jumpTargetId, index: jumpIndex, overflow }
      scrollMarkerIntoView(jumpIndex)
      return
    }
    previousJump.current = undefined
    if (activeChanged) scrollMarkerIntoView(activeIndex)
  }, [activeIndex, availableHeight, jumpIndex, jumpTargetId, overflow, scrollMarkerIntoView])

  useLayoutEffect(updateScrollHints, [availableHeight, markers.length, overflow, updateScrollHints])

  useLayoutEffect(() => {
    if (pendingFocus.current === undefined || pendingFocus.current !== focusedId) return
    const button = scrollRef.current?.querySelector<HTMLButtonElement>(
      `[data-marker-index="${focusedIndex}"]`,
    )
    if (button === undefined || button === null) return
    pendingFocus.current = undefined
    button.focus({ preventScroll: true })
  }, [focusedId, focusedIndex, virtualized.virtualItems])

  const positionPreview = useCallback((): void => {
    const rail = railRef.current
    const scroller = scrollRef.current
    const card = previewRef.current
    const button = scroller?.querySelector<HTMLButtonElement>(`[data-marker-index="${previewIndex}"]`)
    if (rail === null || scroller === null || card === null || button === undefined || button === null) return
    const marker = button.getBoundingClientRect()
    const track = scroller.getBoundingClientRect()
    if (marker.bottom <= track.top || marker.top >= track.bottom) {
      setPreview(undefined)
      return
    }
    const bounds = rail.getBoundingClientRect()
    const ideal = marker.top + marker.height / 2 - bounds.top - card.offsetHeight / 2
    card.style.top = `${Math.max(0, Math.min(ideal, bounds.height - card.offsetHeight))}px`
  }, [previewIndex, railRef])
  useLayoutEffect(positionPreview)

  const onMarkerKey = (event: KeyboardEvent<HTMLButtonElement>, index: number): void => {
    if (event.key === 'Escape' && preview !== undefined) {
      event.stopPropagation()
      setPreview(undefined)
      return
    }
    let next: number
    switch (event.key) {
      case 'ArrowUp':
        next = Math.max(0, index - 1)
        break
      case 'ArrowDown':
        next = Math.min(markers.length - 1, index + 1)
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = markers.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const marker = markers[next]
    if (marker === undefined || next === index) return
    pendingFocus.current = marker.id
    setFocusedId(marker.id)
    scrollMarkerIntoView(next)
  }

  const previewMarker = renderedIndexes.includes(previewIndex) ? markers[previewIndex] : undefined
  const markerLabel = (marker: Marker, index: number): string =>
    marker.prompt || t('timeline.navigationMessage', { number: index + 1 })
  const status =
    jumpState === 'loading'
      ? t('timeline.navigationJumpLoading')
      : jumpState === 'failed'
        ? t('timeline.navigationJumpFailed')
        : indexLoading
          ? t('timeline.navigationIndexLoading')
          : undefined

  return (
    <nav
      ref={railRef}
      id={id}
      className="dsh-conversation-navigation"
      data-open={open}
      aria-label={t('timeline.navigation')}
      aria-hidden={!open || undefined}
      inert={!open || undefined}
      onPointerLeave={() => setPreview((current) => (current?.trigger === 'pointer' ? undefined : current))}
      onBlur={(event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return
        pendingFocus.current = undefined
        setFocusedId(undefined)
        setPreview((current) => (current?.trigger === 'focus' ? undefined : current))
      }}
    >
      <div className="dsh-conversation-navigation__rail">
        {status === undefined ? null : (
          <span className="dsh-conversation-navigation__status" title={status} role="status">
            {jumpState === 'failed' ? (
              <Icon name="alert" />
            ) : (
              <span className="dsh-skeleton" aria-hidden="true" />
            )}
            <span className="dsh-sr-only">{status}</span>
          </span>
        )}
        {indexFailed ? (
          <button
            type="button"
            className="dsh-icon-button dsh-conversation-navigation__status"
            title={t('timeline.navigationIndexRetry')}
            aria-label={t('timeline.navigationIndexRetry')}
            onClick={onRetryIndex}
          >
            <Icon name="refresh" />
          </button>
        ) : null}
        <div className="dsh-conversation-navigation__viewport" style={{ maxHeight: MAX_VIEWPORT_HEIGHT }}>
          <div
            ref={scrollRef}
            className="dsh-conversation-navigation__scroll"
            data-overflow={overflow}
            data-fade-top={hasMoreAbove}
            data-fade-bottom={hasMoreBelow}
            onScroll={() => {
              updateScrollHints()
              positionPreview()
            }}
          >
            <div
              className="dsh-conversation-navigation__track"
              style={
                { '--dsh-navigation-track-height': `${markers.length * markerHeight}px` } as CSSProperties
              }
            >
              {renderedIndexes.map((index) => {
                const marker = markers[index]
                if (marker === undefined) return null
                const previewDistance =
                  previewMarker === undefined ? undefined : Math.abs(index - previewIndex)
                return (
                  <button
                    key={marker.id}
                    type="button"
                    className="dsh-conversation-navigation__marker"
                    style={{ top: index * markerHeight, height: markerHeight }}
                    data-marker-index={index}
                    data-preview-distance={
                      previewDistance !== undefined && previewDistance <= 3 ? previewDistance : undefined
                    }
                    aria-label={markerLabel(marker, index)}
                    aria-current={marker.id === activeId ? 'location' : undefined}
                    aria-describedby={
                      marker.id === previewMarker?.id && previewMarker.reply !== ''
                        ? `${id}-preview-reply`
                        : undefined
                    }
                    tabIndex={index === tabStop ? 0 : -1}
                    onPointerEnter={(event) => {
                      if (event.pointerType !== 'touch') setPreview({ id: marker.id, trigger: 'pointer' })
                    }}
                    onFocus={(event) => {
                      setFocusedId(marker.id)
                      if (event.currentTarget.matches(':focus-visible'))
                        setPreview({ id: marker.id, trigger: 'focus' })
                    }}
                    onKeyDown={(event) => onMarkerKey(event, index)}
                    onClick={() => {
                      setPreview(undefined)
                      onJump(marker.id, marker.sequence)
                    }}
                  >
                    <span aria-hidden="true" />
                  </button>
                )
              })}
            </div>
          </div>
        </div>
      </div>
      {previewMarker === undefined ? null : (
        <div ref={previewRef} className="dsh-conversation-navigation__preview">
          <strong>{markerLabel(previewMarker, previewIndex)}</strong>
          {previewMarker.reply === '' ? null : <p id={`${id}-preview-reply`}>{previewMarker.reply}</p>}
        </div>
      )}
    </nav>
  )
})
