import type {
  PluginManagerBundle,
  PluginMarketCategory,
  PluginMarketItem,
  PluginMarketSearchResult,
  PluginMarketSort,
} from '@dsh-vscode/domain'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { SelectMenu, type SelectMenuOption } from '../../components/common/SelectMenu.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import {
  formatCompactCount,
  isNewerSemver,
  localized,
  marketResultsOf,
  newRequestId,
} from './optional-bundle-model.js'

export interface PluginMarketplaceViewProps {
  readonly bundles: readonly PluginManagerBundle[]
  readonly busyKey: string | undefined
  readonly installBusy: boolean
  readonly refreshToken?: number | undefined
  readonly featureRequest: <T>(request: FeatureRequest) => Promise<T>
  readonly onInstallMarketItem?: ((item: PluginMarketItem) => void) | undefined
  readonly onUpdateBundle?: ((bundle: PluginManagerBundle, version: string) => void) | undefined
  readonly onOpenManualInstall?: (() => void) | undefined
  readonly onDiscoveredVersions?: ((versions: ReadonlyMap<string, string>) => void) | undefined
}

const PAGE_SIZE = 24
const SEARCH_DEBOUNCE_MS = 220
const COLLAPSED_CATEGORY_LIMIT = 6
const MAX_MARKET_CACHE_ENTRIES = 8
const EMPTY_CATEGORIES: readonly PluginMarketCategory[] = []

interface CachedMarketEntry {
  readonly result: PluginMarketSearchResult
  readonly items: readonly PluginMarketItem[]
}

const marketResultCache = new WeakMap<
  PluginMarketplaceViewProps['featureRequest'],
  Map<string, CachedMarketEntry>
>()

function readMarketCache(
  featureRequest: PluginMarketplaceViewProps['featureRequest'],
  key: string,
): CachedMarketEntry | undefined {
  return marketResultCache.get(featureRequest)?.get(key)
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
  const [loadingMore, setLoadingMore] = useState(false)
  const requestSeqRef = useRef(0)
  const lastExternalRefreshRef = useRef(props.refreshToken ?? 0)
  const refreshNextRef = useRef(false)
  const cachedEntry =
    effectiveRefreshToken === 0 ? readMarketCache(props.featureRequest, cacheKey) : undefined
  const activeEntry = fetched?.key === queryKey ? fetched : cachedEntry
  const result = activeEntry?.result ?? fetched?.result
  const items = activeEntry?.items ?? fetched?.items ?? []
  const loading = activeEntry === undefined && loadState?.key !== queryKey
  const failed = loadState?.key === queryKey && loadState.status === 'failed'

  useEffect(() => {
    const trimmed = queryInput.trim()
    if (trimmed === debouncedQuery) return
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [queryInput, debouncedQuery])

  const bundlesByName = useMemo(() => {
    const map = new Map<string, PluginManagerBundle>()
    for (const bundle of props.bundles) {
      map.set(bundle.name.toLowerCase(), bundle)
    }
    return map
  }, [props.bundles])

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
    const currentKey = queryKey
    const currentCacheKey = cacheKey

    if (
      !forceRefresh &&
      effectiveRefreshToken === 0 &&
      readMarketCache(props.featureRequest, currentCacheKey) !== undefined
    ) {
      return
    }

    void props
      .featureRequest<unknown>({
        type: 'plugin.market.search',
        requestId: newRequestId(),
        payload: {
          ...(debouncedQuery === '' ? {} : { query: debouncedQuery }),
          ...(category === '' ? {} : { category }),
          sort,
          offset: 0,
          limit: PAGE_SIZE,
          ...(forceRefresh ? { refresh: true } : {}),
        },
      })
      .then((raw) => {
        if (requestSeqRef.current !== seq) return
        const parsed = marketResultsOf(raw)
        if (parsed === undefined || !parsed.available) {
          setLoadState({ key: currentKey, status: 'failed' })
          return
        }
        writeMarketCache(props.featureRequest, currentCacheKey, { result: parsed, items: parsed.items })
        setFetched({ key: currentKey, result: parsed, items: parsed.items })
        setLoadState({ key: currentKey, status: 'ready' })
        if (props.onDiscoveredVersions !== undefined) {
          const discovered = new Map<string, string>()
          for (const item of parsed.items) {
            if (item.version !== undefined) discovered.set(item.name.toLowerCase(), item.version)
          }
          if (discovered.size > 0) props.onDiscoveredVersions(discovered)
        }
      })
      .catch(() => {
        if (requestSeqRef.current !== seq) return
        setLoadState({ key: currentKey, status: 'failed' })
      })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey])

  const loadMore = (): void => {
    if (loading || loadingMore || result?.nextOffset === undefined) return
    const nextOffset = result.nextOffset
    const seq = requestSeqRef.current
    setLoadingMore(true)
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
        if (parsed === undefined || !parsed.available) return
        const existing = new Set(items.map((entry) => entry.name.toLowerCase()))
        const appended = parsed.items.filter((entry) => !existing.has(entry.name.toLowerCase()))
        const merged = [...items, ...appended]
        writeMarketCache(props.featureRequest, cacheKey, { result: parsed, items: merged })
        setFetched({ key: queryKey, result: parsed, items: merged })
      })
      .catch(() => undefined)
      .finally(() => {
        if (requestSeqRef.current === seq) setLoadingMore(false)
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

      {failed ? (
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

      {!failed && items.length > 0 ? (
        <>
          <ul className="dsh-plugin-market__grid" aria-label={t('plugins.market.listAria')}>
            {items.map((item) => {
              const title = localized(item.title, locale) ?? item.name
              const description = localized(item.description, locale)
              const installed = bundlesByName.get(item.name.toLowerCase())
              const isInstalled = installed !== undefined && installed.availability !== 'missing'
              const hasUpdate =
                isInstalled &&
                installed.update === 'registry' &&
                item.version !== undefined &&
                isNewerSemver(item.version, installed.version)
              const busy = props.busyKey === item.name || props.installBusy
              const categoryLabel =
                item.category === undefined ? undefined : (categoryLabels.get(item.category) ?? item.category)

              return (
                <li key={item.name} className="dsh-plugin-market__card">
                  <div className="dsh-plugin-market__card-top">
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
                    <div className="dsh-plugin-market__card-action">
                      {hasUpdate && item.version !== undefined && props.onUpdateBundle !== undefined ? (
                        <button
                          type="button"
                          className="dsh-button dsh-button--primary dsh-button--compact dsh-plugin-update-btn"
                          disabled={busy}
                          onClick={() => props.onUpdateBundle?.(installed, item.version as string)}
                        >
                          <Icon name="arrow-up" />
                          <span>{t('plugins.manager.update.action')}</span>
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
            {result?.nextOffset === undefined ? null : (
              <button
                type="button"
                className="dsh-button dsh-button--secondary dsh-button--compact"
                disabled={loadingMore}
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
