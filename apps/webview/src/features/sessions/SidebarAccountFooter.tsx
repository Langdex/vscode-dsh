import { memo, useCallback, useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import type { AccountPage } from '@dsh-vscode/domain'
import type {
  AccountLifecycleSnapshotDto,
  AccountProfileDetailsSnapshotDto,
  AccountSignOutImpactDto,
} from '@dsh-vscode/webview-protocol'
import { ConfirmDialog } from '../../components/common/ConfirmDialog.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { formatWallet, isPositiveWallet } from '../account/wallet-display.js'

const CANCELLABLE_SIGN_IN_PHASES = new Set(['initializing', 'waiting-browser', 'exchanging', 'committing'])

const SIGN_IN_PHASE_KEYS = {
  initializing: 'account.phase.initializing',
  'waiting-browser': 'account.phase.waitingBrowser',
  exchanging: 'account.phase.exchanging',
  committing: 'account.phase.committing',
  succeeded: 'account.phase.succeeded',
  cancelled: 'account.phase.cancelled',
  expired: 'account.phase.expired',
  failed: 'account.phase.failed',
} as const

export interface SidebarAccountFooterProps {
  readonly lifecycle: AccountLifecycleSnapshotDto | null
  readonly lifecycleLoading: boolean
  readonly lifecycleBusy: boolean
  readonly signOutImpact: AccountSignOutImpactDto | null | undefined
  readonly sessionExpired: boolean
  readonly details: AccountProfileDetailsSnapshotDto | null
  readonly detailsLoading: boolean
  readonly onRefresh: () => void
  readonly onOpenSettings: () => void
  readonly onOpenPage: (page: AccountPage) => void
  readonly desktop?: boolean
  readonly onCheckSignOutImpact: () => Promise<void>
  readonly onStartSignIn: (openAttemptId?: string) => void
  readonly onCancelSignIn: (attemptId: string) => void
  readonly onSignOut: () => void
}

function initialForName(name: string | null | undefined): string | undefined {
  const trimmed = name?.trim()
  if (trimmed === undefined || trimmed === '') return undefined
  const first = Array.from(trimmed)[0]
  return first === undefined ? undefined : first.toLocaleUpperCase()
}

export const SidebarAccountFooter = memo(function SidebarAccountFooter(
  props: SidebarAccountFooterProps,
): ReactElement {
  const { t, locale } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const [checkingImpact, setCheckingImpact] = useState(false)
  const [confirmingSignOut, setConfirmingSignOut] = useState(false)
  const [failedAvatarUri, setFailedAvatarUri] = useState<string | undefined>()
  const menuId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const signedIn = props.lifecycle?.status === 'credential-stored'
  const attempt = props.lifecycle?.attempt ?? null
  const activeAttempt = attempt !== null && CANCELLABLE_SIGN_IN_PHASES.has(attempt.phase)
  const failedAttempt = attempt !== null && (attempt.phase === 'failed' || attempt.phase === 'expired')
  const profile = props.details?.profile.status === 'ready' ? props.details.profile.value : undefined
  const avatarDataUri =
    profile?.avatarDataUri !== undefined && profile.avatarDataUri !== failedAvatarUri
      ? profile.avatarDataUri
      : undefined
  const displayName = profile?.name?.trim() || profile?.contact?.trim() || t('account.profile.unnamed')
  const avatarInitial = useMemo(
    () => initialForName(profile?.name ?? profile?.contact),
    [profile?.contact, profile?.name],
  )

  const balanceView = props.details?.balance
  const primaryWallets = useMemo(
    () => (balanceView?.status === 'ready' ? balanceView.value.wallets : []),
    [balanceView],
  )
  const bonusWallets = useMemo(
    () => (balanceView?.status === 'ready' ? balanceView.value.bonusWallets.filter(isPositiveWallet) : []),
    [balanceView],
  )
  const formattedPrimary = useMemo(
    () => primaryWallets.map((wallet) => formatWallet(wallet.balance, wallet.currency, locale)).join(' · '),
    [locale, primaryWallets],
  )
  const formattedBonus = useMemo(
    () => bonusWallets.map((wallet) => formatWallet(wallet.balance, wallet.currency, locale)).join(' · '),
    [bonusWallets, locale],
  )
  const balanceTitle = useMemo(() => {
    if (formattedPrimary === '') return undefined
    return formattedBonus === ''
      ? `${t('account.profile.balance')} ${formattedPrimary}`
      : `${t('account.profile.balance')} ${formattedPrimary} · ${t('account.profile.bonusBalance')} ${formattedBonus}`
  }, [formattedBonus, formattedPrimary, t])

  const closeMenu = useCallback((): void => {
    setMenuOpen(false)
  }, [])
  const closeMenuAndRefocus = useCallback((): void => {
    setMenuOpen(false)
    triggerRef.current?.focus()
  }, [])

  useDismissibleLayer({
    open: menuOpen,
    refs: [triggerRef, menuRef],
    onDismiss: closeMenu,
    onEscape: closeMenuAndRefocus,
  })

  useEffect(() => {
    if (!signedIn) {
      setMenuOpen(false)
      setConfirmingSignOut(false)
    }
  }, [signedIn])

  const signOutDetail = checkingImpact
    ? t('account.loading')
    : props.signOutImpact === 'running'
      ? t('account.signOutConfirmRunning')
      : props.signOutImpact !== 'none'
        ? t('account.signOutConfirmUnknown')
        : t('account.signOutConfirmNone')

  const signedOutLabel = props.lifecycleLoading
    ? t('account.loading')
    : activeAttempt
      ? t(SIGN_IN_PHASE_KEYS[attempt.phase])
      : t('account.signIn')

  return (
    <footer className="dsh-sidebar-account" aria-label={t('account.title')}>
      {signedIn && !activeAttempt ? (
        <>
          <div className="dsh-sidebar-account__bar">
            <button
              ref={triggerRef}
              className="dsh-sidebar-account__trigger"
              type="button"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-controls={menuId}
              aria-label={`${displayName} · ${t('account.sidebar.menu')}`}
              onClick={() => setMenuOpen((current) => !current)}
            >
              <span className="dsh-sidebar-account__avatar" aria-hidden="true">
                {avatarDataUri !== undefined ? (
                  <img
                    className="dsh-sidebar-account__avatar-img"
                    src={avatarDataUri}
                    alt=""
                    onError={() => setFailedAvatarUri(avatarDataUri)}
                  />
                ) : avatarInitial !== undefined ? (
                  <span className="dsh-sidebar-account__avatar-initial">{avatarInitial}</span>
                ) : (
                  <Icon name="person" />
                )}
              </span>
              <span className="dsh-sidebar-account__name" title={displayName}>
                {displayName}
              </span>
              {props.sessionExpired ? (
                <span className="dsh-sidebar-account__expired-badge" title={t('account.sessionExpired')}>
                  <Icon name="alert" />
                </span>
              ) : formattedPrimary !== '' ? (
                <span className="dsh-sidebar-account__balance" title={balanceTitle}>
                  {formattedPrimary}
                </span>
              ) : null}
              <span className="dsh-sidebar-account__caret" aria-hidden="true">
                <Icon name="more" />
              </span>
            </button>

            {menuOpen ? (
              <div
                ref={menuRef}
                id={menuId}
                className="dsh-sidebar-account__menu"
                role="menu"
                aria-label={t('account.sidebar.menu')}
              >
                <button
                  className="dsh-sidebar-account__menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    props.onOpenSettings()
                  }}
                >
                  <Icon name="settings" />
                  <span>{t('account.sidebar.settings')}</span>
                </button>
                <button
                  className="dsh-sidebar-account__menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    props.onOpenPage('usage')
                  }}
                >
                  <Icon name="external-link" />
                  <span>{t('account.profile.usage')}</span>
                </button>
                <button
                  className="dsh-sidebar-account__menu-item"
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    closeMenu()
                    props.onOpenPage('top-up')
                  }}
                >
                  <Icon name="external-link" />
                  <span>{t('account.profile.topUp')}</span>
                </button>
                <button
                  className="dsh-sidebar-account__menu-item"
                  type="button"
                  role="menuitem"
                  disabled={props.detailsLoading}
                  onClick={() => {
                    closeMenu()
                    props.onRefresh()
                  }}
                >
                  <Icon name="refresh" />
                  <span>{t('account.profile.refresh')}</span>
                </button>
                {props.sessionExpired ? (
                  <button
                    className="dsh-sidebar-account__menu-item"
                    type="button"
                    role="menuitem"
                    disabled={props.lifecycleBusy || activeAttempt}
                    onClick={() => {
                      closeMenu()
                      props.onStartSignIn()
                    }}
                  >
                    <Icon name="person" />
                    <span>{t('account.signIn')}</span>
                  </button>
                ) : null}
                <button
                  className="dsh-sidebar-account__menu-item dsh-sidebar-account__menu-item--danger"
                  type="button"
                  role="menuitem"
                  disabled={props.lifecycleBusy}
                  onClick={() => {
                    closeMenu()
                    setCheckingImpact(true)
                    setConfirmingSignOut(true)
                    void props.onCheckSignOutImpact().finally(() => setCheckingImpact(false))
                  }}
                >
                  <Icon name="close" />
                  <span>{t('account.signOut')}</span>
                </button>
              </div>
            ) : null}
          </div>

          <ConfirmDialog
            open={confirmingSignOut && signedIn}
            title={t('account.signOutConfirmTitle')}
            message={signOutDetail}
            cancelLabel={t('common.cancel')}
            confirmLabel={t('account.signOut')}
            tone="danger"
            busy={props.lifecycleBusy || checkingImpact}
            onCancel={() => setConfirmingSignOut(false)}
            onConfirm={() => {
              setConfirmingSignOut(false)
              props.onSignOut()
            }}
          />
        </>
      ) : (
        <div className="dsh-sidebar-account__bar">
          <button
            className="dsh-sidebar-account__trigger"
            type="button"
            disabled={props.lifecycleLoading || props.lifecycleBusy || activeAttempt}
            title={failedAttempt ? t(SIGN_IN_PHASE_KEYS[attempt.phase]) : signedOutLabel}
            onClick={() => props.onStartSignIn()}
          >
            <span className="dsh-sidebar-account__avatar" aria-hidden="true">
              <Icon name="person" />
            </span>
            <span className="dsh-sidebar-account__name">{signedOutLabel}</span>
            {failedAttempt ? (
              <span className="dsh-sidebar-account__expired-badge" aria-hidden="true">
                <Icon name="alert" />
              </span>
            ) : null}
          </button>
          {props.desktop && attempt?.phase === 'waiting-browser' ? (
            <button
              type="button"
              className="dsh-icon-button dsh-sidebar-account__settings-btn"
              disabled={props.lifecycleBusy}
              title={t('account.openBrowser')}
              aria-label={t('account.openBrowser')}
              onClick={() => props.onStartSignIn(attempt.id)}
            >
              <Icon name="external-link" />
            </button>
          ) : null}
          {activeAttempt ? (
            <button
              className="dsh-icon-button dsh-sidebar-account__settings-btn"
              type="button"
              aria-label={t('account.cancelSignIn')}
              title={t('account.cancelSignIn')}
              disabled={props.lifecycleBusy}
              onClick={() => props.onCancelSignIn(attempt.id)}
            >
              <Icon name="close" />
            </button>
          ) : null}
          <button
            className="dsh-icon-button dsh-sidebar-account__settings-btn"
            type="button"
            aria-label={t('account.sidebar.settings')}
            title={t('account.sidebar.settings')}
            onClick={props.onOpenSettings}
          >
            <Icon name="settings" />
          </button>
        </div>
      )}
    </footer>
  )
})
