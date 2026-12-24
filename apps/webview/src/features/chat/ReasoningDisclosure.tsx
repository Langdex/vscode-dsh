import { createContext, memo, useContext, type ReactElement } from 'react'
import { DisclosureChevron } from '@dsh-vscode/ui'
import { ContentFlow } from '../../components/common/index.js'
import { Icon } from '../../ui/Icon.js'
import type { Translate } from '../../i18n.js'
import { useReasoningPreference } from '../../app/ReasoningProvider.js'
import { MarkdownContent } from './MarkdownContent.js'
import { preserveDisclosurePosition, useScrollFollow } from '../../components/common/useScrollFollow.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { focusedReasoningSummary } from './reasoning-preview.js'

export const FinishedTurnContext = createContext(false)

export interface ReasoningDisclosureProps {
  readonly id: string
  readonly markdown: string
  readonly streaming: boolean
  readonly quoteSource?: boolean
  readonly collapsed?: boolean
  readonly expanded: boolean
  readonly onExpandedChange: (expanded: boolean) => void
  readonly translate: Translate
  readonly onOpenLink?: ((href: string) => void) | undefined
}

/**
 * The conversation's low-priority reasoning surface. The Timeline owns the
 * expansion set, while this component owns the disclosure semantics, preview
 * policy, and compact visual contract.
 */
export const ReasoningDisclosure = memo(function ReasoningDisclosure(
  props: ReasoningDisclosureProps,
): ReactElement | null {
  const preference = useReasoningPreference()
  const finished = useContext(FinishedTurnContext)
  const expanded = props.expanded || (!finished && preference?.reasoning === 'detailed' && !props.collapsed)
  const content = props.markdown.trim()
  if (content === '') return null

  const preview = focusedReasoningSummary(props.markdown, props.streaming)
  const contentId = `${props.id}:content`
  const showCollapsedPreview = preview !== ''
  const chevron = <DisclosureChevron expanded={expanded} />

  return (
    <section
      className={`dsh-timeline__reasoning-preview${expanded ? ' dsh-timeline__reasoning-preview--expanded' : ''}`}
      // Deliberately not a live region. Reasoning streams token by token and the
      // preview is rebuilt from the markdown on every render, so a region here
      // queues an announcement per token and buries the answer the user is
      // waiting for. The Timeline already carries one constant sr-only
      // announcement for a streaming turn, which is the signal that matters.
      data-reasoning-id={props.id}
      data-open={expanded}
    >
      <button
        className="dsh-timeline__reasoning-toggle"
        type="button"
        aria-expanded={expanded}
        aria-controls={contentId}
        aria-label={
          expanded ? props.translate('timeline.hideReasoning') : props.translate('timeline.showReasoning')
        }
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          props.onExpandedChange(!expanded)
        }}
      >
        <span
          className={`dsh-timeline__reasoning-icon${props.streaming ? ' dsh-activity-icon--active' : ''}`}
          aria-hidden="true"
        >
          <Icon name="sparkles" />
        </span>
        <span className="dsh-timeline__reasoning-heading">
          <strong>{props.translate('timeline.thinking')}</strong>
          {chevron}
          {!expanded && showCollapsedPreview ? (
            <ContentFlow as="span" variant="truncate" className="dsh-timeline__reasoning-summary">
              {preview.replace(/\s+/gu, ' ')}
            </ContentFlow>
          ) : null}
        </span>
      </button>
      <AnimatedDisclosure id={contentId} open={expanded} keepClosedContent>
        {expanded ? <ExpandedReasoning {...props} markdown={content} /> : null}
      </AnimatedDisclosure>
    </section>
  )
})

// The bounded reasoning pane can grow internally without resizing the outer work log.
function ExpandedReasoning(props: ReasoningDisclosureProps): ReactElement {
  const { scrollRef, contentRef } = useScrollFollow({
    sessionId: props.id,
    contentKey: typeof ResizeObserver === 'undefined' ? props.markdown : props.id,
    itemCount: 1,
    autoFollow: props.streaming,
    viewportOpen: props.streaming,
    smoothTailGrowth: true,
    bottomThreshold: 1,
  })
  return (
    <ContentFlow
      ref={scrollRef}
      as="div"
      variant="preserve-breaks"
      className="dsh-timeline__reasoning-preview-content"
      data-quote-source={!props.streaming && props.quoteSource ? '' : undefined}
      aria-hidden={false}
    >
      <div ref={contentRef} className="dsh-reasoning-body">
        <MarkdownContent
          markdown={props.markdown}
          streaming={props.streaming}
          onOpenLink={props.onOpenLink}
        />
      </div>
    </ContentFlow>
  )
}
