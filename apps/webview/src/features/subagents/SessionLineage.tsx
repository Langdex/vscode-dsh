import { memo, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { SessionSummary } from '@dsh-vscode/domain'
import type { SubagentLocation } from '../../app/store/types.js'
import { useI18n, type Translate } from '../../i18n.js'
import { displaySessionTitle } from '../sessions/session-title.js'

interface LineageEntry {
  readonly id: string
  readonly title: string
  readonly subagent: boolean
}

export interface SessionLineageProps {
  readonly active: SessionSummary
  readonly activeSubagent?:
    | {
        readonly id: string
        readonly label?: string
        readonly parentSessionId: string
      }
    | undefined
  readonly ancestors?: readonly SubagentLocation[] | undefined
  readonly sessions: readonly SessionSummary[]
  readonly running?: boolean | undefined
  readonly onRename?: ((sessionId: string, title: string) => Promise<void>) | undefined
  readonly onOpenSession: (sessionId: string) => void
}

/**
 * Compact session breadcrumb for the conversation header. DSH's official
 * WebUI exposes the same parent/child lineage next to the session header;
 * the existing host-backed SubagentDrawer remains the full descendant tree.
 */
export const SessionLineage = memo(function SessionLineage(props: SessionLineageProps): ReactElement {
  const { t } = useI18n()
  const { active, activeSubagent, onRename } = props
  // Agent labels belong to the subagent catalog, not the parent session.
  const editable = activeSubagent === undefined && active.origin !== 'subagent' && onRename !== undefined
  if (activeSubagent === undefined && active.parentSessionId === undefined) {
    const title = active.title || t('sessions.new')
    return (
      <>
        <SessionRunningIndicator running={props.running} />
        {editable ? (
          <SessionTitleEditor title={title} id={active.id} onRename={onRename} />
        ) : (
          <span className="dsh-app-toolbar__title" title={title}>
            {title}
          </span>
        )}
      </>
    )
  }
  const entries = deriveLineage(props, t)
  return (
    <nav className="dsh-session-lineage" aria-label={t('sessions.lineage')}>
      {entries.map((entry, index) => (
        <span className="dsh-session-lineage__segment" key={entry.id}>
          {index === 0 ? null : (
            <span className="dsh-session-lineage__separator" aria-hidden="true">
              /
            </span>
          )}
          {index === entries.length - 1 ? (
            <>
              <SessionRunningIndicator running={props.running} />
              {editable ? (
                <SessionTitleEditor breadcrumb title={entry.title} id={entry.id} onRename={onRename} />
              ) : (
                <span className="dsh-session-lineage__current" aria-current="page" title={entry.title}>
                  {entry.title}
                </span>
              )}
            </>
          ) : (
            <button
              className={`dsh-session-lineage__parent${entry.subagent ? ' dsh-session-lineage__parent--subagent' : ''}`}
              type="button"
              aria-label={t('sessions.openAncestor', { title: entry.title })}
              title={t('sessions.openAncestor', { title: entry.title })}
              onClick={() => props.onOpenSession(entry.id)}
            >
              {entry.title}
            </button>
          )}
        </span>
      ))}
    </nav>
  )
})

/** Visual progress cue beside the current name; the transcript already announces streaming. */
function SessionRunningIndicator({
  running,
}: {
  readonly running?: boolean | undefined
}): ReactElement | null {
  if (running !== true) return null
  return (
    <span className="dsh-session-running" aria-hidden="true">
      <svg className="dsh-session-running__spinner" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <circle
          className="dsh-session-running__track"
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
        />
        <path
          className="dsh-session-running__arc"
          d="M8 2a6 6 0 1 1-6 6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
        />
      </svg>
    </span>
  )
}

function SessionTitleEditor({
  title,
  id,
  breadcrumb,
  onRename,
}: {
  readonly title: string
  readonly id: string
  readonly breadcrumb?: boolean
  readonly onRename: (sessionId: string, title: string) => Promise<void>
}): ReactElement {
  const { t } = useI18n()
  const [draft, setDraft] = useState<string>()
  const [saving, setSaving] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const returnFocus = useRef(false)
  useLayoutEffect(() => {
    if (draft !== undefined) {
      input.current?.focus()
      input.current?.select()
    } else if (returnFocus.current) {
      returnFocus.current = false
      trigger.current?.focus()
    }
  }, [draft])
  const className = breadcrumb ? 'dsh-session-lineage__current' : 'dsh-app-toolbar__title'
  if (draft === undefined)
    return (
      <button
        type="button"
        ref={trigger}
        className={`${className} dsh-session-title-trigger`}
        aria-current={breadcrumb ? 'page' : undefined}
        aria-label={t('sessions.rename', { title })}
        title={t('sessions.rename', { title })}
        aria-disabled={saving}
        onClick={() => {
          if (!saving) setDraft(title)
        }}
      >
        {title}
      </button>
    )
  return (
    <input
      ref={input}
      className={`${className} dsh-session-title-input`}
      aria-label={t('sessions.renameTitle')}
      defaultValue={draft}
      maxLength={512}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return
        event.preventDefault()
        event.stopPropagation()
        returnFocus.current = true
        if (event.key === 'Escape') event.currentTarget.value = draft
        event.currentTarget.blur()
      }}
      onBlur={(event) => {
        const next = event.currentTarget.value.trim()
        setDraft(undefined)
        if (!next || next === draft.trim() || next === title.trim()) return
        setSaving(true)
        void onRename(id, next).finally(() => setSaving(false))
      }}
    />
  )
}

function deriveLineage(props: SessionLineageProps, t: Translate): readonly LineageEntry[] {
  const summaries = new Map(props.sessions.map((session) => [session.id, session]))
  const catalogAncestors = new Map(props.ancestors?.map(({ entry }) => [entry.id, entry]))
  const activeSubagent = props.activeSubagent
  const result: LineageEntry[] = [
    activeSubagent === undefined
      ? {
          id: props.active.id,
          title: displaySessionTitle(props.active.title, t),
          subagent: props.active.origin === 'subagent',
        }
      : {
          id: activeSubagent.id,
          title: displaySessionTitle(activeSubagent.label ?? '', t),
          subagent: true,
        },
  ]
  const seen = new Set(result.map((entry) => entry.id))
  let parentId = activeSubagent?.parentSessionId ?? props.active.parentSessionId
  while (parentId !== undefined && !seen.has(parentId)) {
    const parent = summaries.get(parentId)
    const catalogParent = catalogAncestors.get(parentId)
    if (parent === undefined && catalogParent === undefined) break
    result.unshift({
      id: parentId,
      title: displaySessionTitle(catalogParent?.label ?? parent?.title ?? '', t),
      subagent: catalogParent !== undefined || parent?.origin === 'subagent',
    })
    seen.add(parentId)
    parentId = catalogParent?.parentSessionId ?? parent?.parentSessionId
  }
  return result
}
