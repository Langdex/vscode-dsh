import { Fragment, useId, useState, type ReactElement, type ReactNode } from 'react'
import { DisclosureChevron } from '@dsh-vscode/ui'
import type { TimelineNode, TurnTokenUsage } from '@dsh-vscode/timeline'
import type {
  FeedbackCategory,
  MessageFeedbackItem,
  MessageFeedbackRating,
  MessageImageReference,
} from '@dsh-vscode/domain'
import { ModalDialog } from '../../components/common/ModalDialog.js'
import { MarkdownContent } from './MarkdownContent.js'
import { MessageImages } from './MessageImages.js'
import { CodeContextAttachment, ContextAttachmentIcon } from './CodeContextAttachment.js'
import { MessageActions, MessageTimestamp } from './MessageActions.js'
import { containsUserTextReferences, projectUserText } from './UserText.js'
import { splitMessageQuotes } from './message-quotes.js'
import {
  isAutomationTriggerNode,
  isInjectedUserTimelineNode,
  isTaskNotice,
} from './timeline-user-text-facts.js'
import { ReasoningDisclosure } from './ReasoningDisclosure.js'
import { ToolCallCollection, type ToolTimelineNode } from './ToolCallCollection.js'
import { FocusedToolActivity } from './FocusedToolActivity.js'

import { TodoItems } from '../goals/TodoList.js'
import { WorkflowRunCard } from '../workflows/WorkflowDrawer.js'
import { Icon } from '../../ui/Icon.js'
import type { TranscriptViewMode } from '../../app/ui-preferences.js'
import type { Translate } from '../../i18n.js'
import {
  assistantBlocksFromAggregates,
  assistantMessageId,
  type AssistantTurnNode,
  type ContextInjectionGroupNode,
  type DisplayTimelineNode,
  type ExpandedDetailsSetter,
  type FeedbackPrepare,
  type FeedbackSubmit,
  type TimelineNodeRenderContext,
} from './timeline-shared.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import { formatEventPayload } from './timeline-projection.js'
import type { FocusedAnswerNode } from './focused-timeline-projection.js'
import { producedFilePaths, renderDeliverables, renderProducedFiles } from './timeline-produced-files.js'
import { TurnChangesCard } from './TurnChangesCard.js'
import { projectTurnChanges } from './turn-changes.js'
import {
  assistantMetricsLabel,
  assistantNodeInProgress,
  branchUnavailableForNode,
  compactionMeta,
  formatExactTokens,
  formatTriggerClock,
  reasoningExpandedChange,
  turnFailureLabel,
  turnTerminalLabel,
} from './timeline-labels.js'

export function renderTimelineNode(
  node: DisplayTimelineNode,
  context: TimelineNodeRenderContext,
  footerInTail = false,
): ReactElement {
  const {
    expandedDetails: expanded,
    setExpandedDetails: setExpanded,
    onLoadImage,
    onShowInFolder,
    onOpenSession,
    transcriptView,
    userTextFacts,
    t,
  } = context
  const onOpenLink = context.onOpenLink === undefined ? undefined : context.requestOpenLink
  const focused = context.conversationLayout === 'focused'
  switch (node.kind) {
    case 'context-injection-group':
      return (
        <ContextInjectionDisclosure
          node={node}
          t={t}
          onOpenLink={onOpenLink}
          open={expanded.has(node.id)}
          onOpenChange={reasoningExpandedChange(setExpanded, node.id)}
        />
      )
    case 'tool':
      if (focused)
        return (
          <FocusedToolActivity
            tools={[node]}
            expanded={expanded}
            onExpandedChange={setExpanded}
            translate={t}
            transcriptView={transcriptView}
            {...(onOpenLink === undefined ? {} : { onOpenLink })}
            {...(onLoadImage === undefined ? {} : { onLoadImage })}
          />
        )
      return (
        <ToolCallCollection
          tools={[node]}
          expanded={expanded}
          onExpandedChange={setExpanded}
          translate={t}
          {...(onOpenLink === undefined ? {} : { onOpenLink })}
          {...(onLoadImage === undefined ? {} : { onLoadImage })}
        />
      )
    case 'deliverables':
      return renderDeliverables(node, onOpenLink, onShowInFolder, t)
    case 'assistant-turn':
      return renderAssistantTurn(node, context, footerInTail)
    case 'goal':
      return (
        <section className="dsh-timeline__card dsh-timeline__card--event">
          <header className="dsh-timeline__card-header">
            <div className="dsh-timeline__card-heading">
              <span className="dsh-message-avatar dsh-message-avatar--system" aria-hidden="true">
                <Icon name="target" />
              </span>
              <strong>{t('timeline.goals')}</strong>
            </div>
            <span className="dsh-timeline__card-meta">
              {t('timeline.items', { count: node.goals.length })}
            </span>
          </header>
          <ul className="dsh-timeline__event-list">
            {node.goals.map((goal) => (
              <li key={goal.id}>
                <span className="dsh-timeline__event-title">{goal.title}</span>
                <span className={`dsh-status-pill dsh-status-pill--${goal.status}`}>
                  {t(`goal.status.${goal.status}`)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )
    case 'todo':
      return (
        <section className="dsh-todo-list dsh-todo-list--timeline" aria-label={t('app.todo')}>
          <header className="dsh-todo-list__header">
            <span className="dsh-todo-list__heading">
              <Icon name="list" />
              <strong>{t('app.todo')}</strong>
            </span>
            <span className="dsh-todo-list__progress">
              {t('timeline.items', { count: node.todos.length })}
            </span>
          </header>
          <TodoItems todos={node.todos} t={t} />
        </section>
      )
    case 'compaction':
      return (
        <CompactionDisclosure
          compaction={node.compaction}
          translate={t}
          open={expanded.has(node.id)}
          onOpenChange={reasoningExpandedChange(setExpanded, node.id)}
          {...(context.onPreviewCompaction === undefined
            ? {}
            : { onPreview: () => context.onPreviewCompaction?.(node.compaction) })}
          {...(onOpenLink === undefined ? {} : { onOpenLink })}
        />
      )
    case 'retry':
      return (
        <RetryDisclosure
          onOpenRetry={context.onOpenRetry}
          node={node}
          translate={t}
          open={expanded.has(node.id)}
          onOpenChange={reasoningExpandedChange(setExpanded, node.id)}
        />
      )
    case 'workflow':
      return (
        <WorkflowRunCard
          workflow={node.workflow}
          {...(onOpenSession === undefined ? {} : { onOpenChild: onOpenSession })}
        />
      )
    case 'team':
      return renderTeamActivity(node.activity, t)
    case 'command-input':
      return (
        <article className="dsh-timeline__command-input" aria-label={t('timeline.commandInput')}>
          <Icon name="terminal" />
          <code>{node.text}</code>
        </article>
      )
    case 'notice':
      if (node.inheritedBoundary)
        return (
          <div
            role="separator"
            className="dsh-inherited-boundary"
            aria-label={t('timeline.inheritedBoundary')}
          >
            {t('timeline.inheritedBoundary')}
          </div>
        )
      if (node.commandName === 'compact')
        return (
          <p
            className="dsh-timeline__compaction dsh-timeline__compaction-result"
            role={node.level === 'error' ? 'alert' : 'status'}
          >
            <Icon name="terminal" />
            <span>{t('timeline.contextCompaction')}</span>
            <span data-level={node.level}>{node.text}</span>
          </p>
        )
      return (
        <p
          className={`dsh-timeline__notice dsh-timeline__notice--${node.level}`}
          role={node.level === 'error' ? 'alert' : 'status'}
        >
          {node.text}
        </p>
      )
    case 'turn-terminal': {
      const expandedId = `failure:${node.id}`
      return (
        <TurnFailureDisclosure
          node={node}
          translate={t}
          open={expanded.has(expandedId)}
          onOpenChange={reasoningExpandedChange(setExpanded, expandedId)}
        />
      )
    }
    case 'event-group':
      return (
        <details className="dsh-timeline__event-group dsh-native-disclosure">
          <summary className="dsh-timeline__event-group-summary">
            <span className="dsh-timeline__event-group-heading">
              <Icon name="terminal" />
              <span>{t('timeline.events')}</span>
            </span>
            <span className="dsh-timeline__event-group-meta">
              <span>{node.events.length}</span>
              <DisclosureChevron />
            </span>
          </summary>
          <ol className="dsh-timeline__event-group-list">
            {node.events.map((event) => (
              <li key={event.id} className="dsh-timeline__event-group-item">
                <code title={event.name}>{event.name}</code>
                <details className="dsh-timeline__event-payload dsh-native-disclosure">
                  <summary>
                    <DisclosureChevron />
                    {t('timeline.payload')}
                  </summary>
                  <pre tabIndex={focused ? 0 : undefined}>{formatEventPayload(event.payload, t)}</pre>
                </details>
              </li>
            ))}
          </ol>
        </details>
      )
    case 'user-message': {
      const attachments =
        node.attachments === undefined || node.attachments.length === 0 ? null : (
          <div className="dsh-timeline__attachments" aria-label={t('timeline.attachedFiles')}>
            {node.attachments.map((attachment, index) =>
              attachment.sourceLink !== undefined && onOpenLink !== undefined ? (
                <CodeContextAttachment
                  key={`${attachment.name}:${index}`}
                  attachment={attachment}
                  onOpenLink={onOpenLink}
                  translate={t}
                />
              ) : attachment.previewText === undefined ? (
                <span
                  className="dsh-timeline__attachment dsh-timeline__attachment--static"
                  key={`${attachment.name}:${index}`}
                  title={attachment.name}
                >
                  {attachment.mimeType?.startsWith('image/') === true ? (
                    <Icon name="image" />
                  ) : (
                    <ContextAttachmentIcon name={attachment.name} fallback="file" />
                  )}
                  <span>{attachment.name}</span>
                </span>
              ) : (
                <details
                  className="dsh-message-context dsh-native-disclosure"
                  key={`${attachment.name}:${index}`}
                >
                  <summary title={attachment.name}>
                    <ContextAttachmentIcon name={attachment.name} fallback="file" />
                    <span>{attachment.name}</span>
                    <DisclosureChevron />
                  </summary>
                  <pre tabIndex={0}>{attachment.previewText}</pre>
                  {attachment.previewTruncated === true ? (
                    <p>{t('timeline.attachmentPreviewTruncated')}</p>
                  ) : null}
                </details>
              ),
            )}
          </div>
        )
      const images = (
        <MessageImages
          images={node.images ?? []}
          {...(onLoadImage === undefined ? {} : { loadImage: onLoadImage })}
          translate={t}
        />
      )
      if (isAutomationTriggerNode(node)) {
        const toggled = expanded.has(node.id)
        return (
          <TaskMessageDisclosure
            title={t('timeline.automationTrigger')}
            icon="automation-clock"
            time={node.messageTime}
            clockLabel={formatTriggerClock(node.messageTime, t)}
            open={toggled}
            onToggle={() => reasoningExpandedChange(setExpanded, node.id)(!toggled)}
          >
            <p className="dsh-timeline__automation-trigger-explanation">
              {t('timeline.automationTriggerExplanation')}
            </p>
            {images}
            {attachments}
            <MarkdownContent markdown={node.markdown} onOpenLink={onOpenLink} />
          </TaskMessageDisclosure>
        )
      }
      if (isTaskNotice(node.source)) {
        const receivedTask = node.source === 'agent-message'
        const toggled = expanded.has(node.id)
        return (
          <TaskMessageDisclosure
            title={t(
              receivedTask
                ? 'timeline.taskMessageReceived'
                : subagentSettlementTitle[node.subagentSettlementReason ?? 'unknown'],
            )}
            icon={receivedTask ? 'send' : 'users'}
            time={node.messageTime}
            open={receivedTask !== toggled}
            onToggle={() => reasoningExpandedChange(setExpanded, node.id)(!toggled)}
          >
            {images}
            {attachments}
            <MarkdownContent markdown={node.markdown} onOpenLink={onOpenLink} />
            {!receivedTask &&
            node.sourceSummary &&
            node.subagentSettlementReason !== 'completed' &&
            node.sourceSummary !== node.markdown ? (
              <p className="dsh-subagent-source-summary">{node.sourceSummary}</p>
            ) : null}
          </TaskMessageDisclosure>
        )
      }
      const facts = userTextFacts.get(node.id)
      const sessionReferenceLabels = facts?.sessionReferenceLabels ?? []
      const quoteSource = !isInjectedUserTimelineNode(node) && !node.id.startsWith('optimistic:')
      return (
        <div className="dsh-timeline__message-stack dsh-timeline__message-stack--user">
          {images}
          <article
            className="dsh-timeline__card dsh-timeline__card--user"
            aria-label={t('timeline.yourMessage')}
          >
            {attachments}
            {node.questionReply !== undefined ? (
              <section className="dsh-question-reply" data-question-reply={node.questionReply.callId}>
                <strong className="dsh-question-reply__title">{t('question.replyTitle')}</strong>
                <dl className="dsh-question-reply__list">
                  {node.questionReply.questions.map((question) => {
                    const answer = node.questionReply?.answers.find((item) => item.id === question.id)
                    const selected = answer?.selected ?? []
                    const values = [...selected, ...(answer?.custom === undefined ? [] : [answer.custom])]
                    return (
                      <div className="dsh-question-reply__item" key={question.id}>
                        <dt>
                          {question.header === undefined ? null : (
                            <span className="dsh-question-reply__header">{question.header}</span>
                          )}
                          <span>{question.prompt}</span>
                        </dt>
                        <dd>{values.length === 0 ? t('question.replySkipped') : values.join(', ')}</dd>
                      </div>
                    )
                  })}
                </dl>
              </section>
            ) : node.source === 'user-question-reply' ? (
              <p className="dsh-question-reply__unavailable" role="status">
                {t('question.replyUnavailable')}
              </p>
            ) : (
              splitMessageQuotes(node.markdown).map((part, index) => {
                if (part.text.trim() === '') return null
                if (part.kind === 'quote')
                  return <UserQuoteDisclosure key={index} text={part.text} title={t('quote.preview')} />
                return containsUserTextReferences(part.text, sessionReferenceLabels) ? (
                  <div
                    key={index}
                    className="dsh-timeline__user-text"
                    data-quote-source={quoteSource ? '' : undefined}
                  >
                    {projectUserText(
                      part.text,
                      sessionReferenceLabels,
                      onOpenLink === undefined ? undefined : { openFile: onOpenLink },
                    )}
                  </div>
                ) : (
                  <MarkdownContent
                    key={index}
                    markdown={part.text}
                    onOpenLink={onOpenLink}
                    quoteSource={quoteSource}
                    preserveLineBreaks
                  />
                )
              })
            )}
            {sessionReferenceLabels.length === 0 ? null : (
              <div className="dsh-timeline__reference-summary" data-reference-summary="session">
                {t('timeline.referenceSummary', { labels: sessionReferenceLabels.join(', ') })}
              </div>
            )}
          </article>
          {node.markdown.trim() === '' ? (
            node.messageTime === undefined ? null : (
              <MessageTimestamp time={node.messageTime} />
            )
          ) : (
            <MessageActions text={node.markdown} messageTime={node.messageTime} translate={t} />
          )}
        </div>
      )
    }
    case 'assistant-message':
      return renderAssistantMessage(node, context, footerInTail)
    case 'reasoning':
      if (transcriptView === 'compact') return <></>
      return renderAssistantTurn(
        {
          kind: 'assistant-turn',
          id: `assistant-turn:${node.id}`,
          tools: [],
          markdown: '',
          streaming: node.streaming,
          reasoning: node,
          blocks: [
            {
              kind: 'reasoning',
              id: node.id,
              markdown: node.markdown,
              streaming: node.streaming,
            },
          ],
        },
        context,
      )
  }
}

function renderTeamActivity(
  activity: Extract<TimelineNode, { readonly kind: 'team' }>['activity'],
  t: Translate = (key) => key,
): ReactElement {
  const body =
    activity.kind === 'message.queued' || activity.kind === 'message.delivered' ? activity.content : undefined
  const title =
    activity.kind === 'member'
      ? activity.name
      : activity.kind === 'task'
        ? activity.subject
        : activity.messageId
  // The phase, task status and delivery values are wire identifiers; the pill
  // carries the reader-facing label and the delivery mode stays a meta detail
  // instead of replacing the message state.
  const statusKey =
    activity.kind === 'member'
      ? `timeline.teamStatus.${activity.phase}`
      : activity.kind === 'task'
        ? `timeline.teamStatus.${activity.status}`
        : activity.kind === 'message.queued'
          ? 'timeline.teamStatus.queued'
          : 'timeline.teamStatus.delivered'
  return (
    <section className="dsh-timeline__card dsh-timeline__card--event" aria-label={t('timeline.teamActivity')}>
      <header className="dsh-timeline__card-header">
        <div className="dsh-timeline__card-heading">
          <span className="dsh-message-avatar dsh-message-avatar--system" aria-hidden="true">
            <Icon name="users" />
          </span>
          <strong>{t('timeline.teamActivity')}</strong>
        </div>
        <span className="dsh-status-pill dsh-status-pill--info">{t(statusKey)}</span>
      </header>
      <ul className="dsh-timeline__event-list">
        <li>
          {body === undefined ? (
            <span className="dsh-timeline__event-title">{title}</span>
          ) : (
            // A peer message is prose, not a label: the host admits a body far
            // past one line (`maxMessageBytes`), so the row wraps it the way a
            // prompt row does instead of ending it in an ellipsis. A receipt
            // with no known body keeps the id fallback above.
            <span className="dsh-timeline__event-body">{body}</span>
          )}
          {activity.kind === 'task' && activity.blockedByCount > 0 ? (
            <span className="dsh-timeline__card-meta">
              {t('timeline.teamBlockedBy', { count: activity.blockedByCount })}
            </span>
          ) : null}
          {activity.kind === 'member' && activity.error !== undefined ? (
            // The roster stores the failure reason verbatim, so it is often a
            // multi-line diagnostic rather than a one-line label.
            <span className="dsh-timeline__event-error">{activity.error}</span>
          ) : null}
          {'senderName' in activity && activity.senderName !== undefined ? (
            <span className="dsh-timeline__card-meta">
              {t('timeline.teamSender', { sender: activity.senderName })}
            </span>
          ) : null}
          {'targetId' in activity && activity.targetId !== '' ? (
            <span className="dsh-timeline__card-meta">
              {t('timeline.teamTarget', { target: activity.targetId })}
            </span>
          ) : null}
          {'delivery' in activity && activity.delivery !== undefined ? (
            <span className="dsh-timeline__card-meta">{t(`timeline.teamDelivery.${activity.delivery}`)}</span>
          ) : null}
        </li>
      </ul>
    </section>
  )
}

function UserQuoteDisclosure({
  text,
  title,
}: {
  readonly text: string
  readonly title: string
}): ReactElement {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  return (
    <div className="dsh-timeline__quote">
      <button
        type="button"
        className="dsh-message-quote dsh-timeline__quote-toggle"
        title={title}
        aria-expanded={open}
        aria-controls={contentId}
        onMouseDown={(event) => {
          if (event.button !== 0) return
          // Native focus can scroll a partially visible quote before the
          // disclosure records its position.
          event.preventDefault()
          event.currentTarget.focus({ preventScroll: true })
        }}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          setOpen((current) => !current)
        }}
      >
        <span aria-hidden="true" className="dsh-message-quote__mark">
          “
        </span>
        <span className="dsh-message-quote__preview">{text}</span>
        <DisclosureChevron expanded={open} />
      </button>
      <AnimatedDisclosure id={contentId} open={open} className="dsh-timeline__quote-content">
        <blockquote>{text}</blockquote>
      </AnimatedDisclosure>
    </div>
  )
}

function renderAssistantTurn(
  node: AssistantTurnNode,
  context: TimelineNodeRenderContext,
  footerInTail = false,
): ReactElement {
  const { assistantLabel = 'Model', transcriptView, performanceUsage, t } = context
  const focused = context.conversationLayout === 'focused'
  const onOpenLink = context.onOpenLink === undefined ? undefined : context.requestOpenLink
  const producedFiles = producedFilePaths(node.tools)
  const turnChanges = projectTurnChanges(node.tools, context.changes, node.turn)
  const metricsLabel =
    performanceUsage === 'detailed' ? assistantMetricsLabel(node.timing, node.usage, t) : undefined
  const detailLabel =
    transcriptView === 'detailed' && node.turn !== undefined && node.step !== undefined
      ? t('timeline.stepMetadata', { turn: node.turn, step: node.step })
      : undefined
  return (
    <div className="dsh-timeline__message-stack">
      <article
        className="dsh-timeline__card dsh-timeline__card--assistant"
        title={focused ? metricsLabel : undefined}
      >
        <header className="dsh-timeline__card-header">
          {focused ? null : <strong>{node.modelLabel ?? assistantLabel}</strong>}
          {detailLabel === undefined ? null : <span className="dsh-timeline__card-meta">{detailLabel}</span>}
          {focused || metricsLabel === undefined ? null : (
            <span className="dsh-timeline__assistant-metrics" title={metricsLabel}>
              {metricsLabel}
            </span>
          )}
        </header>
        {renderAssistantBlocks(
          node,
          context.expandedDetails,
          context.setExpandedDetails,
          onOpenLink,
          context.onLoadImage,
          t,
          producedFiles,
          transcriptView,
          focused,
        )}
        {turnChanges !== undefined ? (
          <TurnChangesCard
            summary={turnChanges}
            onOpenLink={onOpenLink}
            onOpenChangeDiff={context.onOpenChangeDiff}
            onOpenTurnDiff={context.onOpenTurnDiff}
            onGetChangeDetail={context.onGetChangeDetail}
            t={t}
          />
        ) : (
          renderProducedFiles(producedFiles, onOpenLink, t)
        )}
      </article>
      {footerInTail ? null : renderAnswerUsage(node, context)}
      {focused || footerInTail ? null : renderAnswerActions(node, context)}
    </div>
  )
}

/**
 * Focused turns own the answer's controls: they sit at the very bottom of the
 * Turn, after the produced-files row, and stay visible instead of appearing
 * between the answer card and those files on hover.
 */
export function renderAnswerActions(
  node: FocusedAnswerNode | undefined,
  context: TimelineNodeRenderContext,
): ReactElement | null {
  if (node === undefined) return null
  const inProgress = assistantNodeInProgress(node)
  const actionsUnavailable = inProgress || (node.turn !== undefined && node.turnCompleted !== true)
  const hasText = node.markdown.trim() !== ''
  if (!hasText && (node.images?.length ?? 0) === 0) return null
  const timestamp =
    inProgress || node.messageTime === undefined ? null : <MessageTimestamp time={node.messageTime} />
  if (!hasText || actionsUnavailable) return timestamp
  // A new reply temporarily disables actions on earlier answers. Preserve
  // those rows' heights while the reader is browsing the transcript.
  if (context.running)
    return <div className="dsh-message-actions dsh-message-actions--reserved">{timestamp}</div>
  const messageId = node.kind === 'assistant-turn' ? assistantMessageId(node) : node.id
  const branchSequence = node.turnEndSequence ?? node.sequence
  return (
    <MessageActions
      text={node.markdown}
      messageTime={node.messageTime}
      {...feedbackActionProps(
        messageId,
        context.feedback,
        context.onFeedback,
        context.onFeedbackSubmit,
        context.onFeedbackPrepare,
        context.feedbackUnavailable === true,
      )}
      {...(context.onBranch === undefined
        ? {}
        : {
            onBranch:
              branchSequence === undefined ? () => undefined : () => context.onBranch?.(branchSequence),
          })}
      branchUnavailable={branchUnavailableForNode(node, context.branching)}
      translate={context.t}
    />
  )
}

function renderAssistantMessage(
  node: Extract<DisplayTimelineNode, { readonly kind: 'assistant-message' }>,
  context: TimelineNodeRenderContext,
  footerInTail: boolean,
): ReactElement {
  const { assistantLabel = 'Model', transcriptView, performanceUsage, onLoadImage, t } = context
  const focused = context.conversationLayout === 'focused'
  const onOpenLink = context.onOpenLink === undefined ? undefined : context.requestOpenLink
  const metricsLabel =
    performanceUsage === 'detailed' ? assistantMetricsLabel(node.timing, node.usage, t) : undefined
  const detailLabel =
    transcriptView === 'detailed' && node.turn !== undefined && node.step !== undefined
      ? t('timeline.stepMetadata', { turn: node.turn, step: node.step })
      : undefined
  return (
    <div className="dsh-timeline__message-stack">
      <article
        className="dsh-timeline__card dsh-timeline__card--assistant"
        title={focused ? metricsLabel : undefined}
      >
        <header className="dsh-timeline__card-header">
          {focused ? null : <strong>{node.modelLabel ?? assistantLabel}</strong>}
          {detailLabel === undefined ? null : <span className="dsh-timeline__card-meta">{detailLabel}</span>}
          {focused || metricsLabel === undefined ? null : (
            <span className="dsh-timeline__assistant-metrics" title={metricsLabel}>
              {metricsLabel}
            </span>
          )}
        </header>
        {node.reasoning === undefined ? null : (
          <ReasoningDisclosure
            id={`reasoning:${node.id}`}
            markdown={node.reasoning.markdown}
            streaming={node.reasoning.streaming}
            quoteSource={node.interrupted !== true}
            hideSettledPreview={!focused && transcriptView === 'compact'}
            collapsed={context.expandedDetails.has(`closed:reasoning:${node.id}`)}
            expanded={context.expandedDetails.has(`reasoning:${node.id}`)}
            onExpandedChange={reasoningExpandedChange(context.setExpandedDetails, `reasoning:${node.id}`)}
            translate={t}
            onOpenLink={onOpenLink}
          />
        )}
        <MessageImages
          images={node.images ?? []}
          {...(onLoadImage === undefined ? {} : { loadImage: onLoadImage })}
          translate={t}
        />
        {node.markdown.trim() === '' ? null : (
          <MarkdownContent
            markdown={node.markdown}
            streaming={node.streaming}
            quoteSource={node.interrupted !== true}
            smoothStreaming
            onOpenLink={onOpenLink}
          />
        )}
      </article>
      {footerInTail ? null : renderAnswerUsage(node, context)}
      {focused || footerInTail ? null : renderAnswerActions(node, context)}
    </div>
  )
}

function renderAssistantBlocks(
  node: AssistantTurnNode,
  expanded: ReadonlySet<string>,
  setExpanded: ExpandedDetailsSetter,
  onOpenLink: ((href: string) => void) | undefined,
  onLoadImage: ((image: MessageImageReference) => Promise<string | undefined>) | undefined,
  t: Translate,
  producedFiles: readonly string[],
  transcriptView: TranscriptViewMode,
  focused = false,
): ReactElement[] {
  const blocks = node.blocks.length === 0 ? assistantBlocksFromAggregates(node) : node.blocks
  const lastMessageIndex = blocks.reduce(
    (last, block, index) => (block.kind === 'message' ? index : last),
    -1,
  )
  const rendered: ReactElement[] = []

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (block === undefined) continue
    if (block.kind === 'reasoning') {
      rendered.push(
        <Fragment key={`reasoning:${block.id}:${index}`}>
          <ReasoningDisclosure
            id={`reasoning:${node.id}:${block.id}`}
            markdown={block.markdown}
            streaming={block.streaming}
            quoteSource={node.interrupted !== true}
            hideSettledPreview={!focused && transcriptView === 'compact'}
            collapsed={expanded.has(`closed:reasoning:${node.id}:${block.id}`)}
            expanded={expanded.has(`reasoning:${node.id}:${block.id}`)}
            onExpandedChange={reasoningExpandedChange(setExpanded, `reasoning:${node.id}:${block.id}`)}
            translate={t}
            onOpenLink={onOpenLink}
          />
        </Fragment>,
      )
      continue
    }
    if (block.kind === 'message') {
      rendered.push(
        <Fragment key={`message:${block.id}:${index}`}>
          <MessageImages
            images={block.images ?? []}
            {...(onLoadImage === undefined ? {} : { loadImage: onLoadImage })}
            translate={t}
          />
          {block.markdown.trim() === '' ? null : (
            <MarkdownContent
              markdown={block.markdown}
              streaming={block.streaming}
              quoteSource={node.interrupted !== true}
              smoothStreaming
              onOpenLink={onOpenLink}
              {...(index === lastMessageIndex ? { producedFiles } : {})}
            />
          )}
        </Fragment>,
      )
      continue
    }

    const tools: ToolTimelineNode[] = [block.node]
    while (index + 1 < blocks.length && blocks[index + 1]?.kind === 'tool') {
      index += 1
      const next = blocks[index]
      if (next?.kind === 'tool') tools.push(next.node)
    }
    rendered.push(
      <div className="dsh-timeline__assistant-tools" key={`tools:${tools.map((tool) => tool.id).join('|')}`}>
        {focused ? (
          <FocusedToolActivity
            tools={tools}
            expanded={expanded}
            onExpandedChange={setExpanded}
            translate={t}
            transcriptView={transcriptView}
            {...(onOpenLink === undefined ? {} : { onOpenLink })}
            {...(onLoadImage === undefined ? {} : { onLoadImage })}
          />
        ) : (
          <ToolCallCollection
            tools={tools}
            expanded={expanded}
            onExpandedChange={setExpanded}
            translate={t}
            {...(onOpenLink === undefined ? {} : { onOpenLink })}
            {...(onLoadImage === undefined ? {} : { onLoadImage })}
          />
        )}
      </div>,
    )
  }

  return rendered
}

function feedbackActionProps(
  messageId: string | undefined,
  feedback: Readonly<Record<string, MessageFeedbackItem>> | undefined,
  onFeedback: ((messageId: string, rating: MessageFeedbackRating) => void) | undefined,
  onFeedbackSubmit: FeedbackSubmit | undefined,
  onFeedbackPrepare: FeedbackPrepare | undefined,
  feedbackUnavailable: boolean,
): {
  readonly feedbackRating?: MessageFeedbackRating
  readonly feedbackNote?: string
  readonly feedbackCategory?: FeedbackCategory
  readonly onFeedback?: (rating: MessageFeedbackRating) => void
  readonly onFeedbackSubmit?: (
    rating: MessageFeedbackRating,
    note: string | undefined,
    category: FeedbackCategory | undefined,
  ) => Promise<void> | void
  readonly onFeedbackPrepare?: () =>
    Promise<MessageFeedbackItem | undefined> | MessageFeedbackItem | undefined
  readonly feedbackUnavailable?: boolean
} {
  if (messageId === undefined || (onFeedback === undefined && onFeedbackSubmit === undefined)) return {}
  const item = feedback?.[messageId]
  const rating = item?.rating
  return {
    ...(rating === undefined ? {} : { feedbackRating: rating }),
    ...(item?.note === undefined ? {} : { feedbackNote: item.note }),
    ...(item?.category === undefined ? {} : { feedbackCategory: item.category }),
    ...(onFeedback === undefined
      ? {}
      : { onFeedback: (next: MessageFeedbackRating) => onFeedback(messageId, next) }),
    ...(onFeedbackSubmit === undefined
      ? {}
      : {
          onFeedbackSubmit: (
            next: MessageFeedbackRating,
            note: string | undefined,
            category: FeedbackCategory | undefined,
          ) => onFeedbackSubmit(messageId, next, note, category),
        }),
    ...(onFeedbackPrepare === undefined ? {} : { onFeedbackPrepare: () => onFeedbackPrepare(messageId) }),
    ...(feedbackUnavailable ? { feedbackUnavailable: true } : {}),
  }
}

export function renderAnswerUsage(
  node: FocusedAnswerNode | undefined,
  context: TimelineNodeRenderContext,
): ReactElement | null {
  if (context.performanceUsage !== 'detailed' || node?.turnCompleted !== true || node.turnUsage === undefined)
    return null
  const expandedId = `usage:${node.id}`
  return (
    <TurnUsageDisclosure
      usage={node.turnUsage}
      translate={context.t}
      open={context.expandedDetails.has(expandedId)}
      onOpenChange={reasoningExpandedChange(context.setExpandedDetails, expandedId)}
    />
  )
}

function RetryDisclosure(props: {
  readonly onOpenRetry: TimelineNodeRenderContext['onOpenRetry']
  readonly node: Extract<TimelineNode, { readonly kind: 'retry' }>
  readonly translate: Translate
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { node, translate: t, open, onOpenChange } = props
  const contentId = useId()
  const attempt = node.maxRetries === undefined ? node.attempt : `${node.attempt}/${node.maxRetries}`
  const title = t(
    node.state === 'scheduled'
      ? 'timeline.retryingAttempt'
      : node.state === 'started'
        ? 'timeline.retryStarted'
        : 'timeline.retryCancelled',
    { attempt },
  )
  const label = (
    <>
      <Icon name="refresh" />
      <span>{title}</span>
      {node.state === 'scheduled' ? (
        <span className="dsh-timeline__retry-shimmer" aria-hidden="true" />
      ) : null}
    </>
  )
  return (
    <div className="dsh-timeline__retry">
      <div role="status" className="dsh-retry-actions">
        {node.delayMs === undefined && node.message === undefined ? (
          <span className="dsh-timeline__retry-summary">{label}</span>
        ) : (
          <button
            type="button"
            className="dsh-timeline__retry-summary"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={(event) => {
              preserveDisclosurePosition(event.currentTarget)
              onOpenChange(!open)
            }}
          >
            {label}
            <DisclosureChevron expanded={open} />
          </button>
        )}
        {props.onOpenRetry && (
          <button type="button" className="dsh-timeline-inspect" onClick={() => props.onOpenRetry?.(node.id)}>
            {t('timeline.openRetry')}
          </button>
        )}
      </div>
      <AnimatedDisclosure id={contentId} open={open}>
        <div className="dsh-timeline__retry-detail">
          {node.delayMs === undefined ? null : <div>{t('timeline.retryDelay', { delay: node.delayMs })}</div>}
          {node.message === undefined ? null : (
            <div>{t('timeline.retryReason', { reason: node.message })}</div>
          )}
        </div>
      </AnimatedDisclosure>
    </div>
  )
}

function TurnFailureDisclosure(props: {
  readonly node: Extract<TimelineNode, { readonly kind: 'turn-terminal' }>
  readonly translate: Translate
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { node, translate: t, open, onOpenChange } = props
  const contentId = useId()
  const failure = node.failure
  const title = turnTerminalLabel(node.reason, t, turnFailureLabel(failure?.code, t))
  if (failure === undefined) {
    return (
      <div className="dsh-timeline__turn-terminal" data-reason={node.reason} role="status">
        <span className="dsh-timeline__turn-terminal-title">{title}</span>
      </div>
    )
  }

  return (
    <div className="dsh-timeline__turn-terminal" data-reason={node.reason}>
      <div role="status">
        <button
          type="button"
          className="dsh-timeline__turn-terminal-title"
          aria-expanded={open}
          aria-controls={contentId}
          onMouseDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.currentTarget.focus({ preventScroll: true })
          }}
          onClick={(event) => {
            preserveDisclosurePosition(event.currentTarget)
            onOpenChange(!open)
          }}
        >
          <DisclosureChevron expanded={open} />
          {title}
        </button>
      </div>
      <AnimatedDisclosure id={contentId} open={open}>
        <div className="dsh-timeline__turn-terminal-detail">
          <span>{failure.diagnostic ?? failure.message}</span>
          {failure.code === undefined ? null : <code>{failure.code}</code>}
        </div>
      </AnimatedDisclosure>
    </div>
  )
}

export function CompactionSummaryDialog({
  compaction,
  translate: t,
  onClose,
  onOpenLink,
}: {
  readonly compaction: Extract<TimelineNode, { kind: 'compaction' }>['compaction']
  readonly translate: Translate
  readonly onClose: () => void
  readonly onOpenLink?: TimelineNodeRenderContext['requestOpenLink']
}): ReactElement | null {
  const summary = compaction.summary
  if (!summary?.trim()) return null
  const meta = compactionMeta(compaction, t)
  return (
    <ModalDialog title={t('timeline.summaryTitle')} onClose={onClose}>
      <div className="dsh-compaction-preview">
        {meta && <small>{meta}</small>}
        <MarkdownContent markdown={summary} onOpenLink={onOpenLink} />
      </div>
    </ModalDialog>
  )
}

function CompactionDisclosure({
  compaction,
  translate: t,
  open,
  onOpenChange,
  onPreview,
  onOpenLink,
}: {
  readonly compaction: Extract<TimelineNode, { kind: 'compaction' }>['compaction']
  readonly translate: Translate
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly onPreview?: () => void
  readonly onOpenLink?: TimelineNodeRenderContext['requestOpenLink']
}): ReactElement {
  const contentId = useId()
  const [preview, setPreview] = useState(false)
  const summary = compaction.summary
  const meta = compactionMeta(compaction, t)
  const label = (
    <span className="dsh-timeline__compaction-result">
      <span>{t('timeline.contextCompaction')}</span>
      {meta === '' ? null : (
        <span className="dsh-timeline__compaction-meta" title={meta}>
          {meta}
        </span>
      )}
    </span>
  )
  if (!summary?.trim()) {
    if (compaction.phase !== 'start')
      return <div className="dsh-timeline__compaction dsh-compaction-divider">{label}</div>
    return (
      <p className="dsh-timeline__compaction dsh-timeline__compaction-result">
        <Icon name="terminal" />
        {t('timeline.compactionRunning')}
      </p>
    )
  }
  return (
    <div className="dsh-timeline__compaction">
      <div className="dsh-compaction-divider">
        <button
          className="dsh-timeline__turn-usage-toggle dsh-timeline__compaction-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={contentId}
          onClick={(event) => {
            preserveDisclosurePosition(event.currentTarget)
            onOpenChange(!open)
          }}
        >
          <DisclosureChevron expanded={open} />
          {label}
        </button>
        <button
          className="dsh-compaction-preview-button"
          type="button"
          aria-label={t('timeline.previewSummary')}
          title={t('timeline.previewSummary')}
          aria-haspopup="dialog"
          onClick={() => {
            if (onPreview !== undefined) onPreview()
            else setPreview(true)
          }}
        >
          <Icon name="eye" />
          <span>{t('timeline.previewSummary')}</span>
        </button>
      </div>
      {onPreview === undefined && preview && (
        <CompactionSummaryDialog
          compaction={compaction}
          translate={t}
          onClose={() => setPreview(false)}
          {...(onOpenLink === undefined ? {} : { onOpenLink })}
        />
      )}
      <AnimatedDisclosure id={contentId} open={open}>
        <div className="dsh-timeline__compaction-detail">
          <MarkdownContent markdown={summary} onOpenLink={onOpenLink} />
        </div>
      </AnimatedDisclosure>
    </div>
  )
}

const subagentSettlementTitle = {
  completed: 'timeline.subagentSettledCompleted',
  aborted: 'timeline.subagentSettledAborted',
  error: 'timeline.subagentSettledError',
  'max-tokens': 'timeline.subagentSettledMaxTokens',
  refusal: 'timeline.subagentSettledRefusal',
  unknown: 'timeline.subagentSettled',
} as const

export function TaskMessageDisclosure({
  title,
  icon,
  time,
  clockLabel,
  open,
  onToggle,
  children,
}: {
  readonly title: string
  readonly icon: 'send' | 'users' | 'automation-clock'
  readonly time: number | undefined
  readonly clockLabel?: string | undefined
  readonly open: boolean
  readonly onToggle: () => void
  readonly children: ReactNode
}): ReactElement {
  const contentId = useId()
  const date = time === undefined ? undefined : new Date(time)
  return (
    <section
      className={`dsh-timeline__task-message${icon === 'automation-clock' ? ' dsh-timeline__task-message--automation' : ''}`}
    >
      <button
        type="button"
        className="dsh-timeline__turn-usage-toggle dsh-timeline__task-message-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          onToggle()
        }}
      >
        <Icon name={icon} />
        <span>{title}</span>
        {clockLabel !== undefined && date !== undefined && !Number.isNaN(date.getTime()) ? (
          <time className="dsh-timeline__task-message-time" dateTime={date.toISOString()}>
            {clockLabel}
          </time>
        ) : icon === 'automation-clock' || time === undefined ? null : (
          <MessageTimestamp time={time} />
        )}
        <DisclosureChevron expanded={open} />
      </button>
      <AnimatedDisclosure id={contentId} open={open}>
        <div className="dsh-timeline__task-message-body" role="region" aria-label={title} tabIndex={0}>
          {children}
        </div>
      </AnimatedDisclosure>
    </section>
  )
}

function ContextInjectionDisclosure({
  node,
  t,
  onOpenLink,
  open,
  onOpenChange,
}: {
  readonly node: ContextInjectionGroupNode
  readonly t: Translate
  readonly onOpenLink: TimelineNodeRenderContext['requestOpenLink'] | undefined
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const contentId = useId()
  return (
    <div className="dsh-timeline__context-injection">
      <button
        type="button"
        className="dsh-timeline__turn-usage-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          onOpenChange(!open)
        }}
      >
        <DisclosureChevron expanded={open} />
        {t('timeline.contextInjected')}
      </button>
      <AnimatedDisclosure id={contentId} open={open}>
        <ul className="dsh-timeline__context-injection-list">
          {node.entries.map((entry) => (
            <ContextInjectionEntry key={entry.id} entry={entry} t={t} onOpenLink={onOpenLink} />
          ))}
        </ul>
      </AnimatedDisclosure>
    </div>
  )
}

function ContextInjectionEntry({
  entry,
  t,
  onOpenLink,
}: {
  readonly entry: ContextInjectionGroupNode['entries'][number]
  readonly t: Translate
  readonly onOpenLink: TimelineNodeRenderContext['requestOpenLink'] | undefined
}): ReactElement {
  const [open, setOpen] = useState(false)
  const contentId = useId()
  const title = t('timeline.contextInjectionEntry', { label: entry.labels.join(', ') })
  return (
    <li>
      <button
        type="button"
        className="dsh-timeline__turn-usage-toggle dsh-timeline__context-injection-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          setOpen((current) => !current)
        }}
      >
        <DisclosureChevron expanded={open} />
        <span>{title}</span>
      </button>
      <AnimatedDisclosure id={contentId} open={open}>
        <div className="dsh-timeline__context-injection-body" role="region" aria-label={title} tabIndex={0}>
          {entry.preview === '' ? (
            <p>{t('timeline.contextInjectionEmpty')}</p>
          ) : (
            <MarkdownContent markdown={entry.preview} onOpenLink={onOpenLink} />
          )}
        </div>
      </AnimatedDisclosure>
    </li>
  )
}

function TurnUsageDisclosure(props: {
  readonly usage: TurnTokenUsage
  readonly translate: Translate
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { usage, translate, open } = props
  const contentId = useId()
  return (
    <div className="dsh-timeline__turn-usage">
      <button
        type="button"
        className="dsh-timeline__turn-usage-toggle"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          props.onOpenChange(!open)
        }}
      >
        <DisclosureChevron expanded={open} />
        {translate('timeline.tokenUsage')}
      </button>
      <AnimatedDisclosure id={contentId} open={open}>
        <dl>
          <div>
            <dt>{translate('timeline.uncachedInputTokens')}</dt>
            <dd>{formatExactTokens(usage.inputTokens)}</dd>
          </div>
          <div>
            <dt>{translate('stats.output')}</dt>
            <dd>{formatExactTokens(usage.outputTokens)}</dd>
          </div>
          {usage.cacheReadTokens === undefined ? null : (
            <div>
              <dt>{translate('stats.cacheRead')}</dt>
              <dd>{formatExactTokens(usage.cacheReadTokens)}</dd>
            </div>
          )}
          {usage.cacheWriteTokens === undefined ? null : (
            <div>
              <dt>{translate('stats.cacheWrite')}</dt>
              <dd>{formatExactTokens(usage.cacheWriteTokens)}</dd>
            </div>
          )}
          {usage.reasoningTokens === undefined ? null : (
            <div>
              <dt>{translate('stats.reasoning')}</dt>
              <dd>{formatExactTokens(usage.reasoningTokens)}</dd>
            </div>
          )}
          <div>
            <dt>{translate('timeline.totalTokens')}</dt>
            <dd>{formatExactTokens(usage.totalTokens)}</dd>
          </div>
        </dl>
      </AnimatedDisclosure>
    </div>
  )
}
