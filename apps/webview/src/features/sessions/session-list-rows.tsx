import type { PermissionRequest, SessionSummary, UserQuestion, WorkspaceSummary } from '@dsh-vscode/domain'
import type { ReactElement } from 'react'
import {
  SESSION_EDITOR_DRAG_MIME,
  SESSION_RESOURCE_DRAG_MIME,
  sessionEditorResource,
  sessionEditorDragPayload,
} from '@dsh-vscode/webview-protocol'

import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import {
  ORDER_DRAG_MIME,
  formatSessionActivity,
  readOrderDrag,
  sessionStatusIcon,
  sessionStatusTone,
  workspaceDisplayName,
  type SessionSorting,
} from './session-drawer-model.js'
import { displaySessionTitle } from './session-title.js'

export interface SessionRowProps {
  readonly session: SessionSummary
  readonly unreadCompleted: boolean
  readonly active: boolean
  readonly archived: boolean
  readonly canRestore: boolean
  readonly workspaceName?: string
  readonly reorderWorkspaceId?: string
  readonly permissions?: readonly PermissionRequest[]
  readonly questions?: readonly UserQuestion[]
  /** The row's own archive/mutation is in flight. */
  readonly removing: boolean
  /** Every row action is locked while any mutation is in flight. */
  readonly disabled: boolean
  readonly sorting: SessionSorting
  readonly onOpen: (session: SessionSummary) => void
  /** Absent when the surface cannot host an editor tab (no such action shown). */
  readonly onOpenInEditor?: (session: SessionSummary) => void
  readonly onArchive: (session: SessionSummary) => void
  readonly onRestore: (session: SessionSummary) => void
  readonly onDelete?: (session: SessionSummary, trigger: HTMLElement) => void
  readonly onRename: (session: SessionSummary, trigger: HTMLElement) => void
  readonly onMove: (workspaceId: string, sessionId: string, beforeSessionId: string) => void
}

export function SessionRow({
  session,
  unreadCompleted,
  active,
  archived,
  canRestore,
  workspaceName,
  reorderWorkspaceId,
  permissions,
  questions,
  removing,
  disabled,
  sorting,
  onOpen,
  onOpenInEditor,
  onArchive,
  onRestore,
  onDelete,
  onRename,
  onMove,
}: SessionRowProps): ReactElement {
  const { locale, t } = useI18n()
  const title = displaySessionTitle(session.title, t)
  const activity = formatSessionActivity(session.updatedAt, locale)
  const activityLabel = activity === undefined ? undefined : t('sessions.lastActivity', { time: activity })
  const waiting = permissions?.some((request) => request.sessionId === session.id)
    ? 'approval'
    : questions?.some(
          (question) => question.sessionId === session.id && question.intent?.kind === 'plan-review',
        )
      ? 'plan-review'
      : questions?.some((question) => question.sessionId === session.id)
        ? 'answer'
        : undefined
  const showUnreadCompletion =
    unreadCompleted && (session.status === 'idle' || session.status === 'completed')
  const status = archived
    ? 'archived'
    : (waiting ?? (showUnreadCompletion ? 'completed-unread' : session.status))
  const statusLabel = archived
    ? t('sessions.archived')
    : t(
        waiting === undefined
          ? `sessions.status.${status === 'completed-unread' ? 'completed' : session.status}`
          : `sessions.waiting.${waiting}`,
      )
  const tone =
    waiting !== undefined
      ? 'amber'
      : status === 'completed-unread'
        ? 'blue'
        : sessionStatusTone(session.status)
  const icon = archived ? 'archive' : waiting === undefined ? sessionStatusIcon(session.status) : 'alert'
  const canReorder = !archived && sorting === 'manual' && reorderWorkspaceId !== undefined
  const canOpenInEditor = !archived && onOpenInEditor !== undefined
  const dragHint = canOpenInEditor
    ? canReorder
      ? `${t('sessions.dragSession')} · ${t('sessions.dragToEditor')}`
      : t('sessions.dragToEditor')
    : canReorder
      ? t('sessions.dragSession')
      : undefined
  return (
    <li
      aria-busy={removing}
      data-archived={archived}
      draggable={!disabled && (canReorder || canOpenInEditor)}
      title={dragHint}
      onDragStart={(event) => {
        if ((!canReorder && !canOpenInEditor) || disabled) {
          event.preventDefault()
          return
        }
        event.dataTransfer.effectAllowed = canReorder ? (canOpenInEditor ? 'copyMove' : 'move') : 'copy'
        // The Workbench owns drop acceptance and the target editor group. Never
        // infer an editor-open request from dragend or pointer coordinates.
        if (canOpenInEditor) {
          event.dataTransfer.setData(SESSION_EDITOR_DRAG_MIME, sessionEditorDragPayload(session.id))
          event.dataTransfer.setData(
            SESSION_RESOURCE_DRAG_MIME,
            JSON.stringify([sessionEditorResource(session.id)]),
          )
        }
        if (canReorder)
          event.dataTransfer.setData(
            ORDER_DRAG_MIME,
            JSON.stringify({
              kind: 'session',
              workspaceId: reorderWorkspaceId ?? '',
              itemId: session.id,
            }),
          )
      }}
      onDragOver={(event) => {
        if (!canReorder) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
      }}
      onDrop={(event) => {
        if (!canReorder) return
        const drag = readOrderDrag(event.dataTransfer)
        if (drag?.kind !== 'session' || drag.workspaceId !== reorderWorkspaceId || drag.itemId === session.id)
          return
        event.preventDefault()
        onMove(reorderWorkspaceId, drag.itemId, session.id)
      }}
    >
      <button
        className={`dsh-session-item__button${active ? ' dsh-session-item__button--active' : ''}`}
        data-session-status={status}
        type="button"
        aria-current={active ? 'page' : undefined}
        aria-description={activityLabel}
        disabled={disabled || archived}
        title={archived ? t('sessions.restoreBeforeOpen') : undefined}
        onClick={() => onOpen(session)}
      >
        {status === 'idle' ? (
          <span className="dsh-session-item__icon" aria-hidden="true" />
        ) : (
          <span
            className={`dsh-session-item__icon dsh-session-item__icon--${waiting !== undefined && !archived ? 'awaiting-input' : status}`}
            role="img"
            aria-label={statusLabel}
            title={statusLabel}
          >
            {status === 'completed-unread' ? (
              <span className="dsh-session-item__status-dot" aria-hidden="true" />
            ) : icon === undefined ? null : (
              <Icon name={icon} />
            )}
          </span>
        )}
        <span className="dsh-session-item__copy">
          <span className="dsh-session-item__heading">
            {archived ? (
              <small className="dsh-session-item__archive-badge">{t('sessions.archived')}</small>
            ) : null}
            <strong title="">{title}</strong>
            {activity === undefined ? null : (
              <time
                className="dsh-session-activity"
                dateTime={session.updatedAt}
                title={activityLabel}
                aria-hidden="true"
              >
                {activity}
              </time>
            )}
          </span>
          {session.formatStatus === 'migration-required' ? (
            <span>{t('sessions.migrationRequired')}</span>
          ) : null}
          {workspaceName === undefined ? null : (
            <span className="dsh-session-item__workspace" title="">
              {workspaceName}
            </span>
          )}
        </span>
        {archived ? null : (
          <span
            className={`dsh-status-pill dsh-session-item__status dsh-session-item__status--${tone}`}
            title={statusLabel}
          >
            {status === 'completed-unread' ? null : (
              <span className="dsh-session-item__status-dot" aria-hidden="true" />
            )}
            <span className="dsh-session-item__status-label">{statusLabel}</span>
          </span>
        )}
      </button>
      <div className="dsh-session-item__actions">
        {archived || onOpenInEditor === undefined ? null : (
          <button
            className="dsh-icon-button dsh-session-item__open-in-editor"
            type="button"
            aria-label={t('sessions.openInEditor', { title })}
            title={t('sessions.openInEditorTitle')}
            disabled={disabled}
            onClick={() => onOpenInEditor(session)}
          >
            <Icon name="open-in-editor" />
          </button>
        )}
        {archived ? null : (
          <button
            className="dsh-icon-button dsh-session-item__rename"
            type="button"
            aria-label={t('sessions.rename', { title })}
            title={t('sessions.renameTitle')}
            disabled={disabled}
            onClick={(event) => onRename(session, event.currentTarget)}
          >
            <Icon name="edit" />
          </button>
        )}
        {session.blank && !archived ? null : (
          <button
            className="dsh-icon-button dsh-session-item__remove"
            type="button"
            aria-label={t(archived ? 'sessions.restore' : 'sessions.archive', { title })}
            title={t(
              archived
                ? canRestore
                  ? 'sessions.restoreTitle'
                  : 'sessions.restoreUnavailable'
                : 'sessions.archiveTitle',
            )}
            disabled={disabled || (archived && !canRestore)}
            onClick={() => (archived ? onRestore(session) : onArchive(session))}
          >
            <Icon name={archived ? 'archive-restore' : 'archive'} />
          </button>
        )}
        {onDelete !== undefined ? (
          <button
            className="dsh-icon-button dsh-session-item__remove"
            type="button"
            aria-label={t('sessions.delete', { title })}
            title={t('sessions.deleteTitle')}
            disabled={disabled}
            onClick={(event) => onDelete(session, event.currentTarget)}
          >
            <Icon name="trash" />
          </button>
        ) : null}
      </div>
    </li>
  )
}

export interface WorkspaceDisclosure {
  readonly id: string
  readonly expanded: boolean
  readonly describedBy: string | undefined
  readonly onToggle: () => void
}

export interface WorkspaceCardProps {
  readonly workspace: WorkspaceSummary
  readonly selected: boolean
  readonly disclosure: WorkspaceDisclosure | undefined
  readonly sorting: SessionSorting
  readonly sessionCount: number
  readonly busy: boolean
  readonly onSelect: (workspace: WorkspaceSummary) => void
  readonly onRename: (workspace: WorkspaceSummary, trigger: HTMLElement) => void
  readonly onRemove: (workspace: WorkspaceSummary, trigger: HTMLElement) => void
  readonly onMove: (workspaceId: string, beforeWorkspaceId: string) => void
}

export function WorkspaceCard({
  workspace,
  selected,
  disclosure,
  sorting,
  sessionCount,
  busy,
  onSelect,
  onRename,
  onMove,
}: WorkspaceCardProps): ReactElement {
  const { t } = useI18n()
  const displayName = workspaceDisplayName(workspace.name, t)
  return (
    <div
      className={`dsh-session-switcher__workspace${selected ? ' dsh-session-switcher__workspace--active' : ''}`}
      draggable={sorting === 'manual'}
      title={sorting === 'manual' ? t('sessions.dragWorkspace') : undefined}
      onDragStart={(event) => {
        if (sorting !== 'manual') return
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(
          ORDER_DRAG_MIME,
          JSON.stringify({ kind: 'workspace', itemId: workspace.id }),
        )
      }}
      onDragOver={(event) => {
        if (sorting !== 'manual') return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
      }}
      onDrop={(event) => {
        if (sorting !== 'manual') return
        const drag = readOrderDrag(event.dataTransfer)
        if (drag?.kind !== 'workspace' || drag.itemId === workspace.id) return
        event.preventDefault()
        onMove(drag.itemId, workspace.id)
      }}
    >
      <button
        className="dsh-session-switcher__workspace-button"
        type="button"
        aria-label={
          disclosure === undefined ? undefined : t('sessions.browser.toggle', { name: displayName })
        }
        aria-pressed={disclosure === undefined ? selected : undefined}
        aria-expanded={disclosure?.expanded}
        aria-controls={disclosure?.id}
        aria-describedby={disclosure?.describedBy}
        onClick={() => {
          onSelect(workspace)
          disclosure?.onToggle()
        }}
      >
        {disclosure === undefined ? null : (
          <Icon name="chevron-right" className="dsh-workspace-browser__chevron" />
        )}
        <span className="dsh-session-switcher__workspace-icon" aria-hidden="true">
          <Icon name={disclosure?.expanded ? 'folder-open' : 'folder'} />
        </span>
        <span className="dsh-session-switcher__workspace-name" title="">
          {displayName}
        </span>
        <small className="dsh-session-switcher__workspace-count">{sessionCount}</small>
      </button>
      <div className="dsh-session-switcher__workspace-actions">
        <button
          className="dsh-icon-button"
          type="button"
          aria-label={t('sessions.renameWorkspace', { name: displayName })}
          title={t('sessions.renameWorkspaceTitle')}
          disabled={busy}
          onClick={(event) => onRename(workspace, event.currentTarget)}
        >
          <Icon name="edit" />
        </button>
      </div>
    </div>
  )
}
