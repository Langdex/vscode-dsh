import { useEffect, useRef, useState, type ReactElement } from 'react'
import type { MessageAttachment } from '@dsh-vscode/domain'
import { DisclosureChevron } from '@dsh-vscode/ui'
import type { Translate } from '../../i18n.js'
import { FileIcon, fileIconForPath } from '../../ui/file-icons.js'
import { Icon } from '../../ui/Icon.js'

/** Strip the captured line suffix so a sent context is decorated by its file type. */
export function contextAttachmentFileName(name: string): string {
  const lineRange = /:(\d+)-(\d+)$/u.exec(name)
  return lineRange === null ? name : name.slice(0, lineRange.index)
}

export function ContextAttachmentIcon({
  name,
  fallback,
}: {
  readonly name: string
  readonly fallback: 'code' | 'file'
}): ReactElement {
  const filePath = contextAttachmentFileName(name)
  return fileIconForPath(filePath) === undefined ? <Icon name={fallback} /> : <FileIcon filePath={filePath} />
}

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
  const fileName = contextAttachmentFileName(attachment.name)
  const label =
    startLine === undefined || endLine === undefined ? fileName : `${fileName}#${startLine}–${endLine}`
  const reference = (
    <>
      <ContextAttachmentIcon name={attachment.name} fallback="code" />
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
