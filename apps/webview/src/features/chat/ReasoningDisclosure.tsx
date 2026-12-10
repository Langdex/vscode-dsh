import { memo, type ReactElement } from 'react'
import { DisclosureChevron } from '@dsh-vscode/ui'
import { ContentFlow } from '../../components/common/index.js'
import { Icon } from '../../ui/Icon.js'
import type { Translate } from '../../i18n.js'
import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'
import { MarkdownContent } from './MarkdownContent.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { focusedReasoningSummary, latestReasoningLines } from './reasoning-preview.js'

export interface ReasoningDisclosureProps {
  readonly id: string
  readonly markdown: string
  readonly streaming: boolean
  readonly quoteSource?: boolean
  /** Compact transcript mode hides settled previews while keeping details inspectable. */
  readonly hideSettledPreview?: boolean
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
  const focused = useConversationLayout()?.layout === 'focused'
  const content = props.markdown.trim()
  if (content === '') return null

  const preview = focused
    ? focusedReasoningSummary(props.markdown, props.streaming)
    : latestReasoningLines(content)
  const contentId = `${props.id}:content`
  const showPreview = props.expanded || (props.streaming && preview !== '')
  const showCollapsedPreview = preview !== '' && (!props.hideSettledPreview || props.streaming)
  const chevron = <DisclosureChevron expanded={props.expanded} />

  return (
    <section
      className={`dsh-timeline__reasoning-preview${props.expanded ? ' dsh-timeline__reasoning-preview--expanded' : ''}`}
      // Deliberately not a live region. Reasoning streams token by token and the
      // preview is rebuilt from the markdown on every render, so a region here
      // queues an announcement per token and buries the answer the user is
      // waiting for. The Timeline already carries one constant sr-only
      // announcement for a streaming turn, which is the signal that matters.
      data-reasoning-id={props.id}
      data-open={props.expanded}
    >
      <button
        className="dsh-timeline__reasoning-toggle"
        type="button"
        aria-expanded={props.expanded}
        aria-controls={contentId}
        aria-label={
          props.expanded
            ? props.translate('timeline.hideReasoning')
            : props.translate('timeline.showReasoning')
        }
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          props.onExpandedChange(!props.expanded)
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
          {focused ? chevron : null}
          {!props.expanded && showCollapsedPreview ? (
            <ContentFlow as="span" variant="truncate" className="dsh-timeline__reasoning-summary">
              {preview.replace(/\s+/gu, ' ')}
            </ContentFlow>
          ) : null}
        </span>
        {focused ? null : chevron}
      </button>
      <AnimatedDisclosure id={contentId} open={props.expanded} keepClosedContent>
        <ContentFlow
          as="div"
          variant="preserve-breaks"
          className="dsh-timeline__reasoning-preview-content"
          data-quote-source={props.expanded && !props.streaming && props.quoteSource ? '' : undefined}
          aria-hidden={!props.expanded}
        >
          {focused ? (
            props.expanded ? (
              <MarkdownContent markdown={content} streaming={props.streaming} onOpenLink={props.onOpenLink} />
            ) : null
          ) : showPreview ? (
            props.expanded ? (
              content
            ) : (
              preview
            )
          ) : null}
        </ContentFlow>
      </AnimatedDisclosure>
    </section>
  )
})
