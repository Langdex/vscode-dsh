import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'
import { reasoningLevels } from '../../app/conversation-layout.js'
import type { Dispatch, ReactElement, SetStateAction } from 'react'
import type { ExtensionSettingsSummary } from '@dsh-vscode/domain'
import { SettingCard, SettingRow } from '../../components/common/SettingCard.js'
import { SegmentThumb } from '../../components/common/SegmentThumb.js'
import { Icon } from '../../ui/Icon.js'
import { THEME_PREFERENCE_OPTIONS } from '../../app/ui-preferences.js'
import { AboutSection } from './AboutSection.js'
import { formatSettingValue } from './settings-values.js'
import {
  GeneralSettingRow,
  hasPreferencesContent,
  renderFontSizeControl,
  renderSessionFilterControl,
  SESSION_FILTER_ERROR_ID,
  visibleGeneralRows,
  type DshSettingsState,
  type RiskPending,
} from './general-controls.js'
import type { SettingsDrawerProps } from './settings-drawer-props.js'
import type { RestartDshFeedback } from './RestartDshController.js'
import type { Translate, Locale } from '../../i18n.js'

const LOCALE_OPTIONS: readonly Locale[] = ['en', 'zh']

function isRiskValue(value: string): boolean {
  return value === 'danger-full-access'
}

export interface GeneralSettingsTabProps {
  readonly props: SettingsDrawerProps
  readonly t: Translate
  readonly settingsState: { readonly value: ExtensionSettingsSummary | undefined } | undefined
  readonly savingSessionFilter: boolean
  readonly sessionFilterError: boolean
  readonly changeSessionFilter: (filter: string) => void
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
  readonly openRecentUpdates: () => void
  readonly aboutFeedbackRequest?: number | undefined
  readonly consumeAboutFeedbackRequest?: (() => void) | undefined
  readonly restartDshAvailable: boolean
  readonly restartDshBusy: boolean
  readonly restartDshFeedback: RestartDshFeedback | undefined
  readonly onRequestRestartDsh: () => void
  readonly generalRestartRequired: boolean
}

export function GeneralSettingsTab(input: GeneralSettingsTabProps): ReactElement {
  const {
    props,
    t,
    settingsState,
    savingSessionFilter,
    sessionFilterError,
    changeSessionFilter,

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
    openRecentUpdates,
    aboutFeedbackRequest,
    consumeAboutFeedbackRequest,
    restartDshAvailable,
    restartDshBusy,
    onRequestRestartDsh,
    generalRestartRequired,
  } = input
  const preference = useConversationLayout()
  return (
    <div
      className="dsh-settings__body"
      id="dsh-settings-panel-general"
      role="tabpanel"
      aria-labelledby="dsh-settings-tab-general"
      aria-label={t('settings.generalAria')}
    >
      <AboutSection
        t={t}
        settings={settingsState?.value}
        connectionSource={props.connectionSource}
        locale={props.locale}
        dshVersion={props.connected ? props.connectedDshVersion : undefined}
        connected={props.connected}
        onOpenRecentUpdates={openRecentUpdates}
        feedbackFocusRequest={aboutFeedbackRequest}
        onConsumeFeedbackFocusRequest={consumeAboutFeedbackRequest}
      />
      <SettingCard
        ariaLabel={t('settings.extensionPreferences')}
        title={t('settings.extensionPreferences')}
        className="dsh-settings__general-interface"
      >
        <SettingRow
          title={t('settings.language.label')}
          control={
            <div className="dsh-settings__segment" role="group" aria-label={t('settings.language.label')}>
              <SegmentThumb activeKey={props.locale} />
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
              <SegmentThumb activeKey={props.theme} />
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
        {preference && (
          <SettingRow
            title={t('settings.reasoning.label')}
            control={
              <div role="group" className="dsh-settings__segment" aria-label={t('settings.reasoning.label')}>
                <SegmentThumb activeKey={preference.reasoning} />
                {reasoningLevels.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-pressed={option === preference.reasoning}
                    className={`dsh-settings__segment-item${option === preference.reasoning ? ' dsh-settings__segment-item--active' : ''}`}
                    onClick={() => preference.setReasoning(option)}
                  >
                    {t(`settings.reasoning.${option}`)}
                  </button>
                ))}
              </div>
            }
          />
        )}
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
            {generalRestartRequired ? (
              <div className="dsh-settings__restart-inline" role="status">
                <p className="dsh-settings__note">{t('settings.restartDsh.settingNotice')}</p>
                {restartDshAvailable ? (
                  <button
                    className="dsh-button dsh-button--secondary dsh-button--compact"
                    type="button"
                    disabled={restartDshBusy}
                    onClick={onRequestRestartDsh}
                  >
                    <Icon name="refresh" />
                    <span>
                      {restartDshBusy
                        ? t('settings.restartDsh.restartingShort')
                        : t('settings.restartDsh.action')}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : null}
            {saveError === undefined ? null : (
              <p className="dsh-settings__error" role="alert">
                {saveError}
              </p>
            )}
          </>
        )}
      </SettingCard>
      {props.onSetSessionFilter === undefined ? null : (
        <SettingCard ariaLabel={t('settings.pluginSettings')} title={t('settings.pluginSettings')}>
          <SettingRow
            title={t('settings.sessionFilter.label')}
            description={t('settings.sessionFilter.hint')}
            control={renderSessionFilterControl({
              value: settingsState?.value?.sessionFilter ?? '',
              disabled: settingsState?.value === undefined || savingSessionFilter,
              saving: savingSessionFilter,
              invalid: sessionFilterError,
              onCommit: changeSessionFilter,
              translate: t,
            })}
            footer={
              sessionFilterError ? (
                <span className="dsh-settings__error" id={SESSION_FILTER_ERROR_ID} role="alert">
                  {t('settings.sessionFilter.error')}
                </span>
              ) : undefined
            }
          />
        </SettingCard>
      )}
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
