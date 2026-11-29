import type { ComponentProps, ComponentType, ReactElement } from 'react'
import type { SettingsDrawer } from './SettingsDrawer.js'
import { useDeferredComponent } from '../../app/useDeferredComponent.js'
import { ModalDialog } from '../../components/common/ModalDialog.js'
import type { AppStore } from '../../app/store.js'
import type { ThemePreference, ConversationFontSize } from '../../app/ui-preferences.js'
import type { useI18n } from '../../i18n.js'

type DrawerProps = ComponentProps<typeof SettingsDrawer>

let settingsDrawerLoad: Promise<ComponentType<DrawerProps>> | undefined
function loadSettingsDrawer(): Promise<ComponentType<DrawerProps>> {
  settingsDrawerLoad ??= import('./SettingsDrawer.js')
    .then((module) => module.SettingsDrawer)
    .catch((error: unknown) => {
      settingsDrawerLoad = undefined
      throw error
    })
  return settingsDrawerLoad
}

interface AppSettingsDrawerProps {
  readonly initialTab?: DrawerProps['initialTab']
  readonly preferDesktopConnection?: boolean
  readonly state: Pick<
    ReturnType<AppStore['getState']>,
    | 'drawer'
    | 'backend'
    | 'connectedDshVersion'
    | 'dshUpdate'
    | 'providers'
    | 'models'
    | 'pluginInstallOperation'
    | 'accountLifecycleAvailable'
    | 'accountLifecycle'
    | 'accountLifecycleLoading'
    | 'accountLifecycleBusy'
    | 'accountLifecycleImpact'
    | 'accountSessionExpired'
    | 'accountLifecycleError'
    | 'accountLifecycleRequestFailed'
    | 'accountProfileDetails'
    | 'accountProfileLoading'
    | 'accountProfileRequestFailed'
  >
  readonly store: AppStore
  readonly themePreference: ThemePreference
  readonly setThemePreference: DrawerProps['onThemeChange']
  readonly locale: DrawerProps['locale']
  readonly applyLocale: DrawerProps['onLocaleChange']
  readonly adoptExplicitLocaleFromDsh: DrawerProps['onLocaleFromDsh']
  readonly conversationFontSize: ConversationFontSize
  readonly setConversationFontSize: DrawerProps['onConversationFontSizeChange']
  readonly readDshSettingsForUi: DrawerProps['onLoadDshSettings']
  readonly updateDshSettingFromDrawer: DrawerProps['onUpdateDshSetting']
  readonly unsetDshSettingFromDrawer: DrawerProps['onUnsetDshSetting']
  readonly mutateDshSettingsFromDrawer: DrawerProps['onMutateDshSettings']
  readonly setError: (message: string | undefined) => void
  readonly t: ReturnType<typeof useI18n>['t']
  readonly loadAccountDetailsFromSettings: NonNullable<DrawerProps['onLoadAccountDetails']>
  readonly acknowledgeAccountBonusFromSettings: NonNullable<DrawerProps['onAcknowledgeAccountBonus']>
  readonly openAccountPageFromSettings: NonNullable<DrawerProps['onOpenAccountPage']>
}

export function AppSettingsDrawer({
  initialTab,
  preferDesktopConnection = false,
  state,
  store,
  themePreference,
  setThemePreference,
  locale,
  applyLocale,
  adoptExplicitLocaleFromDsh,
  conversationFontSize,
  setConversationFontSize,
  readDshSettingsForUi,
  updateDshSettingFromDrawer,
  unsetDshSettingFromDrawer,
  mutateDshSettingsFromDrawer,
  setError,
  t,
  loadAccountDetailsFromSettings,
  acknowledgeAccountBonusFromSettings,
  openAccountPageFromSettings,
}: AppSettingsDrawerProps): ReactElement | null {
  const {
    Component: LoadedSettingsDrawer,
    failed,
    retry,
  } = useDeferredComponent(state.drawer === 'settings', loadSettingsDrawer)
  if (LoadedSettingsDrawer === undefined) {
    if (state.drawer !== 'settings') return null
    return (
      <ModalDialog
        title={t('settings.title')}
        closeLabel={t('settings.close')}
        onClose={() => store.setDrawer(undefined)}
      >
        <p role={failed ? 'alert' : 'status'}>
          {failed ? t('settings.viewLoadFailed') : t('settings.loading')}
        </p>
        {failed ? (
          <button className="dsh-button dsh-button--secondary" type="button" onClick={retry}>
            {t('settings.viewRetry')}
          </button>
        ) : null}
      </ModalDialog>
    )
  }
  return (
    <LoadedSettingsDrawer
      {...(initialTab === undefined ? {} : { initialTab })}
      preferDesktopConnection={preferDesktopConnection}
      open={state.drawer === 'settings'}
      onOpenChange={(open) => store.setDrawer(open ? 'settings' : undefined)}
      connected={state.backend.kind === 'connected'}
      connectedDshVersion={state.connectedDshVersion}
      onConfigureConnection={(mode, endpoint) => store.configureConnection(mode, endpoint)}
      onConnectDesktop={() => store.runtimeAction('connect-desktop')}
      dshUpdate={state.dshUpdate}
      onCheckDshUpdates={(force) => store.checkDshUpdates(force)}
      onInstallDshVersion={(version) => store.installDshVersion(version)}
      theme={themePreference}
      onThemeChange={setThemePreference}
      locale={locale}
      onLocaleChange={applyLocale}
      onLocaleFromDsh={adoptExplicitLocaleFromDsh}
      conversationFontSize={conversationFontSize}
      onConversationFontSizeChange={setConversationFontSize}
      providers={state.providers}
      models={state.models}
      onLoadSettings={() => store.readSettings()}
      {...(store.setAutoCheckUpdates === undefined
        ? {}
        : { onSetAutoCheckUpdates: store.setAutoCheckUpdates })}
      onLoadDshSettings={readDshSettingsForUi}
      onOpenDshSettingsDocument={() => store.openDshSettingsDocument()}
      onOpenKeyboardShortcuts={() => store.openKeyboardShortcuts()}
      onUpdateDshSetting={updateDshSettingFromDrawer}
      onUnsetDshSetting={unsetDshSettingFromDrawer}
      onMutateDshSettings={mutateDshSettingsFromDrawer}
      onCreateCustomProvider={(draft, draftId, apiKey) => store.createCustomProvider(draft, draftId, apiKey)}
      onDiscoverModels={(input) => store.discoverModels(input)}
      onDiscoverCustomModels={(input) => store.discoverCustomProviderModels(input)}
      onConfigureSecret={(providerId, field, apiKey) =>
        store.configureProviderSecret(providerId, field, apiKey)
      }
      onRemoveSecret={(providerId, field) => store.removeProviderSecret(providerId, field)}
      onConfigurePluginCredential={(ref) => store.configurePluginCredential(ref)}
      onRemovePluginCredential={(ref) => store.removePluginCredential(ref)}
      onRefreshCatalog={() => store.refreshModelCatalog()}
      onLoadPresetRoster={() => store.loadPresetRoster()}
      onReadPresetDocument={(presetId) => store.readPresetDocument(presetId)}
      onCopyPreset={(from, presetId, name) => store.copyPreset(from, presetId, name)}
      onRemovePreset={(presetId) => store.removePreset(presetId)}
      onOpenPresetDocument={(presetId) => store.openPresetDocument(presetId)}
      onStartCreatorDraft={async () => {
        store.setDrawer(undefined)
        try {
          // DSH only lets a preset be chosen while the session is still blank, and
          // `agentPreset` is a host projection: staging it locally would show a mode
          // the host never confirmed, so create the session with the preset instead.
          await store.createSession(undefined, 'cordis')
        } catch (reason: unknown) {
          setError(reason instanceof Error ? reason.message : t('app.error.createSession'))
        }
      }}
      pluginInventoryRevision={store.pluginInventoryRevision}
      pluginInstallProgress={store.pluginInstallProgress}
      pluginInstallOperation={state.pluginInstallOperation}
      onStartPluginInstall={(input) => store.startPluginInstall(input)}
      onCancelPluginInstall={() => store.cancelPluginInstall()}
      onRecoverPluginInstall={() => store.recoverPluginInstall()}
      onLoadPluginInventory={() => store.loadPluginInventory()}
      featureRequest={store.featureRequest}
      accountLifecycleAvailable={state.accountLifecycleAvailable}
      accountLifecycle={state.accountLifecycle}
      accountLifecycleLoading={state.accountLifecycleLoading}
      accountLifecycleBusy={state.accountLifecycleBusy}
      {...(state.accountLifecycleImpact === undefined
        ? {}
        : { accountLifecycleImpact: state.accountLifecycleImpact })}
      accountSessionExpired={state.accountSessionExpired}
      {...(state.accountLifecycleError === undefined
        ? {}
        : { accountLifecycleError: state.accountLifecycleError })}
      accountLifecycleRequestFailed={state.accountLifecycleRequestFailed}
      accountProfileDetails={state.accountProfileDetails}
      accountProfileLoading={state.accountProfileLoading}
      accountProfileRequestFailed={state.accountProfileRequestFailed}
      onLoadAccountLifecycle={() => store.loadAccountLifecycle()}
      onStartAccountSignIn={() => store.startAccountSignIn()}
      onCancelAccountSignIn={(attemptId) => store.cancelAccountSignIn(attemptId)}
      onCheckAccountSignOutImpact={() => store.checkAccountSignOutImpact()}
      onSignOutAccount={() => store.signOutAccount()}
      onLoadAccountDetails={loadAccountDetailsFromSettings}
      onAcknowledgeAccountBonus={acknowledgeAccountBonusFromSettings}
      onOpenAccountPage={openAccountPageFromSettings}
    />
  )
}
