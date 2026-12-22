import {
  type AgentPresetRoster,
  type ManagedPluginEntry,
  type PluginInstallProgressView,
  type PluginManagerBundle,
  type PluginManagerSnapshot,
  type PluginMarketItem,
  type PluginRegistry,
  type PluginSpecInspection,
} from '@dsh-vscode/domain'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import type { PluginInstallInput, PluginInstallRecoveryState } from '../../app/plugin-install-recovery.js'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { ConfirmDialog } from '../../components/common/ConfirmDialog.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { PluginAbout } from './PluginAbout.js'
import { SegmentThumb } from '../../components/common/SegmentThumb.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { SettingsDisclosure } from '../settings/SettingsDisclosure.js'
import {
  canRecoverGithubInstall,
  catalogOf,
  CONFIGURED_REGISTRY,
  CUSTOM_REGISTRY,
  inspectionOf,
  isNewerSemver,
  selectBundleUpdate,
  type BundleUpdateInfo,
  isValidRegistry,
  localized,
  localizedSearchValues,
  matchesSearch,
  newRequestId,
  pluginSearchValues,
  registriesOf,
  registryChoices,
  registryFromValue,
  registryOptions,
  registryValue,
  resultOf,
  resultText,
  updateResultOf,
  updateResultText,
  versionsOf,
  type RegistryView,
} from './optional-bundle-model.js'
import { BundleCard, PluginRow, type Notice } from './optional-bundle-cards.js'
import { PluginMarketplaceView } from './PluginMarketplaceView.js'
import './optional-bundle-manager.css'
import { PluginCreatorAction } from './PluginCreatorAction.js'

export interface OptionalBundleManagerProps {
  readonly defaultExpanded?: boolean
  readonly builtinConfigSection?: ReactNode
  readonly onLoadPresetRoster?: () => Promise<AgentPresetRoster | undefined>
  readonly onStartCreatorDraft?: () => Promise<void>
  readonly revision?: number
  readonly installProgress?: PluginInstallProgressView | undefined
  readonly installOperation?: PluginInstallRecoveryState | undefined
  readonly onStartInstall?: (input: PluginInstallInput) => Promise<void>
  readonly onCancelInstall?: () => Promise<void>
  readonly onRecoverInstall?: () => Promise<void>
  readonly onRestartDsh?: () => void
  readonly restartDshBusy?: boolean
  readonly featureRequest: <T>(request: FeatureRequest) => Promise<T>
}

type CatalogLoadState = {
  readonly revision: number | undefined
  readonly refreshToken: number
  readonly status: 'ready' | 'failed'
}

type ActivePluginView = 'installed' | 'market'
type InstalledFilter = 'all' | 'enabled' | 'updates'

interface FilteredBundle {
  readonly bundle: PluginManagerBundle
  readonly rows: PluginManagerBundle['rows']
  readonly expandForSearch: boolean
}

type BundleGroupKey = 'experimental' | 'installed' | 'unclassified'

function isInternalRuntimeBundle(bundle: PluginManagerBundle): boolean {
  if (bundle.errorCode !== undefined) return false
  if (bundle.official !== true && !bundle.optional && !bundle.installed) return true
  if (bundle.official === false && !bundle.optional && bundle.name.startsWith('@deepseek-ai/')) return true
  return false
}

function bundleGroupOf(bundle: PluginManagerBundle): BundleGroupKey {
  if (bundle.official === true) return 'experimental'
  if (bundle.official === false) return 'installed'
  return 'unclassified'
}

const BUNDLE_GROUPS: readonly { readonly key: BundleGroupKey; readonly title: string }[] = [
  { key: 'experimental', title: 'plugins.bundles.experimental' },
  { key: 'installed', title: 'plugins.bundles.installed' },
  { key: 'unclassified', title: 'plugins.bundles.unclassified' },
]

interface CachedBundleManagerState {
  readonly revision: number | undefined
  readonly catalog: PluginManagerSnapshot
  readonly registryView: RegistryView
  readonly updatesByBundle: Readonly<Record<string, BundleUpdateInfo>>
}

const DEFAULT_REGISTRY_VIEW: RegistryView = {
  catalog: null,
  selected: CONFIGURED_REGISTRY,
  custom: '',
}

const bundleManagerCache = new WeakMap<
  OptionalBundleManagerProps['featureRequest'],
  CachedBundleManagerState
>()

const EMPTY_BUNDLES: readonly PluginManagerBundle[] = []
const EMPTY_PLUGINS: readonly ManagedPluginEntry[] = []
const EMPTY_OPEN_BUNDLES: ReadonlySet<string> = new Set()
const STANDALONE_BODY_ID = 'dsh-plugin-standalone-plugins'
const SECTION_BODY_ID = 'dsh-plugin-manager-body'
const EXPERIMENTAL_MORE_BODY_ID = 'dsh-plugin-experimental-more'
const COLLAPSED_EXPERIMENTAL_LIMIT = 6

/** Profile Plugin Manager + Marketplace backed by live DSH Remotes and Extension Host catalog. */
export function OptionalBundleManager(props: OptionalBundleManagerProps): ReactElement {
  const { t, locale } = useI18n()
  const initialCache = bundleManagerCache.get(props.featureRequest)
  const [catalog, setCatalog] = useState<PluginManagerSnapshot | undefined>(() => initialCache?.catalog)
  const [registryView, setRegistryView] = useState<RegistryView>(
    () => initialCache?.registryView ?? DEFAULT_REGISTRY_VIEW,
  )
  const [catalogLoadState, setCatalogLoadState] = useState<CatalogLoadState | undefined>(() =>
    initialCache !== undefined && initialCache.revision === props.revision
      ? { revision: props.revision, refreshToken: 0, status: 'ready' }
      : undefined,
  )
  const [refreshToken, setRefreshToken] = useState(0)
  const [marketRefreshToken, setMarketRefreshToken] = useState(0)
  const [sectionOpen, setSectionOpen] = useState(props.defaultExpanded ?? false)
  const [activeView, setActiveView] = useState<ActivePluginView>('installed')
  const [requestedFilter, setInstalledFilter] = useState<InstalledFilter>('all')
  const [installOpen, setInstallOpen] = useState(
    () =>
      props.installOperation !== undefined &&
      (props.installOperation.phase !== 'settled' ||
        (props.installOperation.result?.pendingBuilds?.length ?? 0) > 0),
  )
  const [openBundles, setOpenBundles] = useState<ReadonlySet<string>>(EMPTY_OPEN_BUNDLES)
  const [experimentalExpanded, setExperimentalExpanded] = useState(false)
  const [standaloneOpen, setStandaloneOpen] = useState(false)
  const [busyKey, setBusyKey] = useState<string>()
  const [notice, setNotice] = useState<Notice>()
  const [searchText, setSearchText] = useState('')
  const [spec, setSpec] = useState('')
  const specInputRef = useRef<HTMLInputElement>(null)
  const pendingSpecFocusRef = useRef(false)
  const [dismissedRecoveryRequestId, setDismissedRecoveryRequestId] = useState<string>()
  const [inspection, setInspection] = useState<PluginSpecInspection>()
  const [checking, setChecking] = useState(false)
  const [updatesByBundle, setUpdatesByBundle] = useState<Readonly<Record<string, BundleUpdateInfo>>>(
    () => initialCache?.updatesByBundle ?? {},
  )
  const [checkingAllUpdates, setCheckingAllUpdates] = useState<{
    readonly current: number
    readonly total: number
  }>()
  const [pendingUpdateApproval, setPendingUpdateApproval] = useState<{
    readonly bundle: PluginManagerBundle
    readonly version: string
    readonly registry?: PluginRegistry | undefined
    readonly pendingBuilds: readonly string[]
  }>()
  const [pendingRemoveBundle, setPendingRemoveBundle] = useState<PluginManagerBundle>()
  const [pendingBuildConfirm, setPendingBuildConfirm] = useState<
    | { readonly kind: 'install'; readonly names: readonly string[] }
    | {
        readonly kind: 'update'
        readonly bundle: PluginManagerBundle
        readonly version: string
        readonly registry?: PluginRegistry | undefined
        readonly names: readonly string[]
      }
  >()
  const [collapsedSearchBundles, setCollapsedSearchBundles] = useState<{
    readonly query: string
    readonly names: ReadonlySet<string>
  }>({ query: '', names: EMPTY_OPEN_BUNDLES })

  const installOperation = props.installOperation
  const installBusy = installOperation !== undefined && installOperation.phase !== 'settled'
  const pendingBuilds = installOperation?.result?.pendingBuilds ?? []
  const matchingInstallProgress =
    installOperation !== undefined && props.installProgress?.requestId === installOperation.requestId
      ? props.installProgress
      : undefined
  const displayedInstallPhase =
    installOperation?.phase === 'unknown' || installOperation?.phase === 'settled'
      ? installOperation.phase
      : (matchingInstallProgress?.phase ?? installOperation?.phase)
  const currentCatalogLoadState =
    catalogLoadState !== undefined &&
    catalogLoadState.revision === props.revision &&
    catalogLoadState.refreshToken === refreshToken
      ? catalogLoadState
      : undefined
  const fetching = currentCatalogLoadState === undefined
  const initialLoading = fetching && catalog === undefined
  const refreshing = fetching && catalog !== undefined
  const loadFailed = currentCatalogLoadState?.status === 'failed' && catalog === undefined
  const hasAvailableCatalog = catalog?.available === true
  const showInstall = installOpen || installBusy
  const sectionRevealed = sectionOpen || installBusy
  const embeddedSurface = props.defaultExpanded === true

  useEffect(() => {
    if (!showInstall || !pendingSpecFocusRef.current) return
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !pendingSpecFocusRef.current) return
      const input = specInputRef.current
      if (input === null) return
      pendingSpecFocusRef.current = false
      input.focus()
    })
    return () => {
      cancelled = true
    }
  }, [showInstall])

  useEffect(() => {
    if (!sectionRevealed || currentCatalogLoadState !== undefined) return
    let current = true
    void Promise.all([
      props.featureRequest<unknown>({ type: 'plugin.bundles.list', requestId: newRequestId(), payload: {} }),
      props.featureRequest<unknown>({
        type: 'plugin.registries.list',
        requestId: newRequestId(),
        payload: {},
      }),
    ])
      .then(([rawCatalog, rawRegistries]) => {
        if (!current) return
        const next = catalogOf(rawCatalog)
        if (next === undefined) throw new Error('malformed catalog')
        setCatalog(next)
        // Desktop can finish a previously failed update while this page stays open.
        const installed = new Map(
          next.bundles
            .filter((b) => b.update === 'registry' && b.availability !== 'missing')
            .map((b) => [b.name, b]),
        )
        setUpdatesByBundle((previous) => {
          const retained: Record<string, BundleUpdateInfo> = {}
          for (const [name, info] of Object.entries(previous)) {
            const live = installed.get(name)
            if (!live || (info.status === 'checking' && info.version !== live.version)) continue
            if (info.status === 'available' && !isNewerSemver(info.version, live.version)) {
              if (info.held && isNewerSemver(info.held.version, live.version))
                retained[name] = { status: 'held', held: info.held }
              continue
            }
            if (info.status === 'held' && !isNewerSemver(info.held?.version, live.version)) continue
            retained[name] = info
          }
          return retained
        })
        setNotice((previous) => {
          if (previous?.kind !== 'update' || previous.update.result.application !== 'failed') return previous
          const { result, to } = previous.update
          const live = installed.get(result.bundle ?? result.name)
          return live?.version === to || isNewerSemver(live?.version, to) ? undefined : previous
        })
        const registries = registriesOf(rawRegistries)
        setRegistryView((previous) => ({
          catalog: registries,
          selected:
            previous.selected === CUSTOM_REGISTRY
              ? previous.selected
              : registryValue(registries?.registry ?? null),
          custom: previous.custom,
        }))
        setCatalogLoadState({ revision: props.revision, refreshToken, status: 'ready' })
      })
      .catch(() => {
        if (current) setCatalogLoadState({ revision: props.revision, refreshToken, status: 'failed' })
      })
    return () => {
      current = false
    }
    // This read is explicit (expand/retry/invalidation); ordinary parent renders must not poll DSH.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.revision, refreshToken, sectionRevealed, currentCatalogLoadState])

  useEffect(() => {
    if (catalog === undefined) return
    bundleManagerCache.set(props.featureRequest, {
      revision: props.revision,
      catalog,
      registryView,
      // Pending requests belong to this mount and cannot complete on the next one.
      updatesByBundle: Object.fromEntries(
        Object.entries(updatesByBundle).filter(([, info]) => info.status !== 'checking'),
      ),
    })
  }, [catalog, props.featureRequest, props.revision, registryView, updatesByBundle])

  const allBundles = catalog?.bundles ?? EMPTY_BUNDLES
  const bundles = useMemo(
    () =>
      catalog === undefined
        ? EMPTY_BUNDLES
        : catalog.bundles
            .filter((bundle) => !isInternalRuntimeBundle(bundle))
            .sort((left, right) => {
              const leftHasUpdate = updatesByBundle[left.name]?.status === 'available' ? 1 : 0
              const rightHasUpdate = updatesByBundle[right.name]?.status === 'available' ? 1 : 0
              if (rightHasUpdate !== leftHasUpdate) return rightHasUpdate - leftHasUpdate
              return Number(right.installed) - Number(left.installed)
            }),
    [catalog, updatesByBundle],
  )
  const plugins = catalog?.plugins ?? EMPTY_PLUGINS
  const updatableBundles = useMemo(
    () => bundles.filter((bundle) => bundle.update === 'registry' && bundle.availability !== 'missing'),
    [bundles],
  )
  const availableUpdateCount = useMemo(
    () =>
      bundles.filter(
        (bundle) => updatesByBundle[bundle.name]?.status === 'available' && bundle.availability !== 'missing',
      ).length,
    [bundles, updatesByBundle],
  )
  const installedFilter = requestedFilter === 'updates' && !availableUpdateCount ? 'all' : requestedFilter
  const enabledBundleCount = useMemo(() => bundles.filter((bundle) => bundle.enabled).length, [bundles])

  const normalizedSearch = searchText.trim().toLocaleLowerCase(locale)
  const searching = normalizedSearch.length > 0
  const pluginsByEntryId = useMemo(
    () => new Map(plugins.map((plugin) => [plugin.entryId, plugin] as const)),
    [plugins],
  )
  const filteredBundles = useMemo<readonly FilteredBundle[]>(
    () =>
      bundles.flatMap((bundle) => {
        if (installedFilter === 'enabled' && !bundle.enabled) return []
        if (installedFilter === 'updates' && updatesByBundle[bundle.name]?.status !== 'available') return []

        const bundleMatches = matchesSearch(normalizedSearch, locale, [
          bundle.name,
          bundle.version,
          ...localizedSearchValues(bundle.title),
          ...localizedSearchValues(bundle.description),
        ])
        if (!searching) return [{ bundle, rows: bundle.rows, expandForSearch: false }]

        const matchingRows = bundle.rows.filter((row) => {
          const plugin = row.entryId === undefined ? undefined : pluginsByEntryId.get(row.entryId)
          return matchesSearch(normalizedSearch, locale, [
            row.rowId,
            row.moduleName,
            row.entryId,
            ...localizedSearchValues(row.meta?.title),
            ...localizedSearchValues(row.meta?.description),
            ...(plugin === undefined ? [] : pluginSearchValues(plugin)),
          ])
        })
        if (!bundleMatches && matchingRows.length === 0) return []
        return [
          {
            bundle,
            rows: bundleMatches ? bundle.rows : matchingRows,
            expandForSearch: !bundleMatches && matchingRows.length > 0,
          },
        ]
      }),
    [bundles, installedFilter, locale, normalizedSearch, pluginsByEntryId, searching, updatesByBundle],
  )
  const linkedEntryIds = useMemo(
    () =>
      new Set(
        allBundles.flatMap((bundle) =>
          bundle.rows.flatMap((row) => (row.entryId === undefined ? [] : [row.entryId])),
        ),
      ),
    [allBundles],
  )
  const standalonePlugins = useMemo(
    () => plugins.filter((plugin) => !linkedEntryIds.has(plugin.entryId)),
    [linkedEntryIds, plugins],
  )
  const filteredStandalonePlugins = useMemo(
    () =>
      installedFilter === 'updates'
        ? []
        : standalonePlugins.filter((plugin) => {
            if (installedFilter === 'enabled' && !plugin.enabled) return false
            return matchesSearch(normalizedSearch, locale, pluginSearchValues(plugin))
          }),
    [installedFilter, locale, normalizedSearch, standalonePlugins],
  )
  const availableRegistries = registryOptions(registryView.catalog)
  const registryMenuOptions = registryChoices(availableRegistries, registryView, t, locale)
  const registryMenuLabel =
    registryMenuOptions.find((option) => option.value === registryView.selected)?.label ??
    t('plugins.manager.registry.label')
  const selectedRegistry =
    registryView.selected === CUSTOM_REGISTRY
      ? isValidRegistry(registryView.custom)
        ? registryView.custom
        : undefined
      : registryFromValue(registryView.selected)
  const registryError =
    registryView.selected === CUSTOM_REGISTRY &&
    selectedRegistry === undefined &&
    registryView.custom.trim() !== ''

  const retry = (): void => {
    if (activeView === 'market' && hasAvailableCatalog) {
      setMarketRefreshToken((value) => value + 1)
      return
    }
    if (loadFailed) setCatalog(undefined)
    setRefreshToken((value) => value + 1)
  }

  const toggleBundle = (name: string): void => {
    setOpenBundles((current) => {
      const next = new Set(current)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return next
    })
  }

  const toggleSearchExpandedBundle = (name: string): void => {
    setCollapsedSearchBundles((current) => {
      const names = current.query === normalizedSearch ? current.names : EMPTY_OPEN_BUNDLES
      const next = new Set(names)
      if (next.has(name)) next.delete(name)
      else next.add(name)
      return { query: normalizedSearch, names: next }
    })
  }

  const checkBundleUpdate = useCallback(
    async (bundle: PluginManagerBundle): Promise<void> => {
      if (bundle.update !== 'registry') return
      const checkingInfo: BundleUpdateInfo = { status: 'checking', version: bundle.version }
      setUpdatesByBundle((current) => ({ ...current, [bundle.name]: checkingInfo }))
      const finish = (info: BundleUpdateInfo): void =>
        setUpdatesByBundle((current) =>
          current[bundle.name] === checkingInfo ? { ...current, [bundle.name]: info } : current,
        )
      try {
        const raw = await props.featureRequest<unknown>({
          type: 'plugin.bundle.versions',
          requestId: newRequestId(),
          payload: { name: bundle.name },
        })
        const listed = versionsOf(raw)
        if (listed === undefined || listed.status === 'refused') {
          finish({ status: 'failed', problem: listed?.problem ?? 'unknown' })
          return
        }
        const info = selectBundleUpdate(listed, Date.now())
        finish(info)
      } catch {
        finish({ status: 'failed' })
      }
    },
    [props],
  )

  const checkAllUpdates = async (): Promise<void> => {
    if (checkingAllUpdates !== undefined || updatableBundles.length === 0) return
    const targets = updatableBundles
    for (let index = 0; index < targets.length; index += 1) {
      const target = targets[index]
      if (target === undefined) continue
      setCheckingAllUpdates({ current: index + 1, total: targets.length })
      await checkBundleUpdate(target)
    }
    setCheckingAllUpdates(undefined)
  }

  const runBundleUpdate = async (
    bundle: PluginManagerBundle,
    version: string,
    registry?: PluginRegistry,
    approvedBuilds?: readonly string[],
  ): Promise<void> => {
    if (busyKey !== undefined || installBusy) return
    setBusyKey(bundle.name)
    setNotice(undefined)
    setPendingUpdateApproval(undefined)
    try {
      const raw = await props.featureRequest<unknown>({
        type: 'plugin.bundle.update',
        requestId: newRequestId(),
        payload: {
          name: bundle.name,
          version,
          installRequestId: newRequestId(),
          ...(registry === undefined ? {} : { registry }),
          ...(approvedBuilds === undefined ? {} : { approvedBuilds: [...approvedBuilds] }),
        },
      })
      const update = updateResultOf(raw)
      if (update === undefined) throw new Error('malformed update result')
      setNotice({ kind: 'update', update })
      if (update.result.pendingBuilds !== undefined && update.result.pendingBuilds.length > 0) {
        setPendingUpdateApproval({
          bundle,
          version,
          registry,
          pendingBuilds: update.result.pendingBuilds,
        })
      } else if (update.result.application !== 'failed' && update.result.application !== 'cancelled') {
        setUpdatesByBundle((current) => {
          const held = current[bundle.name]?.held
          return { ...current, [bundle.name]: held ? { status: 'held', held } : { status: 'latest' } }
        })
        setRefreshToken((value) => value + 1)
      }
    } catch {
      setNotice({ kind: 'message', key: 'plugins.manager.update.failed' })
      setRefreshToken((value) => value + 1)
    } finally {
      setBusyKey(undefined)
    }
  }

  const loadInspection = async (): Promise<void> => {
    const value = spec.trim()
    if (value === '' || checking || busyKey !== undefined || installBusy) return
    if (selectedRegistry === undefined && registryView.selected === CUSTOM_REGISTRY) {
      setNotice({ kind: 'message', key: 'plugins.manager.registry.invalid' })
      return
    }
    setChecking(true)
    setInspection(undefined)
    setNotice(undefined)
    try {
      const response = await props.featureRequest<unknown>({
        type: 'plugin.spec.inspect',
        requestId: newRequestId(),
        payload: { spec: value, ...(selectedRegistry === undefined ? {} : { registry: selectedRegistry }) },
      })
      const answer = inspectionOf(response)
      if (answer === undefined) throw new Error('malformed inspection')
      setInspection(answer)
    } catch {
      setNotice({ kind: 'message', key: 'plugins.manager.inspect.failed' })
    } finally {
      setChecking(false)
    }
  }

  const runInstall = async (approved?: readonly string[]): Promise<void> => {
    if (busyKey !== undefined || installBusy || props.onStartInstall === undefined) return
    const value = spec.trim()
    if (value === '' || (selectedRegistry === undefined && registryView.selected === CUSTOM_REGISTRY)) return
    setNotice(undefined)
    setInspection(undefined)
    setDismissedRecoveryRequestId(undefined)
    await props.onStartInstall({
      spec: value,
      ...(selectedRegistry === undefined ? {} : { registry: selectedRegistry }),
      ...(approved === undefined ? {} : { approvedBuilds: [...approved] }),
    })
  }

  const installFromMarket = (item: PluginMarketItem): void => {
    if (busyKey !== undefined || installBusy || props.onStartInstall === undefined) return
    setNotice(undefined)
    setDismissedRecoveryRequestId(undefined)
    setSpec(item.installSpec)
    setInstallOpen(true)
    void props.onStartInstall({ spec: item.installSpec })
  }

  const cancelInstall = async (): Promise<void> => {
    const recoveryWaitCanBeCancelled = installOperation?.phase === 'unknown' && installOperation.waiting
    if (
      installOperation === undefined ||
      !installBusy ||
      installOperation.cancelRequested ||
      installOperation.phase === 'applying' ||
      installOperation.cancellation === 'cancelled' ||
      installOperation.cancellation === 'too-late' ||
      (installOperation.phase === 'unknown' && !recoveryWaitCanBeCancelled) ||
      (installOperation.waiting && !recoveryWaitCanBeCancelled)
    )
      return
    await props.onCancelInstall?.()
  }

  const applyChange = async (
    key: string,
    request: FeatureRequest,
    expectedEnabled?: boolean,
  ): Promise<void> => {
    if (busyKey !== undefined || installBusy) return
    setBusyKey(key)
    setNotice(undefined)
    try {
      const result = resultOf(await props.featureRequest<unknown>(request))
      if (result === undefined || (expectedEnabled !== undefined && result.enabled !== expectedEnabled))
        throw new Error('malformed change result')
      if (result.application !== 'failed' && result.application !== 'cancelled') {
        if (request.type === 'plugin.bundle.setEnabled') {
          const nextEnabled = result.enabled ?? request.payload.enabled
          setCatalog((current) =>
            current === undefined
              ? current
              : {
                  ...current,
                  bundles: current.bundles.map((item) =>
                    item.name === request.payload.name ? { ...item, enabled: nextEnabled } : item,
                  ),
                },
          )
        } else if (request.type === 'plugin.entry.setEnabled') {
          const nextEnabled = result.enabled ?? request.payload.enabled
          setCatalog((current) =>
            current === undefined
              ? current
              : {
                  ...current,
                  plugins: current.plugins.map((item) =>
                    item.entryId === request.payload.entryId ? { ...item, enabled: nextEnabled } : item,
                  ),
                },
          )
        } else if (request.type === 'plugin.bundle.remove') {
          setCatalog((current) =>
            current === undefined
              ? current
              : {
                  ...current,
                  bundles: current.bundles.filter((item) => item.name !== request.payload.name),
                },
          )
        }
      }
      setNotice({ kind: 'result', result })
      setRefreshToken((value) => value + 1)
    } catch {
      setNotice({ kind: 'message', key: 'plugins.manager.change.uncertain' })
      setRefreshToken((value) => value + 1)
    } finally {
      setBusyKey(undefined)
    }
  }

  const setBundle = (bundle: PluginManagerBundle, enabled: boolean): void => {
    void applyChange(
      bundle.name,
      {
        type: 'plugin.bundle.setEnabled',
        requestId: newRequestId(),
        payload: { name: bundle.name, enabled },
      },
      enabled,
    )
  }

  const setPlugin = (plugin: ManagedPluginEntry, enabled: boolean): void => {
    void applyChange(
      plugin.entryId,
      {
        type: 'plugin.entry.setEnabled',
        requestId: newRequestId(),
        payload: { entryId: plugin.entryId, enabled },
      },
      enabled,
    )
  }

  const removeBundle = (bundle: PluginManagerBundle): void => {
    if (busyKey !== undefined || installBusy) return
    setPendingRemoveBundle(bundle)
  }

  const confirmRemoveBundle = (): void => {
    const target = pendingRemoveBundle
    if (target === undefined) return
    setPendingRemoveBundle(undefined)
    void applyChange(target.name, {
      type: 'plugin.bundle.remove',
      requestId: newRequestId(),
      payload: { name: target.name },
    })
  }

  const confirmBuildApproval = (): void => {
    const target = pendingBuildConfirm
    if (target === undefined) return
    setPendingBuildConfirm(undefined)
    if (target.kind === 'install') {
      void runInstall(target.names)
      return
    }
    void runBundleUpdate(target.bundle, target.version, target.registry, target.names)
  }

  const recoverGithubInstall = (): void => {
    if (
      installOperation === undefined ||
      installOperation.result === undefined ||
      !canRecoverGithubInstall(installOperation.result)
    )
      return
    setDismissedRecoveryRequestId(installOperation.requestId)
    setSpec('')
    setInspection(undefined)
    setNotice(undefined)
    specInputRef.current?.focus()
  }

  const installEnabled =
    inspection?.status === 'accepted' &&
    inspection.bundle !== false &&
    spec.trim() !== '' &&
    !checking &&
    busyKey === undefined &&
    !installBusy &&
    props.onStartInstall !== undefined &&
    !(registryView.selected === CUSTOM_REGISTRY && selectedRegistry === undefined)
  const recoveryWaitCanBeCancelled = installOperation?.phase === 'unknown' && installOperation.waiting

  const noticeMatchesVisibleBundle =
    activeView === 'installed' &&
    ((notice?.kind === 'result' &&
      filteredBundles.some(
        ({ bundle }) => bundle.name === notice.result.name || bundle.name === notice.result.bundle,
      )) ||
      (notice?.kind === 'update' &&
        filteredBundles.some(
          ({ bundle }) =>
            bundle.name === notice.update.result.name || bundle.name === notice.update.result.bundle,
        )))

  return (
    <section
      className={`dsh-optional-bundles${embeddedSurface ? ' dsh-optional-bundles--embedded' : ''}`}
      aria-labelledby="dsh-optional-bundles-title"
    >
      <header className="dsh-optional-bundles__heading">
        {embeddedSurface ? (
          <div className="dsh-plugin-manager__heading-left">
            <h2 id="dsh-optional-bundles-title" className="dsh-plugin-sr-only">
              {t('plugins.bundles.title')}
            </h2>
            {hasAvailableCatalog ? (
              <div className="dsh-settings__segment" role="tablist" aria-label={t('plugins.viewTabsAria')}>
                <SegmentThumb activeKey={activeView} />
                <button
                  type="button"
                  role="tab"
                  className={`dsh-settings__segment-item${activeView === 'installed' ? ' dsh-settings__segment-item--active' : ''}`}
                  aria-selected={activeView === 'installed'}
                  onClick={() => setActiveView('installed')}
                >
                  {t('plugins.tabs.installed')}
                </button>
                <button
                  type="button"
                  role="tab"
                  className={`dsh-settings__segment-item${activeView === 'market' ? ' dsh-settings__segment-item--active' : ''}`}
                  aria-selected={activeView === 'market'}
                  onClick={() => setActiveView('market')}
                >
                  {t('plugins.tabs.marketplace')}
                </button>
              </div>
            ) : (
              <span className="dsh-plugin-manager__heading-text">{t('plugins.bundles.title')}</span>
            )}
            <PluginAbout />
          </div>
        ) : (
          <h2 id="dsh-optional-bundles-title">
            <button
              className="dsh-optional-bundles__section-toggle"
              type="button"
              aria-expanded={sectionRevealed}
              aria-controls={sectionRevealed ? SECTION_BODY_ID : undefined}
              disabled={installBusy}
              onClick={() => setSectionOpen((current) => !current)}
            >
              <Icon name="chevron-right" className="dsh-plugin-disclosure-chevron" />
              <span>{t('plugins.bundles.title')}</span>
            </button>
          </h2>
        )}
        <div className="dsh-optional-bundles__heading-actions" hidden={!sectionRevealed}>
          {sectionRevealed &&
          props.onLoadPresetRoster !== undefined &&
          props.onStartCreatorDraft !== undefined ? (
            <PluginCreatorAction
              revision={props.revision}
              loadRoster={props.onLoadPresetRoster}
              startDraft={props.onStartCreatorDraft}
            />
          ) : null}
          <button
            className="dsh-button dsh-button--secondary dsh-button--compact dsh-plugin-icon-btn dsh-plugin-toolbar-btn"
            type="button"
            data-refreshing={refreshing ? 'true' : undefined}
            aria-label={t(activeView === 'market' ? 'plugins.market.refresh' : 'plugins.bundles.refresh')}
            title={t(activeView === 'market' ? 'plugins.market.refresh' : 'plugins.bundles.refresh')}
            onClick={retry}
          >
            <Icon name="refresh" />
          </button>
          {hasAvailableCatalog ? (
            <button
              type="button"
              className={`dsh-button dsh-button--secondary dsh-button--compact dsh-plugin-add-btn${showInstall ? ' dsh-plugin-add-btn--active' : ''}`}
              aria-expanded={showInstall}
              aria-controls="dsh-plugin-install"
              disabled={installBusy || checking}
              onClick={() => setInstallOpen(!installOpen)}
            >
              <Icon name="add" />
              <span>{t('plugins.add')}</span>
            </button>
          ) : null}
        </div>
      </header>

      <SettingsDisclosure id={SECTION_BODY_ID} open={sectionRevealed}>
        <div className="dsh-optional-bundles__section-body" aria-busy={fetching}>
          {initialLoading ? (
            <p className="dsh-optional-bundles__muted" role="status">
              {t('plugins.manager.loading')}
            </p>
          ) : null}
          {loadFailed ? (
            <div className="dsh-optional-bundles__notice dsh-optional-bundles__notice--error" role="alert">
              <span>{t('plugins.bundles.loadFailed')}</span>
              <button
                className="dsh-button dsh-button--secondary dsh-button--compact"
                type="button"
                onClick={retry}
              >
                {t('plugins.bundles.retry')}
              </button>
            </div>
          ) : null}
          {!initialLoading && !loadFailed && !hasAvailableCatalog ? (
            <p className="dsh-optional-bundles__muted">{t('plugins.bundles.unavailable')}</p>
          ) : null}

          {hasAvailableCatalog ? (
            <>
              {!embeddedSurface ? (
                <div className="dsh-plugin-manager__subbar">
                  <div
                    className="dsh-settings__segment"
                    role="tablist"
                    aria-label={t('plugins.viewTabsAria')}
                  >
                    <SegmentThumb activeKey={activeView} />
                    <button
                      type="button"
                      role="tab"
                      className={`dsh-settings__segment-item${activeView === 'installed' ? ' dsh-settings__segment-item--active' : ''}`}
                      aria-selected={activeView === 'installed'}
                      onClick={() => setActiveView('installed')}
                    >
                      {t('plugins.tabs.installed')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      className={`dsh-settings__segment-item${activeView === 'market' ? ' dsh-settings__segment-item--active' : ''}`}
                      aria-selected={activeView === 'market'}
                      onClick={() => setActiveView('market')}
                    >
                      {t('plugins.tabs.marketplace')}
                    </button>
                  </div>
                  <PluginAbout />
                </div>
              ) : null}

              <SettingsDisclosure
                id="dsh-plugin-install"
                className="dsh-plugin-manager__install-disclosure"
                open={showInstall}
                onOpened={() => {
                  if (!pendingSpecFocusRef.current) return
                  pendingSpecFocusRef.current = false
                  specInputRef.current?.focus()
                }}
              >
                <section className="dsh-plugin-manager__install" aria-labelledby="dsh-plugin-install-title">
                  <div className="dsh-plugin-manager__install-head">
                    <h3 id="dsh-plugin-install-title">{t('plugins.manager.install.title')}</h3>
                    {!installBusy ? (
                      <button
                        type="button"
                        className="dsh-plugin-search-field__clear"
                        aria-label={t('plugins.manager.install.close')}
                        onClick={() => setInstallOpen(false)}
                      >
                        <Icon name="close" />
                      </button>
                    ) : null}
                  </div>
                  <label>
                    <span>{t('plugins.manager.install.spec')}</span>
                    <input
                      ref={specInputRef}
                      type="text"
                      autoComplete="off"
                      maxLength={4_096}
                      value={spec}
                      disabled={checking || busyKey !== undefined || installBusy}
                      placeholder={t('plugins.manager.install.placeholder')}
                      onChange={(event) => {
                        setSpec(event.currentTarget.value)
                        setInspection(undefined)
                        setDismissedRecoveryRequestId(installOperation?.requestId)
                      }}
                    />
                  </label>
                  <div className="dsh-plugin-manager__registry">
                    <label>
                      <span>{t('plugins.manager.registry.label')}</span>
                      <SelectMenu
                        className="dsh-plugin-manager__registry-picker"
                        icon="box"
                        density="regular"
                        label={registryMenuLabel}
                        ariaLabel={t('plugins.manager.registry.label')}
                        title={t('plugins.manager.registry.label')}
                        value={registryView.selected}
                        options={registryMenuOptions}
                        disabled={checking || busyKey !== undefined || installBusy}
                        onChange={(selected) => {
                          setRegistryView((previous) => ({ ...previous, selected }))
                          setInspection(undefined)
                          setDismissedRecoveryRequestId(installOperation?.requestId)
                        }}
                      />
                    </label>
                    {registryView.selected === CUSTOM_REGISTRY ? (
                      <label>
                        <span>{t('plugins.manager.registry.customUrl')}</span>
                        <input
                          type="url"
                          autoComplete="off"
                          value={registryView.custom}
                          disabled={checking || busyKey !== undefined || installBusy}
                          onChange={(event) => {
                            setRegistryView((previous) => ({
                              ...previous,
                              custom: event.currentTarget.value,
                            }))
                            setInspection(undefined)
                          }}
                        />
                      </label>
                    ) : null}
                  </div>
                  {registryError ? (
                    <p className="dsh-optional-bundles__warning" role="alert">
                      {t('plugins.manager.registry.invalid')}
                    </p>
                  ) : null}
                  <div className="dsh-optional-bundles__confirm-actions">
                    <button
                      className="dsh-button dsh-button--secondary dsh-button--compact"
                      type="button"
                      disabled={
                        spec.trim() === '' ||
                        checking ||
                        busyKey !== undefined ||
                        installBusy ||
                        registryError
                      }
                      onClick={() => void loadInspection()}
                    >
                      {checking ? t('plugins.manager.inspect.checking') : t('plugins.manager.inspect.action')}
                    </button>
                    {!installBusy ? (
                      <button
                        className="dsh-button dsh-button--primary dsh-button--compact"
                        type="button"
                        disabled={!installEnabled}
                        onClick={() => void runInstall()}
                      >
                        {t('plugins.manager.install.action')}
                      </button>
                    ) : installOperation?.phase === 'unknown' && !recoveryWaitCanBeCancelled ? null : (
                      <button
                        className="dsh-button dsh-button--secondary dsh-button--compact"
                        type="button"
                        disabled={
                          (installOperation?.waiting === true && !recoveryWaitCanBeCancelled) ||
                          installOperation?.cancelRequested === true ||
                          installOperation?.phase === 'applying' ||
                          installOperation?.cancellation === 'cancelled' ||
                          installOperation?.cancellation === 'too-late' ||
                          displayedInstallPhase === 'cancelling' ||
                          displayedInstallPhase === 'applying' ||
                          props.onCancelInstall === undefined
                        }
                        onClick={() => void cancelInstall()}
                      >
                        {t(
                          displayedInstallPhase === 'cancelling' || installOperation?.cancelRequested
                            ? 'plugins.manager.install.cancelling'
                            : displayedInstallPhase === 'applying'
                              ? 'plugins.manager.install.applying'
                              : 'plugins.manager.install.cancel',
                        )}
                      </button>
                    )}
                  </div>
                  {inspection?.status === 'accepted' ? (
                    <div className="dsh-optional-bundles__notice" role="status">
                      <span>
                        {t('plugins.manager.inspect.accepted', {
                          name: inspection.name ?? t('plugins.manager.inspect.unnamed'),
                        })}
                        {inspection.version === undefined ? '' : ` · ${inspection.version}`}
                      </span>
                      {inspection.description === undefined ? null : <span>{inspection.description}</span>}
                      {inspection.bundle === false ? (
                        <span>{t('plugins.manager.inspect.notBundle')}</span>
                      ) : null}
                    </div>
                  ) : inspection?.status === 'refused' ? (
                    <p
                      className="dsh-optional-bundles__notice dsh-optional-bundles__notice--error"
                      role="alert"
                    >
                      {t(`plugins.manager.inspect.problem.${inspection.problem}`)}
                    </p>
                  ) : null}
                  {installBusy && installOperation !== undefined ? (
                    <p className="dsh-optional-bundles__muted" role="status">
                      {displayedInstallPhase === 'installing' &&
                      matchingInstallProgress?.attemptIndex !== undefined &&
                      matchingInstallProgress.attemptTotal !== undefined
                        ? t('plugins.manager.install.attempt', {
                            current: matchingInstallProgress.attemptIndex,
                            total: matchingInstallProgress.attemptTotal,
                          })
                        : t(
                            installOperation.phase === 'unknown'
                              ? 'plugins.manager.install.unknown'
                              : displayedInstallPhase === 'cancelling'
                                ? 'plugins.manager.install.cancelling'
                                : displayedInstallPhase === 'applying'
                                  ? 'plugins.manager.install.applying'
                                  : 'plugins.manager.install.running',
                          )}
                    </p>
                  ) : null}
                  {installBusy && installOperation?.waiting === true ? (
                    <p className="dsh-optional-bundles__muted" role="status">
                      {t('plugins.manager.install.recovering')}
                    </p>
                  ) : null}
                  {installOperation?.phase === 'unknown' || installOperation?.phase === 'applying' ? (
                    <button
                      className="dsh-button dsh-button--secondary dsh-button--compact"
                      type="button"
                      disabled={installOperation.waiting}
                      onClick={() => void props.onRecoverInstall?.()}
                    >
                      {installOperation.waiting
                        ? t('plugins.manager.install.recovering')
                        : t('plugins.manager.install.recover')}
                    </button>
                  ) : null}
                  {installOperation?.phase === 'settled' &&
                  installOperation.result !== undefined &&
                  dismissedRecoveryRequestId !== installOperation.requestId ? (
                    <div
                      className={`dsh-optional-bundles__notice${installOperation.result.application === 'failed' ? ' dsh-optional-bundles__notice--error' : ''}`}
                      role={installOperation.result.application === 'failed' ? 'alert' : 'status'}
                    >
                      <span>{resultText(t, installOperation.result)}</span>
                      {installOperation.result.application === 'restart-required' &&
                      props.onRestartDsh !== undefined ? (
                        <button
                          className="dsh-button dsh-button--secondary dsh-button--compact"
                          type="button"
                          disabled={props.restartDshBusy === true || installBusy}
                          onClick={props.onRestartDsh}
                        >
                          <Icon name="refresh" />
                          <span>
                            {props.restartDshBusy === true
                              ? t('settings.restartDsh.restartingShort')
                              : t('settings.restartDsh.action')}
                          </span>
                        </button>
                      ) : null}
                      {canRecoverGithubInstall(installOperation.result) ? (
                        <button
                          className="dsh-button dsh-button--secondary dsh-button--compact"
                          type="button"
                          onClick={recoverGithubInstall}
                        >
                          {locale === 'zh' ? '试试其他方式' : 'Try another way'}
                        </button>
                      ) : null}
                    </div>
                  ) : installOperation?.cancellation === 'cancelled' ? (
                    <p className="dsh-optional-bundles__notice" role="status">
                      {t('plugins.bundles.result.cancelled')}
                    </p>
                  ) : null}
                  {pendingBuilds.length > 0 ? (
                    <div className="dsh-optional-bundles__warning" role="status">
                      <p>{t('plugins.manager.install.buildApproval', { names: pendingBuilds.join(', ') })}</p>
                      <button
                        className="dsh-button dsh-button--secondary dsh-button--compact"
                        type="button"
                        disabled={busyKey !== undefined}
                        onClick={() => setPendingBuildConfirm({ kind: 'install', names: pendingBuilds })}
                      >
                        {t('plugins.manager.install.approveRetry')}
                      </button>
                    </div>
                  ) : null}
                </section>
              </SettingsDisclosure>

              {pendingUpdateApproval !== undefined ? (
                <div className="dsh-optional-bundles__warning" role="status">
                  <p>
                    {t('plugins.manager.install.buildApproval', {
                      names: pendingUpdateApproval.pendingBuilds.join(', '),
                    })}
                  </p>
                  <button
                    className="dsh-button dsh-button--secondary dsh-button--compact"
                    type="button"
                    disabled={busyKey !== undefined}
                    onClick={() =>
                      setPendingBuildConfirm({
                        kind: 'update',
                        bundle: pendingUpdateApproval.bundle,
                        version: pendingUpdateApproval.version,
                        registry: pendingUpdateApproval.registry,
                        names: pendingUpdateApproval.pendingBuilds,
                      })
                    }
                  >
                    {t('plugins.manager.install.approveRetry')}
                  </button>
                </div>
              ) : null}

              {notice?.kind === 'message' ? (
                <p className="dsh-optional-bundles__notice dsh-optional-bundles__notice--error" role="alert">
                  {t(notice.key)}
                </p>
              ) : notice?.kind === 'result' && !noticeMatchesVisibleBundle ? (
                <div
                  className={`dsh-optional-bundles__notice${notice.result.application === 'failed' ? ' dsh-optional-bundles__notice--error' : ''}`}
                  role={notice.result.application === 'failed' ? 'alert' : 'status'}
                >
                  <span>{resultText(t, notice.result)}</span>
                  {notice.result.application === 'restart-required' && props.onRestartDsh !== undefined ? (
                    <button
                      className="dsh-button dsh-button--secondary dsh-button--compact"
                      type="button"
                      disabled={props.restartDshBusy === true || installBusy}
                      onClick={props.onRestartDsh}
                    >
                      <Icon name="refresh" />
                      <span>
                        {props.restartDshBusy === true
                          ? t('settings.restartDsh.restartingShort')
                          : t('settings.restartDsh.action')}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : notice?.kind === 'update' && !noticeMatchesVisibleBundle ? (
                <div
                  className={`dsh-optional-bundles__notice${notice.update.result.application === 'failed' ? ' dsh-optional-bundles__notice--error' : ''}`}
                  role={notice.update.result.application === 'failed' ? 'alert' : 'status'}
                >
                  <span>{updateResultText(t, notice.update)}</span>
                  {notice.update.result.application === 'restart-required' &&
                  props.onRestartDsh !== undefined ? (
                    <button
                      className="dsh-button dsh-button--secondary dsh-button--compact"
                      type="button"
                      disabled={props.restartDshBusy === true || installBusy}
                      onClick={props.onRestartDsh}
                    >
                      <Icon name="refresh" />
                      <span>
                        {props.restartDshBusy === true
                          ? t('settings.restartDsh.restartingShort')
                          : t('settings.restartDsh.action')}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}

              {activeView === 'market' ? (
                <PluginMarketplaceView
                  pluginsByEntryId={pluginsByEntryId}
                  bundles={allBundles}
                  busyKey={busyKey}
                  installBusy={installBusy}
                  refreshToken={marketRefreshToken}
                  featureRequest={props.featureRequest}
                  onInstallMarketItem={props.onStartInstall === undefined ? undefined : installFromMarket}
                  onUpdateBundle={(bundle, version, registry) =>
                    void runBundleUpdate(bundle, version, registry)
                  }
                  onOpenManualInstall={() => {
                    pendingSpecFocusRef.current = true
                    setInstallOpen(true)
                    specInputRef.current?.focus()
                  }}
                  updates={updatesByBundle}
                  onCheckUpdate={checkBundleUpdate}
                />
              ) : (
                <div className="dsh-plugin-manager__installed-view">
                  {props.builtinConfigSection}

                  <div className="dsh-plugin-manager__search-bar">
                    <div className="dsh-plugin-search-field">
                      <Icon name="search" className="dsh-plugin-search-field__icon" />
                      <input
                        type="search"
                        value={searchText}
                        aria-label={t('plugins.search')}
                        placeholder={t('plugins.searchPlaceholder')}
                        onChange={(event) => setSearchText(event.currentTarget.value)}
                      />
                      {searchText.length > 0 ? (
                        <button
                          type="button"
                          className="dsh-plugin-search-field__clear"
                          aria-label={t('plugins.searchClear')}
                          onClick={() => setSearchText('')}
                        >
                          <Icon name="close" />
                        </button>
                      ) : null}
                    </div>
                    {bundles.length > 0 ? (
                      <div
                        className="dsh-settings__segment dsh-plugin-manager__filters"
                        role="group"
                        aria-label={t('plugins.filterAria')}
                      >
                        <SegmentThumb
                          activeKey={`${installedFilter}:${bundles.length}:${enabledBundleCount}:${availableUpdateCount}`}
                        />
                        <button
                          type="button"
                          className={`dsh-settings__segment-item dsh-plugin-manager__filter-item${installedFilter === 'all' ? ' dsh-settings__segment-item--active' : ''}`}
                          aria-pressed={installedFilter === 'all'}
                          onClick={() => setInstalledFilter('all')}
                        >
                          <span>{t('plugins.filter.all')}</span>
                          <span className="dsh-plugin-chip__count">{bundles.length}</span>
                        </button>
                        <button
                          type="button"
                          className={`dsh-settings__segment-item dsh-plugin-manager__filter-item${installedFilter === 'enabled' ? ' dsh-settings__segment-item--active' : ''}`}
                          aria-pressed={installedFilter === 'enabled'}
                          onClick={() => setInstalledFilter('enabled')}
                        >
                          <span>{t('plugins.filter.enabled')}</span>
                          <span className="dsh-plugin-chip__count">{enabledBundleCount}</span>
                        </button>
                        {availableUpdateCount > 0 ? (
                          <button
                            type="button"
                            className={`dsh-settings__segment-item dsh-plugin-manager__filter-item${installedFilter === 'updates' ? ' dsh-settings__segment-item--active' : ''}`}
                            aria-pressed={installedFilter === 'updates'}
                            onClick={() => setInstalledFilter('updates')}
                          >
                            <span>{t('plugins.filter.updates')}</span>
                            <span className="dsh-plugin-chip__count">{availableUpdateCount}</span>
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  {(searching || installedFilter !== 'all') &&
                  filteredBundles.length === 0 &&
                  filteredStandalonePlugins.length === 0 ? (
                    <div className="dsh-plugin-market__empty" role="status">
                      <Icon name="search" className="dsh-plugin-market__empty-icon" />
                      <p>{t('plugins.noMatch')}</p>
                    </div>
                  ) : null}

                  {!searching && installedFilter === 'all' && bundles.length === 0 ? (
                    <p className="dsh-optional-bundles__muted">{t('plugins.bundles.empty')}</p>
                  ) : null}

                  {(() => {
                    const updatableNames = new Set(updatableBundles.map((entry) => entry.name))
                    const updateActionGroupKey = BUNDLE_GROUPS.find(({ key }) =>
                      filteredBundles.some(
                        ({ bundle }) => bundleGroupOf(bundle) === key && updatableNames.has(bundle.name),
                      ),
                    )?.key
                    return BUNDLE_GROUPS.map(({ key, title }) => {
                      const entries = filteredBundles.filter(({ bundle }) => bundleGroupOf(bundle) === key)
                      if (entries.length === 0) return null
                      const collapsibleOverflow =
                        key === 'experimental' &&
                        !searching &&
                        installedFilter === 'all' &&
                        entries.length > COLLAPSED_EXPERIMENTAL_LIMIT
                      const visibleEntries = collapsibleOverflow
                        ? entries.slice(0, COLLAPSED_EXPERIMENTAL_LIMIT)
                        : entries
                      const overflowEntries = collapsibleOverflow
                        ? entries.slice(COLLAPSED_EXPERIMENTAL_LIMIT)
                        : []
                      const renderBundleCard = (filtered: FilteredBundle): ReactElement => {
                        const { bundle, rows, expandForSearch } = filtered
                        const collapsed =
                          collapsedSearchBundles.query === normalizedSearch &&
                          collapsedSearchBundles.names.has(bundle.name)
                        return (
                          <BundleCard
                            key={bundle.name}
                            bundle={bundle}
                            experimental={key === 'experimental'}
                            rows={rows}
                            open={expandForSearch ? !collapsed : openBundles.has(bundle.name)}
                            notice={notice}
                            updateInfo={updatesByBundle[bundle.name]}
                            plugins={plugins}
                            busyKey={busyKey}
                            installBusy={installBusy}
                            onRestartDsh={props.onRestartDsh}
                            restartDshBusy={props.restartDshBusy}
                            onInstallOfficial={
                              props.onStartInstall === undefined
                                ? undefined
                                : (targetBundle) => {
                                    if (busyKey !== undefined || installBusy) return
                                    setNotice(undefined)
                                    setDismissedRecoveryRequestId(undefined)
                                    setInstallOpen(true)
                                    void props.onStartInstall?.({
                                      spec: targetBundle.name,
                                      officialBundle: true,
                                    })
                                  }
                            }
                            onSetPlugin={setPlugin}
                            onToggle={() =>
                              expandForSearch
                                ? toggleSearchExpandedBundle(bundle.name)
                                : toggleBundle(bundle.name)
                            }
                            onSetBundle={setBundle}
                            onRemoveBundle={removeBundle}
                            onCheckUpdate={(target) => void checkBundleUpdate(target)}
                            onUpdateBundle={(target, version, registry) =>
                              void runBundleUpdate(target, version, registry)
                            }
                          />
                        )
                      }
                      return (
                        <div key={title} className="dsh-plugin-manager__group">
                          <div className="dsh-plugin-manager__group-head">
                            <h3>{t(title)}</h3>
                            <span className="dsh-plugin-manager__group-count">{entries.length}</span>
                            {key === updateActionGroupKey ? (
                              <button
                                className="dsh-button dsh-button--secondary dsh-button--compact dsh-plugin-toolbar-btn dsh-plugin-group-action"
                                type="button"
                                disabled={
                                  checkingAllUpdates !== undefined || busyKey !== undefined || installBusy
                                }
                                onClick={() => void checkAllUpdates()}
                              >
                                <Icon name="arrow-up" />
                                <span>
                                  {checkingAllUpdates !== undefined
                                    ? t('plugins.manager.update.checkingProgress', {
                                        current: checkingAllUpdates.current,
                                        total: checkingAllUpdates.total,
                                      })
                                    : t('plugins.manager.update.checkAll')}
                                </span>
                              </button>
                            ) : null}
                          </div>
                          <ul
                            className={`dsh-optional-bundles__list${
                              collapsibleOverflow && experimentalExpanded
                                ? ' dsh-optional-bundles__list--has-overflow'
                                : ''
                            }`}
                            aria-label={t(title)}
                          >
                            {visibleEntries.map(renderBundleCard)}
                          </ul>
                          {collapsibleOverflow ? (
                            <>
                              <AnimatedDisclosure
                                id={EXPERIMENTAL_MORE_BODY_ID}
                                open={experimentalExpanded}
                                className="dsh-plugin-manager__experimental-disclosure"
                              >
                                <ul
                                  className="dsh-optional-bundles__list dsh-plugin-manager__experimental-overflow"
                                  aria-label={t('plugins.bundles.experimentalMoreAria')}
                                >
                                  {overflowEntries.map(renderBundleCard)}
                                </ul>
                              </AnimatedDisclosure>
                              <button
                                type="button"
                                className="dsh-plugin-manager__experimental-toggle"
                                aria-expanded={experimentalExpanded}
                                aria-controls={EXPERIMENTAL_MORE_BODY_ID}
                                onClick={() => setExperimentalExpanded((current) => !current)}
                              >
                                <Icon name="chevron-down" className="dsh-plugin-disclosure-chevron" />
                                <span>
                                  {experimentalExpanded
                                    ? t('plugins.bundles.experimentalShowLess')
                                    : t('plugins.bundles.experimentalShowMore', {
                                        count: overflowEntries.length,
                                      })}
                                </span>
                              </button>
                            </>
                          ) : null}
                        </div>
                      )
                    })
                  })()}

                  {filteredStandalonePlugins.length > 0 ? (
                    <section
                      className="dsh-plugin-manager__standalone"
                      aria-labelledby="dsh-plugin-standalone-title"
                    >
                      <h3 id="dsh-plugin-standalone-title">
                        {searching ? (
                          <span>{t('plugins.manager.plugin.standalone')}</span>
                        ) : (
                          <button
                            className="dsh-plugin-manager__standalone-toggle"
                            type="button"
                            aria-expanded={standaloneOpen}
                            aria-controls={standaloneOpen ? STANDALONE_BODY_ID : undefined}
                            onClick={() => setStandaloneOpen((current) => !current)}
                          >
                            <Icon name="chevron-right" className="dsh-plugin-disclosure-chevron" />
                            <span>{t('plugins.manager.plugin.standalone')}</span>
                            <span className="dsh-plugin-manager__group-count">
                              {filteredStandalonePlugins.length}
                            </span>
                          </button>
                        )}
                      </h3>
                      <SettingsDisclosure id={STANDALONE_BODY_ID} open={searching || standaloneOpen}>
                        <ul
                          className="dsh-optional-bundles__plugins"
                          aria-label={t('plugins.manager.plugin.standalone')}
                        >
                          {filteredStandalonePlugins.map((plugin) => (
                            <PluginRow
                              key={plugin.entryId}
                              entryId={plugin.entryId}
                              moduleName={plugin.moduleName}
                              meta={plugin.meta}
                              plugins={plugins}
                              busyKey={busyKey}
                              installBusy={installBusy}
                              onSetPlugin={setPlugin}
                            />
                          ))}
                        </ul>
                      </SettingsDisclosure>
                    </section>
                  ) : null}
                  <p className="dsh-plugin-manager__scope-hint">
                    <span>{t('plugins.bundles.scopeNotice')}</span>{' '}
                    <span>{t('plugins.bundles.restartNotice')}</span>
                    {props.onRestartDsh === undefined ? null : (
                      <>
                        {' '}
                        <button
                          type="button"
                          className="dsh-plugin-manager__restart-link"
                          disabled={props.restartDshBusy === true || installBusy}
                          onClick={props.onRestartDsh}
                        >
                          {props.restartDshBusy === true
                            ? t('settings.restartDsh.restartingShort')
                            : t('settings.restartDsh.action')}
                        </button>
                      </>
                    )}
                  </p>
                </div>
              )}
            </>
          ) : null}
        </div>
      </SettingsDisclosure>

      <ConfirmDialog
        open={pendingRemoveBundle !== undefined}
        title={t('plugins.manager.remove.confirmTitle', {
          name:
            pendingRemoveBundle === undefined
              ? ''
              : (localized(pendingRemoveBundle.title, locale) ?? pendingRemoveBundle.name),
        })}
        message={t('plugins.manager.remove.confirmMessage', {
          name: pendingRemoveBundle?.name ?? '',
        })}
        cancelLabel={t('common.cancel')}
        confirmLabel={t('plugins.manager.remove')}
        tone="danger"
        busy={busyKey !== undefined}
        onCancel={() => setPendingRemoveBundle(undefined)}
        onConfirm={confirmRemoveBundle}
      />

      <ConfirmDialog
        open={pendingBuildConfirm !== undefined}
        title={t('plugins.manager.builds.confirmTitle')}
        message={t('plugins.manager.builds.confirmMessage', {
          names: pendingBuildConfirm?.names.join(', ') ?? '',
        })}
        detail={t('plugins.manager.builds.confirmDetail')}
        cancelLabel={t('common.cancel')}
        confirmLabel={t('plugins.manager.builds.confirmAction')}
        tone="danger"
        busy={busyKey !== undefined || installBusy}
        onCancel={() => setPendingBuildConfirm(undefined)}
        onConfirm={confirmBuildApproval}
      />
    </section>
  )
}
