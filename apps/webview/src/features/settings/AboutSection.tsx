import { useId, useState, type ReactElement } from 'react'
import { Icon } from '../../ui/Icon.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import type { Translate } from '../../i18n.js'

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
  readonly extensionVersion: string | undefined
  readonly autoCheckUpdates: boolean
  readonly autoCheckUpdatesDisabled: boolean
  readonly autoCheckUpdatesError: boolean
  readonly onChangeAutoCheckUpdates: (enabled: boolean) => void
  readonly onOpenRecentUpdates: () => void
}

export function AboutSection({
  t,
  extensionVersion,
  autoCheckUpdates,
  autoCheckUpdatesDisabled,
  autoCheckUpdatesError,
  onChangeAutoCheckUpdates,
  onOpenRecentUpdates,
}: AboutSectionProps): ReactElement {
  const panelId = useId()
  const switchId = useId()
  const [open, setOpen] = useState(false)
  const [starDismissed, setStarDismissed] = useState(readStarDismissed)
  const formattedVersion = extensionVersion === undefined ? t('settings.unavailable') : `v${extensionVersion}`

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
          onClick={() => setOpen((current) => !current)}
        >
          <Icon name="chevron-down" />
          <span>{t('settings.about.title')}</span>
        </button>
      </div>
      <SettingsDisclosure id={panelId} open={open}>
        <div className="dsh-settings__about-body">
          <div className="dsh-settings__about-identity">
            <strong className="dsh-settings__about-name">{t('settings.about.productName')}</strong>
            <span className="dsh-settings__about-version">
              {t('settings.about.versionLabel', { version: formattedVersion })}
            </span>
          </div>

          <div className="dsh-settings__about-row">
            <div className="dsh-settings__about-row-copy">
              <label className="dsh-settings__about-row-title" htmlFor={switchId}>
                {t('settings.autoCheckUpdates')}
              </label>
              <span className="dsh-settings__about-row-hint">{t('settings.about.autoCheckHint')}</span>
            </div>
            <label className="dsh-settings__switch dsh-settings__about-switch">
              <input
                id={switchId}
                type="checkbox"
                role="switch"
                checked={autoCheckUpdates}
                disabled={autoCheckUpdatesDisabled}
                aria-label={t('settings.autoCheckUpdates')}
                onChange={(event) => onChangeAutoCheckUpdates(event.currentTarget.checked)}
              />
              <span aria-hidden="true" />
            </label>
          </div>
          {autoCheckUpdatesError ? (
            <p className="dsh-settings__error dsh-settings__about-error" role="alert">
              {t('settings.autoCheckUpdatesError')}
            </p>
          ) : null}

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
