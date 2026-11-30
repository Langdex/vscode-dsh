import type { Dispatch, ReactElement, SetStateAction } from 'react'
import type { ExtensionSettingsSummary } from '@dsh-vscode/domain'
import { SettingCard, SettingRow } from '../../components/common/SettingCard.js'
import { Icon } from '../../ui/Icon.js'
import { THEME_PREFERENCE_OPTIONS } from '../../app/ui-preferences.js'
import { formatSettingValue } from './settings-values.js'
import { AccountLifecycle } from '../account/AccountLifecycle.js'
import { AccountProfile } from '../account/AccountProfile.js'
import { accountLifecycleLabels, accountProfileLabels } from './account-labels.js'
import {
  GeneralSettingRow,
  hasPreferencesContent,
  renderFontSizeControl,
  visibleGeneralRows,
  type DshSettingsState,
  type RiskPending,
} from './general-controls.js'
import type { SettingsDrawerProps } from './settings-drawer-props.js'
import type { Translate, Locale } from '../../i18n.js'

const LOCALE_OPTIONS: readonly Locale[] = ['en', 'zh']

function isRiskValue(value: string): boolean {
  return value === 'danger-full-access'
}

export interface GeneralSettingsTabProps {
  readonly props: SettingsDrawerProps
  readonly t: Translate
  readonly settingsState: { readonly value: ExtensionSettingsSummary | undefined } | undefined
  readonly savingAutoCheckUpdates: boolean
  readonly autoCheckUpdatesError: boolean
  readonly changeAutoCheckUpdates: (enabled: boolean) => void
  readonly refreshAccountDetails: () => void
  readonly acknowledgeAccountBonus: (orderId: string) => Promise<boolean>
  readonly openAccountUsage: () => void
  readonly openAccountTopUp: () => void
  readonly connectionChoice: 'auto' | 'custom' | 'unchanged'
  readonly setConnectionChoice: Dispatch<SetStateAction<'auto' | 'custom' | 'unchanged'>>
  readonly connectionEndpoint: string
  readonly setConnectionEndpoint: Dispatch<SetStateAction<string>>
  readonly connectionBusy: boolean
  readonly connectionError: string | undefined
  readonly setConnectionError: Dispatch<SetStateAction<string | undefined>>
  readonly connectionNotice: string | undefined
  readonly setConnectionNotice: Dispatch<SetStateAction<string | undefined>>
  readonly applyConnection: () => void
  readonly dshUpdateBusy: 'check' | 'install' | undefined
  readonly checkDshUpdates: () => void
  readonly installDshVersion: () => void
  readonly dshUpdateError: string | undefined
  readonly availableDshVersions: readonly string[]
  readonly effectiveSelectedDshVersion: string | undefined
  readonly selectedDshVersionAlreadyInstalled: boolean
  readonly setSelectedDshVersion: Dispatch<SetStateAction<string | undefined>>
  readonly dshState: DshSettingsState
  readonly dshSettingsSnapshotFresh: boolean
  readonly retryDshSettings: () => void
  readonly savingPath: string | undefined
  readonly requestRiskConfirmation: (change: RiskPending) => void
  readonly saveSetting: (path: string, value: unknown) => void
  readonly saveError: string | undefined
  readonly busyField: string | undefined
  readonly openSettingsDocument: () => void
  readonly documentError: string | undefined
  readonly openKeyboardShortcuts: () => void
  readonly keyboardShortcutsError: string | undefined
}

export function GeneralSettingsTab(input: GeneralSettingsTabProps): ReactElement {
  const {
    props,
    t,
    settingsState,
    savingAutoCheckUpdates,
    autoCheckUpdatesError,
    changeAutoCheckUpdates,

    refreshAccountDetails,
    acknowledgeAccountBonus,
    openAccountUsage,
    openAccountTopUp,

    dshState,
    dshSettingsSnapshotFresh,
    retryDshSettings,
    savingPath,
    requestRiskConfirmation,
    saveSetting,
    saveError,
    busyField,
    openSettingsDocument,
    documentError,
    openKeyboardShortcuts,
    keyboardShortcutsError,
  } = input
  return (
    <div
      className="dsh-settings__body"
      id="dsh-settings-panel-general"
      role="tabpanel"
      aria-labelledby="dsh-settings-tab-general"
      aria-label={t('settings.generalAria')}
    >
      {props.accountLifecycleAvailable === true ? (
        <>
          <AccountLifecycle
            snapshot={props.accountLifecycleLoading === true ? null : (props.accountLifecycle ?? null)}
            {...(props.accountLifecycleImpact === undefined ? {} : { impact: props.accountLifecycleImpact })}
            sessionExpired={props.accountSessionExpired === true}
            {...(props.accountLifecycleError === undefined ? {} : { hostError: props.accountLifecycleError })}
            requestFailed={props.accountLifecycleRequestFailed === true}
            busy={props.accountLifecycleBusy === true || props.accountLifecycleLoading === true}
            labels={accountLifecycleLabels(t)}
            onSignIn={() => void props.onStartAccountSignIn?.()}
            onCancelSignIn={(attemptId) => void props.onCancelAccountSignIn?.(attemptId)}
            onCheckSignOutImpact={() => void props.onCheckAccountSignOutImpact?.()}
            onSignOut={() => void props.onSignOutAccount?.()}
            onRetry={() => void props.onLoadAccountLifecycle?.()}
          />
          <AccountProfile
            snapshot={props.accountProfileDetails ?? null}
            signedIn={props.accountLifecycle?.status === 'credential-stored'}
            busy={props.accountProfileLoading === true}
            requestFailed={props.accountProfileRequestFailed === true}
            labels={accountProfileLabels(t)}
            locale={props.locale}
            onRefresh={refreshAccountDetails}
            onAcknowledgeBonus={acknowledgeAccountBonus}
            onOpenUsage={openAccountUsage}
            onOpenTopUp={openAccountTopUp}
          />
        </>
      ) : null}
      <SettingCard ariaLabel={t('settings.extensionVersion')}>
        <SettingRow
          title={t('settings.extensionVersion')}
          status={settingsState?.value?.extensionVersion ?? t('settings.unavailable')}
          description={t('settings.extensionUpdateHint')}
          control={
            <div className="dsh-settings__update-actions">
              <a
                className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__release-link"
                href="https://github.com/mcdottok/vscode-dsh/releases"
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="open-in-editor" />
                {t('settings.extensionCheckUpdates')}
              </a>
              <label className="dsh-settings__update-checkbox">
                <input
                  type="checkbox"
                  checked={settingsState?.value?.autoCheckUpdates ?? true}
                  disabled={
                    settingsState?.value === undefined ||
                    savingAutoCheckUpdates ||
                    props.onSetAutoCheckUpdates === undefined
                  }
                  onChange={(event) => changeAutoCheckUpdates(event.currentTarget.checked)}
                />
                {t('settings.autoCheckUpdates')}
              </label>
            </div>
          }
          footer={
            autoCheckUpdatesError ? (
              <span className="dsh-settings__error" role="alert">
                {t('settings.autoCheckUpdatesError')}
              </span>
            ) : undefined
          }
        />
      </SettingCard>
      <SettingCard
        ariaLabel={t('settings.extensionPreferences')}
        title={t('settings.extensionPreferences')}
        className="dsh-settings__general-interface"
      >
        <SettingRow
          title={t('settings.language.label')}
          control={
            <div className="dsh-settings__segment" role="group" aria-label={t('settings.language.label')}>
              {LOCALE_OPTIONS.map((option) => (
                <button
                  key={option}
                  className={`dsh-settings__segment-item${
                    option === props.locale ? ' dsh-settings__segment-item--active' : ''
                  }`}
                  type="button"
                  aria-pressed={option === props.locale}
                  onClick={() => {
                    if (option !== props.locale) props.onLocaleChange(option)
                  }}
                >
                  {option === 'zh' ? t('locale.chinese') : t('locale.english')}
                </button>
              ))}
            </div>
          }
        />
        <SettingRow
          title={t('settings.appearance.label')}
          control={
            <div className="dsh-settings__segment" role="group" aria-label={t('settings.appearance.label')}>
              {THEME_PREFERENCE_OPTIONS.map((option) => (
                <button
                  key={option}
                  className={`dsh-settings__segment-item${option === props.theme ? ' dsh-settings__segment-item--active' : ''}`}
                  type="button"
                  aria-pressed={option === props.theme}
                  onClick={() => {
                    if (option !== props.theme) props.onThemeChange(option)
                  }}
                >
                  {formatSettingValue(option, t)}
                </button>
              ))}
            </div>
          }
        />
        <SettingRow
          title={t('settings.conversationFontSize')}
          control={renderFontSizeControl(props.conversationFontSize, props.onConversationFontSizeChange, t)}
        />
      </SettingCard>
      <SettingCard ariaLabel={t('settings.preferences')} title={t('settings.preferences')}>
        {dshState.status === 'loading' ? (
          <p className="dsh-settings__empty" role="status">
            {t('settings.loadingDsh')}
          </p>
        ) : dshState.status === 'unavailable' ? (
          <>
            <p className="dsh-settings__empty">{t('settings.dshUnavailable')}</p>
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              onClick={retryDshSettings}
            >
              {t('runtime.retry')}
            </button>
          </>
        ) : !hasPreferencesContent(dshState.snapshot) ? (
          // A schema that advertises none of these rows must not read as
          // a broken card: state what the host offers instead of an
          // empty titled box.
          <p className="dsh-settings__empty">{t('settings.preferencesEmpty')}</p>
        ) : (
          <>
            {!dshState.snapshot.schema.writable ? (
              <p className="dsh-settings__empty" role="status">
                {t('settings.readOnly')}
              </p>
            ) : null}
            {!dshSettingsSnapshotFresh ? (
              <div className="dsh-settings__empty" role="status">
                <p>{t('settings.revisionRefreshRequired')}</p>
                <button
                  className="dsh-button dsh-button--secondary dsh-button--compact"
                  type="button"
                  onClick={retryDshSettings}
                >
                  {t('runtime.retry')}
                </button>
              </div>
            ) : null}
            <ul className="dsh-settings__rows">
              {visibleGeneralRows(dshState.snapshot).map((row) => (
                <GeneralSettingRow
                  key={row.path}
                  row={{
                    path: row.path,
                    label: t(row.labelKey),
                    hint: t(row.hintKey),
                    ...(row.defaultValue === undefined ? {} : { defaultValue: row.defaultValue }),
                  }}
                  fields={dshState.snapshot.schema.fields}
                  values={dshState.snapshot.values}
                  writable={dshState.snapshot.schema.writable}
                  saving={savingPath === row.path}
                  disabled={
                    !dshState.snapshot.schema.writable ||
                    savingPath !== undefined ||
                    !dshSettingsSnapshotFresh
                  }
                  onPick={(value) => {
                    if (isRiskValue(value)) {
                      requestRiskConfirmation({ path: row.path, value })
                      return
                    }
                    saveSetting(row.path, value)
                  }}
                />
              ))}
            </ul>
            {saveError === undefined ? null : (
              <p className="dsh-settings__error" role="alert">
                {saveError}
              </p>
            )}
          </>
        )}
      </SettingCard>
      <SettingCard ariaLabel={t('settings.keyboardShortcuts')}>
        <SettingRow
          title={t('settings.keyboardShortcuts')}
          description={t('settings.keyboardShortcutsHint')}
          control={
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              onClick={openKeyboardShortcuts}
            >
              {t('settings.keyboardShortcutsOpen')}
            </button>
          }
          footer={
            keyboardShortcutsError === undefined ? undefined : (
              <span className="dsh-settings__error" role="alert">
                {keyboardShortcutsError}
              </span>
            )
          }
        />
      </SettingCard>
      {dshState.status === 'ready' && dshState.snapshot.schema.hasDocument ? (
        <div className="dsh-settings__document-action">
          <p className="dsh-settings__note">{t('settings.documentDescription')}</p>
          <button
            className="dsh-button dsh-button--secondary dsh-button--compact"
            type="button"
            disabled={busyField !== undefined}
            onClick={openSettingsDocument}
          >
            <Icon name="file" />
            {t('settings.openDocument')}
          </button>
          {documentError === undefined ? null : (
            <span className="dsh-settings__error" role="alert">
              {documentError}
            </span>
          )}
        </div>
      ) : null}
    </div>
  )
}
