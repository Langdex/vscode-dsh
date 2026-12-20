import { Fragment, useId, type ReactElement, type Ref } from 'react'
import { ModalWrapper } from '../../components/common/PopoverCard.js'
import { Icon } from '../../ui/Icon.js'
import { RELEASES_URL } from './AboutSection.js'
import { RECENT_UPDATES } from './recent-updates.js'
import type { Locale, Translate } from '../../i18n.js'

export interface RecentUpdatesDialogProps {
  readonly locale: Locale
  readonly t: Translate
  readonly currentVersion: string | undefined
  readonly dialogRef: Ref<HTMLDivElement>
  readonly closeRef: Ref<HTMLButtonElement>
  readonly onClose: () => void
}

export function RecentUpdatesDialog({
  locale,
  t,
  currentVersion,
  dialogRef,
  closeRef,
  onClose,
}: RecentUpdatesDialogProps): ReactElement {
  const titleId = useId()
  return (
    <ModalWrapper
      className="dsh-settings__model-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="dsh-modal-dialog dsh-settings__model-dialog dsh-settings__recent-updates-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className="dsh-settings__model-dialog-head">
          <h3 id={titleId}>{t('settings.about.recentUpdatesTitle')}</h3>
          <button
            ref={closeRef}
            className="dsh-icon-button"
            type="button"
            aria-label={t('settings.about.close')}
            title={t('settings.about.close')}
            onClick={onClose}
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="dsh-settings__model-dialog-body dsh-settings__recent-updates-body">
          {RECENT_UPDATES.map((entry) => {
            const isCurrent = currentVersion !== undefined && entry.version === currentVersion
            const versionLabel =
              entry.version === 'unreleased' ? t('settings.about.latestChanges') : `v${entry.version}`
            return (
              <section key={entry.version} className="dsh-settings__recent-update-entry">
                <div className="dsh-settings__recent-update-head">
                  <span className="dsh-settings__recent-update-version">{versionLabel}</span>
                  {isCurrent ? (
                    <span className="dsh-settings__recent-update-badge">
                      {t('settings.about.currentVersion')}
                    </span>
                  ) : null}
                </div>
                {entry.groups.map((group) => (
                  <Fragment key={group.title.en}>
                    <h4 className="dsh-settings__recent-update-title">{group.title[locale]}</h4>
                    <ul className="dsh-settings__recent-update-list">
                      {group.highlights[locale].map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </Fragment>
                ))}
              </section>
            )
          })}
        </div>
        <footer className="dsh-settings__model-dialog-actions dsh-settings__recent-updates-actions">
          <a
            className="dsh-settings__recent-updates-link"
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t('settings.about.allReleases')}
            <Icon name="external-link" />
          </a>
          <button
            className="dsh-button dsh-button--secondary dsh-button--compact"
            type="button"
            onClick={onClose}
          >
            {t('settings.about.close')}
          </button>
        </footer>
      </div>
    </ModalWrapper>
  )
}
