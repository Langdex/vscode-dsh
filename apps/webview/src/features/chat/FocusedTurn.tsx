import { useReasoningPreference } from '../../app/ReasoningProvider.js'
import { memo, useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { DisclosureChevron, ToolGroupIcon } from '@dsh-vscode/ui'
import {
  preserveDisclosurePosition,
  useScrollFollow,
  type ScrollAnchor,
} from '../../components/common/useScrollFollow.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { ContentFlow } from '../../components/common/index.js'
import { FinishedTurnContext } from './ReasoningDisclosure.js'
import { focusedReasoningSummary } from './reasoning-preview.js'
import { Icon } from '../../ui/Icon.js'
import { renderAnswerActions, renderAnswerUsage, renderTimelineNode } from './timeline-renderers.js'
import { assistantBlocksFromAggregates, type TimelineNodeRenderContext } from './timeline-shared.js'
import {
  hasFocusedBody,
  hasReadableReasoning,
  summarizeFocusedWork,
  type FocusedAnswerNode,
  type FocusedTurnNode,
  type FocusedWorkNode,
} from './focused-timeline-projection.js'
import { timelineSourceNodeIds } from './timeline-inspector-target.js'
import { FocusedToolActivity } from './FocusedToolActivity.js'
import { createNodeSignatureProjector } from './timeline-projection.js'
import type { ToolTimelineNode } from './ToolCallCollection.js'
import { producedFilePaths, renderProducedFiles } from './timeline-produced-files.js'
import { TurnChangesCard } from './TurnChangesCard.js'
import { projectTurnChanges } from './turn-changes.js'
import { formatElapsedDuration } from './timeline-labels.js'
import { TurnDurationLine } from './TurnDurationLine.js'

export function FocusedTurn(props: {
  readonly node: FocusedTurnNode
  readonly context: TimelineNodeRenderContext
  readonly delivery?: ReactElement | null
  readonly footerInTail?: boolean
  readonly durationMs?: number | undefined
  readonly interrupted?: boolean
}): ReactElement {
  const { node, context } = props
  const contentProjector = useMemo(() => createFocusedContentProjector(), [])
  const content = useMemo(() => contentProjector(node.nodes), [contentProjector, node.nodes])
  const lastProcess = content.findLast((part) => part.kind === 'process')
  const live = node.live === true && props.interrupted !== true
  // The footer describes the original closing reply, regardless of display segments.
  const answerActions = props.footerInTail === true ? null : renderAnswerActions(node.answer, context)
  const answerUsage = props.footerInTail === true ? null : renderAnswerUsage(node.answer, context)
  const parts = (segments: readonly FocusedContent[]): ReactElement[] =>
    segments.map((part, index) =>
      part.kind === 'process' ? (
        <FocusedProcess
          key={part.key}
          processId={`${node.processId ?? node.id}:${part.key}`}
          members={part.members}
          context={context}
          live={live && part === lastProcess}
          ended={node.foldable || index < segments.length - 1}
        />
      ) : (
        <div className="dsh-focused-turn__answer" key={part.key} data-transcript-message-id={part.node.id}>
          {renderTimelineNode(part.node, context)}
        </div>
      ),
    )
  const footer = (
    <AnimatedDisclosure
      className="dsh-focused-turn__footer dsh-scale-transition"
      open={answerUsage !== null || answerActions !== null}
    >
      {answerUsage}
      {answerActions}
    </AnimatedDisclosure>
  )
  const producedFilesProjector = useMemo(() => createProducedFilesProjector(), [])
  const turnToolsProjector = useMemo(() => createTurnToolsProjector(), [])
  const turnTools = useMemo(() => turnToolsProjector(node.nodes), [turnToolsProjector, node.nodes])
  const turnChanges = useMemo(
    () => projectTurnChanges(turnTools, context.changes, node.turn, context.legacyChangeFallback),
    [turnTools, context.changes, node.turn, context.legacyChangeFallback],
  )
  const producedPaths = useMemo(
    () => (turnChanges !== undefined || props.delivery != null ? [] : producedFilesProjector(node.nodes)),
    [producedFilesProjector, node.nodes, turnChanges, props.delivery],
  )
  const produced =
    turnChanges !== undefined ? (
      <TurnChangesCard
        summary={turnChanges}
        onOpenLink={context.onOpenLink === undefined ? undefined : context.requestOpenLink}
        onOpenChangeDiff={context.onOpenChangeDiff}
        onOpenTurnDiff={context.onOpenTurnDiff}
        onGetChangeDetail={context.onGetChangeDetail}
        t={context.t}
      />
    ) : (
      renderProducedFiles(
        producedPaths,
        context.onOpenLink === undefined ? undefined : context.requestOpenLink,
        context.t,
      )
    )
  const tail = content.findLast((part) => part.kind === 'reply')
  const tailIndex = tail === undefined ? -1 : content.lastIndexOf(tail)
  // Only the closing reply sits outside the fold; a step recorded after it stays
  // with the reply instead of disappearing behind the finished header.
  const hidden = tailIndex < 0 ? content : content.slice(0, tailIndex)
  const trailing = tailIndex < 0 ? [] : content.slice(tailIndex + 1)
  const closing = tail !== undefined
  // A Turn that closed cleanly folds its whole process — including the context
  // it injected and its context compaction notices — behind one finished
  // header. Its closing reply stays readable; a live, failed or interrupted
  // Turn, and a Turn with nothing to hide, keeps every step in place.
  const folded = node.foldable && !live && closing && hidden.length > 0

  // The closing reply keeps its key in both phases, so a reply that streamed
  // above the fold is moved rather than remounted when the Turn settles.
  const answer =
    tail !== undefined && closing ? (
      <div className="dsh-focused-turn__answer" key={tail.key} data-transcript-message-id={tail.node.id}>
        {renderTimelineNode(tail.node, context)}
      </div>
    ) : null
  const children: ReactElement[] = folded
    ? [
        <FocusedTurnFold
          key="finished"
          turn={node}
          context={context}
          durationMs={props.durationMs}
          segments={parts(hidden)}
        />,
        ...(answer === null ? [] : [answer]),
        ...parts(trailing),
      ]
    : [
        <TurnDurationLine
          key="duration"
          durationMs={props.durationMs}
          interrupted={props.interrupted === true}
          t={context.t}
        />,
        ...parts(content),
      ]
  return (
    <section className="dsh-focused-turn" data-turn={node.turn} data-process-live={live}>
      {/* Stopped and failed turns can end without a closing reply or a finish header. */}
      <FinishedTurnContext.Provider value={!live}>{children}</FinishedTurnContext.Provider>
      {produced}
      {props.delivery}
      {footer}
    </section>
  )
}

/** One finished-Turn header: a single click opens the whole hidden process. */
function FocusedTurnFold(props: {
  readonly turn: FocusedTurnNode
  readonly context: TimelineNodeRenderContext
  readonly durationMs: number | undefined
  readonly segments: readonly ReactElement[]
}): ReactElement {
  const { turn, context, durationMs, segments } = props
  const bodyId = useId()
  const summaryId = useId()
  const collapsedId = `${turn.id}:finished-collapsed`
  const revealed =
    context.revealSourceNodeId !== undefined && turn.sourceIds.includes(context.revealSourceNodeId)
  const open = revealed || (!context.expandedDetails.has(collapsedId) && context.expandedDetails.has(turn.id))
  const toggle = (): void =>
    context.setExpandedDetails((current) => {
      const next = new Set(current)
      if (open) {
        next.delete(turn.id)
        next.add(collapsedId)
        return next
      }
      next.delete(collapsedId)
      next.add(turn.id)
      return next
    })
  return (
    <div className="dsh-focused-turn__group dsh-focused-turn__finish">
      <button
        type="button"
        className="dsh-focused-turn__summary dsh-focused-turn__finish-summary"
        aria-expanded={open}
        id={summaryId}
        aria-controls={bodyId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          toggle()
        }}
      >
        <Icon name="analysis" />
        <span>
          {durationMs === undefined
            ? context.t('timeline.focused.completed')
            : context.t('timeline.focused.finished', {
                duration: formatElapsedDuration(durationMs, context.t),
              })}
        </span>
        <DisclosureChevron expanded={open} />
      </button>
      <AnimatedDisclosure id={bodyId} open={open} className="dsh-focused-turn__disclosure">
        <div className="dsh-focused-turn__finish-body">{segments}</div>
      </AnimatedDisclosure>
    </div>
  )
}

interface ProcessMember {
  readonly key: string
  readonly node: FocusedWorkNode
}

const WORK_PAGE_SIZE = 60
const WORK_PRELOAD_DISTANCE = 80

const FocusedProcess = memo(function FocusedProcess(props: {
  readonly processId: string
  readonly members: readonly ProcessMember[]
  readonly context: TimelineNodeRenderContext
  readonly live: boolean
  readonly ended: boolean
}): ReactElement {
  const { processId, members, context, live, ended } = props
  const bodyId = useId()
  const summaryId = useId()
  const earlierWorkAnchor = useRef<{ anchor: ScrollAnchor; row: HTMLElement } | undefined>(undefined)
  const lastTop = useRef<number | undefined>(undefined)
  const [visibleWork, setVisibleWork] = useState(WORK_PAGE_SIZE)
  const [readingStart, setReadingStart] = useState<number | undefined>(undefined)
  const summary = useMemo(() => summarizeFocusedWork(members.map((member) => member.node)), [members])
  const finished = ended && summary.settled
  const failedCount = summary.failedCount
  const revealDismissedId = `${processId}:reveal-dismissed:${context.revealRequestId ?? context.revealSourceNodeId}`
  const revealSource = context.revealSourceNodeId
  const revealed =
    revealSource !== undefined &&
    members.some(
      ({ node }) => node.id === revealSource || timelineSourceNodeIds(node).includes(revealSource),
    ) &&
    !context.expandedDetails.has(revealDismissedId)
  const collapsedId = `${processId}:collapsed`
  const level = useReasoningPreference()?.reasoning
  const open =
    revealed ||
    (!context.expandedDetails.has(collapsedId) &&
      (context.expandedDetails.has(processId) || (live && level !== 'folded')))
  const reasoningPreview = useMemo(() => (live ? liveReasoningPreview(members) : ''), [live, members])
  const followLiveWork = open && live && context.running && !revealed
  const lastWork = members.at(-1)?.node
  const projectSignature = useMemo(() => createNodeSignatureProjector(), [])
  const {
    scrollRef: processRef,
    contentRef: processContentRef,
    captureScrollAnchor,
    restoreScrollAnchor,
    isUserScrollActive,
  } = useScrollFollow({
    sessionId: processId,
    contentKey: typeof ResizeObserver === 'undefined' ? projectSignature(lastWork) : (lastWork?.id ?? ''),
    itemCount: open ? members.length : 0,
    autoFollow: followLiveWork,
    viewportOpen: open,
    smoothTailGrowth: true,
    bottomThreshold: 1,
  })
  // Keep the start fixed while reading. A new tool result must not evict a row
  // above the reader or change the identity of the first grouped tool row.
  let workStart = followLiveWork
    ? Math.max(0, Math.min(readingStart ?? Infinity, members.length - visibleWork))
    : 0
  while (
    workStart > 0 &&
    members[workStart]?.node.kind === 'tool' &&
    members[workStart - 1]?.node.kind === 'tool'
  )
    workStart--

  useLayoutEffect(() => {
    const pending = earlierWorkAnchor.current
    earlierWorkAnchor.current = undefined
    if (pending && open)
      restoreScrollAnchor(pending.anchor, pending.row.isConnected ? pending.row : undefined)
    // Initial tail placement may happen after this layout effect.
    lastTop.current = open ? processRef.current?.scrollTop || undefined : undefined
  }, [open, processRef, restoreScrollAnchor, workStart])

  // A run of grouped calls may be too short to scroll. Fill one page per frame
  // until the reader can scroll, without mounting the entire log at once.
  useLayoutEffect(() => {
    const viewport = processRef.current
    if (
      !viewport ||
      workStart === 0 ||
      readingStart !== undefined ||
      !viewport.clientHeight ||
      viewport.scrollHeight > viewport.clientHeight + 1
    )
      return
    const frame = window.requestAnimationFrame(() => {
      if (viewport.clientHeight && viewport.scrollHeight <= viewport.clientHeight + 1)
        setVisibleWork(members.length - workStart + WORK_PAGE_SIZE)
    })
    return () => window.cancelAnimationFrame(frame)
  }, [members.length, processRef, readingStart, workStart])

  const onProcessScroll = (): void => {
    const viewport = processRef.current
    if (!viewport || !followLiveWork) return
    const top = viewport.scrollTop
    const previous = lastTop.current
    lastTop.current = top
    if (viewport.scrollHeight - viewport.clientHeight - top <= 1) {
      if (readingStart !== undefined) {
        setVisibleWork(members.length - workStart)
        setReadingStart(undefined)
      }
      return
    }
    if (!isUserScrollActive()) return
    if (readingStart === undefined) setReadingStart(workStart)
    if (
      !workStart ||
      top > WORK_PRELOAD_DISTANCE ||
      (previous !== undefined && top >= previous) ||
      earlierWorkAnchor.current
    )
      return
    const row = processContentRef.current?.firstElementChild
    if (!(row instanceof HTMLElement)) return
    const anchor = captureScrollAnchor(row)
    if (!anchor) return
    // Use a real row offset so concurrent growth at the tail is not counted as
    // prepended height. Do not add nested transcript data-node-id attributes.
    earlierWorkAnchor.current = {
      row,
      anchor: {
        ...anchor,
        nodeOffset: row.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
      },
    }
    setReadingStart(Math.max(0, workStart - WORK_PAGE_SIZE))
  }
  const process: ReactElement[] = []
  if (open)
    for (let index = workStart; index < members.length; index++) {
      const { key, node: member } = members[index]!
      if (member.kind !== 'tool') {
        process.push(
          <div key={key} data-source-node-id={member.id}>
            {renderTimelineNode(member, context)}
          </div>,
        )
        continue
      }
      const tools: ToolTimelineNode[] = [member]
      for (let next = members[index + 1]?.node; next?.kind === 'tool'; next = members[index + 1]?.node) {
        tools.push(next)
        index++
      }
      process.push(
        <div key={key}>
          <FocusedToolActivity
            tools={tools}
            expanded={context.expandedDetails}
            onExpandedChange={context.setExpandedDetails}
            translate={context.t}
            transcriptView={context.transcriptView}
            revealSourceNodeId={context.revealSourceNodeId}
            revealRequestId={context.revealRequestId}
            {...(context.onOpenLink === undefined ? {} : { onOpenLink: context.requestOpenLink })}
            {...(context.onLoadImage === undefined ? {} : { onLoadImage: context.onLoadImage })}
          />
        </div>,
      )
    }
  const toggle = (): void =>
    context.setExpandedDetails((current) => {
      const next = new Set(current)
      if (open) {
        next.delete(processId)
        next.add(collapsedId)
        if (revealed) next.add(revealDismissedId)
      } else {
        next.delete(collapsedId)
        next.add(processId)
      }
      return next
    })
  const commandsOnly = summary.toolCount > 0 && summary.commandCount === summary.toolCount
  // A Turn that is still running a call has no settled step count to report.
  const trailingWork = members.findLast(
    (member) => member.node.kind !== 'context-injection-group' && member.node.kind !== 'compaction',
  )?.node
  const pendingCall = live && !ended && trailingWork?.kind === 'tool'
  const summaryLabel = pendingCall
    ? context.t('timeline.focused.thinking')
    : summary.toolCount === 0
      ? context.t(
          finished
            ? 'timeline.focused.analysisComplete'
            : live
              ? 'timeline.focused.thinking'
              : 'timeline.focused.process',
        )
      : failedCount > 0
        ? context.t(
            commandsOnly ? 'timeline.focused.commandsWithFailures' : 'timeline.focused.usedToolsWithFailures',
            { count: summary.toolCount, failed: failedCount },
          )
        : context.t(commandsOnly ? 'timeline.focused.commands' : 'timeline.focused.usedTools', {
            count: summary.toolCount,
          })
  return (
    <div className="dsh-focused-turn__group">
      <button
        type="button"
        className="dsh-focused-turn__summary"
        data-preview={!open && reasoningPreview !== '' ? '' : undefined}
        aria-expanded={open}
        id={summaryId}
        aria-controls={bodyId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          toggle()
        }}
      >
        {summary.toolCount > 0 && !commandsOnly && failedCount === 0 ? (
          <ToolGroupIcon />
        ) : (
          <Icon
            name={failedCount > 0 ? 'alert' : commandsOnly ? 'terminal' : finished ? 'analysis' : 'status'}
          />
        )}
        <span>{summaryLabel}</span>
        {!open && reasoningPreview !== '' ? (
          <ContentFlow as="span" variant="truncate" className="dsh-timeline__reasoning-summary">
            {reasoningPreview.replace(/\s+/gu, ' ')}
          </ContentFlow>
        ) : null}
        <DisclosureChevron expanded={open} />
      </button>
      <AnimatedDisclosure id={bodyId} open={open} className="dsh-focused-turn__disclosure">
        <div
          ref={processRef}
          onScroll={onProcessScroll}
          className="dsh-focused-turn__process"
          role="region"
          aria-labelledby={summaryId}
          tabIndex={open ? 0 : undefined}
        >
          <div ref={processContentRef} className="dsh-focused-turn__process-content">
            {process}
          </div>
        </div>
      </AnimatedDisclosure>
    </div>
  )
})

/** The sentence a folded live run is producing now, so its summary still reads as progress. */
function liveReasoningPreview(members: readonly ProcessMember[]): string {
  for (let index = members.length - 1; index >= 0; index -= 1) {
    const node = members[index]!.node
    const markdown =
      node.kind === 'assistant-message'
        ? (node.reasoning?.markdown ?? '')
        : node.kind === 'assistant-turn' && node.blocks[0]?.kind === 'reasoning'
          ? node.blocks[0].markdown
          : ''
    if (markdown.trim() === '') continue
    return focusedReasoningSummary(markdown, true)
  }
  return ''
}

type FocusedContent =
  | { readonly kind: 'process'; readonly key: string; readonly members: ProcessMember[] }
  | { readonly kind: 'reply'; readonly key: string; readonly node: FocusedAnswerNode }

function isStreamingTailMarkdownGrowth(
  previous: readonly FocusedWorkNode[],
  next: readonly FocusedWorkNode[],
): boolean {
  if (previous.length === 0 || previous.length !== next.length) return false
  const lastIndex = next.length - 1
  for (let i = 0; i < lastIndex; i += 1) {
    if (previous[i] !== next[i]) return false
  }
  const before = previous[lastIndex]
  const after = next[lastIndex]
  return (
    before?.kind === 'assistant-message' &&
    after?.kind === 'assistant-message' &&
    before.id === after.id &&
    before.streaming &&
    after.streaming &&
    before.reasoning?.markdown === after.reasoning?.markdown &&
    before.reasoning?.streaming === after.reasoning?.streaming &&
    hasFocusedBody(before) &&
    after.markdown.startsWith(before.markdown)
  )
}

function createTurnToolsProjector(): (nodes: readonly FocusedWorkNode[]) => readonly ToolTimelineNode[] {
  let previous:
    { readonly nodes: readonly FocusedWorkNode[]; readonly tools: readonly ToolTimelineNode[] } | undefined
  return (nodes) => {
    if (previous !== undefined && isStreamingTailMarkdownGrowth(previous.nodes, nodes)) {
      previous = { nodes, tools: previous.tools }
      return previous.tools
    }
    const tools = nodes.flatMap((member) =>
      member.kind === 'tool' ? [member] : member.kind === 'assistant-turn' ? member.tools : [],
    )
    previous = { nodes, tools }
    return tools
  }
}

function createProducedFilesProjector(): (nodes: readonly FocusedWorkNode[]) => readonly string[] {
  let previous: { readonly nodes: readonly FocusedWorkNode[]; readonly paths: readonly string[] } | undefined
  return (nodes) => {
    if (previous !== undefined && isStreamingTailMarkdownGrowth(previous.nodes, nodes)) {
      previous = { nodes, paths: previous.paths }
      return previous.paths
    }
    const paths = producedFilePaths(
      nodes.flatMap((member) =>
        member.kind === 'tool' ? [member] : member.kind === 'assistant-turn' ? member.tools : [],
      ),
    )
    previous = { nodes, paths }
    return paths
  }
}

/**
 * Reuse unchanged earlier process/reply segments when only the final streaming
 * reply's markdown grows so memoized FocusedProcess components skip re-renders.
 */
function createFocusedContentProjector(): (nodes: readonly FocusedWorkNode[]) => readonly FocusedContent[] {
  let previousNodes: readonly FocusedWorkNode[] | undefined
  let previousContent: readonly FocusedContent[] | undefined
  return (nodes) => {
    if (
      previousNodes !== undefined &&
      previousContent !== undefined &&
      previousContent.length > 0 &&
      isStreamingTailMarkdownGrowth(previousNodes, nodes)
    ) {
      const lastSegment = previousContent[previousContent.length - 1]
      const updatedNode = nodes[nodes.length - 1]
      if (
        lastSegment?.kind === 'reply' &&
        updatedNode?.kind === 'assistant-message' &&
        lastSegment.node.id === updatedNode.id
      ) {
        const { reasoning: _reasoning, ...body } = updatedNode
        void _reasoning
        const nextContent = previousContent.slice()
        nextContent[nextContent.length - 1] = {
          kind: 'reply',
          key: lastSegment.key,
          node: { ...body, turnUsage: undefined },
        }
        previousNodes = nodes
        previousContent = nextContent
        return nextContent
      }
    }
    const content = splitFocusedContent(nodes)
    previousNodes = nodes
    previousContent = content
    return content
  }
}

/** A visible reply ends the preceding process and leaves later work in place. */
function splitFocusedContent(nodes: readonly FocusedWorkNode[]): readonly FocusedContent[] {
  const content: FocusedContent[] = []
  const replyStepCounts = new Map<string, number>()
  const stableReplyKey = (id: string, turn: number | undefined, step: number | undefined): string => {
    if (turn === undefined || step === undefined) return `reply:${id}`
    const coord = `${turn}:${step}`
    const occurrence = replyStepCounts.get(coord) ?? 0
    replyStepCounts.set(coord, occurrence + 1)
    return `reply-step:${coord}:${occurrence}`
  }
  const appendProcess = (node: FocusedWorkNode, key: string): void => {
    const previous = content.at(-1)
    const member = { key, node }
    if (previous?.kind === 'process') previous.members.push(member)
    else content.push({ kind: 'process', key, members: [member] })
  }
  // Compaction notices are Turn-level bookkeeping: keep them with the work
  // process so the live thinking header and the finished fold both own them.
  // When a notice follows a reply-only Turn, place that process before the
  // reply so it does not escape the finished fold as a trailing live process.
  const attachToWork = (node: FocusedWorkNode, key: string): void => {
    const process = content.findLast((part) => part.kind === 'process')
    const member = { key, node }
    if (process?.kind === 'process') process.members.push(member)
    else {
      const nextProcess = { kind: 'process' as const, key, members: [member] }
      const replyIndex = content.findIndex((part) => part.kind === 'reply')
      if (replyIndex < 0) content.push(nextProcess)
      else content.splice(replyIndex, 0, nextProcess)
    }
  }
  for (const node of nodes) {
    if (node.kind === 'context-injection-group') {
      appendProcess(node, `context:${node.id}`)
      continue
    }
    if (node.kind === 'compaction') {
      attachToWork(node, `compaction:${node.id}`)
      continue
    }
    if (node.kind === 'tool') {
      appendProcess(node, `tool:${node.id}`)
      continue
    }
    if (node.kind === 'assistant-message') {
      const { reasoning, ...body } = node
      if (reasoning !== undefined && hasReadableReasoning(reasoning))
        appendProcess(
          {
            ...body,
            reasoning,
            markdown: '',
            images: [],
            streaming: reasoning.streaming,
            turnUsage: undefined,
          },
          `reasoning:${node.id}`,
        )
      if (hasFocusedBody(node))
        content.push({
          kind: 'reply',
          key: stableReplyKey(node.id, node.turn, node.step),
          node: { ...body, turnUsage: undefined },
        })
      continue
    }
    const blocks = node.blocks.length === 0 ? assistantBlocksFromAggregates(node) : node.blocks
    const base = { ...node, images: [], tools: [], turnUsage: undefined }
    delete base.reasoning
    for (const block of blocks) {
      if (block.kind === 'tool') {
        appendProcess(block.node, `tool:${block.node.id}`)
        continue
      }
      const part = { ...base, blocks: [block], streaming: block.streaming }
      if (block.kind === 'reasoning') {
        if (hasReadableReasoning(block))
          appendProcess({ ...part, id: block.id, markdown: '' }, `reasoning:${block.id}`)
      } else if (block.markdown.trim() !== '' || (block.images?.length ?? 0) > 0) {
        content.push({
          kind: 'reply',
          key: stableReplyKey(block.id, node.turn, node.step),
          node: { ...part, id: block.id, markdown: block.markdown },
        })
      }
    }
  }
  return content
}
