import { pluginMarketKey } from '@dsh-vscode/domain'
import type {
  ManagedPluginEntry,
  PluginManagerBundle,
  PluginMarketCategory,
  PluginMarketItem,
  PluginMarketSearchResult,
  PluginMarketSort,
  PluginRegistry,
} from '@dsh-vscode/domain'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { SelectMenu, type SelectMenuOption } from '../../components/common/SelectMenu.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { PluginIconTile } from './PluginIconTile.js'
import {
  formatCompactCount,
  isNewerSemver,
  type BundleUpdateInfo,
  localized,
  marketResultsOf,
  newRequestId,
} from './optional-bundle-model.js'

import { ReleaseWait } from './optional-bundle-cards.js'

export interface PluginMarketplaceViewProps {
  readonly pluginsByEntryId: ReadonlyMap<string, ManagedPluginEntry>
  readonly bundles: readonly PluginManagerBundle[]
  readonly busyKey: string | undefined
  readonly installBusy: boolean
  readonly refreshToken?: number | undefined
  readonly featureRequest: <T>(request: FeatureRequest) => Promise<T>
  readonly onInstallMarketItem?: ((item: PluginMarketItem) => void) | undefined
  readonly onUpdateBundle?:
    ((bundle: PluginManagerBundle, version: string, registry?: PluginRegistry) => void) | undefined
  readonly onOpenManualInstall?: (() => void) | undefined
  readonly updates: Readonly<Record<string, BundleUpdateInfo>>
  readonly onCheckUpdate: (bundle: PluginManagerBundle) => Promise<void>
}

function mergeMarketItems(
  previous: readonly PluginMarketItem[],
  page: readonly PluginMarketItem[],
): PluginMarketItem[] {
  const entries = new Map(previous.map((item) => [pluginMarketKey(item), item] as const))
  for (const item of page) entries.set(pluginMarketKey(item), item)
  return [...entries.values()]
}

function MarketIcon({
  item,
  installedIcon,
  featureRequest,
}: {
  readonly item: PluginMarketItem
  readonly installedIcon: string | undefined
  readonly featureRequest: PluginMarketplaceViewProps['featureRequest']
}): ReactElement {
  const target = useRef<HTMLSpanElement>(null)
  const [remote, setRemote] = useState<{ id: string; src: string }>()
  const [failedLocal, setFailedLocal] = useState<string>()
  const [failedIconId, setFailedIconId] = useState<string>()
  const local = installedIcon !== failedLocal ? installedIcon : undefined
  const id = item.iconId && item.iconId !== failedIconId ? item.iconId : item.avatarId
  useEffect(() => {
    if (local || !id || !target.current) return
    let active = true
    const load = (): void => {
      void featureRequest<{ icon: string | null }>({
        type: 'plugin.market.icon',
        requestId: newRequestId(),
        payload: { iconId: id },
      })
        .then(({ icon }) => {
          if (!active) return
          if (icon) setRemote({ id, src: icon })
          else if (id === item.iconId) setFailedIconId(id)
        })
        .catch(() => {
          if (active && id === item.iconId) setFailedIconId(id)
        })
    }
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? undefined
        : new IntersectionObserver(
            (entries) => {
              if (active && entries.some((entry) => entry.isIntersecting)) {
                observer?.disconnect()
                load()
              }
            },
            { rootMargin: '120px' },
          )
    if (observer) observer.observe(target.current)
    else load()
    return () => {
      active = false
      observer?.disconnect()
    }
  }, [featureRequest, id, item.iconId, local])
  const name = item.name.replace(/^@[^/]+\//u, '').replace(/^dsh[-_.]/iu, '')
  const initials = name
    .split(/[-_.\s]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0])
    .join('')
    .toUpperCase()
  return (
    <span className="dsh-plugin-market__icon" ref={target}>
      <PluginIconTile
        src={local ?? (remote?.id === id ? remote?.src : undefined)}
        onImageError={() => {
          if (local) setFailedLocal(local)
          else if (id === item.iconId) setFailedIconId(id)
        }}
        initials={initials}
      />
    </span>
  )
}

const PAGE_SIZE = 24
const SEARCH_DEBOUNCE_MS = 220
const COLLAPSED_CATEGORY_LIMIT = 6
const MAX_MARKET_CACHE_ENTRIES = 8
const FRESH_CACHE_TTL_MS = 300_000
const STALE_CACHE_TTL_MS = 30_000
const EMPTY_CATEGORIES: readonly PluginMarketCategory[] = []

interface CachedMarketEntry {
  readonly result: PluginMarketSearchResult
  readonly items: readonly PluginMarketItem[]
  readonly cachedAt: number
}

const marketResultCache = new WeakMap<
  PluginMarketplaceViewProps['featureRequest'],
  Map<string, CachedMarketEntry>
>()

function readMarketCache(
  featureRequest: PluginMarketplaceViewProps['featureRequest'],
  key: string,
): CachedMarketEntry | undefined {
  const entry = marketResultCache.get(featureRequest)?.get(key)
  if (entry === undefined) return undefined
  if (!entry.result.fetchedAt) return entry
  const now = Date.now()
  const fetchedMs = Date.parse(entry.result.fetchedAt)
  if (Number.isFinite(fetchedMs) && now - fetchedMs < FRESH_CACHE_TTL_MS) return entry
  return now - entry.cachedAt < STALE_CACHE_TTL_MS ? entry : undefined
}

function writeMarketCache(
  featureRequest: PluginMarketplaceViewProps['featureRequest'],
  key: string,
  entry: CachedMarketEntry,
): void {
  let cache = marketResultCache.get(featureRequest)
  if (cache === undefined) {
    cache = new Map()
    marketResultCache.set(featureRequest, cache)
  }
  // Never combine cached results from different catalog snapshots.
  if (cache.values().next().value?.result.fetchedAt !== entry.result.fetchedAt) cache.clear()
  cache.delete(key)
  cache.set(key, entry)
  if (cache.size > MAX_MARKET_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

const CATEGORY_FRIENDLY_NAMES: Readonly<Record<string, { readonly en: string; readonly zh: string }>> = {
  ui: { en: 'UI', zh: '界面增强' },
  tools: { en: 'Tools', zh: '工具能力' },
  session: { en: 'Sessions', zh: '会话消息' },
  workflow: { en: 'Workflow', zh: '工作流' },
  dev: { en: 'Dev', zh: '开发工具' },
  model: { en: 'Models', zh: '模型接入' },
  usage: { en: 'Usage', zh: '用量计费' },
  memory: { en: 'Memory', zh: '记忆' },
  skill: { en: 'Skills', zh: '技能' },
  theme: { en: 'Themes', zh: '主题外观' },
  fun: { en: 'Fun', zh: '趣味' },
  notify: { en: 'Notify', zh: '通知提醒' },
  remote: { en: 'Remote', zh: '远程连接' },
  security: { en: 'Security', zh: '安全审计' },
  docs: { en: 'Docs', zh: '文档' },
  browser: { en: 'Browser', zh: '浏览器' },
  vision: { en: 'Vision', zh: '视觉多模态' },
  voice: { en: 'Voice', zh: '语音' },
  git: { en: 'Git', zh: 'Git' },
  identity: { en: 'Identity', zh: '身份通信' },
  market: { en: 'Market', zh: '市场' },
  agi: { en: 'AGI', zh: 'AGI 探索' },
  wsl: { en: 'WSL', zh: 'WSL' },
}

function formatCategoryLabel(id: string, label: PluginManagerBundle['title'], locale: string): string {
  const fromCatalog = localized(label, locale)
  if (fromCatalog !== undefined && fromCatalog.toLowerCase() !== id.toLowerCase()) return fromCatalog
  const known = CATEGORY_FRIENDLY_NAMES[id.toLowerCase()]
  if (known !== undefined) return locale === 'zh' ? known.zh : known.en
  return fromCatalog ?? id
}

export function PluginMarketplaceView(props: PluginMarketplaceViewProps): ReactElement {
  const { t, locale } = useI18n()
  const [queryInput, setQueryInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [category, setCategory] = useState<string>('')
  const [categoriesExpanded, setCategoriesExpanded] = useState(false)
  const [sort, setSort] = useState<PluginMarketSort>('popular')
  const [localRefreshToken, setLocalRefreshToken] = useState(0)
  const effectiveRefreshToken = (props.refreshToken ?? 0) + localRefreshToken
  const cacheKey = `${debouncedQuery}\0${category}\0${sort}`
  const queryKey = `${cacheKey}\0${effectiveRefreshToken}`
  const [fetched, setFetched] = useState<{
    readonly key: string
    readonly result: PluginMarketSearchResult
    readonly items: readonly PluginMarketItem[]
  }>()
  const [loadState, setLoadState] = useState<{
    readonly key: string
    readonly status: 'ready' | 'failed'
  }>()
  const [revalidatingKey, setRevalidatingKey] = useState<string>()
  const [pageState, setPageState] = useState<{ key: string; status: 'loading' | 'failed' }>()
  if (pageState && pageState.key !== queryKey) setPageState(undefined)
  const loadingMore = pageState?.key === queryKey && pageState.status === 'loading'
  const requestSeqRef = useRef(0)
  const lastExternalRefreshRef = useRef(props.refreshToken ?? 0)
  const refreshNextRef = useRef(false)
  const cachedEntry = useMemo(
    () => readMarketCache(props.featureRequest, cacheKey),
    [props.featureRequest, cacheKey],
  )
  const activeEntry = fetched?.key === cacheKey ? fetched : cachedEntry
  const failed = loadState?.key === queryKey && loadState.status === 'failed'
  const displayedEntry = activeEntry ?? (failed ? undefined : fetched)
  const result = displayedEntry?.result ?? fetched?.result
  const items = useMemo(() => displayedEntry?.items ?? [], [displayedEntry])
  const loading = loadState?.key !== queryKey
  const revalidating = revalidatingKey === queryKey

  useEffect(() => {
    const trimmed = queryInput.trim()
    if (trimmed === debouncedQuery) return
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [queryInput, debouncedQuery])

  const bundlesBySource = useMemo(() => {
    const map = new Map<string, PluginManagerBundle>()
    for (const bundle of props.bundles) {
      if (bundle.sourceId) map.set(bundle.sourceId, bundle)
      else if (bundle.update !== 'git') map.set('npm:' + bundle.name.toLowerCase(), bundle)
    }
    return map
  }, [props.bundles])

  // Catalog versions are hints only. Resolve one registry query at a time.
  const { updates, onCheckUpdate } = props
  useEffect(() => {
    if (Object.values(updates).some((info) => info.status === 'checking')) return
    for (const item of items) {
      const bundle = bundlesBySource.get(item.sourceId ?? pluginMarketKey(item))
      if (
        bundle?.update === 'registry' &&
        bundle.availability !== 'missing' &&
        !item.installSpec.includes('://') &&
        !updates[bundle.name] &&
        isNewerSemver(item.version, bundle.version)
      ) {
        void onCheckUpdate(bundle)
        break
      }
    }
  }, [items, bundlesBySource, updates, onCheckUpdate])

  const sortOptions = useMemo<readonly SelectMenuOption[]>(
    () => [
      { value: 'popular', label: t('plugins.market.sort.popular') },
      { value: 'stars', label: t('plugins.market.sort.stars') },
      { value: 'updated', label: t('plugins.market.sort.updated') },
      { value: 'name', label: t('plugins.market.sort.name') },
    ],
    [t],
  )
  const activeSortLabel =
    sortOptions.find((option) => option.value === sort)?.label ?? t('plugins.market.sort.popular')

  useEffect(() => {
    const seq = ++requestSeqRef.current
    const externalChanged = (props.refreshToken ?? 0) !== lastExternalRefreshRef.current
    lastExternalRefreshRef.current = props.refreshToken ?? 0
    const forceRefresh = refreshNextRef.current || externalChanged
    refreshNextRef.current = false

    const invalidate = (): void => {
      if (seq === requestSeqRef.current) requestSeqRef.current += 1
    }
    const currentKey = queryKey
    const currentCacheKey = cacheKey

    const cached = forceRefresh ? undefined : readMarketCache(props.featureRequest, currentCacheKey)
    if (cached) {
      setFetched({ key: currentCacheKey, result: cached.result, items: cached.items })
      setRevalidatingKey(undefined)
      setLoadState({ key: currentKey, status: 'ready' })
      return invalidate
    }

    const search = (mode: 'cached' | 'refresh' | 'wait'): Promise<unknown> =>
      props.featureRequest<unknown>({
        type: 'plugin.market.search',
        requestId: newRequestId(),
        payload: {
          ...(debouncedQuery === '' ? {} : { query: debouncedQuery }),
          ...(category === '' ? {} : { category }),
          sort,
          offset: 0,
          limit: PAGE_SIZE,
          ...(mode === 'refresh' ? { refresh: true } : {}),
          ...(mode === 'wait' ? { waitForRefresh: true } : {}),
        },
      })
    void search(forceRefresh ? 'refresh' : 'cached')
      .then(async (raw) => {
        if (requestSeqRef.current !== seq) return
        const initial = marketResultsOf(raw)
        if (!initial?.available) {
          setRevalidatingKey(undefined)
          setLoadState({ key: currentKey, status: 'failed' })
          return
        }
        const first = mergeMarketItems([], initial.items)
        if (forceRefresh) marketResultCache.delete(props.featureRequest)
        if (!initial.refreshing || forceRefresh) {
          writeMarketCache(props.featureRequest, currentCacheKey, {
            result: initial,
            items: first,
            cachedAt: Date.now(),
          })
          setFetched({ key: currentCacheKey, result: initial, items: first })
          setRevalidatingKey(undefined)
          setLoadState({ key: currentKey, status: 'ready' })
          return
        }
        // Serve the stale snapshot right away so category/sort switches and pagination stay responsive.
        setFetched({ key: currentCacheKey, result: initial, items: first })
        setLoadState({ key: currentKey, status: 'ready' })
        setRevalidatingKey(currentKey)
        try {
          const refreshed = marketResultsOf(await search('wait'))
          if (requestSeqRef.current !== seq) return
          if (refreshed?.available && (!initial.fetchedAt || refreshed.fetchedAt !== initial.fetchedAt)) {
            const freshItems = mergeMarketItems([], refreshed.items)
            marketResultCache.delete(props.featureRequest)
            writeMarketCache(props.featureRequest, currentCacheKey, {
              result: refreshed,
              items: freshItems,
              cachedAt: Date.now(),
            })
            setFetched({ key: currentCacheKey, result: refreshed, items: freshItems })
          }
        } catch {
          // A silent background refresh failure must not interrupt active browsing or category switching.
        } finally {
          if (requestSeqRef.current === seq) setRevalidatingKey(undefined)
        }
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) return
        setRevalidatingKey(undefined)
        setLoadState({ key: currentKey, status: 'failed' })
      })
    return invalidate
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey])

  const loadMore = (): void => {
    if (loading || loadingMore || result?.nextOffset === undefined) return
    const nextOffset = result.nextOffset
    const seq = requestSeqRef.current
    setPageState({ key: queryKey, status: 'loading' })
    void props
      .featureRequest<unknown>({
        type: 'plugin.market.search',
        requestId: newRequestId(),
        payload: {
          ...(debouncedQuery === '' ? {} : { query: debouncedQuery }),
          ...(category === '' ? {} : { category }),
          sort,
          offset: nextOffset,
          limit: PAGE_SIZE,
        },
      })
      .then((raw) => {
        if (requestSeqRef.current !== seq) return
        const parsed = marketResultsOf(raw)
        if (!parsed?.available || (parsed.nextOffset !== undefined && parsed.nextOffset <= nextOffset)) {
          setPageState({ key: queryKey, status: 'failed' })
          return
        }
        if (parsed.fetchedAt !== result.fetchedAt) {
          // Restart the query rather than mixing pages from different catalogs.
          marketResultCache.delete(props.featureRequest)
          setLocalRefreshToken((value) => value + 1)
          return
        }
        const merged = mergeMarketItems(items, parsed.items)
        writeMarketCache(props.featureRequest, cacheKey, {
          result: parsed,
          items: merged,
          cachedAt: Date.now(),
        })
        setFetched({ key: cacheKey, result: parsed, items: merged })
        setPageState(undefined)
      })
      .catch(() => {
        if (requestSeqRef.current === seq) setPageState({ key: queryKey, status: 'failed' })
      })
  }

  const refreshMarket = (): void => {
    refreshNextRef.current = true
    setLocalRefreshToken((value) => value + 1)
  }

  const categoryLabels = useMemo(() => {
    const map = new Map<string, string>()
    for (const entry of result?.categories ?? []) {
      map.set(entry.id, formatCategoryLabel(entry.id, entry.label, locale))
    }
    return map
  }, [locale, result?.categories])

  const allCategories = result?.categories ?? EMPTY_CATEGORIES
  const visibleCategories = useMemo(() => {
    if (categoriesExpanded || allCategories.length <= COLLAPSED_CATEGORY_LIMIT) return allCategories
    const top = allCategories.slice(0, COLLAPSED_CATEGORY_LIMIT)
    if (category !== '' && !top.some((entry) => entry.id === category)) {
      const selected = allCategories.find((entry) => entry.id === category)
      if (selected !== undefined) return [...top, selected]
    }
    return top
  }, [allCategories, categoriesExpanded, category])
  const hiddenCategoryCount = Math.max(0, allCategories.length - visibleCategories.length)

  return (
    <div className="dsh-plugin-market" aria-busy={loading}>
      <div className="dsh-plugin-market__controls">
        <div className="dsh-plugin-search-field">
          <Icon name="search" className="dsh-plugin-search-field__icon" />
          <input
            type="search"
            maxLength={256}
            value={queryInput}
            aria-label={t('plugins.market.searchAria')}
            placeholder={t('plugins.market.searchPlaceholder')}
            onChange={(event) => setQueryInput(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') setDebouncedQuery(queryInput.trim())
            }}
          />
          {queryInput.length > 0 ? (
            <button
              type="button"
              className="dsh-plugin-search-field__clear"
              aria-label={t('plugins.searchClear')}
              onClick={() => {
                setQueryInput('')
                setDebouncedQuery('')
              }}
            >
              <Icon name="close" />
            </button>
          ) : null}
        </div>
        <div className="dsh-plugin-market__sort-row">
          <SelectMenu
            className="dsh-plugin-market__sort-picker"
            density="compact"
            placement="below"
            label={activeSortLabel}
            ariaLabel={t('plugins.market.sortAria')}
            title={t('plugins.market.sortAria')}
            value={sort}
            options={sortOptions}
            onChange={(next) => setSort(next as PluginMarketSort)}
          />
        </div>
      </div>

      {result !== undefined && allCategories.length > 0 ? (
        <div
          className="dsh-plugin-market__categories"
          role="group"
          aria-label={t('plugins.market.categoriesAria')}
        >
          <button
            type="button"
            className={`dsh-plugin-chip${category === '' ? ' dsh-plugin-chip--active' : ''}`}
            aria-pressed={category === ''}
            onClick={() => setCategory('')}
          >
            <span>{t('plugins.market.allCategories')}</span>
            <span className="dsh-plugin-chip__count">{formatCompactCount(result.totalCatalog)}</span>
          </button>
          {visibleCategories.map((entry) => {
            const active = category === entry.id
            return (
              <button
                key={entry.id}
                type="button"
                className={`dsh-plugin-chip${active ? ' dsh-plugin-chip--active' : ''}`}
                aria-pressed={active}
                onClick={() => setCategory(active ? '' : entry.id)}
              >
                <span>{categoryLabels.get(entry.id) ?? entry.id}</span>
                <span className="dsh-plugin-chip__count">{formatCompactCount(entry.count)}</span>
              </button>
            )
          })}
          {hiddenCategoryCount > 0 || categoriesExpanded ? (
            <button
              type="button"
              className="dsh-plugin-chip dsh-plugin-chip--more"
              onClick={() => setCategoriesExpanded((current) => !current)}
            >
              <span>
                {categoriesExpanded
                  ? t('plugins.market.lessCategories')
                  : t('plugins.market.moreCategories', { count: hiddenCategoryCount })}
              </span>
            </button>
          ) : null}
        </div>
      ) : null}

      {(loading || revalidating) && items.length > 0 ? (
        <span role="status" className="dsh-optional-bundles__muted">
          {t('plugins.market.loading')}
        </span>
      ) : null}
      {loading && items.length === 0 ? (
        <div className="dsh-plugin-market__skeletons" role="status" aria-label={t('plugins.market.loading')}>
          <span className="dsh-plugin-market__sr-only">{t('plugins.market.loading')}</span>
          {[0, 1, 2, 3].map((slot) => (
            <div key={slot} className="dsh-plugin-market__skeleton" aria-hidden="true">
              <div className="dsh-plugin-market__skeleton-line dsh-plugin-market__skeleton-line--title" />
              <div className="dsh-plugin-market__skeleton-line dsh-plugin-market__skeleton-line--meta" />
              <div className="dsh-plugin-market__skeleton-line dsh-plugin-market__skeleton-line--desc" />
            </div>
          ))}
        </div>
      ) : null}

      {failed && activeEntry ? <p role="alert">{t('plugins.market.refreshFailed')}</p> : null}
      {failed && !activeEntry ? (
        <div className="dsh-plugin-market__empty" role="alert">
          <Icon name="alert" className="dsh-plugin-market__empty-icon" />
          <p>{t('plugins.market.loadFailed')}</p>
          <div className="dsh-plugin-market__empty-actions">
            <button
              type="button"
              className="dsh-button dsh-button--secondary dsh-button--compact"
              onClick={refreshMarket}
            >
              {t('plugins.bundles.retry')}
            </button>
            {props.onOpenManualInstall === undefined ? null : (
              <button
                type="button"
                className="dsh-button dsh-button--secondary dsh-button--compact"
                onClick={props.onOpenManualInstall}
              >
                {t('plugins.add')}
              </button>
            )}
          </div>
        </div>
      ) : null}

      {!loading && !failed && items.length === 0 ? (
        <div className="dsh-plugin-market__empty" role="status">
          <Icon name="search" className="dsh-plugin-market__empty-icon" />
          <p>{t('plugins.market.noMatch')}</p>
        </div>
      ) : null}

      {items.length > 0 ? (
        <>
          <ul className="dsh-plugin-market__grid" aria-label={t('plugins.market.listAria')}>
            {items.map((item) => {
              const title = localized(item.title, locale) ?? item.name
              const description = localized(item.description, locale)
              const registry = !item.installSpec.includes('://')
              const installed = bundlesBySource.get(item.sourceId ?? pluginMarketKey(item))
              const source = registry ? 'npm' : /\.(tgz|tar\.gz)$/iu.test(item.installSpec) ? 'tar.gz' : 'Git'
              const isInstalled = installed !== undefined && installed.availability !== 'missing'
              const installedIcon =
                installed?.icon ??
                installed?.rows
                  .map(
                    (row) =>
                      row.meta?.icon ??
                      (row.entryId ? props.pluginsByEntryId.get(row.entryId)?.meta?.icon : undefined),
                  )
                  .find(Boolean)
              const info =
                registry && isInstalled && installed.update === 'registry'
                  ? updates[installed.name]
                  : undefined
              const target =
                info?.status === 'available' && isNewerSemver(info.version, installed?.version)
                  ? info.version
                  : undefined
              const busy = props.busyKey === item.name || props.installBusy
              const categoryLabel =
                item.category === undefined ? undefined : (categoryLabels.get(item.category) ?? item.category)

              return (
                <li key={pluginMarketKey(item)} className="dsh-plugin-market__card">
                  <div className="dsh-plugin-market__card-top">
                    <MarketIcon
                      item={item}
                      installedIcon={installedIcon}
                      featureRequest={props.featureRequest}
                    />
                    <div className="dsh-plugin-market__card-heading">
                      <div className="dsh-plugin-market__card-title-row">
                        <strong title={title}>{title}</strong>
                        {item.homepageUrl === undefined ? null : (
                          <a
                            className="dsh-plugin-market__homepage"
                            href={item.homepageUrl}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={t('plugins.market.openHomepage', { name: title })}
                            title={t('plugins.market.openHomepage', { name: title })}
                          >
                            <Icon name="external-link" />
                          </a>
                        )}
                      </div>
                      <div className="dsh-plugin-market__card-meta">
                        <span title={item.installSpec}>{source}</span>
                        {item.author === undefined ? null : (
                          <span className="dsh-plugin-market__author">{item.author}</span>
                        )}
                        {item.version === undefined ? null : (
                          <span className="dsh-plugin-market__version">v{item.version}</span>
                        )}
                        {item.downloads === undefined ? null : (
                          <span
                            className="dsh-plugin-market__stat"
                            title={t('plugins.market.downloadsTitle', { count: item.downloads })}
                          >
                            <Icon name="arrow-down" />
                            <span>{formatCompactCount(item.downloads)}</span>
                          </span>
                        )}
                        {item.stars === undefined ? null : (
                          <span
                            className="dsh-plugin-market__stat"
                            title={t('plugins.market.starsTitle', { count: item.stars })}
                          >
                            <Icon name="star" />
                            <span>{formatCompactCount(item.stars)}</span>
                          </span>
                        )}
                      </div>
                    </div>
                    <div
                      className={
                        isInstalled ? 'dsh-plugin-market__card-status' : 'dsh-plugin-market__card-action'
                      }
                    >
                      {info?.held && <ReleaseWait held={info.held} />}
                      {isInstalled && target !== undefined && props.onUpdateBundle !== undefined ? (
                        <button
                          type="button"
                          className="dsh-button dsh-button--primary dsh-button--compact dsh-plugin-update-btn"
                          disabled={busy}
                          onClick={() => props.onUpdateBundle?.(installed, target, info?.registry)}
                        >
                          <Icon name="arrow-up" />
                          <span>{t('plugins.manager.update.toVersion', { version: target })}</span>
                        </button>
                      ) : isInstalled ? (
                        <span className="dsh-plugin-badge dsh-plugin-badge--installed">
                          <Icon name="check" />
                          <span>{t('plugins.market.installed')}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          className="dsh-button dsh-button--secondary dsh-button--compact dsh-plugin-market__install-btn"
                          disabled={busy || props.onInstallMarketItem === undefined}
                          onClick={() => props.onInstallMarketItem?.(item)}
                        >
                          {t('plugins.manager.install.action')}
                        </button>
                      )}
                    </div>
                  </div>
                  {description === undefined ? null : (
                    <p className="dsh-plugin-market__card-desc" title={description}>
                      {description}
                    </p>
                  )}
                  {categoryLabel !== undefined || item.name !== title ? (
                    <div className="dsh-plugin-market__card-footer">
                      {categoryLabel === undefined ? null : (
                        <span className="dsh-plugin-badge">{categoryLabel}</span>
                      )}
                      {item.name !== title ? (
                        <span className="dsh-plugin-market__pkg-name" title={item.name}>
                          {item.name}
                        </span>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              )
            })}
          </ul>

          <div className="dsh-plugin-market__footer">
            <span className="dsh-optional-bundles__muted">
              {t('plugins.market.showingCount', {
                shown: items.length,
                total: result?.total ?? items.length,
              })}
            </span>
            {pageState?.key === queryKey && pageState.status === 'failed' ? (
              <span role="alert">{t('plugins.market.pageFailed')}</span>
            ) : null}
            {result?.nextOffset === undefined ? null : (
              <button
                type="button"
                className="dsh-button dsh-button--secondary dsh-button--compact"
                disabled={loading || loadingMore}
                onClick={loadMore}
              >
                {loadingMore ? t('plugins.market.loadingMore') : t('plugins.market.loadMore')}
              </button>
            )}
          </div>
        </>
      ) : null}
    </div>
  )
}
