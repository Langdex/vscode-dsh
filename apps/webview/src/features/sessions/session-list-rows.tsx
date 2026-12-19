import type { RowActions } from './useSessionOrganizer.js'
import type { PermissionRequest, SessionSummary, UserQuestion, WorkspaceSummary } from '@dsh-vscode/domain'
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { SessionActionsMenu, type MenuPoint } from './SessionActionsMenu.js'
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
  formatCompactSessionActivity,
  formatSessionActivity,
  readOrderDrag,
  sessionStatusIcon,
  sessionStatusTone,
  workspaceDisplayName,
  type OrderDrag,
  type SessionSorting,
} from './session-drawer-model.js'
import type { ReorderDropEdge } from './reorder-drag.js'
import { displaySessionTitle } from './session-title.js'

export interface ReorderRowFeedback {
  readonly dragging: boolean
  readonly shiftY: number
  readonly dropEdge?: ReorderDropEdge | undefined
  readonly onDragStart: (element: HTMLElement) => void
  readonly onDragOver: (element: HTMLElement, clientY: number) => void
  readonly onDrop: (element: HTMLElement, clientY: number, drag: OrderDrag) => boolean
  readonly onDragEnd: () => void
}

export interface SessionRowProps {
  readonly actions?: RowActions
  readonly session: SessionSummary
  readonly onMarkReading?: (unread: boolean) => void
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
  readonly compactActivity?: boolean
  readonly onOpen: (session: SessionSummary) => void
  /** Absent when the surface cannot host an editor tab (no such action shown). */
  readonly onOpenInEditor?: (session: SessionSummary) => void
  readonly onArchive: (session: SessionSummary) => void
  readonly onRestore: (session: SessionSummary) => void
  readonly onDelete?: (session: SessionSummary, trigger: HTMLElement) => void
  readonly onRename: (session: SessionSummary, trigger: HTMLElement) => void
  readonly onMove: (workspaceId: string, sessionId: string, beforeSessionId?: string) => void
  readonly reorderFeedback?: ReorderRowFeedback | undefined
}

export function SessionRow({
  actions,
  session,
  onMarkReading,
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
  compactActivity,
  onOpen,
  onOpenInEditor,
  onArchive,
  onRestore,
  onDelete,
  onRename,
  onMove,
  reorderFeedback,
}: SessionRowProps): ReactElement {
  const { locale, t } = useI18n()
  const moreRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<MenuPoint | 'button' | null>(null)
  const menuOpen = menu !== null && !disabled
  const title = displaySessionTitle(session.title, t)
  const activity = formatSessionActivity(session.updatedAt, locale)
  const visibleActivity = compactActivity ? formatCompactSessionActivity(session.updatedAt, locale) : activity
  const activityLabel = activity === undefined ? undefined : t('sessions.lastActivity', { time: activity })
  const waiting =
    permissions?.some((request) => request.sessionId === session.id) ||
    questions?.some((question) => question.sessionId === session.id && question.intent?.kind === 'approval')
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
      data-reorderable={canReorder && !disabled ? 'true' : undefined}
      data-reorder-dragging={reorderFeedback?.dragging ? 'true' : undefined}
      data-drop-edge={reorderFeedback?.dropEdge}
      style={
        reorderFeedback !== undefined && reorderFeedback.shiftY !== 0
          ? { transform: `translateY(${reorderFeedback.shiftY}px)` }
          : undefined
      }
      draggable={!disabled && (canReorder || canOpenInEditor)}
      title={dragHint}
      onContextMenu={(event) => {
        if (disabled || event.defaultPrevented) return
        event.preventDefault()
        setMenu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : 'button')
      }}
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
        if (canReorder) {
          event.dataTransfer.setData(
            ORDER_DRAG_MIME,
            JSON.stringify({
              kind: 'session',
              workspaceId: reorderWorkspaceId ?? '',
              itemId: session.id,
            }),
          )
          reorderFeedback?.onDragStart(event.currentTarget)
        }
      }}
      onDragOver={(event) => {
        if (!canReorder) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        reorderFeedback?.onDragOver(event.currentTarget, event.clientY)
      }}
      onDrop={(event) => {
        if (!canReorder) return
        const drag = readOrderDrag(event.dataTransfer)
        if (drag?.kind !== 'session' || drag.workspaceId !== reorderWorkspaceId) return
        if (reorderFeedback !== undefined) {
          if (reorderFeedback.onDrop(event.currentTarget, event.clientY, drag)) event.preventDefault()
          return
        }
        if (drag.itemId === session.id) return
        event.preventDefault()
        onMove(reorderWorkspaceId, drag.itemId, session.id)
      }}
      onDragEnd={() => {
        reorderFeedback?.onDragEnd()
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
            {actions?.favorite && (
              <span className="dsh-session-mark" title={t('sessions.favorite')}>
                <Icon name="star" />
              </span>
            )}
            {actions?.pinned && (
              <span className="dsh-session-mark" title={t('sessions.pinSession')}>
                <Icon name="pin" />
              </span>
            )}
            <strong title="">{title}</strong>
            {visibleActivity === undefined ? null : (
              <time
                className="dsh-session-activity"
                dateTime={session.updatedAt}
                title={activityLabel}
                aria-hidden="true"
              >
                <Icon name="clock" />
                {visibleActivity}
              </time>
            )}
          </span>
          {session.formatStatus === 'migration-required' && !session.openedLegacySession ? (
            <small className="dsh-session-item__migration">
              <Icon name="arrow-up" />
              {t('sessions.migrationRequired')}
            </small>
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
        <button
          ref={moreRef}
          className="dsh-icon-button"
          type="button"
          aria-label={t('sessions.more', { title })}
          title={t('app.moreActions')}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          disabled={disabled}
          onClick={() => setMenu(menuOpen ? null : 'button')}
        >
          <Icon name="more" />
        </button>
      </div>
      {menuOpen && (
        <SessionActionsMenu
          trigger={moreRef}
          anchor={menu}
          sessionId={session.id}
          {...(!archived && onMarkReading
            ? { reading: { unread: unreadCompleted, toggle: () => onMarkReading(!unreadCompleted) } }
            : {})}
          title={title}
          onClose={() => setMenu(null)}
          onRename={archived ? undefined : (trigger) => onRename(session, trigger)}
          actions={actions}
          archiveLabel={archived ? t('sessions.restoreTitle') : t('sessions.archiveTitle')}
          onArchive={
            archived
              ? canRestore
                ? () => onRestore(session)
                : undefined
              : session.blank
                ? undefined
                : () => onArchive(session)
          }
          archived={archived}
          onDelete={onDelete && ((trigger) => onDelete(session, trigger))}
        />
      )}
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
  readonly actions: ReactElement
  readonly onSelect: (workspace: WorkspaceSummary) => void
  readonly onMove: (workspaceId: string, beforeWorkspaceId?: string) => void
  readonly reorderFeedback?: ReorderRowFeedback | undefined
}

export function WorkspaceCard({
  workspace,
  selected,
  disclosure,
  sorting,
  sessionCount,
  actions,
  onSelect,
  onMove,
  reorderFeedback,
}: WorkspaceCardProps): ReactElement {
  const { t } = useI18n()
  const displayName = workspaceDisplayName(workspace.name, t)
  return (
    <div
      className={`dsh-session-switcher__workspace${selected ? ' dsh-session-switcher__workspace--active' : ''}`}
      data-workspace-menu-row=""
      data-reorderable={sorting === 'manual' ? 'true' : undefined}
      data-reorder-dragging={reorderFeedback?.dragging ? 'true' : undefined}
      data-drop-edge={reorderFeedback?.dropEdge}
      style={
        reorderFeedback !== undefined && reorderFeedback.shiftY !== 0
          ? { transform: `translateY(${reorderFeedback.shiftY}px)` }
          : undefined
      }
      draggable={sorting === 'manual'}
      title={sorting === 'manual' ? t('sessions.dragWorkspace') : undefined}
      onDragStart={(event) => {
        if (sorting !== 'manual') return
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData(
          ORDER_DRAG_MIME,
          JSON.stringify({ kind: 'workspace', itemId: workspace.id }),
        )
        reorderFeedback?.onDragStart(event.currentTarget)
      }}
      onDragOver={(event) => {
        if (sorting !== 'manual') return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        reorderFeedback?.onDragOver(event.currentTarget, event.clientY)
      }}
      onDrop={(event) => {
        if (sorting !== 'manual') return
        const drag = readOrderDrag(event.dataTransfer)
        if (drag?.kind !== 'workspace') return
        if (reorderFeedback !== undefined) {
          if (reorderFeedback.onDrop(event.currentTarget, event.clientY, drag)) event.preventDefault()
          return
        }
        if (drag.itemId === workspace.id) return
        event.preventDefault()
        onMove(drag.itemId, workspace.id)
      }}
      onDragEnd={() => {
        reorderFeedback?.onDragEnd()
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
      <div className="dsh-session-switcher__workspace-actions">{actions}</div>
    </div>
  )
}

export type WorkspaceTarget = Pick<WorkspaceSummary, 'id' | 'name'>

export function WorkspaceMenuButton({
  workspace,
  busy,
  onRename,
  onOpenInNewWindow,
  onReveal,
  onArchiveAll,
  onRemove,
}: {
  readonly workspace: WorkspaceTarget
  readonly busy: boolean
  readonly onRename: (workspace: WorkspaceTarget, trigger: HTMLElement) => void
  readonly onOpenInNewWindow?: (() => void) | undefined
  readonly onReveal: (() => void) | undefined
  readonly onArchiveAll?: ((workspace: WorkspaceTarget, trigger: HTMLElement) => void) | undefined
  readonly onRemove: (workspace: WorkspaceTarget, trigger: HTMLElement) => void
}): ReactElement {
  const { t } = useI18n()
  const displayName = workspaceDisplayName(workspace.name, t)
  const moreRef = useRef<HTMLButtonElement>(null)
  const [menu, setMenu] = useState<MenuPoint | 'button' | null>(null)
  useEffect(() => {
    const row = moreRef.current?.closest<HTMLElement>('[data-workspace-menu-row]')
    if (!row || busy) return
    const open = (event: MouseEvent): void => {
      event.preventDefault()
      setMenu(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : 'button')
    }
    row.addEventListener('contextmenu', open)
    return () => row.removeEventListener('contextmenu', open)
  }, [busy])
  return (
    <>
      <button
        ref={moreRef}
        className="dsh-icon-button dsh-workspace-browser__action"
        type="button"
        aria-label={t('sessions.more', { title: displayName })}
        title={t('app.moreActions')}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        disabled={busy}
        onClick={() => setMenu(menu ? null : 'button')}
      >
        <Icon name="more" />
      </button>
      {menu && !busy && (
        <SessionActionsMenu
          trigger={moreRef}
          anchor={menu}
          title={displayName}
          onClose={() => setMenu(null)}
          onRename={(trigger) => onRename(workspace, trigger)}
          onOpenInNewWindow={onOpenInNewWindow}
          onReveal={onReveal}
          archiveLabel={t('sessions.archiveAllTitle')}
          onArchive={onArchiveAll && ((trigger) => onArchiveAll(workspace, trigger))}
          onDelete={(trigger) => onRemove(workspace, trigger)}
        />
      )}
    </>
  )
}
