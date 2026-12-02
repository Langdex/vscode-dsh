import { useEffect, useLayoutEffect, memo, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import type { MessageImageReference, QueuedInput, RunningInputMode } from '@dsh-vscode/domain'
import type { TranscriptWindow } from '@dsh-vscode/webview-protocol'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { MessageImages } from '../chat/MessageImages.js'

const QUEUE_REVEAL_DELAY_MS = 1_000

export interface QueuePanelProps {
  readonly items: readonly QueuedInput[]
  readonly running: boolean
  readonly transcript?: TranscriptWindow | undefined
  readonly directRequestIds?: readonly string[] | undefined
  readonly delayNewItems?: boolean
  /** Returning a promise reports the Host's acceptance; a rejection must not
   * leave the row showing text DSH never accepted. */
  readonly onEdit: (id: string, text: string) => void | Promise<void>
  readonly onRemove: (id: string) => void | Promise<void>
  readonly onModeChange: (id: string, mode: RunningInputMode) => void
  readonly onLoadImage?: (image: MessageImageReference) => Promise<string | undefined>
}

export const QueuePanel = memo(function QueuePanel(props: QueuePanelProps): ReactElement | null {
  const { t } = useI18n()
  const listId = useId()
  const [collapsed, setCollapsed] = useState(false)
  const queuedItems = useMemo(() => {
    if (props.items.length === 0) return props.items
    const confirmed = new Set(
      props.transcript?.nodes.filter((node) => node.kind === 'user-message').map((node) => node.id),
    )
    return props.items.filter(
      (item) =>
        !confirmed.has(item.id) &&
        (item.rpcId === undefined || !props.directRequestIds?.includes(item.rpcId)),
    )
  }, [props.items, props.directRequestIds, props.transcript])
  const items = useVisibleQueueItems(queuedItems, props.delayNewItems === true)
  const multiple = items.length > 1
  const expanded = multiple && !collapsed
  const listVisible = !multiple || expanded
  const ids = items.map((item) => item.id)
  const [rows, setRows] = useState({ ids, slots: ids, visible: listVisible })
  if (
    rows.visible !== listVisible ||
    ids.length !== rows.ids.length ||
    ids.some((id, index) => id !== rows.ids[index])
  ) {
    const slots = [...ids]
    if (listVisible && rows.visible) {
      const current = new Set(ids)
      // Leave a slot at the old position while the removed row folds away.
      rows.slots.forEach((id, index) => {
        if (!current.has(id)) slots.splice(index, 0, id)
      })
    }
    setRows({ ids, slots, visible: listVisible })
  }
  const forgetSlot = (id: string): void => {
    setRows((current) =>
      current.ids.includes(id) || !current.slots.includes(id)
        ? current
        : { ...current, slots: current.slots.filter((slot) => slot !== id) },
    )
  }
  const remove = (id: string): void => {
    // The caller reports removal failures. Queue snapshots own row visibility.
    try {
      const result = props.onRemove(id)
      if (isThenable(result)) void result.catch(() => undefined)
    } catch {
      // A failed request leaves the authoritative queue row in place.
    }
  }
  // Queue snapshots own pending input. A transient idle/awaiting-input status
  // does not mean that DSH consumed it, so never hide a still-pending row.
  if (rows.slots.length === 0) return null

  const positions = new Map(items.map((item, index) => [item.id, { item, index }]))

  return (
    <section className="dsh-queue" data-empty={items.length === 0} aria-label={t('queue.title')}>
      <AnimatedDisclosure open={multiple}>
        {multiple ? (
          <button
            className="dsh-queue__header"
            type="button"
            aria-controls={listId}
            aria-expanded={expanded}
            onClick={() => setCollapsed((current) => !current)}
          >
            <Icon name="list" className="dsh-queue__header-icon" />
            <span className="dsh-queue__header-label">{t('queue.title')}</span>
            <span className="dsh-queue__count">{items.length}</span>
            <Icon name="chevron-right" className="dsh-queue__header-chevron" />
          </button>
        ) : null}
      </AnimatedDisclosure>
      <AnimatedDisclosure id={listId} open={listVisible}>
        <ol className="dsh-queue__list">
          {rows.slots.map((id) => {
            const entry = positions.get(id)
            return (
              <li key={id} aria-hidden={entry === undefined || undefined}>
                <AnimatedDisclosure
                  open={entry !== undefined}
                  onClosed={entry === undefined ? () => forgetSlot(id) : undefined}
                >
                  {entry === undefined ? null : renderRow(entry.item, entry.index)}
                </AnimatedDisclosure>
              </li>
            )
          })}
        </ol>
      </AnimatedDisclosure>
    </section>
  )

  function renderRow(item: QueuedInput, index: number): ReactElement {
    return (
      <div className="dsh-queue__row">
        <span className="dsh-queue__status" data-mode={item.mode} aria-live="polite">
          {t(item.mode === 'steer' ? 'queue.status.steering' : 'queue.status.queued')}
        </span>
        <div className="dsh-queue__item-main">
          <QueueItemEditor item={item} position={index + 1} onEdit={props.onEdit} />
          {item.images !== undefined && item.images.length > 0 ? (
            <MessageImages
              images={item.images}
              translate={t}
              {...(props.onLoadImage === undefined ? {} : { loadImage: props.onLoadImage })}
            />
          ) : null}
          {item.files === undefined || item.files.length === 0 ? null : (
            <span className="dsh-queue__files" aria-label={t('timeline.attachedFiles')}>
              {item.files.map((name, fileIndex) => (
                <span className="dsh-queue__file" key={`${name}:${fileIndex}`} title={name}>
                  <Icon name="file" />
                  <span>{name}</span>
                </span>
              ))}
            </span>
          )}
        </div>
        <div className="dsh-queue__item-actions">
          <button
            className="dsh-icon-button"
            type="button"
            aria-label={t('queue.edit', { position: index + 1 })}
            title={item.textOnly ? t('queue.editHint') : t('queue.editWithAttachments')}
            disabled={!item.textOnly}
            onClick={(event) => {
              const editor = event.currentTarget.closest('li')?.querySelector('textarea')
              editor?.focus()
              editor?.select()
            }}
          >
            <Icon name="edit" />
          </button>
          <button
            className="dsh-icon-button"
            type="button"
            aria-label={t('queue.remove', { position: index + 1 })}
            onClick={() => remove(item.id)}
          >
            <Icon name="trash" />
          </button>
          {item.mode !== 'queue' ? null : (
            <button
              className="dsh-icon-button dsh-queue__steer"
              type="button"
              aria-label={`${t('queue.mode', { position: index + 1 })}: ${t('queue.mode.steer')}`}
              title={t('queue.mode.steer')}
              disabled={!props.running}
              onClick={() => props.onModeChange(item.id, 'steer')}
            >
              <Icon name="arrow-up" />
              <span>{t('queue.mode.steer')}</span>
            </button>
          )}
        </div>
      </div>
    )
  }
})

function useVisibleQueueItems(items: readonly QueuedInput[], delayed: boolean): readonly QueuedInput[] {
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout> | undefined>())
  const [visibleIds, setVisibleIds] = useState<ReadonlySet<string>>(() => new Set())

  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) clearTimeout(timer)
      pending.clear()
    }
  }, [delayed])

  useEffect(() => {
    if (!delayed) return
    const pending = timers.current
    const currentIds = new Set(items.map((item) => item.id))
    for (const [id, timer] of pending) {
      if (currentIds.has(id)) continue
      clearTimeout(timer)
      pending.delete(id)
    }
    // Count each entry from its first snapshot. Streaming updates and other
    // queued inputs can arrive during that wait and must not restart it.
    for (const id of currentIds) {
      if (pending.has(id)) continue
      pending.set(
        id,
        setTimeout(() => {
          pending.set(id, undefined)
          setVisibleIds(new Set([...pending].filter(([, timer]) => timer === undefined).map(([id]) => id)))
        }, QUEUE_REVEAL_DELAY_MS),
      )
    }
  }, [delayed, items])

  return delayed ? items.filter((item) => visibleIds.has(item.id)) : items
}

function isThenable(value: void | Promise<void>): value is Promise<void> {
  return typeof value === 'object' && value !== null && typeof value.then === 'function'
}

function QueueItemEditor(props: {
  readonly item: QueuedInput
  readonly position: number
  readonly onEdit: QueuePanelProps['onEdit']
}): ReactElement {
  const { t } = useI18n()
  const [value, setValue] = useState(props.item.text)
  const [previousText, setPreviousText] = useState(props.item.text)
  /** The text this row last sent to the Host; Enter and blur share its guard. */
  const [committedText, setCommittedText] = useState(props.item.text)
  const commitGenerationRef = useRef(0)
  if (previousText !== props.item.text) {
    // Queue projections are authoritative. Refresh a mounted editor whenever
    // DSH reports a newer value so an old uncontrolled default cannot be
    // submitted later and overwrite that update.
    setPreviousText(props.item.text)
    setValue(props.item.text)
    setCommittedText(props.item.text)
  }
  /** Latest projected text, read by the rejection handler after awaits. The
   * mirror updates in a layout effect so it never trails a committed
   * projection when the rejection lands. */
  const authoritativeTextRef = useRef(props.item.text)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const textarea = textareaRef.current
    if (textarea === null) return
    textarea.style.height = 'auto'
    if (textarea.scrollHeight > 0) textarea.style.height = `${textarea.scrollHeight}px`
  }, [value])
  useLayoutEffect(() => {
    if (authoritativeTextRef.current !== props.item.text) {
      authoritativeTextRef.current = props.item.text
      commitGenerationRef.current += 1
    }
  })

  const commitIfChanged = (): void => {
    if (value === committedText) return
    const submittedText = value
    const generation = ++commitGenerationRef.current
    setCommittedText(value)
    let accepted: void | Promise<void>
    try {
      accepted = props.onEdit(props.item.id, submittedText)
    } catch {
      accepted = Promise.reject(new Error('Queue edit failed'))
    }
    if (isThenable(accepted)) {
      // The optimistic commit stands only until the Host answers. A rejection
      // means DSH kept the previous prompt: restore it so the row does not
      // read as saved, and retyping (or Escape plus retyping) can retry.
      void accepted.catch(() => {
        if (commitGenerationRef.current !== generation) return
        const authoritative = authoritativeTextRef.current
        setPreviousText(authoritative)
        // A newer draft typed while the request was in flight still belongs
        // to the user; only replace the exact text the Host rejected.
        setValue((current) => (current === submittedText ? authoritative : current))
        setCommittedText(authoritative)
      })
    }
  }

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      aria-label={t('queue.edit', { position: props.position })}
      value={value}
      onChange={(event) => setValue(event.target.value)}
      // The only queue edit the host accepts replaces the whole content with
      // text, so a row that carries an image or a file stays read-only rather
      // than losing what it holds.
      readOnly={!props.item.textOnly}
      title={props.item.textOnly ? t('queue.editHint') : t('queue.editWithAttachments')}
      onBlur={(event) => {
        if (event.currentTarget.closest('[inert]') === null) commitIfChanged()
      }}
      onKeyDown={(event) => {
        // An IME composition's Enter confirms the candidate, never the row.
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault()
          commitIfChanged()
        } else if (event.key === 'Escape') {
          // Escape discards the uncommitted draft; the blur that may follow
          // then sees the committed text and never re-sends it.
          event.preventDefault()
          setValue(committedText)
        }
      }}
    />
  )
}
