import type { PluginFiberPhase } from './advanced.js'
import type { PluginMetadata, PluginLocalizedText } from './plugin-metadata.js'
import { AppError } from './errors.js'

/** Stable Plugin Manager codes; upstream diagnostics may contain paths or process output. */
export type PluginBundleFailureCode =
  | 'management-required'
  | 'unaddressable'
  | 'unknown-plugin'
  | 'invalid-spec'
  | 'already-installed'
  | 'ambiguous-install'
  | 'not-bundle'
  | 'not-removable'
  | 'stop-profile'
  | 'bundle-in-use'
  | 'stale-approval'
  | 'incompatible-version'
  | 'unsupported-platform'
  | 'unexpected-package'
  | 'hmr-conflict'
  | 'operation-error'

export type PluginBundleApplication = 'applied' | 'restart-required' | 'overridden' | 'failed' | 'cancelled'

export type PluginRestartReason =
  'no-hmr' | 'package-moved' | 'host-module' | 'unmanaged-plugin' | 'module-comparison'

export type PluginInstallFailureKind =
  | 'pnpm-missing'
  | 'timeout'
  | 'not-found'
  | 'no-matching-version'
  | 'network'
  | 'disk-full'
  | 'permission'
  | 'build-blocked'
  | 'integrity'
  | 'unknown'

export type PluginRegistry = string | null

export interface PluginRegistryCatalog {
  readonly registry: PluginRegistry
  readonly fallbackRegistries: readonly string[]
  readonly resolved: string | null
}

export interface PluginBundleRow {
  readonly rowId: string
  readonly moduleName: string
  readonly meta?: PluginMetadata
  readonly entryId?: string
}

export interface ManagedPluginEntry {
  readonly entryId: string
  readonly moduleName: string
  readonly meta?: PluginMetadata
  readonly enabled: boolean
  readonly fiberPhase: PluginFiberPhase
  readonly readOnlyReason?: 'management-required' | 'unaddressable'
}

/** A profile or installation bundle discovered from the live RC2 Plugin Manager. */
export interface PluginManagerBundle {
  /** Opaque source identity for matching non-registry listings without exposing installed paths. */
  readonly sourceId?: string
  readonly official?: boolean
  readonly availability?: 'installation' | 'profile' | 'missing'
  /** Host-private install source; public catalogs only carry installable and targetVersion. */
  readonly installTarget?: { readonly spec: string; readonly version: string }
  readonly installable?: boolean
  readonly targetVersion?: string
  readonly name: string
  readonly version?: string
  readonly title?: PluginLocalizedText
  readonly description?: PluginLocalizedText
  readonly icon?: string
  readonly enabled: boolean
  readonly installed: boolean
  readonly optional: boolean
  readonly removable: boolean
  readonly update?: 'registry' | 'git'
  readonly readOnlyReason?: 'management-required' | 'unaddressable'
  readonly errorCode?: PluginBundleFailureCode
  readonly rows: readonly PluginBundleRow[]
  readonly overrides: readonly string[]
}

export interface PluginManagerSnapshot {
  readonly available: boolean
  readonly bundles: readonly PluginManagerBundle[]
  readonly plugins: readonly ManagedPluginEntry[]
}

export type PluginInspectProblem =
  | 'invalid-spec'
  | 'already-installed'
  | 'not-found'
  | 'not-a-package'
  | 'not-a-bundle'
  | 'network'
  | 'unknown'

export type PluginInstallSpecKind = 'registry' | 'path' | 'git' | 'tarball'

export type PluginSpecInspection =
  | {
      readonly status: 'accepted'
      readonly kind: PluginInstallSpecKind
      readonly name?: string
      readonly version?: string
      readonly description?: string
      readonly bundle: boolean | null
      readonly registry: PluginRegistry
      readonly host?: string
    }
  | {
      readonly status: 'refused'
      readonly problem: PluginInspectProblem
      readonly registries?: readonly PluginRegistry[]
    }

export interface PluginBundleChangeResult {
  /** Upstream target: bundle name, plugin entry id, or original install spec. */
  readonly name: string
  readonly changed: boolean
  readonly application: PluginBundleApplication
  readonly restartReason?: PluginRestartReason
  readonly enabled?: boolean
  readonly stage?: 'install' | 'enable' | 'remove'
  readonly errorCode?: PluginBundleFailureCode
  readonly failureKind?: PluginInstallFailureKind
  /** Missing local source folder hint, or null when its name cannot be displayed safely. */
  readonly missingLocalDependency?: string | null
  readonly failedAt?: 'registry' | 'spec-host'
  readonly bundle?: string
  /** Manifest version actually installed; may differ from the registry's newest version. */
  readonly version?: string
  readonly pendingBuilds?: readonly string[]
}

export interface PluginInstallCancellation {
  readonly status: 'cancelled' | 'too-late' | 'not-running'
}

/** Safe Host projection of the live RC2 install-state event. Registry URLs and log data are omitted. */
export interface PluginInstallProgressView {
  readonly requestId: string
  readonly phase: 'installing' | 'cancelling' | 'applying'
  readonly attemptIndex?: number
  readonly attemptTotal?: number
}

export interface PluginInstallOptions {
  readonly saveExact?: boolean
  readonly requestId: string
  readonly registry?: PluginRegistry
  readonly approvedBuilds?: readonly string[]
}

export interface PluginBundleVersion {
  readonly version: string
  readonly publishedAt?: string
  readonly tags: readonly string[]
  readonly prerelease: boolean
  readonly deprecated?: string
}

export type PluginBundleVersionList =
  | {
      readonly status: 'listed'
      readonly installed: string
      readonly registry: PluginRegistry
      readonly versions: readonly PluginBundleVersion[]
      readonly omitted: number
    }
  | {
      readonly status: 'refused'
      readonly problem: 'not-updatable' | 'not-found' | 'network' | 'unknown'
    }

export interface PluginUpdateOptions {
  readonly requestId: string
  readonly registry?: PluginRegistry
  readonly approvedBuilds?: readonly string[]
}

export interface PluginBundleUpdateResult {
  readonly from: string
  readonly to: string
  readonly step: 'check' | 'remove' | 'install'
  readonly result: PluginBundleChangeResult
  readonly restore?: PluginBundleChangeResult
}

export type PluginMarketSort = 'popular' | 'stars' | 'updated' | 'name'

export interface PluginMarketCategory {
  readonly id: string
  readonly label: PluginLocalizedText
  readonly count: number
}

export interface PluginMarketItem {
  readonly iconId?: string
  readonly avatarId?: string
  readonly sourceId?: string
  readonly name: string
  readonly title: PluginLocalizedText
  readonly description?: PluginLocalizedText
  readonly version?: string
  readonly author?: string
  readonly category?: string
  readonly labels: readonly string[]
  readonly downloads?: number
  readonly stars?: number
  readonly updatedAt?: string
  readonly installSpec: string
  readonly homepageUrl?: string
}

export function pluginMarketKey(item: Pick<PluginMarketItem, 'name' | 'installSpec'>): string {
  const spec = item.installSpec
  if (!spec.includes('://') && !spec.startsWith('github:')) return 'npm:' + item.name
  // A saved Git revision can differ from the listing, but monorepo paths are significant.
  const github =
    /^(?:github:|(?:git\+)?(?:https|ssh):\/\/(?:git@)?github\.com\/)([\w.-]+\/[\w.-]+)\/?(?:#(.*))?$/iu.exec(
      spec,
    )
  if (github?.[1]) {
    const repo = github[1].toLowerCase().replace(/\.git$/u, '')
    const path = github[2]?.split('&').find((part) => part.startsWith('path:'))
    return 'github:' + repo + (path ? '#' + path : '')
  }
  return spec.replace(/^https:\/\/github\.com\/[^/]+\/[^/]+/iu, (repo) => repo.toLowerCase())
}

export interface PluginMarketSearchQuery {
  readonly waitForRefresh?: boolean | undefined
  readonly query?: string | undefined
  readonly category?: string | undefined
  readonly sort?: PluginMarketSort | undefined
  readonly offset?: number | undefined
  readonly limit?: number | undefined
  readonly refresh?: boolean | undefined
}

export interface PluginMarketSearchResult {
  readonly refreshing?: boolean
  readonly available: boolean
  readonly total: number
  readonly totalCatalog: number
  readonly categories: readonly PluginMarketCategory[]
  readonly items: readonly PluginMarketItem[]
  readonly nextOffset?: number
  readonly fetchedAt?: string
  readonly error?: 'network' | 'unavailable'
}

export interface MeterUsage {
  readonly input: number
  readonly output: number
  readonly cacheRead: number
  readonly cacheWrite: number
  readonly calls: number
}

export interface MeterCalendar {
  readonly today: string
  readonly total: MeterUsage
  readonly days: readonly (MeterUsage & { readonly date: string; readonly cost: number | null })[]
}

/** Sidebar projection only. The ledger and provider settings stay inside the adapter. */
export interface CostMeterSummary {
  readonly calendar?: MeterCalendar | undefined
  readonly cost: number | null
  readonly currency: string
  readonly decimals: number
  readonly tokens: number | null
  readonly balance: { readonly amount: number; readonly currency: string; readonly quickHide: boolean } | null
  readonly phase: {
    readonly kind: 'peak' | 'offPeak' | 'weekend' | 'holiday'
    readonly start: number
    readonly end: number
    readonly timeZone: string | null
  } | null
}

/** Complete RC2 Plugin Manager boundary. Older DSH adapters do not expose it. */
export interface PluginBundleRepository {
  readCostMeter?(signal?: AbortSignal): Promise<CostMeterSummary | null>
  listBundles(signal?: AbortSignal): Promise<readonly PluginManagerBundle[]>
  listPlugins(signal?: AbortSignal): Promise<readonly ManagedPluginEntry[]>
  registries(signal?: AbortSignal): Promise<PluginRegistryCatalog>
  inspect(spec: string, registry?: PluginRegistry, signal?: AbortSignal): Promise<PluginSpecInspection>
  /**
   * An implementation may throw `PLUGIN_INSTALL_NOT_STARTED` only when it knows
   * no install mutation request was invoked. All other rejections are
   * indeterminate and must be recovered through `waitForInstall`.
   */
  installBundle(
    spec: string,
    options: PluginInstallOptions,
    signal?: AbortSignal,
  ): Promise<PluginBundleChangeResult>
  waitForInstall(requestId: string, signal?: AbortSignal): Promise<PluginBundleChangeResult | null>
  cancelInstall(requestId: string, signal?: AbortSignal): Promise<PluginInstallCancellation>
  removeBundle(name: string, signal?: AbortSignal): Promise<PluginBundleChangeResult>
  setPluginEnabled(entryId: string, enabled: boolean, signal?: AbortSignal): Promise<PluginBundleChangeResult>
  setBundleEnabled(name: string, enabled: boolean, signal?: AbortSignal): Promise<PluginBundleChangeResult>
  listVersions?(
    name: string,
    registry?: PluginRegistry,
    signal?: AbortSignal,
  ): Promise<PluginBundleVersionList>
  updateBundle?(
    name: string,
    version: string,
    options: PluginUpdateOptions,
    signal?: AbortSignal,
  ): Promise<PluginBundleUpdateResult>
}

/** Mark an install failure that is known to precede the DSH install Remote. */
export function pluginInstallNotStartedError(cause?: unknown): AppError {
  return new AppError({
    code: 'PLUGIN_INSTALL_NOT_STARTED',
    message: 'DSH did not start the plugin installation. Review the package source and try again.',
    retryable: true,
    ...(cause === undefined ? {} : { cause }),
  })
}
