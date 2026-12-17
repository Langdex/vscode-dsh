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
  private inFlight: Promise<CachedCatalog> | undefined

  public constructor(options: PluginMarketServiceOptions = {}) {
    this.sources = options.sources ?? DEFAULT_CATALOG_SOURCES
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init))
    this.now = options.now ?? (() => Date.now())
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
    const rawQuery = query.query?.trim().toLowerCase() ?? ''
    const tokens = rawQuery === '' ? [] : rawQuery.split(/\s+/u).filter((token) => token.length > 0)
    const sort: PluginMarketSort = query.sort ?? 'popular'
    const limit = Math.min(Math.max(1, Math.trunc(query.limit ?? DEFAULT_LIMIT)), MAX_LIMIT)
    const offset = Math.max(0, Math.trunc(query.offset ?? 0))

    const scored: { readonly item: PluginMarketItem; readonly score: number }[] = []
    for (const item of catalog.items) {
      if (categoryFilter !== undefined && categoryFilter !== '' && item.category !== categoryFilter) continue
      const score = matchScore(item, tokens, rawQuery)
      if (tokens.length > 0 && score === 0) continue
      scored.push({ item, score })
    }

    scored.sort((left, right) => {
      if (tokens.length > 0 && right.score !== left.score) return right.score - left.score
      return compareMarketItems(left.item, right.item, sort)
    })

    const total = scored.length
    const pageItems = scored.slice(offset, offset + limit).map((entry) => entry.item)
    const nextOffset = offset + pageItems.length < total ? offset + pageItems.length : undefined

    return {
      available: true,
      total,
      totalCatalog: catalog.items.length,
      categories: catalog.categories,
      items: pageItems,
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
        this.cache = loaded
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
        const parsed = parseMarketCatalogDocument(payload)
        if (parsed.items.length > 0) {
          const timestamp = this.now()
          return {
            fetchedAt: new Date(timestamp).toISOString(),
            expiresAt: timestamp + CACHE_TTL_MS,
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
    const text = await readBoundedText(response, MAX_RESPONSE_BYTES)
    return JSON.parse(text) as unknown
  }
  throw new Error('Marketplace redirect limit reached.')
}

async function readBoundedText(response: Response, maxBytes: number): Promise<string> {
  if (response.body === null) {
    const text = await response.text()
    if (Buffer.byteLength(text, 'utf8') > maxBytes) throw new Error('Marketplace catalog too large.')
    return text
  }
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
  return Buffer.concat(chunks).toString('utf8')
}

export function parseMarketCatalogDocument(document: unknown): {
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
  const seen = new Set<string>()
  const items: PluginMarketItem[] = []

  for (const [fallbackKey, rawEntry] of rawEntries) {
    if (items.length >= MAX_CATALOG_ITEMS) break
    const parsed = parseMarketEntry(rawEntry, fallbackKey)
    if (parsed === undefined) continue
    const dedupeKey = parsed.name.toLowerCase()
    if (seen.has(dedupeKey)) continue
    seen.add(dedupeKey)
    items.push(parsed)
  }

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

function parseMarketEntry(raw: unknown, fallbackKey: string | undefined): PluginMarketItem | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const versionInfo = extractLatestVersionInfo(record)
  const npmName = cleanSafeLabel(
    record.npm ??
      record.packageName ??
      record.package ??
      versionInfo.npmName ??
      (isNpmPackageName(record.name) ? record.name : undefined) ??
      (isNpmPackageName(fallbackKey) ? fallbackKey : undefined),
  )
  const rawName = cleanSafeLabel(npmName ?? record.name ?? record.id ?? fallbackKey)
  if (rawName === undefined) return undefined

  const homepageUrl =
    validateHttpsUrl(record.homepage) ??
    validateHttpsUrl(record.url) ??
    validateHttpsUrl(record.repository) ??
    validateHttpsUrl(asRecord(record.repository)?.url)

  const installSpec = resolveInstallSpec(
    npmName,
    versionInfo.installSpec,
    record.installSpec ?? record.spec,
    homepageUrl,
  )
  if (installSpec === undefined) return undefined

  const title = parseLocalizedText(record.title ?? record.displayName) ?? rawName
  const description = parseDescription(record)
  const version = cleanBounded(
    versionInfo.version ?? record.version ?? record.latestVersion ?? record.npmVersion,
    128,
  )
  const author = extractAuthor(record)
  const category = cleanSafeLabel(
    record.category ?? (Array.isArray(record.categories) ? record.categories[0] : undefined),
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
      sortValues?.updatedAt,
    64,
  )

  return {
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
  readonly installSpec?: string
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
  const npmName = cleanSafeLabel(source?.package ?? source?.name ?? top.npm)
  const installSpec =
    cleanInstallSpec(install?.spec ?? top.installSpec ?? top.spec) ??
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

function resolveInstallSpec(
  npmName: string | undefined,
  versionSpec: string | undefined,
  explicitSpec: unknown,
  homepageUrl: string | undefined,
): string | undefined {
  const fromExplicit = cleanInstallSpec(explicitSpec)
  if (fromExplicit !== undefined) return fromExplicit
  if (versionSpec !== undefined) return versionSpec
  if (npmName !== undefined) return npmName
  if (
    homepageUrl !== undefined &&
    /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+\/?$/u.test(homepageUrl)
  )
    return homepageUrl.replace(/\/$/u, '')
  return undefined
}

function cleanInstallSpec(value: unknown): string | undefined {
  const text = cleanBounded(value, 512)
  if (text === undefined) return undefined
  if (/[<>`"'\\]|\s/u.test(text)) return undefined
  if (/^(?:https?|git(?:\+[a-z]+)?|ssh):\/\//iu.test(text)) {
    try {
      const normalized = text.replace(/^git\+/iu, '')
      const url = new URL(normalized)
      if (url.protocol !== 'https:' || url.username !== '' || url.password !== '' || url.search !== '')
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

function matchScore(item: PluginMarketItem, tokens: readonly string[], fullQuery: string): number {
  if (tokens.length === 0) return 1
  const name = item.name.toLowerCase()
  const titleText = localizedSearchBlob(item.title)
  const descText = item.description === undefined ? '' : localizedSearchBlob(item.description)
  const author = item.author?.toLowerCase() ?? ''
  const category = item.category?.toLowerCase() ?? ''
  const labels = item.labels.join(' ').toLowerCase()
  const haystack = `${name} ${titleText} ${descText} ${author} ${category} ${labels}`

  for (const token of tokens) {
    if (!haystack.includes(token)) return 0
  }

  let score = 10
  if (name === fullQuery || titleText === fullQuery) score += 100
  else if (name.startsWith(fullQuery) || titleText.startsWith(fullQuery)) score += 60
  else if (name.includes(fullQuery) || titleText.includes(fullQuery)) score += 35
  if (author.includes(fullQuery)) score += 15
  if (labels.includes(fullQuery)) score += 10
  return score
}

function localizedSearchBlob(value: PluginLocalizedText): string {
  return (typeof value === 'string' ? value : Object.values(value).join(' ')).toLowerCase()
}

function compareMarketItems(left: PluginMarketItem, right: PluginMarketItem, sort: PluginMarketSort): number {
  if (sort === 'stars') {
    const diff = (right.stars ?? -1) - (left.stars ?? -1)
    if (diff !== 0) return diff
    const dlDiff = (right.downloads ?? -1) - (left.downloads ?? -1)
    if (dlDiff !== 0) return dlDiff
    return left.name.localeCompare(right.name)
  }
  if (sort === 'updated') {
    const leftTime = left.updatedAt === undefined ? 0 : Date.parse(left.updatedAt)
    const rightTime = right.updatedAt === undefined ? 0 : Date.parse(right.updatedAt)
    const diff = (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0)
    if (diff !== 0) return diff
    return (right.downloads ?? -1) - (left.downloads ?? -1) || left.name.localeCompare(right.name)
  }
  if (sort === 'name') return left.name.localeCompare(right.name)
  const dlDiff = (right.downloads ?? -1) - (left.downloads ?? -1)
  if (dlDiff !== 0) return dlDiff
  const starDiff = (right.stars ?? -1) - (left.stars ?? -1)
  if (starDiff !== 0) return starDiff
  return left.name.localeCompare(right.name)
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
  return right.localeCompare(left)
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
