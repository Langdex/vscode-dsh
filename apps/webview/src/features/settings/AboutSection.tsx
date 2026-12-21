import type { ExtensionSettingsSummary, RuntimeConnectionSource } from '@dsh-vscode/domain'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { Icon, type IconName } from '../../ui/Icon.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import type { Translate, Locale } from '../../i18n.js'

const REPOSITORY_URL = 'https://github.com/mcdottok/vscode-dsh'
export const RELEASES_URL = `${REPOSITORY_URL}/releases`
const STAR_DISMISSED_STORAGE_KEY = 'dsh.settings.aboutStarDismissed'

function readStarDismissed(): boolean {
  try {
    return window.localStorage.getItem(STAR_DISMISSED_STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

function persistStarDismissed(): void {
  try {
    window.localStorage.setItem(STAR_DISMISSED_STORAGE_KEY, 'true')
  } catch {
    // Ignore storage failures in restricted webview environments.
  }
}

export interface AboutSectionProps {
  readonly t: Translate
  readonly settings: ExtensionSettingsSummary | undefined
  readonly dshVersion: string | undefined
  readonly connected: boolean
  readonly connectionSource: RuntimeConnectionSource | undefined
  readonly locale: Locale
  readonly onOpenRecentUpdates: () => void
  readonly feedbackFocusRequest?: number | undefined
  readonly onConsumeFeedbackFocusRequest?: (() => void) | undefined
}

// Keep the original Chinese filenames for existing links.
function feedbackUrl(template: 'bug_report' | 'feature_request' | 'plugin_request', locale: Locale): URL {
  const url = new URL(`${REPOSITORY_URL}/issues/new`)
  url.searchParams.set('template', `${template}${locale === 'en' ? '_en' : ''}.yml`)
  return url
}

// This link leaves the webview. Never serialize settings, event logs or endpoint details.
function bugReportUrl({
  settings,
  dshVersion,
  connected,
  connectionSource,
  t,
  locale,
}: AboutSectionProps): string {
  const url = feedbackUrl('bug_report', locale)
  const lines: string[] = []
  const add = (label: string, value: string): void => {
    lines.push(`${label}${locale === 'zh' ? '：' : ': '}${value}`)
  }
  const addVersion = (key: string, value: string | undefined): void => {
    if (
      value &&
      value.length <= 64 &&
      /^v?\d+\.\d+\.\d+(?:-(?:alpha|beta|rc|insider|insiders|dev|stable)(?:\.\d+)*)?$/iu.test(value)
    )
      add(key, value)
  }
  addVersion(t('settings.about.report.extension'), settings?.extensionVersion)
  addVersion('VS Code', settings?.vscodeVersion)
  if (connected) addVersion(t('settings.about.report.dsh'), dshVersion)
  if (settings?.hostOS)
    add(
      t('settings.about.report.host'),
      `${settings.hostOS}${settings.hostArch ? ` (${settings.hostArch})` : ''}`,
    )
  const sources = { desktop: 'DSH Desktop', cli: 'DSH CLI', external: t('settings.about.report.external') }
  add(
    t('settings.about.report.source'),
    !connected
      ? t('runtime.status.idle')
      : connectionSource
        ? sources[connectionSource]
        : t('runtime.status.connected'),
  )
  if (settings) add(t('settings.about.report.mode'), settings.connection.mode)
  add(t('settings.about.report.language'), locale === 'zh' ? '简体中文' : 'English')
  url.searchParams.set('environment', lines.join('\n'))
  return url.href
}

export function AboutSection(props: AboutSectionProps): ReactElement {
  const { t, settings, onOpenRecentUpdates, feedbackFocusRequest, onConsumeFeedbackFocusRequest } = props
  const extensionVersion = settings?.extensionVersion
  const panelId = useId()
  const feedbackMenuId = useId()
  const [open, setOpen] = useState(() => (feedbackFocusRequest ?? 0) > 0)
  const [handledFeedbackFocusRequest, setHandledFeedbackFocusRequest] = useState(feedbackFocusRequest ?? 0)
  if ((feedbackFocusRequest ?? 0) > handledFeedbackFocusRequest) {
    setHandledFeedbackFocusRequest(feedbackFocusRequest ?? 0)
    setOpen(true)
  }
  const [starDismissed, setStarDismissed] = useState(readStarDismissed)
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const [feedbackActiveIndex, setFeedbackActiveIndex] = useState(0)
  const feedbackRootRef = useRef<HTMLDivElement>(null)
  const feedbackTriggerRef = useRef<HTMLButtonElement>(null)
  const feedbackMenuRef = useRef<HTMLDivElement>(null)
  const feedbackItemRefs = useRef<Array<HTMLAnchorElement | null>>([])
  const feedbackKeyboardOpenRef = useRef(false)
  const pendingFeedbackFocusRef = useRef((feedbackFocusRequest ?? 0) > 0)
  const formattedVersion = extensionVersion === undefined ? t('settings.unavailable') : `v${extensionVersion}`

  const feedbackItems: readonly {
    readonly id: 'bug' | 'feature' | 'plugin'
    readonly icon: IconName
    readonly label: string
    readonly href: string
    readonly title?: string
  }[] = [
    {
      id: 'bug',
      icon: 'bug',
      label: t('settings.about.bug'),
      href: bugReportUrl(props),
      title: t('settings.about.bugHint'),
    },
    {
      id: 'feature',
      icon: 'new-chat',
      label: t('settings.about.feature'),
      href: feedbackUrl('feature_request', props.locale).href,
    },
    {
      id: 'plugin',
      icon: 'plugin-pinwheel',
      label: t('settings.about.plugin'),
      href: feedbackUrl('plugin_request', props.locale).href,
    },
  ]

  const feedbackMenuPosition = useViewportMenuPosition({
    open: feedbackOpen,
    anchorRef: feedbackTriggerRef,
    menuRef: feedbackMenuRef,
    placement: 'below',
    align: 'start',
    gap: 6,
  })

  function closeFeedbackMenu(): void {
    feedbackKeyboardOpenRef.current = false
    setFeedbackOpen(false)
  }

  function openFeedbackMenu(initialIndex = 0, viaKeyboard = false): void {
    feedbackKeyboardOpenRef.current = viaKeyboard
    setFeedbackActiveIndex(initialIndex)
    setFeedbackOpen(true)
  }

  useDismissibleLayer({
    open: feedbackOpen,
    refs: [feedbackRootRef, feedbackMenuRef],
    onDismiss: closeFeedbackMenu,
    onEscape: () => {
      closeFeedbackMenu()
      feedbackTriggerRef.current?.focus()
    },
  })

  useEffect(() => {
    if ((feedbackFocusRequest ?? 0) <= 0) return
    pendingFeedbackFocusRef.current = true
    onConsumeFeedbackFocusRequest?.()
  }, [feedbackFocusRequest, onConsumeFeedbackFocusRequest])

  useEffect(() => {
    if (!open || !pendingFeedbackFocusRef.current) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !pendingFeedbackFocusRef.current) return
      const trigger = feedbackTriggerRef.current
      if (trigger === null) return
      pendingFeedbackFocusRef.current = false
      trigger.focus()
    })
    return () => {
      cancelled = true
    }
  }, [open, feedbackFocusRequest])

  useEffect(() => {
    if (!feedbackOpen || !feedbackKeyboardOpenRef.current || feedbackMenuPosition?.visibility !== 'visible')
      return
    feedbackKeyboardOpenRef.current = false
    feedbackItemRefs.current[feedbackActiveIndex]?.focus()
  }, [feedbackActiveIndex, feedbackMenuPosition?.visibility, feedbackOpen])

  function onFeedbackTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (feedbackOpen) {
        const next = event.key === 'ArrowDown' ? 0 : feedbackItems.length - 1
        setFeedbackActiveIndex(next)
        feedbackItemRefs.current[next]?.focus()
      } else {
        openFeedbackMenu(event.key === 'ArrowDown' ? 0 : feedbackItems.length - 1, true)
      }
    }
  }

  function onFeedbackMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeFeedbackMenu()
      feedbackTriggerRef.current?.focus()
      return
    }
    if (event.key === 'Tab') {
      closeFeedbackMenu()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const next = (feedbackActiveIndex + delta + feedbackItems.length) % feedbackItems.length
      setFeedbackActiveIndex(next)
      feedbackItemRefs.current[next]?.focus()
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const next = event.key === 'Home' ? 0 : feedbackItems.length - 1
      setFeedbackActiveIndex(next)
      feedbackItemRefs.current[next]?.focus()
    }
  }

  const dismissStar = (): void => {
    setStarDismissed(true)
    persistStarDismissed()
  }

  return (
    <section className="dsh-settings__about" aria-label={t('settings.about.title')}>
      <div className="dsh-settings__about-head">
        <button
          className="dsh-settings__about-toggle"
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => {
            setOpen((current) => {
              const next = !current
              if (!next) setFeedbackOpen(false)
              return next
            })
          }}
        >
          <Icon name="chevron-down" />
          <span>{t('settings.about.title')}</span>
        </button>
      </div>
      <SettingsDisclosure
        id={panelId}
        open={open}
        onOpened={() => {
          if (!pendingFeedbackFocusRef.current) return
          pendingFeedbackFocusRef.current = false
          feedbackTriggerRef.current?.focus()
        }}
      >
        <div className="dsh-settings__about-body">
          <div className="dsh-settings__about-identity">
            <strong className="dsh-settings__about-name">{t('settings.about.productName')}</strong>
            <span className="dsh-settings__about-version">
              {t('settings.about.versionLabel', { version: formattedVersion })}
            </span>
          </div>

          <div className="dsh-settings__about-actions">
            {starDismissed ? (
              <a
                className="dsh-button dsh-button--secondary dsh-button--compact"
                href={REPOSITORY_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="github" />
                {t('settings.about.github')}
              </a>
            ) : null}
            <a
              className="dsh-button dsh-button--secondary dsh-button--compact"
              href={RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Icon name="external-link" />
              {t('settings.about.changelog')}
            </a>
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              onClick={onOpenRecentUpdates}
            >
              <Icon name="sparkles" />
              {t('settings.about.recentUpdates')}
            </button>
            <div
              ref={feedbackRootRef}
              className={`dsh-settings__about-feedback-menu${feedbackOpen ? ' dsh-settings__about-feedback-menu--open' : ''}`}
            >
              <button
                ref={feedbackTriggerRef}
                className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__about-feedback-trigger"
                type="button"
                aria-haspopup="menu"
                aria-expanded={feedbackOpen}
                aria-controls={feedbackMenuId}
                onClick={() => (feedbackOpen ? closeFeedbackMenu() : openFeedbackMenu())}
                onKeyDown={onFeedbackTriggerKeyDown}
              >
                <Icon name="session" />
                <span>{t('settings.feedback')}</span>
                <Icon name="chevron-down" className="dsh-settings__about-feedback-chevron" />
              </button>
              {feedbackOpen ? (
                <div
                  ref={feedbackMenuRef}
                  id={feedbackMenuId}
                  className="dsh-select-menu__menu dsh-settings__about-feedback-list"
                  role="menu"
                  aria-label={t('settings.feedback')}
                  style={feedbackMenuPosition}
                  onKeyDown={onFeedbackMenuKeyDown}
                >
                  {feedbackItems.map((item, index) => (
                    <a
                      key={item.id}
                      ref={(element) => {
                        feedbackItemRefs.current[index] = element
                      }}
                      className="dsh-select-menu__option dsh-settings__about-feedback-item"
                      role="menuitem"
                      href={item.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={item.title}
                      tabIndex={index === feedbackActiveIndex ? 0 : -1}
                      onFocus={() => setFeedbackActiveIndex(index)}
                      onClick={closeFeedbackMenu}
                    >
                      <Icon name={item.icon} className="dsh-settings__about-feedback-item-icon" />
                      <span>{item.label}</span>
                    </a>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          {starDismissed ? null : (
            <div className="dsh-settings__about-star">
              <div className="dsh-settings__about-star-text">
                <Icon name="star" className="dsh-settings__about-star-icon" />
                <span>{t('settings.about.starPrompt')}</span>
              </div>
              <div className="dsh-settings__about-star-controls">
                <a
                  className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__about-star-link"
                  href={REPOSITORY_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Icon name="github" />
                  {t('settings.about.starAction')}
                </a>
                <button
                  className="dsh-icon-button dsh-settings__about-star-dismiss"
                  type="button"
                  aria-label={t('settings.about.dismissStar')}
                  title={t('settings.about.dismissStar')}
                  onClick={dismissStar}
                >
                  <Icon name="close" />
                </button>
              </div>
            </div>
          )}
        </div>
      </SettingsDisclosure>
    </section>
  )
}
