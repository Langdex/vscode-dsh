import { memo, type ReactElement, type ReactNode, type RefObject } from 'react'
import type { WebviewBackendState } from '../../app/store.js'
import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { ToolbarNotices } from './ToolbarNotices.js'
import type { AppNotice } from './AppNotices.js'
import { RuntimeStatus } from '../runtime/RuntimeStatus.js'

export interface AppHeaderProps {
  readonly hideRuntimeStatus?: boolean
  readonly notices?: readonly AppNotice[]
  readonly title?: string | undefined
  readonly titleContent?: ReactNode
  readonly onRetryConnection: () => void
  readonly runtime: WebviewBackendState
  readonly connectedDshVersion?: string | undefined
  readonly compatibilityWarning?: string | undefined
  readonly sessionControl: ReactNode
  readonly sidebarOpen?: boolean | undefined
  readonly sidebarTriggerRef?: RefObject<HTMLButtonElement | null> | undefined
  readonly onToggleSidebar?: (() => void) | undefined
  readonly onNewSession: () => void
  readonly onOpenSettings: () => void
}

/** Frequent chat controls stay here; secondary actions live in Settings. */
export const AppHeader = memo(function AppHeader(props: AppHeaderProps): ReactElement {
  const { t } = useI18n()
  const focused = useConversationLayout()?.layout === 'focused'
  const showSidebarToggle =
    props.runtime.kind === 'connected' && props.onToggleSidebar !== undefined && focused
  const sidebarToggleLabel = props.sidebarOpen === true ? t('sessions.closeNavigation') : t('sessions.open')
  return (
    <header className="dsh-app-toolbar" role="toolbar" aria-label={t('app.toolbar')}>
      {showSidebarToggle ? (
        <button
          ref={props.sidebarTriggerRef}
          className={`dsh-icon-button dsh-app-toolbar__sidebar-trigger${
            props.sidebarOpen ? ' dsh-app-toolbar__sidebar-trigger--open' : ''
          }`}
          type="button"
          aria-label={sidebarToggleLabel}
          aria-expanded={props.sidebarOpen === true}
          title={sidebarToggleLabel}
          onClick={props.onToggleSidebar}
        >
          <Icon name="panel-left" />
        </button>
      ) : null}
      {props.titleContent ?? (
        <span className="dsh-app-toolbar__title" title={props.title || 'DSH'}>
          {props.title || 'DSH'}
        </span>
      )}
      <div className="dsh-app-toolbar__actions">
        {props.hideRuntimeStatus ? null : (
          <RuntimeStatus
            state={props.runtime}
            connectedDshVersion={props.connectedDshVersion}
            compatibilityWarning={props.compatibilityWarning}
            onRetry={props.onRetryConnection}
          />
        )}
        <ToolbarNotices notices={props.notices ?? []} />
        {props.runtime.kind === 'connected' ? (
          <>
            <div className="dsh-app-toolbar__history">{props.sessionControl}</div>
            <button
              className="dsh-icon-button"
              type="button"
              aria-label={t('sessions.new')}
              title={t('sessions.new')}
              onClick={props.onNewSession}
            >
              <Icon name="new-chat" />
            </button>
          </>
        ) : null}
        <span className="dsh-app-toolbar__divider" aria-hidden="true" />
        <button
          className="dsh-icon-button"
          type="button"
          aria-label={t('settings.title')}
          title={t('settings.title')}
          onClick={props.onOpenSettings}
        >
          <Icon name="settings" />
        </button>
      </div>
    </header>
  )
})
