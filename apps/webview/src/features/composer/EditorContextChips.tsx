import { useRef, useState, type ReactElement } from 'react'
import type { EditorContextItem, EditorContextPreview } from '@dsh-vscode/domain'

import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { formatByteSize } from '../../app/attachment-reader.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { FileIcon, fileIconForPath } from '../../ui/file-icons.js'
import { MarkdownDocumentPreview } from '../documents/MarkdownDocumentPreview.js'

export interface EditorContextChipsProps {
  readonly items: readonly EditorContextItem[]
  readonly disabled: boolean
  readonly loading?: boolean
  readonly onRemove: (contextRef: string) => Promise<void> | void
  readonly onPin?: (contextRef: string, pinned: boolean) => Promise<void> | void
  readonly onPreview: (contextRef: string) => Promise<EditorContextPreview | undefined>
}

/**
 * Composer-owned context chips. The component intentionally receives metadata
 * only; preview text is fetched into ephemeral local state after an explicit
 * click and is never persisted.
 */
export function EditorContextChips(props: EditorContextChipsProps): ReactElement {
  const { t } = useI18n()
  const [preview, setPreview] = useState<EditorContextPreview | undefined>()
  // A selection chip reveals its editor range instead of fetching preview text.
  // Both actions guard against re-entry, but only a real preview shows loading.
  const [pendingPreviewAction, setPendingPreviewAction] = useState<'preview' | 'reveal' | undefined>()
  const [previewError, setPreviewError] = useState(false)
  const [removeError, setRemoveError] = useState(false)
  const [pinningRef, setPinningRef] = useState<string | undefined>()
  const chipsRef = useRef<HTMLDivElement>(null)
  const previewRef = useRef<HTMLDivElement>(null)
  // Removing the chip also retires its preview: the dialog would otherwise keep
  // showing text for a context the composer no longer sends.
  const visiblePreview =
    preview !== undefined && props.items.some((item) => item.ref.contextRef === preview.contextRef)
      ? preview
      : undefined
  const closePreview = (): void => {
    setPreview(undefined)
    setPreviewError(false)
  }
  useDismissibleLayer({
    open: visiblePreview !== undefined,
    refs: [chipsRef, previewRef],
    onDismiss: closePreview,
  })
  const previewItem = (item: EditorContextItem): void => {
    if (props.disabled || item.stale || !item.previewAvailable || pendingPreviewAction !== undefined) return
    const revealsSelection = item.ref.kind === 'selection' && item.ref.range !== undefined
    setPendingPreviewAction(revealsSelection ? 'reveal' : 'preview')
    setPreviewError(false)
    void Promise.resolve()
      .then(() => props.onPreview(item.ref.contextRef))
      .then((result) => setPreview(result))
      .catch(() => {
        setPreview(undefined)
        setPreviewError(true)
      })
      .finally(() => setPendingPreviewAction(undefined))
  }

  const togglePin = (item: EditorContextItem): void => {
    if (props.onPin === undefined || props.disabled || pinningRef !== undefined) return
    setPinningRef(item.ref.contextRef)
    void Promise.resolve()
      .then(() => props.onPin?.(item.ref.contextRef, item.pinned !== true))
      .then(() => setRemoveError(false))
      .catch(() => setRemoveError(true))
      .finally(() => setPinningRef(undefined))
  }

  if (props.items.length === 0 && props.loading !== true) return <></>
  return (
    <>
      <div ref={chipsRef} className="dsh-composer__context-chips">
        {props.loading === true ? (
          <span className="dsh-sr-only" role="status">
            {t('composer.contextLoading')}
          </span>
        ) : null}
        {props.items.map((item) => {
          const range = item.ref.kind === 'selection' ? item.ref.range : undefined
          const firstLine = range === undefined ? undefined : range.start.line + 1
          const lastLine =
            range === undefined
              ? undefined
              : Math.max(range.start.line + 1, range.end.line + (range.end.column === 0 ? 0 : 1))
          const lineLabel =
            firstLine === undefined || lastLine === undefined
              ? undefined
              : firstLine === lastLine
                ? `${firstLine}`
                : `${firstLine}–${lastLine}`
          const label =
            lineLabel === undefined
              ? item.label.trim() === ''
                ? item.ref.relativePath
                : item.label
              : `${item.ref.relativePath.split('/').at(-1)}#${lineLabel}`
          const typedSelection =
            item.stale || item.ref.kind !== 'selection' ? undefined : fileIconForPath(item.ref.relativePath)
          const pinned = item.pinned === true
          const pinLabel = t(pinned ? 'composer.contextUnpin' : 'composer.contextPin')
          return (
            <span
              className={`dsh-composer__context-chip${range === undefined ? '' : ' dsh-composer__context-chip--selection'}${item.stale ? ' dsh-composer__context-chip--stale' : ''}`}
              key={item.ref.contextRef}
              title={
                item.stale
                  ? t('composer.contextStale')
                  : lineLabel === undefined
                    ? label
                    : `${item.ref.relativePath}:${lineLabel}`
              }
            >
              {item.automaticSelection === true && props.onPin !== undefined ? (
                <button
                  className={`dsh-icon-button dsh-composer__context-pin${pinned ? ' dsh-composer__context-pin--active' : ''}`}
                  type="button"
                  title={pinLabel}
                  aria-label={pinLabel}
                  aria-pressed={pinned}
                  disabled={props.disabled || pinningRef !== undefined || (item.stale && !pinned)}
                  onClick={() => togglePin(item)}
                >
                  <Icon name="pin" />
                </button>
              ) : null}
              <button
                className="dsh-composer__context-preview"
                type="button"
                disabled={
                  props.disabled || item.stale || !item.previewAvailable || pendingPreviewAction !== undefined
                }
                aria-label={t(
                  range === undefined ? 'composer.contextPreview' : 'timeline.revealCodeSelection',
                  { name: label },
                )}
                onClick={() => previewItem(item)}
              >
                {typedSelection === undefined ? (
                  <Icon name={item.stale ? 'alert' : editorContextIcon(item.ref.kind)} />
                ) : (
                  <FileIcon filePath={item.ref.relativePath} />
                )}
                <span>{label}</span>
                {range === undefined ? (
                  <small>{t('composer.contextBytes', { size: formatByteSize(item.ref.sizeBytes) })}</small>
                ) : null}
              </button>
              <button
                className="dsh-icon-button dsh-composer__context-remove"
                type="button"
                aria-label={t('composer.contextRemove', { name: label })}
                disabled={props.disabled}
                onClick={() =>
                  void Promise.resolve()
                    .then(() => props.onRemove(item.ref.contextRef))
                    .then(() => setRemoveError(false))
                    .catch(() => setRemoveError(true))
                }
              >
                <Icon name="close" />
              </button>
            </span>
          )
        })}
        {removeError ? (
          <span className="dsh-composer__context-status dsh-composer__context-status--error" role="alert">
            {t('composer.contextActionError')}
          </span>
        ) : null}
      </div>
      {pendingPreviewAction === 'preview' ? (
        <div className="dsh-composer__context-preview-loading" role="status">
          {t('composer.contextPreviewLoading')}
        </div>
      ) : null}
      {previewError ? (
        <div className="dsh-composer__context-preview-loading" role="status">
          {t('composer.contextPreviewError')}
        </div>
      ) : null}
      {visiblePreview === undefined ? null : (
        <div
          ref={previewRef}
          className="dsh-composer__context-preview-dialog"
          role="dialog"
          aria-label={t('composer.contextPreviewTitle')}
        >
          <div className="dsh-composer__context-preview-header">
            <strong>{t('composer.contextPreviewTitle')}</strong>
            <button
              className="dsh-icon-button"
              type="button"
              aria-label={t('composer.contextPreviewClose')}
              onClick={closePreview}
            >
              <Icon name="close" />
            </button>
          </div>
          {props.items.some(
            (item) =>
              item.ref.contextRef === visiblePreview.contextRef &&
              /\.(?:md|markdown)$/iu.test(item.ref.relativePath),
          ) ? (
            <MarkdownDocumentPreview text={visiblePreview.text} />
          ) : (
            <pre>{visiblePreview.text}</pre>
          )}
        </div>
      )}
    </>
  )
}

function editorContextIcon(kind: EditorContextItem['ref']['kind']): 'code' | 'file' | 'alert' | 'target' {
  switch (kind) {
    case 'selection':
      return 'code'
    case 'file':
      return 'file'
    case 'diagnostic':
      return 'alert'
    case 'symbol':
      return 'target'
  }
}
