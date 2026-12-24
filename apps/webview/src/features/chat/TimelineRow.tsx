import { memo, type ReactElement } from 'react'
import type { MessageFeedbackItem } from '@dsh-vscode/domain'
import {
  assistantBlocksFromAggregates,
  assistantMessageId,
  type DisplayTimelineNode,
  type TimelineNodeRenderContext,
} from './timeline-shared.js'
import { renderTimelineNode, renderAnswerActions } from './timeline-renderers.js'
import { FocusedTurn } from './FocusedTurn.js'
import { TurnDurationLine } from './TurnDurationLine.js'
import { isAutomationTriggerNode, isTaskNotice } from './timeline-user-text-facts.js'
import type { PresentedTimelineNode } from './focused-timeline-projection.js'

export const TimelineRow = memo(
  function TimelineRow(props: {
    readonly node: PresentedTimelineNode
    readonly context: TimelineNodeRenderContext
    readonly delivery?: Extract<PresentedTimelineNode, { kind: 'deliverables' }> | undefined
    readonly footerInTail: boolean
    readonly interrupted: boolean
    readonly durationMs?: number | undefined
  }): ReactElement {
    const { node, footerInTail, interrupted, durationMs } = props
    const files = props.delivery?.files
    const context: TimelineNodeRenderContext =
      files === undefined
        ? props.context
        : {
            ...props.context,
            requestOpenLink: (href, onFailure) => props.context.requestOpenLink(href, onFailure, files),
          }
    const delivery = props.delivery === undefined ? null : renderTimelineNode(props.delivery, context)
    // A focused Turn owns its own timing: the finished header carries it once the
    // Turn folds, so the row must never stack a second duration line above it.
    if (node.kind === 'focused-turn')
      return (
        <FocusedTurn
          node={node}
          context={context}
          delivery={delivery}
          footerInTail={footerInTail}
          durationMs={durationMs}
          interrupted={interrupted}
        />
      )
    const body = renderTimelineNode(node, context, { footerInTail, delivery })
    // History without a turn number has no enclosing FocusedTurn to own the actions.
    const content =
      !footerInTail && (node.kind === 'assistant-message' || node.kind === 'assistant-turn') ? (
        <>
          {body}
          {renderAnswerActions(node, context)}
        </>
      ) : (
        body
      )
    if (durationMs === undefined && !interrupted) return content
    return (
      <div>
        <TurnDurationLine durationMs={durationMs} interrupted={interrupted} t={context.t} />
        {content}
      </div>
    )
  },
  (previous, next) =>
    previous.node === next.node &&
    previous.delivery === next.delivery &&
    previous.footerInTail === next.footerInTail &&
    previous.interrupted === next.interrupted &&
    previous.durationMs === next.durationMs &&
    timelineRowContextEqual(previous.node, previous.context, next.context),
)

function timelineRowContextEqual(
  node: PresentedTimelineNode,
  previous: TimelineNodeRenderContext,
  next: TimelineNodeRenderContext,
): boolean {
  if (previous === next) return true
  if (
    previous.revealSourceNodeId !== next.revealSourceNodeId ||
    previous.revealRequestId !== next.revealRequestId
  )
    return false
  if (node.kind === 'focused-turn') return previous === next
  if (
    (node.kind === 'assistant-turn' &&
      (previous.changes !== next.changes || previous.legacyChangeFallback !== next.legacyChangeFallback)) ||
    previous.setExpandedDetails !== next.setExpandedDetails ||
    previous.onOpenLink !== next.onOpenLink ||
    previous.requestOpenLink !== next.requestOpenLink ||
    previous.onLoadImage !== next.onLoadImage ||
    previous.onShowInFolder !== next.onShowInFolder ||
    previous.onOpenRetry !== next.onOpenRetry ||
    previous.onPreviewCompaction !== next.onPreviewCompaction ||
    previous.onOpenSession !== next.onOpenSession ||
    previous.userTextFacts !== next.userTextFacts ||
    previous.onBranch !== next.onBranch ||
    previous.branching !== next.branching ||
    previous.running !== next.running ||
    previous.onFeedback !== next.onFeedback ||
    previous.onFeedbackSubmit !== next.onFeedbackSubmit ||
    previous.onFeedbackPrepare !== next.onFeedbackPrepare ||
    previous.feedbackUnavailable !== next.feedbackUnavailable ||
    previous.transcriptView !== next.transcriptView ||
    previous.performanceUsage !== next.performanceUsage ||
    previous.t !== next.t
  )
    return false

  if (!expandedDetailsEqualForNode(node, previous.expandedDetails, next.expandedDetails)) return false
  return feedbackEqualForNode(node, previous.feedback, next.feedback)
}

function expandedDetailsEqualForNode(
  node: DisplayTimelineNode,
  previous: ReadonlySet<string>,
  next: ReadonlySet<string>,
): boolean {
  if (previous === next) return true
  const check = (key: string): boolean => previous.has(key) === next.has(key)
  switch (node.kind) {
    case 'context-injection-group':
    case 'compaction':
    case 'retry':
    case 'tool':
      return check(node.id)
    case 'user-message':
      return (!isAutomationTriggerNode(node) && !isTaskNotice(node.source)) || check(node.id)
    case 'turn-terminal':
      return check(`failure:${node.id}`)
    case 'assistant-message':
      return check(`usage:${node.id}`) && (node.reasoning === undefined || check(`reasoning:${node.id}`))
    case 'reasoning':
      return check(`reasoning:assistant-turn:${node.id}:${node.id}`)
    case 'assistant-turn': {
      if (!check(`usage:${node.id}`)) return false
      const blocks = node.blocks.length === 0 ? assistantBlocksFromAggregates(node) : node.blocks
      for (const block of blocks) {
        const key = block.kind === 'tool' ? block.node.id : `reasoning:${node.id}:${block.id}`
        if (!check(key)) return false
      }
      return true
    }
    default:
      return true
  }
}

function feedbackEqualForNode(
  node: DisplayTimelineNode,
  previous: Readonly<Record<string, MessageFeedbackItem>> | undefined,
  next: Readonly<Record<string, MessageFeedbackItem>> | undefined,
): boolean {
  if (previous === next) return true
  const messageId =
    node.kind === 'assistant-message'
      ? node.id
      : node.kind === 'assistant-turn'
        ? assistantMessageId(node)
        : undefined
  return messageId === undefined ? true : previous?.[messageId] === next?.[messageId]
}
