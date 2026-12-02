import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { MessageAttachment } from '@dsh-vscode/domain'
import { DisclosureChevron } from '@dsh-vscode/ui'
import type { Translate } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

/** Prefer the editor; a missing source can still show the captured code inline. */
export function CodeContextAttachment({
  attachment,
  onOpenLink,
  translate: t,
}: {
  readonly attachment: MessageAttachment
  readonly onOpenLink: (href: string, onFailure?: () => void) => void
  readonly translate: Translate
}): ReactElement {
  const [fallback, setFallback] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const previewRef = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (fallback) previewRef.current?.querySelector('summary')?.focus()
  }, [fallback])
  const lineRange = /:(\d+)-(\d+)$/u.exec(attachment.name)
  const startLine = lineRange?.[1]
  const endLine = lineRange?.[2]
  const fileName = lineRange === null ? attachment.name : attachment.name.slice(0, lineRange.index)
  const label =
    startLine === undefined || endLine === undefined ? fileName : `${fileName}#${startLine}–${endLine}`
  const reference = (
    <>
      <Icon name="code" />
      <span className="dsh-code-context__name">{fileName}</span>
      {startLine === undefined || endLine === undefined ? null : (
        <span className="dsh-code-context__lines">
          {startLine === endLine ? `L${startLine}` : `L${startLine}–${endLine}`}
        </span>
      )}
    </>
  )
  if (fallback)
    return (
      <details
        ref={previewRef}
        className="dsh-message-context dsh-native-disclosure"
        open={expanded}
        onToggle={(event) => setExpanded(event.currentTarget.open)}
      >
        <summary title={attachment.name} aria-label={label}>
          {reference}
          <DisclosureChevron />
        </summary>
        <pre tabIndex={0}>{attachment.previewText}</pre>
        {attachment.previewTruncated === true ? <p>{t('timeline.attachmentPreviewTruncated')}</p> : null}
      </details>
    )
  return (
    <button
      className="dsh-code-context"
      type="button"
      aria-label={label}
      title={t('timeline.revealCodeSelection', { name: attachment.name })}
      onClick={() => {
        if (attachment.sourceLink === undefined) return
        onOpenLink(
          attachment.sourceLink,
          attachment.previewText === undefined
            ? undefined
            : () => {
                setFallback(true)
                setExpanded(true)
              },
        )
      }}
    >
      {reference}
      <Icon name="chevron-right" />
    </button>
  )
}
