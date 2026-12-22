import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createGunzip } from 'node:zlib'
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
  'https://registry.npmmirror.com/dsh-plugin-catalog/latest',
  'https://mirrors.cloud.tencent.com/npm/dsh-plugin-catalog/latest',
  'https://awesome-dsh-plugin.com/plugins.json',
  'https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json',
] as const

const CACHE_TTL_MS = 5 * 60_000
// Two workers across up to five sources within the 30s Webview request deadline.
const FETCH_TIMEOUT_MS = 9_000
const MIRROR_DELAY_MS = 1_200
const DAY_MS = 24 * 60 * 60_000
const MAX_CLOCK_SKEW_MS = 60_000
// dshmarket v1 stores public snapshots by the SHA-256 of the source key.
// Do not enumerate or import custom registries, profile settings or credentials.
const PUBLIC_SNAPSHOT_KEYS = [
  'npm:https://mirrors.cloud.tencent.com/npm/dsh-plugin-catalog',
  'npm:https://registry.npmjs.org/dsh-plugin-catalog',
  'npm:https://registry.npmmirror.com/dsh-plugin-catalog',
  'url:https://awesome-dsh-plugin.com/plugins.json',
].map((key) => createHash('sha256').update(key).digest('hex'))
const RETRY_DELAY_MS = 30_000
const MAX_METADATA_BYTES = 1 * 1024 * 1024
// Bound decompressed JSON as well as cache reads. The public catalog already exceeds 23 MiB.
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024
// Bound unpacked npm catalog tarball stream (plugins.json + index.json).
const MAX_TAR_BYTES = 48 * 1024 * 1024
const MAX_REDIRECTS = 3
const DEFAULT_LIMIT = 24
const MAX_LIMIT = 60
const MAX_CATALOG_ITEMS = 50_000
const MAX_CATEGORIES = 64

export type MarketFetch = (input: string, init?: RequestInit) => Promise<Response>

interface CachedCatalog {
  readonly orderings: Map<PluginMarketSort, readonly PluginMarketItem[]>
  readonly icons: ReadonlyMap<string, string>
  readonly fetchedAt: string
  readonly expiresAt: number
  readonly staleUntil: number
  readonly items: readonly PluginMarketItem[]
  readonly categories: readonly PluginMarketCategory[]
}

interface CatalogAttempt {
  readonly attempt: number
  readonly durationMs: number
  readonly status: 'success' | 'timeout' | 'http' | 'network' | 'invalid' | 'oversize'
}

export interface PluginMarketServiceOptions {
  readonly onAttempt?: (result: CatalogAttempt) => void
  readonly desktopCatalogDirectory?: string
  readonly cacheDirectory?: string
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
  private readonly onAttempt: PluginMarketServiceOptions['onAttempt']
  private readonly desktopCatalogDirectory: string | undefined
  private readonly cacheDirectory: string | undefined
  private restoring: Promise<void> | undefined
  private readonly sources: readonly string[]
  private readonly fetchImpl: MarketFetch
  private readonly now: () => number
  private cache: CachedCatalog | undefined
  private readonly iconCache = new Map<string, Promise<string | null>>()
  private readonly iconWorkers = Array.from({ length: 4 }, () => Promise.resolve())
  private nextWorker = 0
  private retryAfter = 0
  private lastSearch:
    | undefined
    | {
        readonly catalog: CachedCatalog
        readonly key: string
        readonly matches: readonly PluginMarketItem[]
      }
  private inFlight: Promise<CachedCatalog> | undefined

  public constructor(options: PluginMarketServiceOptions = {}) {
    this.onAttempt = options.onAttempt
    this.desktopCatalogDirectory = options.desktopCatalogDirectory
    this.cacheDirectory = options.cacheDirectory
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
      // A background refresh may finish before the Webview receives the stale page.
      // Joining it must never start a second download or hide its failure.
      if (query.waitForRefresh) {
        if (this.inFlight) catalog = await awaitRaceAbort(this.inFlight, signal)
        else if (this.cache && this.cache.expiresAt > this.now()) catalog = this.cache
        else throw new Error('Catalog refresh unavailable')
      } else catalog = await this.loadCatalog(query.refresh === true, signal)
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
      let ordered = catalog.orderings.get(sort)
      if (!ordered) {
        ordered = sortMarketItems(catalog.items, sort)
        catalog.orderings.set(sort, ordered)
      }
      const matches =
        !categoryFilter && !tokens.length
          ? ordered
          : ordered.filter((item) => {
              if (categoryFilter && item.category !== categoryFilter) return false
              return tokens.length === 0 || matchesQuery(item, tokens)
            })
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
      ...(!query.refresh && this.inFlight && catalog.expiresAt <= this.now() ? { refreshing: true } : {}),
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
    signal?.throwIfAborted()
    if ((this.cacheDirectory || this.desktopCatalogDirectory) && !this.cache) {
      this.restoring ??= this.restoreCatalog().catch(() => undefined)
      await awaitRaceAbort(this.restoring, signal)
    }
    const now = this.now()
    const cached = this.cache
    if (!forceRefresh && cached && cached.expiresAt > now) return cached
    const canBrowse = !forceRefresh && cached && now < cached.staleUntil
    if (canBrowse && now < this.retryAfter) return cached
    // One shared download, including repeated toolbar refreshes. A caller can
    // stop waiting without cancelling other views' searches.
    if (!this.inFlight) {
      this.inFlight = this.fetchFirstAvailableCatalog()
        .then(({ catalog: loaded, bytes }) => {
          // Never downgrade a ranked catalog (stars/downloads) to a metric-less fallback.
          if (this.cache && hasRankingMetrics(this.cache) && !hasRankingMetrics(loaded)) {
            this.retryAfter = this.now() + RETRY_DELAY_MS
            return this.cache
          }
          if (this.cacheDirectory) void saveCatalog(this.cacheDirectory, bytes).catch(() => undefined)
          this.cache = loaded
          this.lastSearch = undefined
          this.iconCache.clear()
          this.retryAfter = 0
          return loaded
        })
        .catch((error: unknown) => {
          this.retryAfter = this.now() + RETRY_DELAY_MS
          throw error
        })
        .finally(() => {
          this.inFlight = undefined
        })
    }
    if (canBrowse) {
      void this.inFlight.catch(() => undefined)
      return cached
    }
    return awaitRaceAbort(this.inFlight, signal)
  }

  // Only the public catalog is persisted. Treat it as untrusted on every read:
  // reapply the network parser, including install spec and image URL checks.
  private async restoreCatalog(): Promise<void> {
    const candidates: Array<{ readonly path: string; readonly keyHash?: string }> = []
    if (this.cacheDirectory) candidates.push({ path: join(this.cacheDirectory, CATALOG_FILE) })
    if (this.desktopCatalogDirectory) {
      for (const hash of PUBLIC_SNAPSHOT_KEYS) {
        candidates.push({
          path: join(this.desktopCatalogDirectory, hash.slice(0, 16) + '.json'),
          keyHash: hash,
        })
      }
    }
    const probed = (
      await Promise.all(
        candidates.map(async (entry) => {
          try {
            const info = await stat(entry.path)
            const age = this.now() - info.mtimeMs
            if (
              !info.isFile() ||
              info.size > MAX_RESPONSE_BYTES ||
              age < -MAX_CLOCK_SKEW_MS ||
              age > (entry.keyHash ? 7 : 1) * DAY_MS
            )
              return undefined
            return { ...entry, mtimeMs: info.mtimeMs }
          } catch {
            return undefined
          }
        }),
      )
    )
      .filter((entry): entry is NonNullable<typeof entry> => entry !== undefined)
      .sort((left, right) => right.mtimeMs - left.mtimeMs)

    // Prefer the freshest valid snapshot that includes ranking metrics; fall back
    // to a metric-less snapshot only if no ranked snapshot is readable.
    let best: CachedCatalog | undefined
    for (const candidate of probed) {
      const loaded = await this.readCatalog(candidate.path, candidate.keyHash).catch(() => undefined)
      if (!loaded) continue
      if (hasRankingMetrics(loaded)) {
        best = loaded
        break
      }
      best ??= loaded
    }
    if (best) this.cache = best
  }

  private async readCatalog(path: string, keyHash?: string): Promise<CachedCatalog | undefined> {
    const file = await open(path, 'r')
    try {
      const info = await file.stat()
      const age = this.now() - info.mtimeMs
      if (
        !info.isFile() ||
        info.size > MAX_RESPONSE_BYTES ||
        age < -MAX_CLOCK_SKEW_MS ||
        age > (keyHash ? 7 : 1) * DAY_MS
      )
        return
      const bytes = Buffer.alloc(info.size)
      let offset = 0
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!bytesRead) return
        offset += bytesRead
      }
      const timestamp = Math.min(Math.floor(info.mtimeMs), this.now())
      return decodeCatalog(bytes, timestamp, keyHash)
    } finally {
      await file.close()
    }
  }

  private async fetchFirstAvailableCatalog(): Promise<{ catalog: CachedCatalog; bytes: Buffer }> {
    const controller = new AbortController()
    const { signal } = controller
    const pending = [...this.sources]
    // Prefer the primary. If it stalls, let one other origin make progress.
    // Both workers consume the same queue, so each URL is tried at most once.
    const worker = async (): Promise<{ catalog: CachedCatalog; bytes: Buffer }> => {
      while (pending.length) {
        signal.throwIfAborted()
        const source = pending.shift()
        if (!source) continue
        const started = this.now()
        const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
        let status: CatalogAttempt['status'] = 'network'
        try {
          const bytes = await fetchSourceCatalogBytes(
            source,
            this.fetchImpl,
            AbortSignal.any([signal, timeout]),
          )
          signal.throwIfAborted()
          status = 'invalid'
          const catalog = decodeCatalog(bytes, this.now())
          if (!catalog) continue
          status = 'success'
          return { catalog, bytes }
        } catch (error) {
          signal.throwIfAborted()
          if (timeout.aborted) status = 'timeout'
          else if (error instanceof CatalogFetchError) status = error.status
        } finally {
          if (!signal.aborted)
            this.onAttempt?.({
              attempt: this.sources.indexOf(source) + 1,
              durationMs: this.now() - started,
              status,
            })
        }
      }
      throw new Error('Unable to load any plugin marketplace catalog.')
    }
    const primary = worker()
    if (!pending.length) return await primary
    let timer: ReturnType<typeof setTimeout> | undefined
    const backup = new Promise<Awaited<typeof primary>>((resolve, reject) => {
      timer = setTimeout(() => resolve(worker()), MIRROR_DELAY_MS)
      // If all sources failed immediately, there is no delayed work left.
      void primary.catch((error: unknown) => reject(toError(error, 'Catalog unavailable')))
    })
    try {
      return await Promise.any([primary, backup])
    } finally {
      clearTimeout(timer)
      controller.abort()
    }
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

const CATALOG_FILE = 'plugin-market-v1.json'

async function saveCatalog(directory: string, bytes: Buffer): Promise<void> {
  await mkdir(directory, { recursive: true })
  const temp = join(directory, CATALOG_FILE + '.' + randomUUID() + '.tmp')
  try {
    await writeFile(temp, bytes, { flag: 'wx', mode: 0o600 })
    await rename(temp, join(directory, CATALOG_FILE))
  } finally {
    await unlink(temp).catch(() => undefined)
  }
}

function decodeCatalog(bytes: Buffer, timestamp: number, keyHash?: string): CachedCatalog | undefined {
  const icons = new Map<string, string>()
  let document: unknown = JSON.parse(bytes.toString('utf8'))
  if (keyHash) {
    const envelope = asRecord(document)
    if (envelope?.schema !== 'dsh-market/catalog-served/v1' || envelope.keyHash !== keyHash) return undefined
    document = envelope.data
  }
  const parsed = parseMarketCatalogDocument(document, icons)
  if (!parsed.items.length) return undefined
  return {
    fetchedAt: new Date(timestamp).toISOString(),
    expiresAt: timestamp + CACHE_TTL_MS,
    staleUntil: timestamp + (keyHash ? 7 : 1) * DAY_MS,
    icons,
    orderings: new Map(),
    ...parsed,
  }
}

class CatalogFetchError extends Error {
  public constructor(public readonly status: 'http' | 'oversize') {
    super(status)
  }
}

function hasRankingMetrics(catalog: Pick<CachedCatalog, 'items'>): boolean {
  return catalog.items.some((item) => item.stars !== undefined || item.downloads !== undefined)
}

function isNpmPackageMetadataUrl(url: string): boolean {
  const valid = validateHttpsUrl(url)
  if (!valid) return false
  return /\/latest$/u.test(new URL(valid).pathname)
}

async function fetchSourceCatalogBytes(
  source: string,
  fetchImpl: MarketFetch,
  signal: AbortSignal,
): Promise<Buffer> {
  if (!isNpmPackageMetadataUrl(source)) {
    return fetchCatalogBytes(source, fetchImpl, signal, MAX_RESPONSE_BYTES)
  }
  const metaBytes = await fetchCatalogBytes(source, fetchImpl, signal, MAX_METADATA_BYTES)
  const meta = asRecord(JSON.parse(metaBytes.toString('utf8')))
  const tarball = validateHttpsUrl(asRecord(meta?.dist)?.tarball)
  if (!tarball || new URL(tarball).origin !== new URL(source).origin) {
    throw new Error('Invalid marketplace tarball metadata.')
  }
  const tgzBytes = await fetchCatalogBytes(
    tarball,
    fetchImpl,
    signal,
    MAX_RESPONSE_BYTES,
    'application/gzip, application/octet-stream, */*',
  )
  const tarBytes = await gunzipBounded(tgzBytes, MAX_TAR_BYTES, signal)
  const jsonBytes = extractCatalogFromTar(tarBytes, MAX_RESPONSE_BYTES)
  if (!jsonBytes) throw new Error('Marketplace tarball missing catalog document.')
  return jsonBytes
}

async function gunzipBounded(compressed: Buffer, maxBytes: number, signal: AbortSignal): Promise<Buffer> {
  signal.throwIfAborted()
  return new Promise<Buffer>((resolve, reject) => {
    const gunzip = createGunzip()
    const chunks: Buffer[] = []
    let total = 0
    let settled = false
    const finish = (error?: Error, result?: Buffer): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', onAbort)
      if (error) {
        gunzip.destroy()
        reject(error)
      } else {
        resolve(result ?? Buffer.alloc(0))
      }
    }
    const onAbort = (): void => finish(toError(signal.reason, 'Aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    gunzip.on('data', (chunk: Buffer) => {
      total += chunk.byteLength
      if (total > maxBytes) {
        finish(new CatalogFetchError('oversize'))
        return
      }
      chunks.push(chunk)
    })
    gunzip.on('error', (error) => finish(toError(error, 'Invalid gzip marketplace archive.')))
    gunzip.on('end', () => finish(undefined, Buffer.concat(chunks, total)))
    gunzip.end(compressed)
  })
}

function extractCatalogFromTar(tar: Buffer, maxBytes: number): Buffer | undefined {
  let offset = 0
  let fallback: Buffer | undefined
  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512)
    let allZero = true
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false
        break
      }
    }
    if (allZero) break
    const namePart = readNullTerminatedUtf8(header, 0, 100)
    const prefixPart = readNullTerminatedUtf8(header, 345, 155)
    const entryName = (prefixPart ? `${prefixPart}/${namePart}` : namePart).replace(/^\.\//u, '')
    const sizeText = readNullTerminatedUtf8(header, 124, 12).trim()
    const size = parseInt(sizeText, 8)
    const typeFlag = header[156]
    offset += 512
    if (!Number.isSafeInteger(size) || size < 0 || offset + size > tar.length) return undefined
    const isRegularFile = typeFlag === 0 || typeFlag === 0x30 /* '0' */
    if (isRegularFile && (entryName === 'package/plugins.json' || entryName === 'package/index.json')) {
      if (size > maxBytes) throw new CatalogFetchError('oversize')
      const content = Buffer.from(tar.subarray(offset, offset + size))
      if (entryName === 'package/plugins.json') return content
      fallback ??= content
    }
    offset += Math.ceil(size / 512) * 512
  }
  return fallback
}

function readNullTerminatedUtf8(buffer: Buffer, start: number, maxLength: number): string {
  const endLimit = start + maxLength
  let end = start
  while (end < endLimit && buffer[end] !== 0) end += 1
  return buffer.subarray(start, end).toString('utf8')
}

async function fetchCatalogBytes(
  initialUrl: string,
  fetchImpl: MarketFetch,
  signal: AbortSignal,
  maxBytes = MAX_RESPONSE_BYTES,
  accept = 'application/json',
): Promise<Buffer> {
  let currentUrl = validateHttpsUrl(initialUrl)
  if (currentUrl === undefined) throw new Error('Invalid marketplace source URL.')

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const response = await fetchImpl(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        accept,
        'user-agent': 'dsh-coding-for-vscode',
      },
      signal,
    })
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel()
      const location = response.headers.get('location')
      if (location === null || redirectCount === MAX_REDIRECTS) throw new Error('Too many redirects.')
      const nextUrl = resolveHttpsRedirect(currentUrl, location)
      if (nextUrl === undefined) throw new Error('Disallowed marketplace redirect.')
      currentUrl = nextUrl
      continue
    }
    if (!response.ok) {
      await response.body?.cancel()
      throw new CatalogFetchError('http')
    }
    const contentLength = Number(response.headers.get('content-length'))
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel()
      throw new CatalogFetchError('oversize')
    }
    return readBoundedBytes(response, maxBytes)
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
        throw new CatalogFetchError('oversize')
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
    const parsed = parseMarketEntry(rawEntry, fallbackKey, icons, root?.format === 1)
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
  formatOne: boolean,
): PluginMarketItem | undefined {
  const record = asRecord(raw)
  if (record === undefined) return undefined

  const metadata = formatOne ? asRecord(record.metadata) : undefined
  const versionInfo = extractLatestVersionInfo(record, formatOne)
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
      : (record.category ?? (Array.isArray(record.categories) ? record.categories[0] : metadata?.category)),
  )
  const labels = extractLabels(metadata ?? record)
  const sortKeys = asRecord(metadata?.sortKeys)
  const sortValues = asRecord(record.sortValues)
  const downloads = extractCount(
    record.downloads ??
      record.npmDownloads ??
      record.monthlyDownloads ??
      record.weeklyDownloads ??
      sortValues?.downloads ??
      sortKeys?.downloads_30d,
    1_000_000_000,
  )
  const stars = extractCount(
    record.stars ?? record.githubStars ?? record.stargazers ?? sortValues?.stars ?? sortKeys?.github_stars,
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

function extractLatestVersionInfo(
  record: Record<string, unknown>,
  formatOne: boolean,
): {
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
  const indexNpm = formatOne && source?.type === 'npm'
  const npmName = cleanSafeLabel(
    source?.kind === 'npm'
      ? (source.package ?? source.name)
      : indexNpm
        ? (source.package ?? source.name ?? record.name)
        : top.npm,
  )
  const installSpec =
    install?.spec ??
    top.installSpec ??
    top.spec ??
    (source?.kind === 'npm' && npmName !== undefined
      ? version === undefined
        ? npmName
        : `${npmName}@${version}`
      : undefined)
  const seconds = top.publishTimestamp
  const publishedAt =
    cleanBounded(top.publishedAt ?? top.date ?? top.updatedAt, 64) ??
    (formatOne &&
    typeof seconds === 'number' &&
    Number.isSafeInteger(seconds) &&
    seconds > 0 &&
    seconds < 1e11
      ? new Date(seconds * 1000).toISOString()
      : undefined)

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

function sortMarketItems(
  items: readonly PluginMarketItem[],
  sort: PluginMarketSort,
): readonly PluginMarketItem[] {
  if (sort !== 'updated') {
    return [...items].sort((left, right) => compareMarketItems(left, right, sort))
  }
  const timestamps = new Map<PluginMarketItem, number>()
  for (const item of items) {
    timestamps.set(item, item.updatedAt ? Date.parse(item.updatedAt) || 0 : 0)
  }
  return [...items].sort((left, right) => {
    const timeDiff = (timestamps.get(right) ?? 0) - (timestamps.get(left) ?? 0)
    if (timeDiff !== 0) return timeDiff
    const downloads = (right.downloads ?? -1) - (left.downloads ?? -1)
    return (
      downloads || left.name.localeCompare(right.name) || left.installSpec.localeCompare(right.installSpec)
    )
  })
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
  let hasControl = false
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) {
      hasControl = true
      break
    }
  }
  if (!hasControl) {
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    return trimmed.length > max ? trimmed.slice(0, max) : trimmed
  }
  let cleaned = ''
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    cleaned += code <= 0x1f || code === 0x7f ? ' ' : value[i]
  }
  const trimmed = cleaned.trim()
  if (trimmed === '') return undefined
  return trimmed.length > max ? trimmed.slice(0, max) : trimmed
}

function cleanSafeLabel(value: unknown): string | undefined {
  return cleanBounded(value, 256)
}
