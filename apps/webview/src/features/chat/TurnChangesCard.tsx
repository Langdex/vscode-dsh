import { isArtifactReference } from '@dsh-vscode/domain'
import { memo, useId, useRef, useState, type ReactElement } from 'react'
import type { ChangeDetail, ToolPresentationDiff } from '@dsh-vscode/domain'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import type { Translate } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { ToolDiffPreview } from './ToolDiffPreview.js'
import {
  parseUnifiedDiffToPresentationDiffs,
  type TurnChangeFileEntry,
  type TurnChangesSummary,
} from './turn-changes.js'

export interface OpenTurnDiffInput {
  readonly fileName: string
  readonly title: string
  readonly diffs: readonly { readonly oldText: string | null; readonly newText: string }[]
}

export interface TurnChangesCardProps {
  readonly summary: TurnChangesSummary
  readonly onOpenLink?: ((href: string) => void) | undefined
  readonly onOpenChangeDiff?: ((changeId: string) => Promise<void>) | undefined
  readonly onOpenTurnDiff?: ((input: OpenTurnDiffInput) => Promise<void>) | undefined
  readonly onGetChangeDetail?: ((changeId: string) => Promise<ChangeDetail | undefined>) | undefined
  readonly t: Translate
}

type InlineDiffLoadState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly diffs: readonly ToolPresentationDiff[] }
  | { readonly kind: 'empty' }
  | { readonly kind: 'error' }

/**
 * Per-turn collapsible change summary card placed at the bottom of an assistant
 * turn. Displays the changed file count and net `+X -Y` delta in one compact row,
 * expands smoothly to list each file, opens wide VS Code diffs on click, and
 * offers inline diff preview + direct file open buttons per row.
 */
export const TurnChangesCard = memo(function TurnChangesCard(props: TurnChangesCardProps): ReactElement {
  const { summary, onOpenLink, onOpenChangeDiff, onOpenTurnDiff, onGetChangeDetail, t } = props
  const [expanded, setExpanded] = useState(false)
  const [previewKeys, setPreviewKeys] = useState<ReadonlySet<string>>(() => new Set())
  const [loadedDiffs, setLoadedDiffs] = useState<Readonly<Record<string, InlineDiffLoadState>>>({})
  const [notice, setNotice] = useState<string | undefined>()
  const loadGeneration = useRef<Record<string, number>>({})
  const listId = useId()

  const summaryLabel =
    summary.files.length === 1
      ? t('changes.turn.one')
      : t('changes.turn.many', { count: summary.files.length })

  const openFileDiff = (file: TurnChangeFileEntry): void => {
    setNotice(undefined)
    if (file.canOpenDiff && file.changeId !== undefined && onOpenChangeDiff !== undefined) {
      void onOpenChangeDiff(file.changeId).catch(() => setNotice(t('changes.turn.diffFailed')))
      return
    }
    if (file.toolDiffs.length > 0 && onOpenTurnDiff !== undefined) {
      const turnSuffix = summary.turn === undefined ? 'Diff' : `Turn ${summary.turn} Diff`
      void onOpenTurnDiff({
        fileName: file.fileName,
        title: `${file.displayPath} (${turnSuffix})`,
        diffs: file.toolDiffs.map((diff) => ({ oldText: diff.oldText, newText: diff.newText })),
      }).catch(() => setNotice(t('changes.turn.diffFailed')))
      return
    }
    if (onOpenLink !== undefined) {
      onOpenLink(file.openPath)
    }
  }

  const toggleInlinePreview = (file: TurnChangeFileEntry): void => {
    const currentlyOpen = previewKeys.has(file.key)
    setPreviewKeys((current) => {
      const next = new Set(current)
      if (currentlyOpen) next.delete(file.key)
      else next.add(file.key)
      return next
    })
    if (currentlyOpen || file.toolDiffs.length > 0) return
    const existing = loadedDiffs[file.key]
    if (existing?.kind === 'loading' || existing?.kind === 'ready') return
    if (file.changeId === undefined || onGetChangeDetail === undefined) {
      setLoadedDiffs((current) => ({ ...current, [file.key]: { kind: 'empty' } }))
      return
    }
    const generation = (loadGeneration.current[file.key] ?? 0) + 1
    loadGeneration.current[file.key] = generation
    setLoadedDiffs((current) => ({ ...current, [file.key]: { kind: 'loading' } }))
    void onGetChangeDetail(file.changeId)
      .then((detail) => {
        if (loadGeneration.current[file.key] !== generation) return
        if (detail === undefined) {
          setLoadedDiffs((current) => ({ ...current, [file.key]: { kind: 'empty' } }))
          return
        }
        const parsed: readonly ToolPresentationDiff[] =
          detail.diffs !== undefined && detail.diffs.length > 0
            ? detail.diffs.map((entry) => ({
                path: file.displayPath,
                oldText: entry.oldText,
                newText: entry.newText,
              }))
            : detail.redactedDiff !== undefined
              ? parseUnifiedDiffToPresentationDiffs(file.displayPath, detail.redactedDiff)
              : []
        setLoadedDiffs((current) => ({
          ...current,
          [file.key]: parsed.length > 0 ? { kind: 'ready', diffs: parsed } : { kind: 'empty' },
        }))
      })
      .catch(() => {
        if (loadGeneration.current[file.key] !== generation) return
        setLoadedDiffs((current) => ({ ...current, [file.key]: { kind: 'error' } }))
      })
  }

  return (
    <section className="dsh-turn-changes" data-turn-changes-card="true" aria-label={t('changes.turn.aria')}>
      <div className="dsh-turn-changes__header">
        <button
          type="button"
          className="dsh-turn-changes__toggle"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={(event) => {
            preserveDisclosurePosition(event.currentTarget)
            setExpanded((current) => !current)
          }}
        >
          <span className="dsh-turn-changes__summary">{summaryLabel}</span>
          {summary.hasStats ? (
            <span className="dsh-turn-changes__stats" aria-hidden="true">
              <span className="dsh-turn-changes__added">+{summary.totalAdditions}</span>
              <span className="dsh-turn-changes__removed">-{summary.totalDeletions}</span>
            </span>
          ) : null}
          <Icon name="chevron-right" className="dsh-turn-changes__chevron" />
        </button>
      </div>
      {notice !== undefined ? (
        <div className="dsh-turn-changes__notice" role="alert">
          <Icon name="alert" />
          <span>{notice}</span>
          <button
            type="button"
            className="dsh-icon-button"
            aria-label={t('changes.pending.dismiss')}
            onClick={() => setNotice(undefined)}
          >
            <Icon name="close" />
          </button>
        </div>
      ) : null}
      <AnimatedDisclosure id={listId} open={expanded} className="dsh-turn-changes__list-slot">
        <ul className="dsh-turn-changes__list">
          {summary.files.map((file) => {
            const previewOpen = previewKeys.has(file.key)
            const previewId = `${listId}:preview:${file.key}`
            const loadedState = loadedDiffs[file.key]
            const inlineDiffs =
              file.toolDiffs.length > 0
                ? file.toolDiffs
                : loadedState?.kind === 'ready'
                  ? loadedState.diffs
                  : undefined
            const canClickMain =
              (file.changeId !== undefined && onOpenChangeDiff !== undefined) ||
              (file.toolDiffs.length > 0 && onOpenTurnDiff !== undefined) ||
              onOpenLink !== undefined
            const canPreview =
              file.toolDiffs.length > 0 ||
              (file.canPreviewInline && file.changeId !== undefined && onGetChangeDetail !== undefined)
            return (
              <li key={file.key} className="dsh-turn-changes__item">
                <div className="dsh-turn-changes__row">
                  <button
                    type="button"
                    className="dsh-turn-changes__row-open"
                    title={t('changes.turn.openDiff', { path: file.displayPath })}
                    aria-label={t('changes.turn.openDiff', { path: file.displayPath })}
                    disabled={!canClickMain}
                    onClick={() => openFileDiff(file)}
                  >
                    <Icon name="file" />
                    {file.hasStats ? (
                      <span className="dsh-turn-changes__stats" aria-hidden="true">
                        <span className="dsh-turn-changes__added">+{file.additions}</span>
                        <span className="dsh-turn-changes__removed">-{file.deletions}</span>
                      </span>
                    ) : null}
                    <span className="dsh-turn-changes__path">
                      <strong aria-hidden="true">{file.fileName}</strong>
                      {isArtifactReference(file.openPath) ? (
                        <small>{t('changes.turn.external')}</small>
                      ) : null}
                      {file.directory !== '' ? <small aria-hidden="true">{file.directory}</small> : null}
                    </span>
                  </button>
                  <div className="dsh-turn-changes__row-actions">
                    {canPreview ? (
                      <button
                        type="button"
                        className="dsh-icon-button"
                        aria-expanded={previewOpen}
                        aria-controls={previewId}
                        aria-label={t('changes.turn.previewInline', { path: file.displayPath })}
                        title={t('changes.turn.previewInline', { path: file.displayPath })}
                        onClick={(event) => {
                          preserveDisclosurePosition(event.currentTarget)
                          toggleInlinePreview(file)
                        }}
                      >
                        <Icon name="eye" />
                      </button>
                    ) : null}
                    {onOpenLink !== undefined ? (
                      <button
                        type="button"
                        className="dsh-icon-button"
                        aria-label={t('changes.turn.openFile', { path: file.displayPath })}
                        title={t('changes.turn.openFile', { path: file.displayPath })}
                        onClick={() => onOpenLink(file.openPath)}
                      >
                        <Icon name="open-in-editor" />
                      </button>
                    ) : null}
                  </div>
                </div>
                {canPreview ? (
                  <AnimatedDisclosure
                    id={previewId}
                    open={previewOpen}
                    className="dsh-turn-changes__preview-slot"
                  >
                    {previewOpen ? (
                      <div className="dsh-turn-changes__preview">
                        {inlineDiffs !== undefined && inlineDiffs.length > 0 ? (
                          <ToolDiffPreview diffs={inlineDiffs} translate={t} />
                        ) : loadedState?.kind === 'loading' ? (
                          <div className="dsh-turn-changes__preview-status" role="status">
                            {t('changes.detailLoading')}
                          </div>
                        ) : loadedState?.kind === 'error' ? (
                          <div className="dsh-turn-changes__preview-status" role="alert">
                            {t('changes.detailFailed')}
                          </div>
                        ) : (
                          <div className="dsh-turn-changes__preview-status">{t('changes.noDiff')}</div>
                        )}
                      </div>
                    ) : null}
                  </AnimatedDisclosure>
                ) : null}
              </li>
            )
          })}
        </ul>
      </AnimatedDisclosure>
    </section>
  )
})
