import type {
  AgentPresetDocument,
  AgentPresetLocation,
  AgentPresetRoster,
  CustomProviderCreateResult,
  CustomProviderDraft,
  DshUpdateSnapshot,
  DiscoveredModel,
  ExtensionSettingsSummary,
  RuntimeConnectionSource,
  ModelDescriptor,
  ModelDiscoveryInput,
  ModelProvider,
  PluginInstallProgressView,
  PluginInventorySnapshot,
  SettingsPathOperation,
} from '@dsh-vscode/domain'
import type {
  FeatureRequest,
  AccountProfileDetailsSnapshotDto,
  AccountLifecycleSnapshotDto,
} from '@dsh-vscode/webview-protocol'
import type { AppStore, DshSettingsSnapshot } from '../../app/store.js'
import type { DshRestartExecutionView, DshRestartStatusView } from '../../app/store/types.js'
import type { PluginInstallInput, PluginInstallRecoveryState } from '../../app/plugin-install-recovery.js'
import type { ConversationFontSize, ThemePreference } from '../../app/ui-preferences.js'
import type { Locale } from '../../i18n.js'
export interface SettingsDrawerProps {
  readonly open: boolean
  readonly initialTab?: 'connection' | 'plugins'
  readonly preferDesktopConnection?: boolean
  readonly preferLocalRuntimeUpdate?: boolean
  readonly onOpenChange: (open: boolean) => void
  readonly connected: boolean
  readonly connectionSource?: RuntimeConnectionSource | undefined
  readonly connectedDshVersion: string | undefined
  readonly onConfigureConnection: (
    mode: 'auto' | 'custom' | 'desktop' | 'local',
    endpoint?: string,
  ) => Promise<void>
  readonly onConnectDesktop?: () => Promise<void>
  readonly onReconnect?: () => Promise<void>
  readonly onReadRestartDshStatus?: () => Promise<DshRestartStatusView | undefined>
  readonly onRestartDsh?: (force?: boolean) => Promise<DshRestartExecutionView | undefined>
  readonly dshUpdate?: DshUpdateSnapshot | undefined
  readonly onCheckDshUpdates?: (force?: boolean) => Promise<DshUpdateSnapshot | undefined>
  readonly onInstallDshVersion?: (version: string) => Promise<DshUpdateSnapshot | undefined>
  readonly theme: ThemePreference
  readonly onThemeChange: (value: ThemePreference) => void
  readonly locale: Locale
  /** Apply the shared extension/DSH language preference from a user action. */
  readonly onLocaleChange: (value: Locale) => void
  /** Adopt the authoritative DSH locale without issuing a second write. */
  readonly onLocaleFromDsh: (value: Locale) => void
  readonly conversationFontSize: ConversationFontSize
  readonly onConversationFontSizeChange: (value: ConversationFontSize) => void
  readonly providers: readonly ModelProvider[]
  readonly models: readonly ModelDescriptor[]
  readonly onLoadSettings: () => Promise<ExtensionSettingsSummary | undefined>
  /** Persist the Session-id filter; the resolved value is what the Host stored. */
  readonly onSetSessionFilter?: (filter: string) => Promise<string>
  readonly onLoadDshSettings: () => Promise<DshSettingsSnapshot | undefined>
  readonly onOpenDshSettingsDocument: () => Promise<void>
  readonly onOpenKeyboardShortcuts: () => Promise<void>
  readonly onUpdateDshSetting: (path: string, value: unknown, expectedRevision: number) => Promise<void>
  readonly onUnsetDshSetting: (path: string, expectedRevision: number) => Promise<void>
  readonly onMutateDshSettings: (
    namespace: string,
    operations: readonly SettingsPathOperation[],
    expectedRevision: number,
  ) => Promise<void>
  readonly onCreateCustomProvider: (
    draft: CustomProviderDraft,
    draftId?: string,
    apiKey?: string,
  ) => Promise<CustomProviderCreateResult>
  readonly onDiscoverModels: (
    input: Omit<ModelDiscoveryInput, 'apiKey'>,
  ) => Promise<readonly DiscoveredModel[]>
  readonly onDiscoverCustomModels: (input: ModelDiscoveryInput) => Promise<readonly DiscoveredModel[]>
  readonly onConfigureSecret: (providerId: string, field: string, apiKey?: string) => Promise<boolean>
  readonly onRemoveSecret: (providerId: string, field: string) => Promise<void>
  /** Host-mediated plugin credential actions; the secret never enters the Webview. */
  readonly onConfigurePluginCredential?: (ref: string) => Promise<boolean>
  readonly onRemovePluginCredential?: (ref: string) => Promise<void>
  readonly onRefreshCatalog: () => Promise<void>
  readonly onLoadPresetRoster: () => Promise<AgentPresetRoster | undefined>
  readonly onReadPresetDocument: (presetId: string) => Promise<AgentPresetDocument | undefined>
  readonly onCopyPreset: (from: string, presetId: string, name?: string) => Promise<string | undefined>
  readonly onRemovePreset: (presetId: string) => Promise<void>
  readonly onOpenPresetDocument: (presetId: string) => Promise<AgentPresetLocation | undefined>
  readonly onStartCreatorDraft?: () => Promise<void>
  readonly subscribeFeature?: AppStore['subscribeFeature']
  readonly pluginInventoryRevision?: number
  readonly pluginInstallProgress?: PluginInstallProgressView | undefined
  readonly pluginInstallOperation?: PluginInstallRecoveryState | undefined
  readonly onStartPluginInstall?: (input: PluginInstallInput) => Promise<void>
  readonly onCancelPluginInstall?: () => Promise<void>
  readonly onRecoverPluginInstall?: () => Promise<void>
  readonly onLoadPluginInventory: () => Promise<PluginInventorySnapshot | undefined>
  readonly featureRequest?: <T>(request: FeatureRequest) => Promise<T>
  readonly accountLifecycleAvailable?: boolean
  readonly accountLifecycle?: AccountLifecycleSnapshotDto | null
  readonly accountLifecycleLoading?: boolean
  readonly accountProfileDetails?: AccountProfileDetailsSnapshotDto | null
  readonly accountProfileLoading?: boolean
  readonly accountProfileRequestFailed?: boolean
  readonly onLoadAccountDetails?: (options?: { readonly force?: boolean }) => Promise<void>
}
