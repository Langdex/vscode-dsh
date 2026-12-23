import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import type { AppStore } from '../../app/store.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { MarkdownContent } from '../chat/MarkdownContent.js'
import { TaskMessageDisclosure } from '../chat/timeline-renderers.js'
import { formatTriggerClock } from '../chat/timeline-labels.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'

type Request = AppStore['workspaceBrowser']
type Message =
  | { id: string; role: 'user' | 'assistant'; text: string }
  | { id: string; role: 'automation-trigger'; text: string; time?: number }

/** Accept only the read-only transcript items this dialog knows how to render. */
function previewMessage(item: unknown): Message | undefined {
  if (typeof item !== 'object' || item === null || Array.isArray(item)) return undefined
  const record = item as Record<string, unknown>
  if (typeof record.id !== 'string' || typeof record.text !== 'string') return undefined
  if (record.role === 'user' || record.role === 'assistant')
    return { id: record.id, role: record.role, text: record.text }
  if (record.role !== 'automation-trigger') return undefined
  const time = typeof record.time === 'number' && Number.isFinite(record.time) ? record.time : undefined
  return {
    id: record.id,
    role: 'automation-trigger',
    text: record.text,
    ...(time === undefined ? {} : { time }),
  }
}

/** Automation notices stay compact until their explanation and original content are requested. */
function PreviewAutomationTrigger({
  message,
}: {
  readonly message: Extract<Message, { readonly role: 'automation-trigger' }>
}): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const title = t('timeline.automationTrigger')
  return (
    <TaskMessageDisclosure
      title={title}
      icon="automation-clock"
      time={message.time}
      clockLabel={formatTriggerClock(message.time, t)}
      open={open}
      onToggle={() => setOpen((value) => !value)}
    >
      <p className="dsh-timeline__automation-trigger-explanation">
        {t('timeline.automationTriggerExplanation')}
      </p>
      <MarkdownContent markdown={message.text} onOpenLink={() => undefined} />
    </TaskMessageDisclosure>
  )
}

export interface SessionPreviewWorkspace {
  readonly id: string
  readonly name: string
  readonly canOpen?: boolean
  readonly canPin?: boolean
}

export interface SessionPreviewSession {
  readonly id: string
  readonly title: string
  readonly archived?: boolean
}

/** A read-only transcript preview. The workspace browser may also offer the native open action. */
export function SessionPreviewDialog({
  workspace,
  session,
  request,
  onClose,
  allowOpen = true,
}: {
  readonly workspace: SessionPreviewWorkspace
  readonly session: SessionPreviewSession
  readonly request: Request
  readonly onClose: () => void
  readonly allowOpen?: boolean
}): ReactElement {
  const { t } = useI18n()
  const conversationLayout = useConversationLayout()?.layout ?? 'focused'
  const noticeId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const anchor = useRef<{ height: number; top: number } | 'latest'>('latest')
  const [messages, setMessages] = useState<Message[]>([])
  const [before, setBefore] = useState<number>()
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const archived = session.archived === true
  const canOpen = workspace.canOpen === true
  useDismissibleLayer({ open: true, refs: [panel], onDismiss: onClose, onEscape: onClose, trapFocus: true })
  const read = useCallback(
    async (cursor?: number): Promise<void> => {
      if (!alive.current) return
      const older = cursor !== undefined
      setBusy(true)
      setError(undefined)
      try {
        const value = await request('preview', workspace.id, session.id, cursor)
        if (!alive.current) return
        const result =
          typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : {}
        const rows = Array.isArray(result.items) ? result.items : []
        const next = rows.flatMap((row) => {
          const message = previewMessage(row)
          return message === undefined ? [] : [message]
        })
        anchor.current =
          older && scroll.current
            ? { height: scroll.current.scrollHeight, top: scroll.current.scrollTop }
            : 'latest'
        setMessages((previous) =>
          older ? [...next, ...previous.filter((item) => !next.some((row) => row.id === item.id))] : next,
        )
        setBefore(typeof result.beforeSequence === 'number' ? result.beforeSequence : undefined)
        setMore(result.hasMore === true && typeof result.beforeSequence === 'number')
      } catch {
        if (alive.current) setError(t('sessions.browser.loadFailed'))
      } finally {
        if (alive.current) setBusy(false)
      }
    },
    [request, workspace.id, session.id, t],
  )
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    element.scrollTop =
      anchor.current === 'latest'
        ? element.scrollHeight
        : anchor.current.top + element.scrollHeight - anchor.current.height
  }, [messages])
  useEffect(() => {
    alive.current = true
    void Promise.resolve().then(() => read())
    return () => {
      alive.current = false
    }
  }, [read])
  return createPortal(
    <div className="dsh-project-preview__backdrop">
      <div
        ref={panel}
        className="dsh-project-preview"
        role="dialog"
        aria-modal="true"
        aria-label={session.title}
        aria-describedby={noticeId}
        tabIndex={-1}
      >
        <header>
          <div>
            <strong>{session.title}</strong>
            <small>{workspace.name}</small>
          </div>
          <button
            type="button"
            className="dsh-icon-button"
            aria-label={t('sessions.browser.close')}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div id={noticeId} className="dsh-project-preview__notice">
          <strong>{t('sessions.browser.readonly')}</strong> {t('sessions.browser.readonlyHint')}
          {workspace.canPin === true && !archived ? (
            <div className="dsh-project-preview__pin-hint">
              <Icon name="pin" />
              <span>{t('sessions.browser.pinHint')}</span>
            </div>
          ) : null}
        </div>
        <div
          ref={scroll}
          className="dsh-project-preview__messages dsh-timeline"
          data-conversation-layout={conversationLayout}
          aria-busy={busy}
        >
          {more ? (
            <button
              type="button"
              className="dsh-button"
              disabled={busy}
              onClick={() => {
                void read(before)
              }}
            >
              {t('sessions.browser.older')}
            </button>
          ) : null}
          <div className="dsh-timeline__canvas">
            {messages.map((message) => (
              <div className="dsh-timeline__row" key={message.id}>
                {message.role === 'automation-trigger' ? (
                  <PreviewAutomationTrigger message={message} />
                ) : (
                  <div
                    className={`dsh-timeline__message-stack${message.role === 'user' ? ' dsh-timeline__message-stack--user' : ''}`}
                  >
                    <article
                      className={`dsh-timeline__card dsh-timeline__card--${message.role}`}
                      data-role={message.role}
                      aria-label={t(
                        message.role === 'user' ? 'timeline.yourMessage' : 'sessions.browser.assistant',
                      )}
                    >
                      <MarkdownContent markdown={message.text} onOpenLink={() => undefined} />
                    </article>
                  </div>
                )}
              </div>
            ))}
          </div>
          {busy ? <p role="status">{t('sessions.browser.loading')}</p> : null}
          {error ? (
            <p role="alert">
              {error}{' '}
              <button
                type="button"
                onClick={() => {
                  void read()
                }}
              >
                {t('runtime.retry')}
              </button>
            </p>
          ) : null}
          {!busy && !error && messages.length === 0 ? <p>{t('sessions.browser.noText')}</p> : null}
        </div>
        {allowOpen ? (
          <footer>
            <button
              type="button"
              className={canOpen && !archived ? 'dsh-button dsh-button--primary' : 'dsh-button'}
              disabled={!canOpen || busy || archived}
              onClick={() => {
                setBusy(true)
                setError(undefined)
                void request('open', workspace.id, session.id)
                  .then(onClose)
                  .catch(() => {
                    if (alive.current) setError(t('sessions.browser.openFailed'))
                  })
                  .finally(() => {
                    if (alive.current) setBusy(false)
                  })
              }}
            >
              {t('sessions.browser.continue')}
            </button>
            {archived ? (
              <small>{t('sessions.browser.archivedHint')}</small>
            ) : canOpen ? null : (
              <small>{t('sessions.browser.remote')}</small>
            )}
          </footer>
        ) : null}
      </div>
    </div>,
    document.body,
  )
}
