import { isArtifactReference } from '@dsh-vscode/domain'
import { producedFileLabel } from './timeline-produced-files.js'
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
} from 'react'
import type { TimelineNode, TimelineState } from '@dsh-vscode/timeline'
import type {
  ChangeDetail,
  ChangeSetFile,
  MessageFeedbackItem,
  MessageFeedbackRating,
  MessageImageReference,
} from '@dsh-vscode/domain'
import type { OpenTurnDiffInput } from './TurnChangesCard.js'
import {
  DEFAULT_UNMEASURED_ROW_WINDOW,
  DEFAULT_VIRTUALIZATION_OVERSCAN,
  DEFAULT_VIRTUALIZATION_THRESHOLD,
  ScrollToLatestButton,
  useVirtualizedCollection,
  useScrollFollow,
  useTailEntrance,
  type ScrollAnchor,
} from '../../components/common/index.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import { Icon } from '../../ui/Icon.js'
import { useI18n } from '../../i18n.js'
import type { PerformanceUsageMode, TranscriptViewMode } from '../../app/ui-preferences.js'
import {
  createDisplayNodeProjector,
  createDisplayNodeTextSizeProjector,
  createNodeSignatureProjector,
  createTimelineFactsProjector,
  createVirtualizationProjector,
  createUserTextFactsProjector,
  isHiddenTranscriptNode,
} from './timeline-projection.js'
import {
  type FeedbackPrepare,
  type FeedbackSubmit,
  type TimelineNodeRenderContext,
} from './timeline-shared.js'
import { StreamingActivity } from './StreamingActivity.js'
import { CompactionSummaryDialog, renderAnswerActions, renderAnswerUsage } from './timeline-renderers.js'
import { TimelineRow } from './TimelineRow.js'
import { ToolLinkErrorDialog } from './ToolLinkErrorDialog.js'
import {
  createFocusedTimelineProjector,
  createTurnLabelsProjector,
  presentedSourceNodeIds,
  type PresentedTimelineNode,
} from './focused-timeline-projection.js'
import { useTranscriptCopyFallback } from './useTranscriptCopyFallback.js'
import { useInitialHistoryFill } from './useInitialHistoryFill.js'
import { SelectionQuoteAction } from './SelectionQuoteAction.js'
import { ConversationTimelineNavigation } from './ConversationTimelineNavigation.js'
import { useTranscriptNavigationIndex, type ReadTranscriptIndex } from './useTranscriptNavigationIndex.js'

export interface TimelineProps {
  readonly sessionId: string
  readonly nodes: readonly TimelineNode[]
  readonly turnDurations?: TimelineState['turnDurations']
  /** Optional tabpanel semantics supplied when the timeline is tabbed. */
  readonly panelId?: string
  readonly panelLabelledBy?: string
  readonly navigationId?: string
  readonly navigationSessionKey?: string
  readonly readTranscriptIndex?: ReadTranscriptIndex
  readonly loadTranscriptThrough?: (
    sessionId: string,
    nodeId: string,
    sequence: number,
    signal: AbortSignal,
  ) => Promise<boolean>
  /** Reducer-provided first changed raw node; absent callers use identity scan. */
  readonly nodeChangeStart?: number
  /** Guards the reducer hint when React skips an intermediate snapshot. */
  readonly nodeChangeBase?: readonly TimelineNode[]
  readonly streaming: boolean
  readonly awaitingFirstPrompt?: boolean
  /** Conversation chrome owns this preference when the Timeline is embedded in App. */
  readonly showDshEvents?: boolean
  readonly transcriptView?: TranscriptViewMode
  readonly performanceUsage?: PerformanceUsageMode
  readonly codingToolsEnabled?: boolean
  /** Authoritative session-level running bit from the host status stream. */
  readonly running?: boolean
  readonly onOpenLink?: (href: string) => void | Promise<void>
  readonly onLoadImage?: (image: MessageImageReference) => Promise<string | undefined>
  readonly onShowInFolder?: (href: string) => void
  readonly onOpenRetry?: (id: string) => void
  readonly onOpenSession?: (sessionId: string) => void
  readonly onQuoteText?: (text: string) => boolean
  /** Fork the active session at a durable assistant-message sequence. */
  readonly onBranch?: (atSeq: number) => void
  readonly branching?: boolean
  /** DSH turn remains open across tool calls and multiple model steps. */
  readonly activeTurn?: number
  readonly activeTurnStartedAt?: number
  readonly feedback?: Readonly<Record<string, MessageFeedbackItem>>
  readonly feedbackUnavailable?: boolean | undefined
  readonly onFeedback?: (messageId: string, rating: MessageFeedbackRating) => void
  readonly onFeedbackSubmit?: FeedbackSubmit
  readonly onFeedbackPrepare?: FeedbackPrepare
  /** Whether an older DSH history window is available. */
  readonly hasMoreHistory?: boolean
  readonly loadingOlderHistory?: boolean
  readonly historyBeforeSequence?: number
  readonly onLoadOlderHistory?: () => Promise<void> | void
  readonly pagedHistory?: boolean
  readonly revealTarget?: { readonly nodeId: string; readonly requestId: string }
  /** Pulse emitted on local composer send so the newly appended user bubble animates even while running. */
  readonly localSendPulse?: { readonly seq: number; readonly fromDraft: boolean } | undefined
  readonly onConsumeLocalSendPulse?: ((seq: number) => void) | undefined
  readonly legacyChangeFallback?: boolean | undefined
  readonly changes?: readonly ChangeSetFile[] | undefined
  readonly onOpenChangeDiff?: ((changeId: string) => Promise<void>) | undefined
  readonly onOpenTurnDiff?: ((input: OpenTurnDiffInput) => Promise<void>) | undefined
  readonly onGetChangeDetail?: ((changeId: string) => Promise<ChangeDetail | undefined>) | undefined
}

/** Keep row handlers stable while still dispatching to the latest parent callback. */
function useStableOptionalCallback<Args extends unknown[], Result>(
  callback: ((...args: Args) => Result) | undefined,
): (...args: Args) => Result {
  const callbackRef = useRef(callback)
  useLayoutEffect(() => {
    callbackRef.current = callback
  }, [callback])
  return useCallback((...args: Args): Result => {
    const current = callbackRef.current
    return current === undefined ? (undefined as Result) : current(...args)
  }, [])
}

export const Timeline = memo(function Timeline(props: TimelineProps): ReactElement {
  const { t } = useI18n()
  const focusedProjector = useMemo(() => createFocusedTimelineProjector(), [])
  const prependAnchorRef = useRef<
    | (ScrollAnchor & {
        firstId: string | undefined
        loading: boolean
        reply?: { id: string; offset: number }
      })
    | undefined
  >(undefined)
  const historyResize = useRef<ResizeObserver | undefined>(undefined)
  const [historyAnchor, setHistoryAnchor] = useState<{ sessionId: string; sourceId: string }>()
  if (historyAnchor !== undefined && historyAnchor.sessionId !== props.sessionId) setHistoryAnchor(undefined)
  const historyAnchorSourceId =
    historyAnchor?.sessionId === props.sessionId ? historyAnchor.sourceId : undefined
  const setHistoryAnchorSourceId = useCallback(
    (sourceId: string | undefined): void => {
      setHistoryAnchor((current) => {
        if (sourceId === undefined) return undefined
        return current?.sessionId === props.sessionId && current.sourceId === sourceId
          ? current
          : { sessionId: props.sessionId, sourceId }
      })
    },
    [props.sessionId],
  )
  const olderHistoryRequestRef = useRef<{ readonly sessionId: string } | undefined>(undefined)
  useLayoutEffect(() => {
    prependAnchorRef.current = undefined
    olderHistoryRequestRef.current = undefined
    return () => historyResize.current?.disconnect()
  }, [props.sessionId])
  const [expandedDetails, setExpandedDetails] = useState<ReadonlySet<string>>(new Set())
  const showDshEvents = props.showDshEvents ?? false
  const transcriptView = props.transcriptView ?? 'standard'
  const performanceUsage = props.performanceUsage ?? 'detailed'
  const codingToolsEnabled = props.codingToolsEnabled ?? true
  // The reducer keeps authoritative assistant step ids so separate visible
  // answers cannot be fused. Thinking-only steps are different: the official
  // conversation surface presents one collapsed thinking block for a
  // continuous run, then attaches it to the following visible answer.
  const displayProjector = useMemo(() => createDisplayNodeProjector(), [])
  const nodeSignatureProjector = useMemo(() => createNodeSignatureProjector(), [])
  const displayProjection = useMemo(
    () => displayProjector(props.nodes, showDshEvents, props.nodeChangeStart, props.nodeChangeBase),
    [displayProjector, props.nodeChangeBase, props.nodeChangeStart, props.nodes, showDshEvents],
  )
  const transcriptRows = useMemo(
    () =>
      focusedProjector(displayProjection.nodes, displayProjection.reusedPrefix).filter(
        (node) => !isHiddenTranscriptNode(node),
      ),
    [displayProjection.nodes, displayProjection.reusedPrefix, focusedProjector],
  )
  // Share the answer row (and its measured height) so usage and actions stay last.
  const { rows: answerRows, deliveries } = useMemo(() => attachDeliveries(transcriptRows), [transcriptRows])
  const turnLabelsProjector = useMemo(() => createTurnLabelsProjector(), [])
  const turnLabels = useMemo(
    () => turnLabelsProjector(answerRows, props.turnDurations),
    [turnLabelsProjector, answerRows, props.turnDurations],
  )
  const displayNodes = useMemo(
    () =>
      turnLabels.inlineStopTerminals.size === 0
        ? answerRows
        : answerRows.filter((node) => !turnLabels.inlineStopTerminals.has(node.id)),
    [answerRows, turnLabels.inlineStopTerminals],
  )
  const stableRowKeys = useMemo(() => buildStableRowKeys(displayNodes), [displayNodes])
  const getTimelineItemKey = useCallback(
    (node: PresentedTimelineNode, index: number): string => stableRowKeys[index] ?? node.id,
    [stableRowKeys],
  )
  // The Webview's own "Copy" copies nothing without a selection; this fills it
  // with the addressed row's Markdown instead of an empty clipboard.
  const copyFallbackAnnounced = useTranscriptCopyFallback(displayNodes)
  const running = props.running ?? props.streaming
  const hasMoreHistory = props.hasMoreHistory
  const loadingOlderHistory = props.loadingOlderHistory
  const onLoadOlderHistory = props.onLoadOlderHistory
  const navigationSessionKey = props.navigationSessionKey ?? props.sessionId
  const openNavigationId = props.navigationId
  const [retainedNavigation, setRetainedNavigation] = useState<{ id: string; sessionKey: string }>()
  const retainedId =
    retainedNavigation?.sessionKey === navigationSessionKey ? retainedNavigation.id : undefined
  if (openNavigationId !== undefined && retainedId !== openNavigationId)
    setRetainedNavigation({ id: openNavigationId, sessionKey: navigationSessionKey })
  else if (openNavigationId === undefined && retainedId === undefined && retainedNavigation !== undefined)
    setRetainedNavigation(undefined)
  const navigationId = openNavigationId ?? retainedId
  const shellRef = useRef<HTMLDivElement>(null)
  const historyMoreRef = useRef<HTMLDivElement>(null)
  const tailFooterRef = useRef<HTMLDivElement>(null)
  const navigationRailRef = useRef<HTMLElement>(null)
  const scrollbarProbeRef = useRef<HTMLDivElement>(null)
  const navigationIndexState = useTranscriptNavigationIndex({
    sessionId: props.sessionId,
    sessionKey: navigationSessionKey,
    open: props.navigationId !== undefined,
    historyBefore: props.historyBeforeSequence,
    hasMore: hasMoreHistory === true,
    read: props.readTranscriptIndex,
  })
  const navigationLoad = useRef<AbortController | undefined>(undefined)
  const [jumpStatus, setJumpStatus] = useState<{ key: string; status: 'loading' | 'failed' }>()
  if (
    jumpStatus !== undefined &&
    (props.navigationId === undefined || jumpStatus.key !== navigationSessionKey)
  )
    setJumpStatus(undefined)
  useLayoutEffect(() => () => navigationLoad.current?.abort(), [navigationSessionKey, props.navigationId])
  const displayNodeTextSizeProjector = useMemo(() => createDisplayNodeTextSizeProjector(), [])
  const timelineFactsProjector = useMemo(() => createTimelineFactsProjector(), [])
  const timelineFacts = useMemo(
    () => timelineFactsProjector(props.nodes, props.nodeChangeStart, props.nodeChangeBase),
    [timelineFactsProjector, props.nodeChangeBase, props.nodeChangeStart, props.nodes],
  )
  const userTextFactsProjector = useMemo(() => createUserTextFactsProjector(), [])
  // Identity-stable across streaming frames: the facts only change when a
  // user-authored row actually does, so the render context below (and with it
  // every memoized TimelineRow) survives tool/assistant deltas untouched.
  const userTextFacts = userTextFactsProjector(props.nodes, props.nodeChangeStart, props.nodeChangeBase)
  const virtualizationProjector = useMemo(() => createVirtualizationProjector(), [])

  const usingTool = timelineFacts.hasActiveTool
  const hasOpenLink = props.onOpenLink !== undefined
  const stableOnOpenLink = useStableOptionalCallback(props.onOpenLink)
  const stableOnLoadImage = useStableOptionalCallback(props.onLoadImage)
  const stableOnShowInFolder = useStableOptionalCallback(props.onShowInFolder)
  const stableOnOpenRetry = useStableOptionalCallback(props.onOpenRetry)
  const stableOnOpenSession = useStableOptionalCallback(props.onOpenSession)
  const stableOnBranch = useStableOptionalCallback(props.onBranch)
  const stableOnFeedback = useStableOptionalCallback(props.onFeedback)
  const stableOnFeedbackSubmit = useStableOptionalCallback(props.onFeedbackSubmit)
  const stableOnFeedbackPrepare = useStableOptionalCallback(props.onFeedbackPrepare)
  const stableOnOpenChangeDiff = useStableOptionalCallback(props.onOpenChangeDiff)
  const stableOnOpenTurnDiff = useStableOptionalCallback(props.onOpenTurnDiff)
  const stableOnGetChangeDetail = useStableOptionalCallback(props.onGetChangeDetail)
  const [openLinkError, setOpenLinkError] = useState<{
    readonly href: string
    readonly message: string
    readonly files?: readonly { readonly path: string }[] | undefined
    readonly alternative?: string | undefined
  }>()
  const [openLinkBusy, setOpenLinkBusy] = useState(false)
  const requestOpenLink = useCallback(
    (href: string, onFailure?: () => void, files?: readonly { readonly path: string }[]): void => {
      if (!hasOpenLink) return
      const normalized = href.trim()
      if (normalized === '') return
      setOpenLinkError(undefined)
      setOpenLinkBusy(true)
      const open = async (): Promise<void> => {
        try {
          await stableOnOpenLink(normalized)
        } catch (reason: unknown) {
          if (onFailure !== undefined) return onFailure()
          // A historical diff may predate a move. Never silently substitute another file.
          const matches =
            reason instanceof Error && reason.cause === 'fileMissing'
              ? [
                  ...new Set(
                    files
                      ?.map((file) => file.path)
                      .filter((path) => producedFileLabel(path) === producedFileLabel(normalized)),
                  ),
                ]
              : []
          const alternative = matches.length === 1 && matches[0] !== normalized ? matches[0] : undefined
          setOpenLinkError({
            href: normalized,
            files,
            alternative,
            message: reason instanceof Error ? reason.message : t('app.error.openLink'),
          })
        } finally {
          setOpenLinkBusy(false)
        }
      }
      void open()
    },
    [hasOpenLink, stableOnOpenLink, t],
  )
  /**
   * The refusal dialog is `aria-modal`, so the keyboard has to come back to
   * whichever control asked for the open. The opener is recorded from the click
   * itself rather than from `document.activeElement`, because a link inside a
   * markdown/`code` fragment can be a nested node and Safari does not focus a
   * button on click. Controls inside the dialog are skipped so a retry keeps
   * pointing at the original link.
   *
   * The restore is a layout effect: it has to close in the same commit that
   * removes the dialog, or the keyboard sits on `body` for a task and a key
   * pressed in that window goes nowhere.
   */
  const openLinkTriggerRef = useRef<HTMLElement | null>(null)
  const openLinkWasOpen = useRef(false)
  useLayoutEffect(() => {
    if (openLinkWasOpen.current && openLinkError === undefined) {
      const target = openLinkTriggerRef.current
      // Retry remounts the dialog, so the opener is deliberately kept for the
      // close that follows it; the connection guard covers a recycled row.
      if (target !== null && target.isConnected) target.focus()
    }
    openLinkWasOpen.current = openLinkError !== undefined
  }, [openLinkError])
  const handleTimelineClickCapture = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof Element) || target.closest('[role="dialog"]') !== null) return
    const summary = target.closest<HTMLElement>('.dsh-native-disclosure > summary')
    if (summary !== null) preserveDisclosurePosition(summary)
    const control = target.closest<HTMLElement>('button, [href], [tabindex]')
    if (control !== null) openLinkTriggerRef.current = control
  }
  const latestNode = displayNodes[displayNodes.length - 1]
  const latestAnswer =
    latestNode?.kind === 'focused-turn'
      ? latestNode.answer
      : latestNode?.kind === 'assistant-message' || latestNode?.kind === 'assistant-turn'
        ? latestNode
        : undefined
  const latestTurn =
    latestNode?.kind === 'focused-turn'
      ? latestNode.turn
      : latestNode?.kind === 'tool'
        ? latestNode.tool.turn
        : latestAnswer?.turn
  const latestRowId = latestNode?.id
  const [tailRun, setTailRun] = useState<{
    readonly sessionId: string
    readonly running: boolean
    readonly run: number
    readonly turn: number | undefined
    readonly rowId: string | undefined
    readonly answerId: string | undefined
  }>()
  const sameTailSession = tailRun?.sessionId === props.sessionId
  const sameTailTurn = tailRun?.turn !== undefined && tailRun.turn === latestTurn
  const sameTailRow = sameTailSession && tailRun.rowId === latestRowId
  const liveTurn =
    props.activeTurn ??
    (latestAnswer?.turnCompleted !== true ? latestTurn : undefined) ??
    (sameTailSession && tailRun.running && (sameTailRow || sameTailTurn) ? tailRun.turn : undefined)
  const liveAnswerId =
    latestAnswer !== undefined &&
    (liveTurn === undefined
      ? latestAnswer.streaming || (sameTailRow && tailRun.running && tailRun.answerId === latestAnswer.id)
      : latestAnswer.turn === liveTurn)
      ? latestAnswer.id
      : undefined
  // Remember which turn owned the live status so completion and its usage can
  // arrive independently. Opening history alone never creates a live footer.
  const firstReplyAtClose =
    sameTailSession &&
    tailRun.turn === undefined &&
    tailRun.answerId === undefined &&
    latestAnswer !== undefined &&
    !sameTailRow &&
    displayNodes.at(-2)?.id === tailRun.rowId
  const keepsTail = sameTailRow || (sameTailSession && sameTailTurn) || firstReplyAtClose
  if (running) {
    if (
      !sameTailSession ||
      !tailRun.running ||
      tailRun.turn !== liveTurn ||
      tailRun.rowId !== latestRowId ||
      tailRun.answerId !== liveAnswerId
    ) {
      setTailRun({
        sessionId: props.sessionId,
        running: true,
        run:
          sameTailSession &&
          tailRun.running &&
          (tailRun.turn === undefined || liveTurn === undefined || tailRun.turn === liveTurn)
            ? tailRun.run
            : (tailRun?.run ?? 0) + 1,
        turn: liveTurn,
        rowId: latestRowId,
        answerId: liveAnswerId,
      })
    }
  } else if (tailRun !== undefined) {
    if (!keepsTail) setTailRun(undefined)
    else if (tailRun.running) setTailRun({ ...tailRun, running: false })
  }
  const footerAnswer = (
    running
      ? liveAnswerId !== undefined
      : keepsTail && (firstReplyAtClose || sameTailTurn || tailRun?.answerId === latestAnswer?.id)
  )
    ? latestAnswer
    : undefined
  const footerRowId = footerAnswer === undefined ? undefined : latestRowId
  // The scroll owner already observes content height. A growing reply in
  // the same row can follow that measurement instead of reading scrollHeight
  // after every text patch, before the browser has laid it out.
  const canObserveTail = typeof ResizeObserver !== 'undefined'
  const observeStreamingTail = props.streaming && canObserveTail
  const latestSignature = observeStreamingTail
    ? `stream:${transcriptView}:${latestNode?.id ?? ''}`
    : latestNode?.kind === 'focused-turn'
      ? `${latestNode.id}:${latestNode.foldable}:${latestNode.nodes.map(nodeSignatureProjector).join('|')}`
      : nodeSignatureProjector(latestNode)
  // Folded tools share a row. If even one overscan window covers the whole
  // conversation, absolute positioning saves no DOM and can overlap tall answers.
  const fullOverscan = 8
  const virtualizeTimeline =
    displayNodes.length > fullOverscan &&
    virtualizationProjector(displayProjection.nodes, displayNodeTextSizeProjector, displayNodes.length)
  const {
    scrollRef,
    contentRef,
    userScrollToLatest,
    userScrollToOffset,
    scheduleScrollToLatest,
    reconcileDisclosureTail,
    captureScrollAnchor,
    restoreScrollAnchor,
    isScrollAnchorCurrent,
    applyScrollAdjustment,
    isUserScrollActive,
    isPinnedToBottom,
    showJumpToLatest,
  } = useScrollFollow({
    contentKey: canObserveTail ? latestSignature : `${running}:${latestSignature}`,
    itemCount: displayNodes.length,
    sessionId: props.sessionId,
    observeContentSize: !virtualizeTimeline,
    layoutMeasurementsActive: virtualizeTimeline,
    smoothTailGrowth: props.streaming || running || keepsTail,
    keyboardNavigation: true,
  })
  useLayoutEffect(() => {
    const probe = scrollbarProbeRef.current
    const shell = shellRef.current
    if (probe === null || shell === null) return
    let previousWidth: number | undefined
    const measure = (): void => {
      const width = probe.offsetWidth - probe.clientWidth
      if (width === previousWidth) return
      previousWidth = width
      shell.style.setProperty('--dsh-timeline-scrollbar-width', `${width}px`)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure)
    observer?.observe(probe)
    return () => observer?.disconnect()
  }, [])
  const edgeFadeFrameRef = useRef<number | undefined>(undefined)
  const syncEdgeFades = useCallback((): void => {
    const shell = shellRef.current
    const viewport = scrollRef.current
    if (shell === null || viewport === null) return
    const { scrollTop, scrollHeight, clientHeight } = viewport
    const fadeTop = clientHeight > 0 && scrollTop > 1 ? 'true' : 'false'
    const fadeBottom = clientHeight > 0 && scrollHeight - clientHeight - scrollTop > 2 ? 'true' : 'false'
    if (shell.dataset.fadeTop !== fadeTop) shell.dataset.fadeTop = fadeTop
    if (shell.dataset.fadeBottom !== fadeBottom) shell.dataset.fadeBottom = fadeBottom
  }, [scrollRef])
  const scheduleEdgeFades = useCallback((): void => {
    if (typeof window.requestAnimationFrame !== 'function') {
      syncEdgeFades()
      return
    }
    if (edgeFadeFrameRef.current !== undefined) return
    edgeFadeFrameRef.current = window.requestAnimationFrame(() => {
      edgeFadeFrameRef.current = undefined
      syncEdgeFades()
    })
  }, [syncEdgeFades])
  useLayoutEffect(() => {
    const viewport = scrollRef.current
    const content = contentRef.current
    if (viewport === null) return
    syncEdgeFades()
    viewport.addEventListener('scroll', syncEdgeFades, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(syncEdgeFades)
    observer?.observe(viewport)
    if (!virtualizeTimeline && content !== null) observer?.observe(content)
    return () => {
      viewport.removeEventListener('scroll', syncEdgeFades)
      observer?.disconnect()
      if (edgeFadeFrameRef.current !== undefined) {
        window.cancelAnimationFrame(edgeFadeFrameRef.current)
        edgeFadeFrameRef.current = undefined
      }
    }
  }, [contentRef, props.sessionId, scrollRef, syncEdgeFades, virtualizeTimeline])
  useLayoutEffect(() => {
    if (openNavigationId !== undefined || navigationId === undefined) return
    // Swap back to the native gutter after both the rail and the width have settled.
    const transitions = [
      ...(navigationRailRef.current?.getAnimations?.() ?? []),
      ...(scrollRef.current?.getAnimations?.() ?? []),
    ]
    if (transitions.length === 0) {
      setRetainedNavigation(undefined)
      return
    }
    let closing = true
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (closing) setRetainedNavigation(undefined)
    })
    return () => {
      closing = false
    }
  }, [navigationId, openNavigationId, scrollRef])
  const getFocusedTimelineIndex = useCallback((): number | undefined => {
    const timeline = scrollRef.current
    if (timeline === null) return undefined
    const activeElement = timeline.ownerDocument.activeElement
    if (activeElement === null || !timeline.contains(activeElement)) return undefined
    const row = activeElement.closest<HTMLElement>('.dsh-timeline__row[data-index][data-node-id]')
    if (row === null) return undefined
    const nodeId = row.dataset.nodeId
    if (nodeId === undefined) return undefined
    const currentIndex = Number(row.dataset.index)
    if (!Number.isInteger(currentIndex)) return undefined
    if (displayNodes[currentIndex]?.id === nodeId) return currentIndex
    const shiftedIndex = displayNodes.findIndex((node) => node.id === nodeId)
    return shiftedIndex >= 0 ? shiftedIndex : undefined
  }, [displayNodes, scrollRef])
  const revealNodeId = props.revealTarget?.nodeId
  const revealIndex =
    revealNodeId === undefined
      ? -1
      : displayNodes.findIndex((node) => presentedSourceNodeIds(node).includes(revealNodeId))
  const [navigationTarget, setNavigationTarget] = useState<{ key: string; nodeId: string }>()
  const navigationPlacement = useRef<{
    target: NonNullable<typeof navigationTarget>
    frame: number
  }>(undefined)
  const navigationIndex =
    props.navigationId !== undefined && navigationTarget?.key === navigationSessionKey
      ? displayNodes.findIndex((node) => node.id === navigationTarget.nodeId)
      : -1
  if (
    navigationTarget !== undefined &&
    (props.navigationId === undefined || navigationTarget.key !== navigationSessionKey)
  )
    setNavigationTarget(undefined)
  const revealConversationMessage = useCallback(
    (nodeId: string): void => {
      historyResize.current?.disconnect()
      historyResize.current = undefined
      prependAnchorRef.current = undefined
      setHistoryAnchorSourceId(undefined)
      setNavigationTarget({ key: navigationSessionKey, nodeId })
    },
    [navigationSessionKey, setHistoryAnchorSourceId],
  )
  const historyAnchorIndex =
    historyAnchorSourceId === undefined
      ? -1
      : displayNodes.findIndex(
          (node) =>
            node.id === historyAnchorSourceId || presentedSourceNodeIds(node).includes(historyAnchorSourceId),
        )
  const getPinnedTimelineIndex = useCallback((): number | undefined => {
    if (navigationIndex >= 0) return navigationIndex
    return historyAnchorIndex >= 0
      ? historyAnchorIndex
      : // Measure the actual tail while following it. An estimated final row
        // can grow after an explicit jump and leave the latest answer offscreen.
        (getFocusedTimelineIndex() ??
          (revealIndex >= 0 ? revealIndex : isPinnedToBottom ? displayNodes.length - 1 : undefined))
  }, [
    historyAnchorIndex,
    displayNodes.length,
    getFocusedTimelineIndex,
    isPinnedToBottom,
    navigationIndex,
    revealIndex,
  ])
  const handleCanvasResize = useCallback((): void => {
    if (!props.streaming && !running && isPinnedToBottom && !isUserScrollActive()) {
      scheduleScrollToLatest({ preserveBottom: true, immediate: true, snap: !keepsTail })
      syncEdgeFades()
    } else {
      reconcileDisclosureTail()
      scheduleEdgeFades()
    }
  }, [
    isPinnedToBottom,
    isUserScrollActive,
    keepsTail,
    props.streaming,
    reconcileDisclosureTail,
    running,
    scheduleEdgeFades,
    scheduleScrollToLatest,
    syncEdgeFades,
  ])
  const virtualized = useVirtualizedCollection({
    items: displayNodes,
    scrollRef,
    enabled: virtualizeTimeline,
    directDomUpdates: true,
    // Eight extra rows on each side would mount nearly all of a medium history.
    overscan:
      displayNodes.length < DEFAULT_VIRTUALIZATION_THRESHOLD ? DEFAULT_VIRTUALIZATION_OVERSCAN : fullOverscan,
    getItemKey: getTimelineItemKey,
    getPinnedItemIndex: getPinnedTimelineIndex,
    onScrollAdjustment: applyScrollAdjustment,
    onCanvasResize: handleCanvasResize,
  })
  const virtualizedReady = virtualized.enabled && virtualized.ready
  useLayoutEffect(syncEdgeFades, [
    displayNodes.length,
    isPinnedToBottom,
    props.hasMoreHistory,
    syncEdgeFades,
    transcriptView,
    virtualized.totalSize,
  ])
  useLayoutEffect(
    () => () => {
      const placement = navigationPlacement.current
      if (placement === undefined || placement.target !== navigationTarget) return
      window.cancelAnimationFrame(placement.frame)
      navigationPlacement.current = undefined
    },
    [navigationTarget],
  )
  useLayoutEffect(() => {
    if (
      navigationTarget === undefined ||
      navigationIndex < 0 ||
      navigationPlacement.current?.target === navigationTarget
    )
      return
    const viewport = scrollRef.current
    if (viewport === null || (virtualized.enabled && !virtualized.ready)) return
    const row = viewport.querySelector<HTMLElement>(`.dsh-timeline__row[data-index="${navigationIndex}"]`)
    if (row === null) return
    // The virtualizer sets the pinned row's offset before the next paint.
    const frame = window.requestAnimationFrame(() => {
      const offset = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top
      const placement = { target: navigationTarget, frame: 0 }
      navigationPlacement.current = placement
      userScrollToOffset(viewport.scrollTop + offset - 8)
      // Keep the destination mounted until the virtualizer has observed the
      // explicit scroll and replaced its old range.
      placement.frame = window.requestAnimationFrame(() => {
        placement.frame = window.requestAnimationFrame(() => {
          setNavigationTarget((current) => (current === navigationTarget ? undefined : current))
        })
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [navigationIndex, navigationTarget, scrollRef, userScrollToOffset, virtualized])
  const { remeasureItem } = virtualized
  const focusedTailId = latestNode?.kind === 'focused-turn' ? latestNode.id : undefined
  const focusedTailLive = latestNode?.kind === 'focused-turn' && latestNode.live === true
  const liveTailRef = useRef<{ readonly sessionId: string; readonly nodeId: string } | undefined>(undefined)
  useLayoutEffect(() => {
    const previous = liveTailRef.current
    liveTailRef.current =
      focusedTailLive && focusedTailId !== undefined
        ? { sessionId: props.sessionId, nodeId: focusedTailId }
        : undefined
    if (
      !virtualizedReady ||
      focusedTailLive ||
      previous === undefined ||
      previous.sessionId !== props.sessionId ||
      previous.nodeId !== focusedTailId
    )
      return

    // Folding the live work log can shrink the last row before its size
    // observer runs. Update the canvas before following the new bottom.
    remeasureItem(displayNodes.length - 1)
    scheduleScrollToLatest({ preserveBottom: true, immediate: true })
  }, [
    displayNodes.length,
    focusedTailId,
    focusedTailLive,
    props.sessionId,
    remeasureItem,
    scheduleScrollToLatest,
    virtualizedReady,
  ])
  const revealedRequest = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    const requestId = props.revealTarget?.requestId
    if (requestId === undefined || revealedRequest.current === requestId || revealIndex < 0) return
    if (virtualized.enabled && !virtualized.ready) return
    const row = Array.from(scrollRef.current?.querySelectorAll<HTMLElement>('.dsh-timeline__row') ?? []).find(
      (element) => Number(element.dataset.index) === revealIndex,
    )
    if (row === undefined) return
    const offset = virtualized.enabled ? virtualized.getItemOffset(revealIndex) : row.offsetTop
    if (offset === undefined) return
    revealedRequest.current = requestId
    userScrollToOffset(offset)
    row.tabIndex = -1
    row.focus({ preventScroll: true })
  }, [props.revealTarget, revealIndex, scrollRef, userScrollToOffset, virtualized])
  // Until the virtualizer owns a measured viewport the rows come from the
  // plain list. Anchor that frame at the tail and keep it a constant: it still
  // has to cover a viewport for the measurement to be meaningful, and the
  // reader of a reopened long session is looking at the newest rows.
  const unmeasuredRowStart = Math.max(0, displayNodes.length - DEFAULT_UNMEASURED_ROW_WINDOW)
  const latestRowKey = displayNodes.length > 0 ? stableRowKeys[displayNodes.length - 1] : undefined
  const enteredRowKey = useTailEntrance(latestRowKey, props.sessionId, props.streaming || running)
  const [userBubbleEntrance, setUserBubbleEntrance] = useState<{
    readonly sessionId: string
    readonly rowKey: string
    readonly staggered: boolean
  }>()
  const userEntranceTrackerRef = useRef<{
    sessionId: string
    seenUserKeys: Set<string>
    consumedSeq: number
    pending?:
      | {
          readonly seq: number
          readonly fromDraft: boolean
          readonly baseline: Set<string>
          readonly at: number
        }
      | undefined
  }>({
    sessionId: props.sessionId,
    seenUserKeys: new Set(),
    consumedSeq: 0,
  })
  const consumeLocalSendPulse = useStableOptionalCallback(props.onConsumeLocalSendPulse)
  useLayoutEffect(() => {
    const tracker = userEntranceTrackerRef.current
    const currentUserKeys: string[] = []
    for (let index = 0; index < displayNodes.length; index += 1) {
      if (displayNodes[index]?.kind === 'user-message') {
        const key = stableRowKeys[index] ?? displayNodes[index]!.id
        currentUserKeys.push(key)
      }
    }
    const pulse = props.localSendPulse
    const sessionChanged = tracker.sessionId !== props.sessionId
    if (sessionChanged) {
      tracker.sessionId = props.sessionId
      if (tracker.pending !== undefined && !tracker.pending.fromDraft) tracker.pending = undefined
      if (pulse === undefined || !pulse.fromDraft || pulse.seq <= tracker.consumedSeq) {
        tracker.seenUserKeys = new Set(currentUserKeys)
        setUserBubbleEntrance(undefined)
        return
      }
      tracker.seenUserKeys = new Set()
    }
    if (pulse !== undefined && pulse.seq > tracker.consumedSeq) {
      tracker.consumedSeq = pulse.seq
      tracker.pending = {
        seq: pulse.seq,
        fromDraft: pulse.fromDraft,
        baseline: pulse.fromDraft ? new Set() : new Set(tracker.seenUserKeys),
        at: Date.now(),
      }
    }
    if (tracker.pending !== undefined && Date.now() - tracker.pending.at > 8000) {
      tracker.pending = undefined
    }
    if (tracker.pending !== undefined) {
      let newlyAddedKey: string | undefined
      for (let index = currentUserKeys.length - 1; index >= 0; index -= 1) {
        const key = currentUserKeys[index]!
        if (!tracker.pending.baseline.has(key)) {
          newlyAddedKey = key
          break
        }
      }
      if (newlyAddedKey !== undefined) {
        const { seq, fromDraft } = tracker.pending
        tracker.pending = undefined
        setUserBubbleEntrance({ sessionId: props.sessionId, rowKey: newlyAddedKey, staggered: fromDraft })
        consumeLocalSendPulse(seq)
      }
    }
    tracker.seenUserKeys = new Set(currentUserKeys)
  }, [consumeLocalSendPulse, displayNodes, props.localSendPulse, props.sessionId, stableRowKeys])
  const enteredUserRowKey =
    userBubbleEntrance?.sessionId === props.sessionId ? userBubbleEntrance.rowKey : undefined
  const enteredUserRowStaggered = enteredUserRowKey !== undefined && userBubbleEntrance?.staggered === true
  const measuredSessionRef = useRef<string | undefined>(undefined)
  const pendingInitialFillSnapRef = useRef<string | undefined>(undefined)
  useLayoutEffect(() => {
    if (!virtualized.enabled) return
    if (navigationIndex >= 0 || !virtualizedReady || virtualized.totalSize <= 0) return
    const firstMeasurement = measuredSessionRef.current !== props.sessionId
    measuredSessionRef.current = props.sessionId
    // Virtual rows refine the canvas height as they enter the measurement
    // cache. Reconcile that estimate only through the shared scroll owner;
    // native reader input cancels it before it can move the viewport.
    scheduleScrollToLatest({
      preserveBottom: true,
      immediate: true,
      snap: firstMeasurement || (!props.streaming && !running && !keepsTail),
    })
    syncEdgeFades()
  }, [
    displayNodes.length,
    keepsTail,
    navigationIndex,
    props.sessionId,
    props.streaming,
    running,
    scheduleScrollToLatest,
    syncEdgeFades,
    virtualized.enabled,
    virtualizedReady,
    virtualized.totalSize,
  ])
  // The footer sits outside the canvas. Its final height can
  // settle after the last smooth follow step or virtual row measurement.
  useLayoutEffect(() => {
    const footer = tailFooterRef.current
    if (running || !keepsTail || footer === null || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => {
      const viewport = scrollRef.current
      if (viewport && navigationIndex < 0 && isPinnedToBottom && !isUserScrollActive()) {
        // Align the footer immediately without snapping past a pending batch of reply text.
        const gap = viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop
        if (gap > 1)
          scheduleScrollToLatest({
            preserveBottom: true,
            immediate: true,
            snap: gap <= (entry?.contentRect.height ?? 0) + 1,
          })
      }
      syncEdgeFades()
    })
    observer.observe(footer)
    return () => observer.disconnect()
  }, [
    running,
    keepsTail,
    scrollRef,
    props.sessionId,
    navigationIndex,
    isPinnedToBottom,
    isUserScrollActive,
    scheduleScrollToLatest,
    syncEdgeFades,
  ])
  // `.dsh-timeline__history-more` renders above `contentRef`, so mounting or
  // resizing it increases `scrollHeight` without changing `contentRef`'s size.
  // Keep a pinned reader aligned to the true bottom when it appears or settles,
  // and after React commits an automatic initial history fill.
  const showHistoryMore = props.hasMoreHistory === true && props.onLoadOlderHistory !== undefined
  useLayoutEffect(() => {
    const historyMore = historyMoreRef.current
    if (!showHistoryMore || historyMore === null || typeof ResizeObserver === 'undefined') return
    let previousHeight: number | undefined
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0]
      if (entry === undefined) return
      const nextHeight = entry.contentRect.height
      const changed = previousHeight === undefined || Math.abs(nextHeight - previousHeight) >= 0.5
      previousHeight = nextHeight
      if (!changed) return
      if (navigationIndex < 0 && !isUserScrollActive() && displayNodes.length > 0)
        scheduleScrollToLatest({
          preserveBottom: true,
          immediate: true,
          snap: !props.streaming && !running,
        })
      syncEdgeFades()
    })
    observer.observe(historyMore)
    return () => observer.disconnect()
  }, [
    displayNodes.length,
    isUserScrollActive,
    navigationIndex,
    props.streaming,
    running,
    scheduleScrollToLatest,
    showHistoryMore,
    syncEdgeFades,
  ])
  useLayoutEffect(() => {
    const initialFillPending = pendingInitialFillSnapRef.current === props.sessionId
    if (initialFillPending) pendingInitialFillSnapRef.current = undefined
    if (navigationIndex >= 0 || !isPinnedToBottom || isUserScrollActive() || displayNodes.length === 0) return
    scheduleScrollToLatest({
      preserveBottom: true,
      immediate: true,
      snap: initialFillPending || (!props.streaming && !running && !keepsTail),
    })
    syncEdgeFades()
  }, [
    displayNodes.length,
    isPinnedToBottom,
    isUserScrollActive,
    keepsTail,
    navigationIndex,
    props.loadingOlderHistory,
    props.sessionId,
    props.streaming,
    running,
    scheduleScrollToLatest,
    showHistoryMore,
    syncEdgeFades,
  ])
  const captureHistoryAnchor = useCallback((): boolean => {
    const anchor = captureScrollAnchor()
    if (anchor === undefined) return false
    historyResize.current?.disconnect()
    historyResize.current = undefined
    // Prepending earlier steps can rebuild a focused turn around the same reply.
    // Preserve the text the reader sees, not the top of its tool group.
    const viewport = scrollRef.current
    const bounds = viewport?.getBoundingClientRect()
    const row = Array.from(
      viewport?.querySelectorAll<HTMLElement>('.dsh-timeline__row[data-node-id]') ?? [],
    ).find((el) => el.dataset.nodeId === anchor.nodeId)
    const answer =
      bounds &&
      Array.from(row?.querySelectorAll<HTMLElement>('[data-transcript-message-id]') ?? []).find((el) => {
        const rect = el.getBoundingClientRect()
        return rect.height > 0 && rect.bottom > bounds.top && rect.top < bounds.bottom
      })
    const replyId = answer?.dataset.transcriptMessageId
    prependAnchorRef.current = {
      ...anchor,
      ...(replyId && answer && bounds
        ? { reply: { id: replyId, offset: answer.getBoundingClientRect().top - bounds.top } }
        : {}),
      firstId: props.nodes[0]?.id,
      loading: loadingOlderHistory === true,
    }
    const node = displayNodes.find((candidate) => candidate.id === anchor.nodeId)
    setHistoryAnchorSourceId(
      replyId ?? (node === undefined ? anchor.nodeId : (presentedSourceNodeIds(node)[0] ?? node.id)),
    )
    return true
  }, [
    captureScrollAnchor,
    displayNodes,
    props.nodes,
    loadingOlderHistory,
    scrollRef,
    setHistoryAnchorSourceId,
  ])
  const loadTranscriptThrough = props.loadTranscriptThrough
  const jumpToConversationMessage = useCallback(
    (nodeId: string, sequence?: number): void => {
      navigationLoad.current?.abort()
      setJumpStatus(undefined)
      if (sequence === undefined) {
        revealConversationMessage(nodeId)
        return
      }
      if (loadTranscriptThrough === undefined) return
      const request = new AbortController()
      navigationLoad.current = request
      // Arm the exact destination before the history commit so its row is
      // pinned for measurement as soon as the whole range becomes available.
      revealConversationMessage(nodeId)
      setJumpStatus({ key: navigationSessionKey, status: 'loading' })
      const load = async (): Promise<void> => {
        let found = false
        try {
          found = await loadTranscriptThrough(props.sessionId, nodeId, sequence, request.signal)
        } catch {
          // Leave the selected marker available for retry.
        }
        if (request.signal.aborted) return
        navigationLoad.current = undefined
        setJumpStatus(found ? undefined : { key: navigationSessionKey, status: 'failed' })
        if (!found) setNavigationTarget(undefined)
      }
      void load()
    },
    [loadTranscriptThrough, navigationSessionKey, props.sessionId, revealConversationMessage],
  )
  const loadOlderHistory = useCallback((): void => {
    if (
      hasMoreHistory !== true ||
      loadingOlderHistory === true ||
      onLoadOlderHistory === undefined ||
      olderHistoryRequestRef.current?.sessionId === props.sessionId
    )
      return
    if (!captureHistoryAnchor()) return
    const request = { sessionId: props.sessionId }
    olderHistoryRequestRef.current = request
    const result = onLoadOlderHistory()
    if (result === undefined) {
      if (olderHistoryRequestRef.current === request) olderHistoryRequestRef.current = undefined
      return
    }
    void result.finally(() => {
      if (olderHistoryRequestRef.current === request) olderHistoryRequestRef.current = undefined
    })
  }, [captureHistoryAnchor, hasMoreHistory, loadingOlderHistory, onLoadOlderHistory, props.sessionId])
  const handleScroll = useCallback((): void => {
    const element = scrollRef.current
    if (element === null || !isUserScrollActive()) return
    const anchor = prependAnchorRef.current
    if (
      anchor !== undefined &&
      !isScrollAnchorCurrent(anchor) &&
      element.scrollHeight - element.clientHeight - element.scrollTop > 1
    ) {
      // A request can remain in flight while the reader keeps moving. Keep its
      // anchor at the newly observed position so prepend can still preserve it.
      captureHistoryAnchor()
    }
    if (props.pagedHistory !== true && element.scrollTop <= 24) loadOlderHistory()
  }, [
    captureHistoryAnchor,
    isScrollAnchorCurrent,
    isUserScrollActive,
    loadOlderHistory,
    scrollRef,
    props.pagedHistory,
  ])

  const handleInitialHistoryFilled = useCallback((): void => {
    pendingInitialFillSnapRef.current = props.sessionId
    scheduleScrollToLatest({ preserveBottom: true, immediate: true, snap: true })
  }, [props.sessionId, scheduleScrollToLatest])

  useInitialHistoryFill({
    sessionId: props.sessionId,
    nodes: props.nodes,
    beforeSequence: props.historyBeforeSequence,
    hasMore: hasMoreHistory,
    loading: loadingOlderHistory,
    load: onLoadOlderHistory,
    viewport: scrollRef,
    content: contentRef,
    reveal: props.revealTarget !== undefined,
    onFilled: handleInitialHistoryFilled,
  })

  const [compactionPreview, setCompactionPreview] = useState<{
    readonly sessionId: string
    readonly compaction: Extract<TimelineNode, { readonly kind: 'compaction' }>['compaction']
  }>()
  const onPreviewCompaction = useCallback(
    (compaction: Extract<TimelineNode, { readonly kind: 'compaction' }>['compaction']): void => {
      setCompactionPreview({ sessionId: props.sessionId, compaction })
    },
    [props.sessionId],
  )
  const activeCompactionPreview =
    compactionPreview?.sessionId === props.sessionId ? compactionPreview.compaction : undefined

  const hasLoadImage = props.onLoadImage !== undefined
  const hasShowInFolder = props.onShowInFolder !== undefined
  const hasOpenRetry = props.onOpenRetry !== undefined
  const hasOpenSession = props.onOpenSession !== undefined
  const hasBranch = props.onBranch !== undefined
  const hasFeedback = props.onFeedback !== undefined || props.onFeedbackSubmit !== undefined
  const hasOpenChangeDiff = props.onOpenChangeDiff !== undefined
  const hasOpenTurnDiff = props.onOpenTurnDiff !== undefined
  const hasGetChangeDetail = props.onGetChangeDetail !== undefined
  const nodeRenderContext = useMemo<TimelineNodeRenderContext>(
    () => ({
      revealSourceNodeId: props.revealTarget?.nodeId,
      revealRequestId: props.revealTarget?.requestId,
      expandedDetails,
      setExpandedDetails,
      onOpenLink: hasOpenLink ? requestOpenLink : undefined,
      onLoadImage: hasLoadImage ? stableOnLoadImage : undefined,
      onShowInFolder: hasShowInFolder ? stableOnShowInFolder : undefined,
      onOpenRetry: hasOpenRetry ? stableOnOpenRetry : undefined,
      onPreviewCompaction,
      onOpenSession: hasOpenSession ? stableOnOpenSession : undefined,
      userTextFacts,
      onBranch: hasBranch ? stableOnBranch : undefined,
      branching: props.branching === true,
      running,
      feedback: props.feedback,
      feedbackUnavailable: props.feedbackUnavailable,
      transcriptView,
      performanceUsage,
      onFeedback: hasFeedback ? stableOnFeedback : undefined,
      onFeedbackSubmit: props.onFeedbackSubmit === undefined ? undefined : stableOnFeedbackSubmit,
      onFeedbackPrepare: props.onFeedbackPrepare === undefined ? undefined : stableOnFeedbackPrepare,
      changes: props.changes,
      legacyChangeFallback: props.legacyChangeFallback,
      onOpenChangeDiff: hasOpenChangeDiff ? stableOnOpenChangeDiff : undefined,
      onOpenTurnDiff: hasOpenTurnDiff ? stableOnOpenTurnDiff : undefined,
      onGetChangeDetail: hasGetChangeDetail ? stableOnGetChangeDetail : undefined,
      requestOpenLink,
      t,
    }),
    [
      props.revealTarget?.nodeId,
      props.revealTarget?.requestId,
      expandedDetails,
      hasBranch,
      hasFeedback,
      hasGetChangeDetail,
      hasLoadImage,
      hasOpenChangeDiff,
      hasOpenLink,
      hasOpenSession,
      hasOpenTurnDiff,
      hasShowInFolder,
      props.branching,
      props.changes,
      props.legacyChangeFallback,
      props.feedback,
      props.feedbackUnavailable,
      performanceUsage,
      props.onFeedbackSubmit,
      props.onFeedbackPrepare,
      requestOpenLink,
      running,
      stableOnBranch,
      stableOnFeedback,
      stableOnFeedbackSubmit,
      stableOnFeedbackPrepare,
      stableOnGetChangeDetail,
      stableOnLoadImage,
      stableOnOpenChangeDiff,
      stableOnOpenRetry,
      stableOnOpenTurnDiff,
      hasOpenRetry,
      onPreviewCompaction,
      stableOnOpenSession,
      stableOnShowInFolder,
      transcriptView,
      t,
      userTextFacts,
    ],
  )
  const tailUsage = running ? null : renderAnswerUsage(footerAnswer, nodeRenderContext)
  const tailActions = running ? null : renderAnswerActions(footerAnswer, nodeRenderContext)

  useLayoutEffect(() => {
    const anchor = prependAnchorRef.current
    const element = scrollRef.current
    if (anchor === undefined || element === null) return
    if (props.loadingOlderHistory) {
      anchor.loading = true
      return
    }
    if (!isScrollAnchorCurrent(anchor)) {
      prependAnchorRef.current = undefined
      setHistoryAnchorSourceId(undefined)
      return
    }
    // Pinning the row can itself render before the host publishes its loading state.
    // Only a real prepend can consume the saved position, never a streaming tail update.
    if (anchor.firstId === props.nodes[0]?.id) {
      if (anchor.loading) {
        prependAnchorRef.current = undefined
        setHistoryAnchorSourceId(undefined)
      }
      return
    }
    if (virtualized.enabled && !virtualized.ready) return
    // Pin the original source row through prepend and virtualizer measurement.
    // Focused turns may receive a new wrapper id as older work is grouped in.
    const row =
      historyAnchorIndex < 0
        ? undefined
        : Array.from(element.querySelectorAll<HTMLElement>('.dsh-timeline__row[data-index]')).find(
            (candidate) => Number(candidate.dataset.index) === historyAnchorIndex,
          )
    if (virtualized.enabled && historyAnchorIndex >= 0 && row === undefined) return
    const release = (): void => {
      if (prependAnchorRef.current !== anchor) return
      prependAnchorRef.current = undefined
      setHistoryAnchorSourceId(undefined)
    }
    const reply =
      anchor.reply &&
      Array.from(row?.querySelectorAll<HTMLElement>('[data-transcript-message-id]') ?? []).find(
        (el) => el.dataset.transcriptMessageId === anchor.reply?.id && el.getBoundingClientRect().height > 0,
      )
    const target = reply ?? row
    const position = reply && anchor.reply ? { ...anchor, nodeOffset: anchor.reply.offset } : anchor
    restoreScrollAnchor(position, target)
    // Late thumbnail and disclosure measurements can arrive after the initial
    // render. A fresh reader gesture or navigation invalidates this anchor.
    historyResize.current?.disconnect()
    if (target && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => {
        if (!target.isConnected || !isScrollAnchorCurrent(anchor) || historyResize.current !== observer) {
          observer.disconnect()
          if (historyResize.current === observer) historyResize.current = undefined
          return
        }
        restoreScrollAnchor(position, target)
      })
      historyResize.current = observer
      if (contentRef.current) observer.observe(contentRef.current)
      if (row) observer.observe(row)
    }
    if (!virtualized.enabled || !row) {
      release()
      return
    }
    // The first scroll mounts the new range. Keep the source row pinned while
    // its neighbours replace estimates with measured heights.
    let frame = 0
    const align = (): void => {
      if (prependAnchorRef.current === anchor && target?.isConnected && isScrollAnchorCurrent(anchor))
        restoreScrollAnchor(position, target)
    }
    frame = window.requestAnimationFrame(() => {
      align()
      frame = window.requestAnimationFrame(() => {
        align()
        release()
      })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [
    props.loadingOlderHistory,
    props.nodes,
    historyAnchorIndex,
    contentRef,
    isScrollAnchorCurrent,
    setHistoryAnchorSourceId,
    restoreScrollAnchor,
    scrollRef,
    virtualized.enabled,
    virtualized.ready,
    virtualized.totalSize,
  ])

  const isStreamingOrRunning = props.streaming || running
  useLayoutEffect(() => {
    const content = contentRef.current
    if (content === null) return
    const clearContained = (): void => {
      for (const el of content.querySelectorAll<HTMLElement>('[data-stream-contain="true"]')) {
        el.removeAttribute('data-stream-contain')
        el.style.containIntrinsicBlockSize = ''
      }
    }
    if (!isStreamingOrRunning) {
      // Defer releasing containment slightly after streaming settles so the final
      // streaming frame never stalls waking up off-screen history all at once.
      const timer = window.setTimeout(clearContained, 120)
      return () => window.clearTimeout(timer)
    }
    // Batch-read exact content-box heights of settled historical rows and
    // tables/code blocks before activating content-visibility: auto so
    // scrollHeight stays pixel-identical while off-screen prior turns skip
    // Blink layout and paint from the very first frame of the next reply.
    const rowTargets: HTMLElement[] = []
    const regionTargets: HTMLElement[] = []
    const rows = content.querySelectorAll<HTMLElement>('.dsh-timeline__row')
    for (const row of rows) {
      if (row.hasAttribute('data-tail-message')) {
        if (row.hasAttribute('data-stream-contain')) {
          row.removeAttribute('data-stream-contain')
          row.style.containIntrinsicBlockSize = ''
        }
        continue
      }
      if (!virtualizedReady && !row.hasAttribute('data-stream-contain')) rowTargets.push(row)
      for (const region of row.querySelectorAll<HTMLElement>('.dsh-markdown__copy-region')) {
        if (!region.hasAttribute('data-stream-contain')) regionTargets.push(region)
      }
    }
    if (rowTargets.length === 0 && regionTargets.length === 0) return
    const rowHeights = rowTargets.map((row) => {
      const style = window.getComputedStyle(row)
      const padding =
        (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0)
      return Math.max(0, Math.round(row.clientHeight - padding))
    })
    const regionHeights = regionTargets.map((region) => region.clientHeight)
    for (let i = 0; i < rowTargets.length; i += 1) {
      const height = rowHeights[i] ?? 0
      if (height <= 0) continue
      const row = rowTargets[i]!
      row.style.containIntrinsicBlockSize = `${height}px`
      row.setAttribute('data-stream-contain', 'true')
    }
    for (let i = 0; i < regionTargets.length; i += 1) {
      const height = regionHeights[i] ?? 0
      if (height <= 0) continue
      const region = regionTargets[i]!
      region.style.containIntrinsicBlockSize = `${height}px`
      region.setAttribute('data-stream-contain', 'true')
    }
    return undefined
  }, [contentRef, displayNodes.length, isStreamingOrRunning, props.sessionId, virtualizedReady])

  const tailFooterPinned = isPinnedToBottom && running

  return (
    <div
      ref={shellRef}
      id={props.panelId}
      role={props.panelId === undefined ? undefined : 'tabpanel'}
      aria-labelledby={props.panelLabelledBy}
      tabIndex={props.panelId === undefined ? undefined : 0}
      className={`dsh-timeline-shell${navigationId === undefined ? '' : ' dsh-timeline-shell--navigating'}`}
      data-navigation-open={openNavigationId !== undefined}
      data-tail-footer-pinned={tailFooterPinned ? 'true' : undefined}
      onClickCapture={handleTimelineClickCapture}
    >
      <div ref={scrollbarProbeRef} className="dsh-timeline-shell__scrollbar-probe" aria-hidden="true" />
      {navigationId === undefined ? null : (
        <ConversationTimelineNavigation
          key={navigationSessionKey}
          id={navigationId}
          open={openNavigationId !== undefined}
          railRef={navigationRailRef}
          nodes={displayNodes}
          transcriptRef={scrollRef}
          contentRef={contentRef}
          indexEntries={navigationIndexState.entries}
          indexLoading={navigationIndexState.loading}
          indexFailed={navigationIndexState.failed}
          onRetryIndex={navigationIndexState.retry}
          jumpState={jumpStatus?.status}
          jumpTargetId={navigationTarget?.nodeId}
          onJump={jumpToConversationMessage}
        />
      )}
      <div
        ref={scrollRef}
        className="dsh-timeline"
        data-scroll-follow={isPinnedToBottom ? 'pinned' : 'free'}
        data-transcript-view={transcriptView}
        data-performance-usage={performanceUsage}
        data-coding-tools-enabled={codingToolsEnabled}
        role="region"
        aria-label={t('timeline.aria')}
        tabIndex={0}
        onScroll={handleScroll}
      >
        {props.hasMoreHistory && props.onLoadOlderHistory !== undefined ? (
          <div ref={historyMoreRef} className="dsh-timeline__history-more">
            <button
              type="button"
              className="dsh-timeline__history-more-button"
              disabled={props.loadingOlderHistory === true}
              onClick={loadOlderHistory}
            >
              {props.loadingOlderHistory === true ? (
                <>
                  <span className="dsh-skeleton dsh-timeline__history-more-skeleton" aria-hidden="true" />
                  <span>{t('timeline.loadingOlder')}</span>
                </>
              ) : (
                t('timeline.loadOlder')
              )}
            </button>
          </div>
        ) : null}
        {displayNodes.length === 0 && !running && !props.awaitingFirstPrompt ? (
          <div className="dsh-timeline__empty" role="status">
            <span className="dsh-timeline__empty-icon" aria-hidden="true">
              <Icon name="sparkles" />
            </span>
            <strong>{t('timeline.emptyTitle')}</strong>
            <span>{t('timeline.emptyHint')}</span>
          </div>
        ) : null}
        <div
          key={props.sessionId}
          ref={contentRef}
          className={`dsh-timeline__content${displayNodes.length > 0 ? ' dsh-timeline__content--session-enter' : ''}`}
        >
          <div
            ref={virtualizedReady ? virtualized.containerRef : undefined}
            className={`dsh-timeline__canvas${virtualized.enabled ? ' dsh-timeline__canvas--virtualized' : ''}${virtualizedReady ? ' dsh-timeline__canvas--virtualized-ready' : ''}`}
            style={virtualizedReady ? undefined : { height: 'auto' }}
          >
            {virtualizedReady
              ? virtualized.virtualItems.map((item) => {
                  const node = displayNodes[item.index]
                  if (node === undefined) return null
                  const rowKey = stableRowKeys[item.index] ?? node.id
                  const isUserEntered = rowKey === enteredUserRowKey
                  const rowEnterClass = isUserEntered
                    ? ` dsh-timeline__row--user-enter${enteredUserRowStaggered ? ' dsh-timeline__row--user-enter-staggered' : ''}`
                    : rowKey === enteredRowKey
                      ? ' dsh-timeline__row--enter'
                      : ''
                  return (
                    <div
                      key={item.key}
                      ref={virtualized.measureElement}
                      data-index={item.index}
                      data-node-id={node.id}
                      data-tail-message={node.id === latestRowId ? '' : undefined}
                      className={`dsh-timeline__row${rowEnterClass}`}
                    >
                      <TimelineRow
                        node={node}
                        context={nodeRenderContext}
                        delivery={deliveries.get(node.id)}
                        footerInTail={node.id === footerRowId}
                        interrupted={turnLabels.interrupted.has(node.id)}
                        durationMs={turnLabels.durations.get(node.id)}
                      />
                    </div>
                  )
                })
              : displayNodes.slice(unmeasuredRowStart).map((node, offset) => {
                  const index = unmeasuredRowStart + offset
                  const rowKey = stableRowKeys[index] ?? node.id
                  const isUserEntered = rowKey === enteredUserRowKey
                  const rowEnterClass = isUserEntered
                    ? ` dsh-timeline__row--user-enter${enteredUserRowStaggered ? ' dsh-timeline__row--user-enter-staggered' : ''}`
                    : rowKey === enteredRowKey
                      ? ' dsh-timeline__row--enter'
                      : ''
                  return (
                    <div
                      key={rowKey}
                      data-index={index}
                      data-node-id={node.id}
                      data-tail-message={node.id === latestRowId ? '' : undefined}
                      className={`dsh-timeline__row${rowEnterClass}`}
                    >
                      <TimelineRow
                        node={node}
                        context={nodeRenderContext}
                        delivery={deliveries.get(node.id)}
                        footerInTail={node.id === footerRowId}
                        interrupted={turnLabels.interrupted.has(node.id)}
                        durationMs={turnLabels.durations.get(node.id)}
                      />
                    </div>
                  )
                })}
          </div>
          {running || keepsTail ? (
            <div ref={tailFooterRef} className="dsh-timeline__tail-footer" data-running={running}>
              <div className="dsh-timeline__tail-activity" inert={!running}>
                <StreamingActivity
                  key={tailRun?.run}
                  active={running}
                  usingTool={usingTool}
                  {...(props.activeTurnStartedAt === undefined
                    ? {}
                    : { startedAt: props.activeTurnStartedAt })}
                  translate={t}
                />
              </div>
              <div className="dsh-timeline__tail-complete">
                <AnimatedDisclosure
                  className="dsh-timeline__tail-usage dsh-scale-transition"
                  open={tailUsage !== null}
                >
                  {tailUsage}
                </AnimatedDisclosure>
                <AnimatedDisclosure
                  className="dsh-timeline__tail-actions dsh-scale-transition"
                  open={tailActions !== null}
                >
                  {tailActions}
                </AnimatedDisclosure>
              </div>
            </div>
          ) : null}
        </div>
        {props.streaming ? (
          <span className="dsh-sr-only" aria-live="polite">
            {t('timeline.streaming')}
          </span>
        ) : null}
        {/* Mounted only while an outcome is up, like the per-row copy button. */}
        {copyFallbackAnnounced ? (
          <span className="dsh-sr-only" role="status">
            {t('message.copied')}
          </span>
        ) : null}
      </div>
      {props.onQuoteText === undefined ? null : (
        <SelectionQuoteAction
          key={props.sessionId}
          viewportRef={scrollRef}
          label={t('quote.action')}
          onQuote={props.onQuoteText}
        />
      )}
      {showJumpToLatest ? (
        <ScrollToLatestButton
          label={t('timeline.jump')}
          onClick={() => {
            prependAnchorRef.current = undefined
            setHistoryAnchorSourceId(undefined)
            userScrollToLatest()
          }}
        />
      ) : null}
      {activeCompactionPreview === undefined ? null : (
        <CompactionSummaryDialog
          compaction={activeCompactionPreview}
          translate={t}
          onClose={() => setCompactionPreview(undefined)}
          {...(hasOpenLink ? { onOpenLink: requestOpenLink } : {})}
        />
      )}
      {openLinkError === undefined ? null : (
        <ToolLinkErrorDialog
          href={
            isArtifactReference(openLinkError.href)
              ? producedFileLabel(openLinkError.href)
              : openLinkError.href
          }
          message={openLinkError.message}
          busy={openLinkBusy}
          onClose={() => setOpenLinkError(undefined)}
          onRetry={() => requestOpenLink(openLinkError.href, undefined, openLinkError.files)}
          onOpenDelivery={
            openLinkError.alternative === undefined
              ? undefined
              : () => requestOpenLink(openLinkError.alternative!)
          }
          t={t}
        />
      )}
    </div>
  )
})

type Delivery = Extract<PresentedTimelineNode, { kind: 'deliverables' }>
function attachDeliveries(nodes: readonly PresentedTimelineNode[]): {
  rows: readonly PresentedTimelineNode[]
  deliveries: ReadonlyMap<string, Delivery>
} {
  const deliveries = new Map<string, Delivery>()
  if (!nodes.some((node) => node.kind === 'deliverables')) return { rows: nodes, deliveries }
  const answers = new Map<number, string>()
  for (const node of nodes) {
    if (node.kind === 'focused-turn' && node.answer !== undefined) answers.set(node.turn, node.id)
    else if (
      (node.kind === 'assistant-message' || node.kind === 'assistant-turn') &&
      node.turn !== undefined &&
      node.markdown.trim() !== ''
    )
      answers.set(node.turn, node.id)
  }
  const rows = nodes.filter((node) => {
    if (node.kind !== 'deliverables') return true
    const id = answers.get(node.turn)
    if (id === undefined) return true
    const existing = deliveries.get(id)
    deliveries.set(
      id,
      existing === undefined ? node : { ...existing, files: [...existing.files, ...node.files] },
    )
    return false
  })
  return { rows, deliveries }
}

/**
 * Keep React mount keys and virtualizer cache keys stable when a streaming
 * assistant attempt settles into its durable message ID for the same turn/step,
 * preventing a full TimelineRow + MarkdownContent unmount/remount flash.
 */
function buildStableRowKeys(nodes: readonly PresentedTimelineNode[]): readonly string[] {
  const focusedTurnCounts = new Map<number, number>()
  const stepCounts = new Map<string, number>()
  return nodes.map((node) => {
    if (node.kind === 'focused-turn') {
      const occurrence = focusedTurnCounts.get(node.turn) ?? 0
      focusedTurnCounts.set(node.turn, occurrence + 1)
      return `focused-turn-span:${node.turn}:${occurrence}`
    }
    if (
      (node.kind === 'assistant-message' || node.kind === 'assistant-turn') &&
      node.turn !== undefined &&
      node.step !== undefined
    ) {
      const coord = `${node.turn}:${node.step}`
      const occurrence = stepCounts.get(coord) ?? 0
      stepCounts.set(coord, occurrence + 1)
      return `assistant-step:${coord}:${occurrence}`
    }
    return node.id
  })
}
