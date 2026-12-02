import { useState, type ReactElement } from 'react'
import type { ToolCallView } from '@dsh-vscode/domain'
import { DisclosureChevron } from '@dsh-vscode/ui'
import { MarkdownContent } from './MarkdownContent.js'
import { CopyButton } from './CopyButton.js'
import { useI18n } from '../../i18n.js'

/** A durable artifact: independent of whether the review was accepted or dismissed. */
export function SubmittedPlanCard(props: {
  readonly tool: ToolCallView
  readonly onOpenLink?: ((href: string) => void) | undefined
}): ReactElement | null {
  const { t } = useI18n()
  const [hasOpened, setHasOpened] = useState(false)
  const plan = props.tool.submittedPlan
  if (plan === undefined) return null
  return (
    <details
      className="dsh-submitted-plan dsh-native-disclosure"
      onToggle={(event) => {
        if (event.currentTarget.open) setHasOpened(true)
      }}
    >
      <summary title={plan.title} onClick={() => setHasOpened(true)}>
        <DisclosureChevron />
        <span>
          {t('plans.submitted')}: {plan.title}
        </span>
      </summary>
      {hasOpened ? (
        <div className="dsh-submitted-plan__body" tabIndex={0}>
          <CopyButton className="dsh-message-actions__button" text={plan.markdown} translate={t} />
          <MarkdownContent
            markdown={plan.markdown}
            {...(props.onOpenLink === undefined ? {} : { onOpenLink: props.onOpenLink })}
          />
        </div>
      ) : null}
    </details>
  )
}
