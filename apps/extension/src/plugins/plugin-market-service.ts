import { createHash } from 'node:crypto'
import { pluginMarketKey } from '@dsh-vscode/domain'
import type {
  PluginLocalizedText,
  PluginMarketCategory,
  PluginMarketItem,
  PluginMarketSearchQuery,
  PluginMarketSearchResult,
  PluginMarketSort,
} from '@dsh-vscode/domain'

const DEFAULT_CATALOG_SOURCES = [
  'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/plugins.json',
  'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json',
  'https://dshmarket.com/index.json',
  'https://awesome-dsh-plugin.com/plugins.json',
] as const

const CACHE_TTL_MS = 5 * 60_000
const FETCH_TIMEOUT_MS = 12_000
const MAX_RESPONSE_BYTES = 24 * 1024 * 1024
const MAX_REDIRECTS = 3
const DEFAULT_LIMIT = 24
const MAX_LIMIT = 60
const MAX_CATALOG_ITEMS = 50_000
const MAX_CATEGORIES = 64

export type MarketFetch = (input: string, init?: RequestInit) => Promise<Response>

interface CachedCatalog {
  readonly icons: ReadonlyMap<string, string>
  readonly fetchedAt: string
  readonly expiresAt: number
  readonly items: readonly PluginMarketItem[]
  readonly categories: readonly PluginMarketCategory[]
}

export interface PluginMarketServiceOptions {
  readonly sources?: readonly string[]
  readonly fetchImpl?: MarketFetch
  readonly now?: () => number
}

/**
 * Extension Host reader for public DSH community plugin marketplace catalogs.
 * Webviews never fetch external URLs directly; all network I/O, bounds checks,
 * and schema sanitization happen here before returning safe bounded DTOs.
 */
export class PluginMarketService {
  private readonly sources: readonly string[]
  private readonly fetchImpl: MarketFetch
  private readonly now: () => number
  private cache: CachedCatalog | undefined
  private readonly iconCache = new Map<string, Promise<string | null>>()
  private readonly iconWorkers = Array.from({ length: 4 }, () => Promise.resolve())
  private nextWorker = 0
  private lastSearch?: {
    readonly catalog: CachedCatalog
    readonly key: string
    readonly matches: readonly PluginMarketItem[]
  }
  private inFlight: Promise<CachedCatalog> | undefined

  public constructor(options: PluginMarketServiceOptions = {}) {
    this.sources = options.sources ?? DEFAULT_CATALOG_SOURCES
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
  }

  /** Only resolve IDs issued by the active catalog, never a Webview-supplied URL. */
  public async icon(id: string, signal?: AbortSignal): Promise<string | null> {
    const url = this.cache?.icons.get(id)
    if (!url) return null
    const cached = this.iconCache.get(id)
    if (cached) return awaitRaceAbort(cached, signal)
    const slot = this.nextWorker++ % this.iconWorkers.length
    const pending = (this.iconWorkers[slot] ?? Promise.resolve())
      .then(() => fetchMarketIcon(url, this.fetchImpl))
      .catch(() => null)
    this.iconWorkers[slot] = pending.then(() => undefined)
    this.iconCache.set(id, pending)
    if (this.iconCache.size > 96) {
      const oldest = this.iconCache.keys().next().value
      if (oldest !== undefined) this.iconCache.delete(oldest)
    }
    return awaitRaceAbort(pending, signal)
  }

  public async search(
    query: PluginMarketSearchQuery,
    signal?: AbortSignal,
  ): Promise<PluginMarketSearchResult> {
    let catalog: CachedCatalog
    try {
      catalog = await this.loadCatalog(query.refresh === true, signal)
    } catch (error) {
      if (signal?.aborted) throw error
      return {
        available: false,
        total: 0,
        totalCatalog: 0,
        categories: [],
        items: [],
        error: 'network',
      }
    }
    signal?.throwIfAborted()

    const categoryFilter = query.category?.trim()
    const rawQuery = (query.query?.trim().toLowerCase() ?? '')
      .replace(/^(?:git\+)?https:\/\/github\.com\/|^github:/u, '')
      .replace(/\.git\/?$/u, '')
    const tokens = rawQuery === '' ? [] : rawQuery.split(/\s+/u).filter((token) => token.length > 0)
    const sort: PluginMarketSort = query.sort ?? 'popular'
    const limit = Math.min(Math.max(1, Math.trunc(query.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
    const offset = Math.max(0, Math.trunc(query.offset ?? 0))

    // Consecutive pages share a filtered ordering only while the catalog snapshot is unchanged.
    const key = JSON.stringify([tokens, categoryFilter, sort])
    if (this.lastSearch?.catalog !== catalog || this.lastSearch.key !== key) {
      const matches = catalog.items.filter((item) => {
        if (categoryFilter && item.category !== categoryFilter) return false
        return tokens.length === 0 || matchesQuery(item, tokens)
      })
      matches.sort((left, right) => compareMarketItems(left, right, sort))
      this.lastSearch = { catalog, key, matches }
    }
    const { matches } = this.lastSearch

    const total = matches.length
    const pageItems = matches.slice(offset, offset + limit)
    const nextOffset = offset + pageItems.length < total ? offset + pageItems.length : undefined

    return {
      available: true,
      total,
      totalCatalog: catalog.items.length,
      categories: catalog.categories,
      items: pageItems.map((item) =>
        item.installSpec.includes('://')
          ? { ...item, sourceId: createHash('sha256').update(pluginMarketKey(item)).digest('hex') }
          : item,
      ),
      ...(nextOffset === undefined ? {} : { nextOffset }),
      fetchedAt: catalog.fetchedAt,
    }
  }

  private async loadCatalog(forceRefresh: boolean, signal?: AbortSignal): Promise<CachedCatalog> {
    const currentNow = this.now()
    if (!forceRefresh && this.cache !== undefined && this.cache.expiresAt > currentNow) return this.cache
    if (!forceRefresh && this.inFlight !== undefined) return awaitRaceAbort(this.inFlight, signal)

    const task = this.fetchFirstAvailableCatalog()
      .then((loaded) => {
        if (this.inFlight === task) {
          this.cache = loaded
          this.iconCache.clear()
        }
        return loaded
      })
      .finally(() => {
        if (this.inFlight === task) this.inFlight = undefined
      })
    this.inFlight = task
    return awaitRaceAbort(task, signal)
  }

  private async fetchFirstAvailableCatalog(): Promise<CachedCatalog> {
    let lastError: unknown
    for (const source of this.sources) {
      try {
        const payload = await fetchSafeJson(source, this.fetchImpl)
        const icons = new Map<string, string>()
        const parsed = parseMarketCatalogDocument(payload, icons)
        if (parsed.items.length > 0) {
          const timestamp = this.now()
          return {
            fetchedAt: new Date(timestamp).toISOString(),
            expiresAt: timestamp + CACHE_TTL_MS,
            icons,
            items: parsed.items,
            categories: parsed.categories,
          }
        }
      } catch (error) {
        lastError = error
      }
    }
    throw toError(lastError, 'Unable to load any plugin marketplace catalog.')
  }
}

function toError(value: unknown, fallbackMessage: string): Error {
  if (value instanceof Error) return value
  return new Error(typeof value === 'string' && value.trim() !== '' ? value : fallbackMessage)
}

async function awaitRaceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (signal === undefined) return promise
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(toError(signal.reason, 'Aborted'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(toError(error, 'Marketplace request failed.'))
      },
    )
  })
}

async function fetchSafeJson(initialUrl: string, fetchImpl: MarketFetch): Promise<unknown> {
  let currentUrl = validateHttpsUrl(initialUrl)
  if (currentUrl === undefined) throw new Error('Invalid marketplace source URL.')

  const timeoutSignal = AbortSignal.timeout(FETCH_TIMEOUT_MS)
  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const response = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        accept: 'application/json',
        'user-agent': 'dsh-coding-for-vscode',
      },
      signal: timeoutSignal,
    })
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location')
      if (location === null || redirectCount === MAX_REDIRECTS) throw new Error('Too many redirects.')
      const nextUrl = resolveHttpsRedirect(currentUrl, location)
      if (nextUrl === undefined) throw new Error('Disallowed marketplace redirect.')
      currentUrl = nextUrl
      continue
    }
    if (!response.ok) throw new Error(`Marketplace request failed (${response.status}).`)
    const contentLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES)
      throw new Error('Marketplace catalog exceeds maximum size.')
    const text = (await readBoundedBytes(response, MAX_RESPONSE_BYTES)).toString('utf8')
    return JSON.parse(text) as unknown
  }
  throw new Error('Marketplace redirect limit reached.')
}

async function readBoundedBytes(response: Response, maxBytes: number): Promise<Buffer> {
  if (!response.body) throw new Error('Empty marketplace response.')
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const step = await reader.read()
      if (step.done) break
      total += step.value.byteLength
      if (total > maxBytes) {
        await reader.cancel()
        throw new Error('Marketplace catalog too large.')
      }
      chunks.push(step.value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks)
}

function githubAvatarUrl(homepage: string | undefined): string | undefined {
  // Use the repository owner, never arbitrary display text from the author field.
  const owner = githubRepository(homepage)?.split('/')[0]
  if (!owner || !/^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/u.test(owner)) return undefined
  return `https://avatars.githubusercontent.com/${owner}?s=64`
}

function registerImage(icons: Map<string, string>, url: string | undefined): string | undefined {
  if (!url) return undefined
  const id = createHash('sha256').update(url).digest('hex')
  icons.set(id, url)
  return id
}

function marketIconUrl(value: unknown, homepage: string | undefined): string | undefined {
  const repo = githubRepository(homepage)
  if (!repo || typeof value !== 'string' || value.length > 2048) return undefined
  const raw = value.replace(
    /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/raw\//iu,
    'https://raw.githubusercontent.com/$1/',
  )
  const url = validateHttpsUrl(raw)
  if (!url?.toLowerCase().startsWith('https://raw.githubusercontent.com/' + repo + '/')) return undefined
  return /^[^?#]+\.(?:png|jpe?g|webp)$/iu.test(url) ? url : undefined
}

async function fetchMarketIcon(url: string, fetchImpl: MarketFetch): Promise<string | null> {
  const max = 192 * 1024 - 32
  const response = await fetchImpl(url, {
    redirect: 'error',
    credentials: 'omit',
    signal: AbortSignal.timeout(5000),
  })
  if (!response.ok || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel()
    return null
  }
  const bytes = await readBoundedBytes(response, max)
  let mime: string
  if (bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') mime = 'image/png'
  else if (bytes.subarray(0, 3).toString('hex') === 'ffd8ff') mime = 'image/jpeg'
  else if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP')
    mime = 'image/webp'
  else return null
  return 'data:' + mime + ';base64,' + bytes.toString('base64')
}

export function parseMarketCatalogDocument(
  document: unknown,
  icons = new Map<string, string>(),
): {
  readonly items: readonly PluginMarketItem[]
  readonly categories: readonly PluginMarketCategory[]
} {
  const root = asRecord(document)
  const categoryLabels = new Map<string, PluginLocalizedText>()

  if (root !== undefined) {
    collectCategoryLabels(root.categories, categoryLabels)
    const metadata = asRecord(root.metadata)
    if (metadata !== undefined) collectCategoryLabels(metadata.categories, categoryLabels)
  }

  const rawEntries = extractRawEntries(document, root)
  const bySource = new Map<string, PluginMarketItem>()

  for (const [fallbackKey, rawEntry] of rawEntries) {
    if (bySource.size >= MAX_CATALOG_ITEMS) break
    const parsed = parseMarketEntry(rawEntry, fallbackKey, icons)
    if (parsed === undefined) continue
    const key = pluginMarketKey(parsed)
    const existing = bySource.get(key)
    if (!existing || preferListing(parsed, existing)) bySource.set(key, parsed)
  }

  const items = [...bySource.values()]

  const categoryCounts = new Map<string, number>()
  for (const item of items) {
    if (item.category !== undefined) {
      categoryCounts.set(item.category, (categoryCounts.get(item.category) ?? 0) + 1)
    }
  }

  const categories: PluginMarketCategory[] = [...categoryCounts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MAX_CATEGORIES)
    .map(([id, count]) => ({
      id,
      label: categoryLabels.get(id) ?? id,
      count,
    }))

  return { items, categories }
}

function collectCategoryLabels(value: unknown, target: Map<string, PluginLocalizedText>): void {
  if (Array.isArray(value)) {
    for (const entry of value) {
      const record = asRecord(entry)
      if (record === undefined) continue
      const id = cleanSafeLabel(record.id ?? record.key ?? record.name)
      if (id === undefined) continue
      const label = parseLocalizedText(record.title ?? record.label ?? record.name)
      if (label !== undefined) target.set(id, label)
    }
    return
  }
  const record = asRecord(value)
  if (record === undefined) return
  for (const [key, entry] of Object.entries(record)) {
    const id = cleanSafeLabel(key)
    if (id === undefined) continue
    const entryRecord = asRecord(entry)
    const label =
      entryRecord === undefined
        ? parseLocalizedText(entry)
        : parseLocalizedText(entryRecord.title ?? entryRecord.label ?? entryRecord.name)
    if (label !== undefined) target.set(id, label)
  }
}

function extractRawEntries(
  document: unknown,
  root: Record<string, unknown> | undefined,
): readonly (readonly [string | undefined, unknown])[] {
  if (Array.isArray(document)) return document.map((entry) => [undefined, entry] as const)
  if (root === undefined) return []
  for (const field of ['plugins', 'entries', 'items'] as const) {
    const candidate = root[field]
    if (Array.isArray(candidate)) return candidate.map((entry) => [undefined, entry] as const)
    const record = asRecord(candidate)
    if (record !== undefined) return Object.entries(record)
  }
  return []
}

function parseMarketEntry(
  raw: unknown,
  fallbackKey: string | undefined,
  icons: Map<string, string>,
): PluginMarketItem | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const versionInfo = extractLatestVersionInfo(record)
  const repositoryUrl =
    validateHttpsUrl(record.url) ??
    validateHttpsUrl(record.repository) ??
    validateHttpsUrl(asRecord(record.repository)?.url)
  const homepageUrl = repositoryUrl ?? validateHttpsUrl(record.homepage)
  const declared = record.npm ?? record.packageName ?? record.package ?? versionInfo.npmName
  const explicit = record.installSpec ?? record.spec ?? versionInfo.installSpec
  const installSpec = resolveInstallSpec(declared, explicit, record.tarball, homepageUrl)
  if (installSpec === undefined) return undefined

  const rawName = isNpmSpec(installSpec)
    ? installSpec.replace(/@[^@/]+$/u, '')
    : cleanSafeLabel(record.name ?? record.id ?? fallbackKey)
  if (rawName === undefined) return undefined

  const title =
    parseLocalizedText(record.title ?? record.displayName) ?? cleanSafeLabel(record.name) ?? rawName
  const description = parseDescription(record)
  const version = cleanBounded(
    versionInfo.version ?? record.version ?? record.latestVersion ?? record.npmVersion,
    128,
  )
  const author = extractAuthor(record)
  const category = cleanSafeLabel(
    Array.isArray(record.category)
      ? record.category[0]
      : (record.category ?? (Array.isArray(record.categories) ? record.categories[0] : undefined)),
  )
  const labels = extractLabels(record)
  const sortValues = asRecord(record.sortValues)
  const downloads = extractCount(
    record.downloads ??
      record.npmDownloads ??
      record.monthlyDownloads ??
      record.weeklyDownloads ??
      sortValues?.downloads,
    1_000_000_000,
  )
  const stars = extractCount(
    record.stars ?? record.githubStars ?? record.stargazers ?? sortValues?.stars,
    100_000_000,
  )
  const updatedAt = cleanBounded(
    record.updatedAt ??
      record.lastUpdated ??
      record.pushedAt ??
      record.publishedAt ??
      versionInfo.publishedAt ??
      sortValues?.updatedAt ??
      record.added,
    64,
  )

  const iconId = registerImage(icons, marketIconUrl(record.icon, homepageUrl))
  const avatarId = registerImage(icons, githubAvatarUrl(homepageUrl))
  return {
    ...(iconId ? { iconId } : {}),
    ...(avatarId ? { avatarId } : {}),
    name: rawName,
    title,
    ...(description === undefined ? {} : { description }),
    ...(version === undefined ? {} : { version }),
    ...(author === undefined ? {} : { author }),
    ...(category === undefined ? {} : { category }),
    labels,
    ...(downloads === undefined ? {} : { downloads }),
    ...(stars === undefined ? {} : { stars }),
    ...(updatedAt === undefined ? {} : { updatedAt }),
    installSpec,
    ...(homepageUrl === undefined ? {} : { homepageUrl }),
  }
}

function extractLatestVersionInfo(record: Record<string, unknown>): {
  readonly version?: string
  readonly installSpec?: unknown
  readonly npmName?: string
  readonly publishedAt?: string
} {
  const versionsField = record.versions
  const list: Record<string, unknown>[] = []
  if (Array.isArray(versionsField)) {
    for (const item of versionsField) {
      const entry = asRecord(item)
      if (entry !== undefined) list.push(entry)
    }
  } else {
    const map = asRecord(versionsField)
    if (map !== undefined) {
      for (const [key, item] of Object.entries(map)) {
        const entry = asRecord(item)
        if (entry !== undefined) list.push({ version: entry.version ?? key, ...entry })
      }
    }
  }
  if (list.length === 0) return {}

  list.sort((left, right) =>
    compareSemverDesc(
      typeof left.version === 'string' ? left.version : '',
      typeof right.version === 'string' ? right.version : '',
    ),
  )
  const top = list[0]
  if (top === undefined) return {}

  const version = cleanBounded(top.version, 128)
  const source = asRecord(top.source)
  const install = asRecord(top.install)
  const npmName = cleanSafeLabel(source?.kind === 'npm' ? (source.package ?? source.name) : top.npm)
  const installSpec =
    install?.spec ??
    top.installSpec ??
    top.spec ??
    (source?.kind === 'npm' && npmName !== undefined
      ? version === undefined
        ? npmName
        : `${npmName}@${version}`
      : undefined)
  const publishedAt = cleanBounded(top.publishedAt ?? top.date ?? top.updatedAt, 64)

  return {
    ...(version === undefined ? {} : { version }),
    ...(installSpec === undefined ? {} : { installSpec }),
    ...(npmName === undefined ? {} : { npmName }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
  }
}

function preferListing(candidate: PluginMarketItem, current: PluginMarketItem): boolean {
  const version = compareSemverDesc(candidate.version ?? '', current.version ?? '')
  if (version !== 0) return version < 0
  return (
    (compareMarketItems(candidate, current, 'popular') ||
      (candidate.homepageUrl ?? '').localeCompare(current.homepageUrl ?? '')) < 0
  )
}

function resolveInstallSpec(
  declared: unknown,
  explicit: unknown,
  tarball: unknown,
  homepage: string | undefined,
): string | undefined {
  // A repository slug alone says nothing about who owns the corresponding npm package.
  if (declared !== undefined && !isNpmPackageName(declared)) return undefined
  if (explicit === undefined && isNpmPackageName(declared)) return declared
  const repo = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:\/tree\/[\w.-]+\/([^?#]+))?\/?$/iu.exec(
    homepage ?? '',
  )
  if (explicit !== undefined || tarball != null) {
    const spec = cleanInstallSpec(explicit ?? tarball)
    if (!spec) return undefined
    if (declared !== undefined && spec !== declared && !spec.startsWith(declared + '@')) return undefined
    if (isNpmSpec(spec)) return explicit === undefined ? undefined : spec
    if (explicit === undefined && !/^https:\/\/.+\.(?:tgz|tar\.gz)$/iu.test(spec)) return undefined
    if (repo && githubRepository(spec) !== githubRepository(homepage)) return undefined
    return spec
  }
  if (!repo) return undefined
  let path = ''
  if (repo[2]) {
    try {
      path = decodeURIComponent(repo[2].replace(/\/$/u, ''))
    } catch {
      return undefined
    }
    if (
      !/^[\p{L}\p{N}._/-]+$/u.test(path) ||
      path.split('/').some((part) => !part || part === '..' || part === '.')
    )
      return undefined
  }
  return cleanInstallSpec('https://github.com/' + repo[1] + (path ? '#path:/' + path : ''))
}

function githubRepository(url: string | undefined): string | undefined {
  return /^(?:git\+)?https:\/\/github\.com\/([\w.-]+\/[\w.-]+)(?:[/#]|$)/iu
    .exec(url ?? '')?.[1]
    ?.toLowerCase()
    .replace(/\.git$/u, '')
}

function cleanInstallSpec(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 512) return undefined
  const text = cleanBounded(value, 512)
  if (text === undefined) return undefined
  if (/[<>`"'\\]|\s/u.test(text)) return undefined
  if (/^(?:https?|git(?:\+[a-z]+)?|ssh):\/\//iu.test(text)) {
    try {
      const normalized = text.replace(/^git\+/iu, '')
      const url = new URL(normalized)
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '')
        return undefined
      if (
        !/^git\+/iu.test(text) &&
        !/^\/[^/]+\/[^/]+\/?$/u.test(url.pathname) &&
        !/\.(?:tgz|tar\.gz)$/iu.test(url.pathname)
      )
        return undefined
      return text
    } catch {
      return undefined
    }
  }
  return isNpmSpec(text) ? text : undefined
}

function isNpmPackageName(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 214 &&
    /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u.test(value)
  )
}

function isNpmSpec(value: string): boolean {
  const atIndex = value.startsWith('@') ? value.indexOf('@', 1) : value.indexOf('@')
  const name = atIndex === -1 ? value : value.slice(0, atIndex)
  const tag = atIndex === -1 ? undefined : value.slice(atIndex + 1)
  if (!isNpmPackageName(name)) return false
  if (tag !== undefined && !/^[A-Za-z0-9._+-]{1,128}$/u.test(tag)) return false
  return true
}

function parseDescription(record: Record<string, unknown>): PluginLocalizedText | undefined {
  const primary = parseLocalizedText(record.description ?? record.summary ?? record.desc)
  const zh = cleanBounded(record.description_zh ?? record.descriptionZh ?? record.summary_zh, 4_096)
  if (zh === undefined) return primary
  if (primary === undefined) return { en: zh, zh }
  if (typeof primary === 'string') return { en: primary, zh }
  return { ...primary, zh: primary.zh ?? primary['zh-CN'] ?? zh }
}

function parseLocalizedText(value: unknown): PluginLocalizedText | undefined {
  if (typeof value === 'string') return cleanBounded(value, 4_096)
  const record = asRecord(value)
  if (record === undefined) return undefined
  const entries: [string, string][] = []
  for (const [locale, rawText] of Object.entries(record)) {
    if (entries.length >= 16) break
    if (!/^[A-Za-z0-9-]{1,32}$/u.test(locale)) continue
    const text = cleanBounded(rawText, 4_096)
    if (text !== undefined) entries.push([locale, text])
  }
  if (entries.length === 0) return undefined
  const map = Object.fromEntries(entries) as Record<string, string>
  if (map.en === undefined) {
    const fallback = entries[0]?.[1]
    if (fallback === undefined) return undefined
    map.en = fallback
  }
  return map as Readonly<Record<string, string> & { en: string }>
}

function extractAuthor(record: Record<string, unknown>): string | undefined {
  if (typeof record.author === 'string') return cleanBounded(record.author, 128)
  const authorRecord = asRecord(record.author)
  if (authorRecord !== undefined) return cleanBounded(authorRecord.name ?? authorRecord.handle, 128)
  return cleanBounded(record.owner ?? record.publisher ?? record.maintainer, 128)
}

function extractLabels(record: Record<string, unknown>): readonly string[] {
  const source = record.labels ?? record.tags ?? record.keywords
  if (!Array.isArray(source)) return []
  const out: string[] = []
  for (const entry of source) {
    if (out.length >= 8) break
    const text = cleanBounded(entry, 64)
    if (text !== undefined && !out.includes(text)) out.push(text)
  }
  return out
}

function extractCount(value: unknown, max: number): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined
  return Math.min(Math.trunc(value), max)
}

function matchesQuery(item: PluginMarketItem, tokens: readonly string[]): boolean {
  const text = [
    item.name,
    localizedSearchBlob(item.title),
    item.description && localizedSearchBlob(item.description),
    item.author,
    item.category,
    ...item.labels,
    // A search for "git" should not match every entry hosted on github.com.
    item.homepageUrl?.replace(/^https:\/\/github\.com\//iu, ''),
    item.installSpec.replace(/^(?:git\+)?https:\/\/github\.com\//iu, ''),
  ]
    .join(' ')
    .toLowerCase()
  return tokens.every((token) => text.includes(token))
}

function localizedSearchBlob(value: PluginLocalizedText): string {
  return (typeof value === 'string' ? value : Object.values(value).join(' ')).toLowerCase()
}

function compareMarketItems(left: PluginMarketItem, right: PluginMarketItem, sort: PluginMarketSort): number {
  const downloads = (right.downloads ?? -1) - (left.downloads ?? -1)
  const stars = (right.stars ?? -1) - (left.stars ?? -1)
  let diff = 0
  if (sort === 'popular') diff = downloads || stars
  if (sort === 'stars') diff = stars || downloads
  if (sort === 'updated') {
    diff = (Date.parse(right.updatedAt ?? '') || 0) - (Date.parse(left.updatedAt ?? '') || 0) || downloads
  }
  return diff || left.name.localeCompare(right.name) || left.installSpec.localeCompare(right.installSpec)
}

function compareSemverDesc(left: string, right: string): number {
  const a = parseSemverCore(left)
  const b = parseSemverCore(right)
  if (a === undefined && b === undefined) return right.localeCompare(left)
  if (a === undefined) return 1
  if (b === undefined) return -1
  if (b.major !== a.major) return b.major - a.major
  if (b.minor !== a.minor) return b.minor - a.minor
  if (b.patch !== a.patch) return b.patch - a.patch
  if (a.prerelease !== b.prerelease) return a.prerelease ? 1 : -1
  return right.localeCompare(left, 'en', { numeric: true })
}

function parseSemverCore(
  value: string,
):
  | { readonly major: number; readonly minor: number; readonly patch: number; readonly prerelease: boolean }
  | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u.exec(value.trim())
  if (match === null) return undefined
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] !== undefined,
  }
}

function validateHttpsUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2_048) return undefined
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined
    return url.href
  } catch {
    return undefined
  }
}

function resolveHttpsRedirect(base: string, location: string): string | undefined {
  try {
    const resolved = new URL(location, base)
    if (resolved.protocol !== 'https:' || resolved.username !== '' || resolved.password !== '')
      return undefined
    return resolved.href
  } catch {
    return undefined
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined
}

function cleanBounded(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined
  let cleaned = ''
  for (const char of value) {
    const code = char.codePointAt(0)
    cleaned += code !== undefined && (code <= 0x1f || code === 0x7f) ? ' ' : char
  }
  const trimmed = cleaned.trim()
  if (trimmed === '') return undefined
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function cleanSafeLabel(value: unknown): string | undefined {
  return cleanBounded(value, 256)
}
