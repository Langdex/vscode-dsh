import type { RowActions } from './useSessionOrganizer.js'
import { useLayoutEffect, useRef, useState, type ReactElement, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { writeClipboard } from '../chat/clipboard.js'

export interface MenuPoint {
  readonly x: number
  readonly y: number
}

interface MenuProps {
  readonly trigger: RefObject<HTMLButtonElement | null>
  readonly anchor: MenuPoint | 'button'
  readonly title: string
  readonly onClose: () => void
  readonly onRename: ((trigger: HTMLElement) => void) | undefined
  readonly archiveLabel: string
  readonly onArchive: ((trigger: HTMLElement) => void) | undefined
  readonly onDelete: ((trigger: HTMLElement) => void) | undefined
}

type SessionActionsMenuProps = MenuProps &
  (
    | {
        readonly sessionId: string
        readonly reading?: { unread: boolean; toggle: () => void }
        readonly actions: RowActions | undefined
        readonly archived: boolean
      }
    | {
        readonly onOpenInNewWindow?: (() => void) | undefined
        readonly onReveal: (() => void) | undefined
      }
  )

export function SessionActionsMenu(props: SessionActionsMenuProps): ReactElement {
  const { trigger, anchor, onClose, onRename, onDelete, onArchive } = props
  const workspace = 'onReveal' in props
  const actions = workspace ? undefined : props.actions
  const { t } = useI18n()
  const point = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const move = useRef<HTMLButtonElement>(null)
  const destinations = useRef<HTMLDivElement>(null)
  const [showTargets, setShowTargets] = useState(false)
  const [copied, setCopied] = useState<boolean>()
  const style = useViewportMenuPosition({
    open: true,
    anchorRef: anchor === 'button' ? trigger : point,
    menuRef: menu,
    placement: 'below',
    align: anchor === 'button' ? 'end' : 'start',
    gap: 4,
    refreshKey: anchor,
  })
  const closeAndFocus = (): void => {
    onClose()
    trigger.current?.focus({ preventScroll: true })
  }
  const back = (): void => {
    setShowTargets(false)
    move.current?.focus({ preventScroll: true })
  }
  useDismissibleLayer({
    open: true,
    refs: [trigger, menu, destinations],
    onDismiss: onClose,
    onEscape: showTargets ? back : closeAndFocus,
    onTab: closeAndFocus,
  })
  const [keyboardTargets, setKeyboardTargets] = useState(false)
  const openTargets = (keyboard: boolean): void => {
    setKeyboardTargets(keyboard)
    setShowTargets(true)
  }
  useLayoutEffect(() => {
    const element = destinations.current
    const button = move.current
    if (!showTargets || !element || !button) return
    const rect = button.getBoundingClientRect()
    const parent = menu.current!.getBoundingClientRect()
    const width = element.offsetWidth
    const left =
      parent.right + width <= window.innerWidth - 8 ? parent.right - 5 : Math.max(8, parent.left - width + 5)
    element.style.left = left + 'px'
    element.style.top =
      Math.max(8, Math.min(rect.top - 4, window.innerHeight - element.offsetHeight - 8)) + 'px'
    if (keyboardTargets) element.querySelector('button')?.focus({ preventScroll: true })
  }, [showTargets, keyboardTargets, style, actions?.targets.length])
  useLayoutEffect(() => {
    const list = trigger.current?.closest('.dsh-session-switcher__results')
    list?.addEventListener('scroll', onClose)
    return () => list?.removeEventListener('scroll', onClose)
  }, [trigger, onClose])
  useLayoutEffect(() => {
    if (
      style?.visibility !== 'hidden' &&
      !menu.current?.contains(document.activeElement) &&
      !destinations.current?.contains(document.activeElement)
    )
      menu.current?.querySelector('button')?.focus({ preventScroll: true })
  }, [style])
  const choose = (action: (button: HTMLElement) => void): void => {
    const button = trigger.current
    closeAndFocus()
    if (button) action(button)
  }
  const plugin = <small>{t('sessions.manager')}</small>
  const navigate = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const items = Array.from(event.currentTarget.querySelectorAll('button'))
    const index = items.findIndex((item) => item === document.activeElement)
    let next: number
    switch (event.key) {
      case 'ArrowDown':
        next = (index + 1) % items.length
        break
      case 'ArrowUp':
        next = (index + items.length - 1) % items.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = items.length - 1
        break
      case 'ArrowLeft':
        if (!showTargets) return
        event.preventDefault()
        back()
        return
      case 'ArrowRight':
        if (event.target !== move.current) return
        event.preventDefault()
        openTargets(true)
        return
      default:
        return
    }
    event.preventDefault()
    event.stopPropagation()
    if (event.currentTarget === menu.current) setShowTargets(false)
    items[next]?.focus()
  }
  return createPortal(
    <>
      {anchor !== 'button' && (
        <span aria-hidden="true" ref={point} style={{ position: 'fixed', left: anchor.x, top: anchor.y }} />
      )}
      <div
        ref={menu}
        style={style}
        className="dsh-session-actions-menu"
        role="menu"
        aria-label={t('sessions.more', { title: props.title })}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
        }}
        onMouseOver={(event) => {
          if (
            event.target instanceof Element &&
            !move.current?.contains(event.target) &&
            event.target.closest('button')
          )
            setShowTargets(false)
        }}
        onKeyDown={navigate}
      >
        {actions?.favorite !== undefined && (
          <button
            role="menuitem"
            tabIndex={-1}
            type="button"
            onClick={() =>
              choose(() => actions.run(actions.favorite ? 'unfavoriteSession' : 'favoriteSession'))
            }
          >
            <Icon name="star" />
            {t(actions.favorite ? 'sessions.unfavorite' : 'sessions.favorite')}
            {plugin}
          </button>
        )}
        {actions?.pinned !== undefined && (
          <button
            role="menuitem"
            tabIndex={-1}
            type="button"
            onClick={() => choose(() => actions.run(actions.pinned ? 'unpinSession' : 'pinSession'))}
          >
            <Icon name={actions.pinned ? 'pin-off' : 'pin'} />
            {t(actions.pinned ? 'sessions.unpinSession' : 'sessions.pinSession')}
          </button>
        )}
        {(actions?.favorite !== undefined || actions?.pinned !== undefined) && <div role="separator" />}
        {onRename && (
          <button
            role="menuitem"
            type="button"
            tabIndex={-1}
            aria-label={
              workspace
                ? t('sessions.renameWorkspace', { name: props.title })
                : t('sessions.rename', { title: props.title })
            }
            onClick={() => choose(onRename)}
          >
            <Icon name="edit" />
            {t(workspace ? 'sessions.workspaceRenameAction' : 'sessions.renameTitle')}
          </button>
        )}
        {!workspace && props.reading && (
          <button type="button" tabIndex={-1} role="menuitem" onClick={() => choose(props.reading!.toggle)}>
            <Icon name={props.reading.unread ? 'check' : 'bell'} />
            {t(props.reading.unread ? 'sessions.markRead' : 'sessions.markUnread')}
          </button>
        )}
        {actions?.canFork && (
          <button
            role="menuitem"
            tabIndex={-1}
            type="button"
            onClick={() => choose(() => actions.run('fork'))}
          >
            <Icon name="fork" />
            {t('sessions.fork')}
          </button>
        )}
        {workspace ? (
          <>
            {props.onOpenInNewWindow && (
              <button
                role="menuitem"
                type="button"
                tabIndex={-1}
                onClick={() => choose(props.onOpenInNewWindow!)}
              >
                <Icon name="external-link" />
                {t('sessions.browser.openInNewWindow')}
              </button>
            )}
            {props.onReveal && (
              <button role="menuitem" type="button" tabIndex={-1} onClick={() => choose(props.onReveal!)}>
                <Icon name="folder-open" />
                {t('timeline.showInFolder')}
              </button>
            )}
          </>
        ) : (
          <button
            role="menuitem"
            type="button"
            tabIndex={-1}
            onClick={(event) => {
              const button = event.currentTarget
              void writeClipboard(props.sessionId).then(
                (success) => {
                  setCopied(success)
                  if (button.isConnected && document.activeElement === document.body)
                    button.focus({ preventScroll: true })
                },
                () => setCopied(false),
              )
            }}
          >
            <Icon name={copied ? 'check' : 'copy'} />
            <span aria-live="polite">
              {copied === undefined
                ? t('sessions.copyId')
                : t(copied ? 'message.copied' : 'message.copyFailed')}
            </span>
          </button>
        )}
        {actions && actions.targets.length > 0 && (
          <button
            ref={move}
            role="menuitem"
            tabIndex={-1}
            type="button"
            aria-haspopup="menu"
            aria-expanded={showTargets}
            onMouseEnter={() => openTargets(false)}
            onClick={() => openTargets(true)}
          >
            <Icon name="folder" />
            {t('sessions.moveTo')}
            {plugin}
            <Icon name="chevron-right" />
          </button>
        )}
        {onArchive && (
          <>
            <div role="separator" />
            <button role="menuitem" tabIndex={-1} type="button" onClick={() => choose(onArchive)}>
              <Icon name={!workspace && props.archived ? 'archive-restore' : 'archive'} />
              {props.archiveLabel}
            </button>
          </>
        )}
        {onDelete && (
          <>
            {(workspace || !onArchive) && <div role="separator" />}
            <button
              role="menuitem"
              type="button"
              tabIndex={-1}
              className="dsh-session-actions-menu__delete"
              aria-label={
                workspace
                  ? t('sessions.removeWorkspace', { name: props.title })
                  : t('sessions.delete', { title: props.title })
              }
              onClick={() => choose(onDelete)}
            >
              <Icon name="trash" />
              {t(workspace ? 'sessions.removeWorkspaceTitle' : 'sessions.deleteTitle')}
              {!workspace && plugin}
            </button>
          </>
        )}
      </div>
      {showTargets && actions && actions.targets.length > 0 && (
        <div
          ref={destinations}
          role="menu"
          className="dsh-session-actions-menu dsh-session-destinations"
          aria-label={t('sessions.moveTo')}
          onKeyDown={navigate}
        >
          {actions.targets.map((target) => (
            <button
              role="menuitem"
              tabIndex={-1}
              type="button"
              key={target.id}
              title={target.name}
              onClick={() => choose(() => actions.run('relocateSession', target.id))}
            >
              <Icon name="folder" />
              <span>{target.name}</span>
            </button>
          ))}
        </div>
      )}
    </>,
    document.body,
  )
}
