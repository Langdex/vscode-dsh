import { createHash } from 'node:crypto'
import { mkdtemp, readFile, unlink, rmdir, writeFile, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { parseMarketCatalogDocument, PluginMarketService } from './plugin-market-service.js'

function createTarGz(files: Readonly<Record<string, string>>): Buffer {
  const blocks: Buffer[] = []
  for (const [name, content] of Object.entries(files)) {
    const body = Buffer.from(content, 'utf8')
    const header = Buffer.alloc(512)
    header.write(name, 0, 'utf8')
    header.write('0000644\0', 100, 'ascii')
    header.write(body.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii')
    header.write('0', 156, 'ascii')
    header.write('ustar\0', 257, 'ascii')
    blocks.push(header, body)
    const remainder = body.length % 512
    if (remainder !== 0) blocks.push(Buffer.alloc(512 - remainder))
  }
  blocks.push(Buffer.alloc(1024))
  return gzipSync(Buffer.concat(blocks))
}

describe('PluginMarketService', () => {
  it('parses awesome/dsh-plugin-catalog JSON, filters unsafe URLs, and searches/sorts results', async () => {
    const sampleCatalog = {
      categories: [
        { id: 'developer-tools', title: { en: 'Developer tools', 'zh-CN': '开发工具' } },
        { id: 'ui-ux', title: { en: 'UI & UX', zh: '界面增强' } },
      ],
      plugins: [
        {
          name: 'billion-context',
          npm: 'billion-context',
          version: '0.1.219',
          author: 'ranxianglei',
          category: 'developer-tools',
          description: { en: 'Context compression plugin', 'zh-CN': '上下文压缩插件' },
          downloads: 4_000_000,
          stars: 9_400,
          url: 'https://github.com/ranxianglei/billion-context',
        },
        {
          name: 'dsh-mobile-plugin',
          npm: 'dsh-mobile-plugin',
          version: '0.5.194',
          author: 'WNLUO',
          category: 'ui-ux',
          description: { en: 'Mobile companion for DSH' },
          downloads: 11_700_000,
          stars: 969,
          url: 'http://insecure.example.com/plugin',
        },
      ],
    }

    let calls = 0
    const service = new PluginMarketService({
      sources: ['https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/plugins.json'],
      fetchImpl: () => {
        calls += 1
        return Promise.resolve(
          new Response(JSON.stringify(sampleCatalog), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        )
      },
    })

    const popular = await service.search({ sort: 'popular', limit: 10 })
    expect(popular.available).toBe(true)
    expect(popular.totalCatalog).toBe(2)
    expect(popular.items.map((item) => item.name)).toEqual(['dsh-mobile-plugin', 'billion-context'])
    // Non-HTTPS homepage URLs are stripped.
    expect(popular.items[0]?.homepageUrl).toBeUndefined()
    expect(popular.items[1]?.homepageUrl).toBe('https://github.com/ranxianglei/billion-context')

    const byStars = await service.search({ sort: 'stars' })
    expect(byStars.items.map((item) => item.name)).toEqual(['billion-context', 'dsh-mobile-plugin'])
    // Cached catalog avoids redundant fetches.
    expect(calls).toBe(1)

    const zhSearch = await service.search({ query: '压缩' })
    expect(zhSearch.total).toBe(1)
    expect(zhSearch.items[0]?.name).toBe('billion-context')
  })

  it('parses Format 1 index.json documents with version sorting', () => {
    const doc = {
      format: 1,
      metadata: {
        categories: {
          memory: { title: { en: 'Memory', zh: '记忆' } },
        },
      },
      entries: {
        'dsh-memory-kit': {
          title: { en: 'Memory Kit', zh: '记忆工具箱' },
          description: { en: 'Long-term memory plugin.' },
          category: 'memory',
          author: { name: 'community' },
          versions: [
            { version: '0.1.0', source: { kind: 'npm', package: 'dsh-memory-kit' } },
            { version: '0.2.3', source: { kind: 'npm', package: 'dsh-memory-kit' } },
          ],
          sortValues: { downloads: 1200, stars: 88 },
        },
      },
    }

    const parsed = parseMarketCatalogDocument(doc)
    expect(parsed.items).toHaveLength(1)
    expect(parsed.items[0]).toMatchObject({
      name: 'dsh-memory-kit',
      version: '0.2.3',
      installSpec: 'dsh-memory-kit@0.2.3',
      downloads: 1200,
      stars: 88,
      category: 'memory',
    })
    expect(parsed.categories).toEqual([{ id: 'memory', label: { en: 'Memory', zh: '记忆' }, count: 1 }])
  })

  it('keeps unrelated sources separate regardless of catalog order and deduplicates real packages', () => {
    const plugins = [
      { name: 'clock', npm: null, url: 'https://github.com/one/clock' },
      { name: 'clock', npm: 'clock', version: '1.0.0', url: 'https://github.com/two/clock' },
      { name: 'clock', npm: 'clock', version: '2.0.0', url: 'https://github.com/two/clock' },
      { name: 'clock', npm: '@team/clock', url: 'https://github.com/team/clock' },
      {
        name: 'clock',
        url: 'https://github.com/three/clock',
        tarball: 'https://github.com/three/clock/releases/download/v1/clock.tgz',
      },
      { name: 'clock', url: 'https://github.com/One/Clock' },
      { name: 'clock', url: 'https://github.com/four/mono/tree/main/plugins/时钟' },
      { name: 'clock', url: 'https://github.com/four/mono/tree/main/plugins/other' },
    ]
    for (const entries of [plugins, [...plugins].reverse()]) {
      const { items } = parseMarketCatalogDocument({ plugins: entries })
      expect(items.map((item) => item.installSpec.toLowerCase()).sort()).toEqual(
        [
          '@team/clock',
          'clock',
          'https://github.com/one/clock',
          'https://github.com/three/clock/releases/download/v1/clock.tgz',
          'https://github.com/four/mono#path:/plugins/时钟',
          'https://github.com/four/mono#path:/plugins/other',
        ].sort(),
      )
      expect(items.find((item) => item.name === 'clock' && item.installSpec === 'clock')?.version).toBe(
        '2.0.0',
      )
    }
  })

  it('does not invent registry sources for missing, conflicting or invalid declarations', () => {
    const plugins = [
      { name: 'sample', npm: null },
      { name: 'sample', url: 'http://github.com/owner/sample' },
      { name: 'sample', npm: 'sample', spec: 'other' },
      { name: 'sample', npm: '../../bad' },
      {
        name: 'sample',
        url: 'https://github.com/owner/sample',
        tarball: 'https://github.com/other/sample/asset.tgz',
      },
      { name: 'sample', installSpec: 'file:/private/data' },
      { name: 'sample', installSpec: 'https://user:pass@example.test/org/project' },
      { name: 'sample', installSpec: 'https://example.test/org/project?key=secret' },
    ]
    expect(parseMarketCatalogDocument({ plugins }).items).toEqual([])
  })

  it('filters before sorting and paginates ties deterministically across all four sorts', async () => {
    const plugins = [
      { name: 'kit', owner: 'alpha', url: 'https://github.com/alpha/kit', stars: 30, added: '2026-01-01' },
      { name: 'kit', owner: 'beta', url: 'https://github.com/beta/kit', stars: 30, added: '2026-02-01' },
      { name: 'kit', npm: 'kit', downloads: 5, stars: 10, added: '2026-03-01' },
      { name: 'other', npm: 'other', description: 'KIT 工具', downloads: 500, stars: 3, added: '2026-04-01' },
    ].map((plugin) => ({ ...plugin, category: ['tools'] }))
    const service = new PluginMarketService({
      fetchImpl: () => Promise.resolve(new Response(JSON.stringify({ plugins }))),
    })
    for (const sort of ['popular', 'stars', 'updated', 'name'] as const) {
      const query = { query: 'KIT', category: 'tools', sort }
      const first = await service.search({ ...query, limit: 2 })
      const second = await service.search({ ...query, offset: first.nextOffset, limit: 2 })
      const all = [...first.items, ...second.items]
      expect(first.nextOffset).toBe(2)
      expect(second.nextOffset).toBeUndefined()
      expect(new Set(all.map((entry) => entry.installSpec)).size).toBe(4)
      expect(all).toEqual((await service.search(query)).items)
      expect(all[0]?.name).toBe(sort === 'popular' || sort === 'updated' ? 'other' : 'kit')
      if (sort === 'stars') expect(all.map((item) => item.stars)).toEqual([30, 30, 10, 3])
    }
    expect((await service.search({ query: 'ALPHA/kit  tools' })).total).toBe(1)
    expect((await service.search({ query: '工具 kit' })).total).toBe(1)
    expect((await service.search({ query: 'git' })).total).toBe(0)
    const repo = await service.search({ query: 'https://github.com/alpha/kit.git' })
    expect(repo.items[0]?.sourceId).toMatch(/^[0-9a-f]{64}$/u)
  })

  it('loads only catalog icons from the listed repository, on demand and with bounded caching', async () => {
    const root = 'https://raw.githubusercontent.com/team/clock/main/'
    const icons = [
      root + 'logo.png',
      root + 'invalid.png',
      root + 'large.png',
      'https://raw.githubusercontent.com/other/repo/main/logo.png',
      'https://invalid.test/logo.png',
    ]
    const plugins = icons.map((icon, i) => ({
      npm: 'clock-' + i,
      icon,
      url: 'https://github.com/team/clock',
    }))
    const calls: string[] = []
    const service = new PluginMarketService({
      fetchImpl: (url, init) => {
        calls.push(url)
        if (!url.startsWith(root)) return Promise.resolve(new Response(JSON.stringify({ plugins })))
        expect(init?.redirect).toBe('error')
        if (url.endsWith('invalid.png')) return Promise.resolve(new Response('<html>'))
        if (url.endsWith('large.png')) return Promise.resolve(new Response(new Uint8Array(200_000)))
        return Promise.resolve(new Response(Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)))
      },
    })
    const { items } = await service.search({ sort: 'name' })
    expect(items.filter((item) => item.iconId)).toHaveLength(3)
    expect(JSON.stringify(items)).not.toContain(root)
    expect(await service.icon('0'.repeat(64))).toBeNull()
    expect(calls).toHaveLength(1)
    const id = items[0]?.iconId ?? ''
    expect(await Promise.all([service.icon(id), service.icon(id)])).toEqual(
      Array(2).fill('data:image/png;base64,iVBORw0KGgo='),
    )
    expect(calls).toHaveLength(2)
    expect(await service.icon(items[1]?.iconId ?? '')).toBeNull()
    expect(await service.icon(items[2]?.iconId ?? '')).toBeNull()
  })

  it('shares a cached avatar by GitHub repository owner and ignores arbitrary author labels', async () => {
    const plugins = [
      { npm: 'first', author: 'Other', url: 'https://github.com/Example-Team/one' },
      { npm: 'second', url: 'https://github.com/example-team/two/tree/main/example' },
      { npm: 'third', author: 'Other', url: 'https://github.com.invalid.test/other/example' },
    ]
    const avatar = 'https://avatars.githubusercontent.com/example-team?s=64'
    const calls: string[] = []
    const service = new PluginMarketService({
      fetchImpl: (url) => {
        calls.push(url)
        return Promise.resolve(
          new Response(url === avatar ? Uint8Array.of(255, 216, 255) : JSON.stringify({ plugins })),
        )
      },
    })
    const { items } = await service.search({ sort: 'name' })
    const id = items[0]?.avatarId ?? ''
    expect(id).toMatch(/^[a-f0-9]{64}$/u)
    expect(items[1]?.avatarId).toBe(id)
    expect(items[2]?.avatarId).toBeUndefined()
    expect(calls).toHaveLength(1)
    await Promise.all([service.icon(id), service.icon(id)])
    expect(await service.icon(id)).toBe('data:image/jpeg;base64,/9j/')
    expect(calls.slice(1)).toEqual([avatar])
  })

  it('starts a backup while the primary stalls and cancels the losing download', async () => {
    vi.useFakeTimers()
    try {
      const calls: string[] = []
      let first: AbortSignal | null | undefined
      const service = new PluginMarketService({
        sources: ['https://slow.test', 'https://fast.test'],
        fetchImpl: (url, init) => {
          calls.push(url)
          if (calls.length === 1) {
            first = init?.signal
            return new Promise<Response>((_, reject) =>
              first?.addEventListener('abort', () => reject(new Error('cancelled'))),
            )
          }
          return Promise.resolve(Response.json({ plugins: [{ npm: 'backup' }] }))
        },
      })
      const result = service.search({})
      await vi.advanceTimersByTimeAsync(1000)
      expect(calls).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(1000)
      expect((await result).items[0]?.name).toBe('backup')
      expect(first?.aborted).toBe(true)
      expect(calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shares refreshes, isolates caller cancellation and changes sort without another download', async () => {
    let finish!: (value: Response) => void
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    const service = new PluginMarketService({ sources: ['https://one.test'], fetchImpl })
    const controller = new AbortController()
    const first = service.search({}, controller.signal)
    const second = service.search({ refresh: true, sort: 'stars' })
    const third = service.search({ refresh: true, sort: 'popular' })
    controller.abort()
    await expect(first).rejects.toThrow()
    finish(
      Response.json({
        plugins: [
          { npm: 'alpha', stars: 2 },
          { npm: 'beta', downloads: 4 },
        ],
      }),
    )
    expect((await second).items[0]?.name).toBe('alpha')
    expect((await third).items[0]?.name).toBe('beta')
    expect((await service.search({ sort: 'stars' })).items[0]?.name).toBe('alpha')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('serves an expired snapshot during revalidation and replaces all orderings together', async () => {
    let now = 0
    let finish!: (value: Response) => void
    const fetchImpl = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve
        }),
    )
    const service = new PluginMarketService({ sources: ['https://one.test'], fetchImpl, now: () => now })
    const first = service.search({})
    finish(Response.json({ plugins: [{ npm: 'old' }] }))
    await first
    now = 301000
    const stale = await service.search({ sort: 'stars' })
    expect(stale.items[0]?.name).toBe('old')
    expect(stale.refreshing).toBe(true)
    const refresh = service.search({ waitForRefresh: true })
    finish(Response.json({ plugins: [{ npm: 'new' }] }))
    expect((await refresh).items[0]?.name).toBe('new')
    // The UI can ask to join after the download has already finished.
    expect((await service.search({ waitForRefresh: true, sort: 'stars' })).items[0]?.name).toBe('new')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('reports a failed background attempt without repeating it or logging source details', async () => {
    let now = 0
    const onAttempt = vi.fn()
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ plugins: [{ npm: 'old' }] }))
      .mockResolvedValueOnce(new Response('private', { status: 503 }))
      .mockResolvedValueOnce(Response.json({ plugins: [{ npm: 'recovered' }] }))
    const service = new PluginMarketService({
      sources: ['https://one.test'],
      fetchImpl,
      onAttempt,
      now: () => now,
    })
    await service.search({})
    now = 301000
    expect((await service.search({})).refreshing).toBe(true)
    await vi.waitFor(() =>
      expect(onAttempt).toHaveBeenLastCalledWith({ attempt: 1, durationMs: 0, status: 'http' }),
    )
    expect((await service.search({ waitForRefresh: true })).available).toBe(false)
    expect((await service.search({})).items[0]?.name).toBe('old')
    expect(fetchImpl).toHaveBeenCalledTimes(2)
    expect((await service.search({ refresh: true })).items[0]?.name).toBe('recovered')
  })

  it('reads format 1 npm identities, categories, rankings and Unix publication times', async () => {
    const plugins = [
      {
        name: '@team/one',
        repository: { url: 'https://github.com/team/another' },
        metadata: { category: 'ui', sortKeys: { github_stars: 2, downloads_30d: 100 } },
        versions: [{ version: '1.0.0', source: { type: 'npm' }, publishTimestamp: 1700000000 }],
      },
      {
        name: 'two',
        metadata: { category: 'workflow', sortKeys: { github_stars: 50, downloads_30d: 4 } },
        versions: [{ version: '1.0.0', source: { type: 'npm' }, publishTimestamp: 1700000010 }],
      },
    ]
    const service = new PluginMarketService({
      fetchImpl: () =>
        Promise.resolve(
          Response.json({ format: 1, metadata: { categories: { ui: { title: 'Interface' } } }, plugins }),
        ),
    })
    const popular = await service.search({})
    expect(popular.categories).toContainEqual({ id: 'ui', label: 'Interface', count: 1 })
    expect(popular.items[0]).toMatchObject({
      installSpec: '@team/one',
      category: 'ui',
      stars: 2,
      downloads: 100,
      updatedAt: '2023-11-14T22:13:20.000Z',
    })
    for (const sort of ['stars', 'updated'] as const)
      expect((await service.search({ sort })).items[0]?.name).toBe('two')
    expect((await service.search({ category: 'workflow' })).total).toBe(1)
  })

  it('uses only known public Desktop cache keys and rejects stale, mismatched or unsafe snapshots', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'dsh-public-cache-'))
    const keyHash = createHash('sha256')
      .update('npm:https://mirrors.cloud.tencent.com/npm/dsh-plugin-catalog')
      .digest('hex')
    const path = join(dir, keyHash.slice(0, 16) + '.json')
    const snapshot = {
      schema: 'dsh-market/catalog-served/v1',
      keyHash,
      data: { plugins: [{ npm: 'example' }, { name: 'bad', installSpec: 'file:/private' }] },
    }
    const now = Date.parse('2026-12-22T01:00:00Z')
    const openMarket = (): PluginMarketService =>
      new PluginMarketService({
        desktopCatalogDirectory: dir,
        now: () => now,
        sources: ['https://offline.test'],
        fetchImpl: () => Promise.reject(new Error('offline')),
      })
    try {
      const recent = new Date(now - 2 * 86400000)
      await writeFile(path, JSON.stringify({ ...snapshot, keyHash: 'invalid' }))
      await utimes(path, recent, recent)
      expect((await openMarket().search({})).available).toBe(false)
      await writeFile(path, JSON.stringify(snapshot))
      await utimes(path, recent, recent)
      const result = await openMarket().search({})
      expect(result.items.map((item) => item.name)).toEqual(['example'])
      expect(JSON.parse(await readFile(path, 'utf8'))).toEqual(snapshot)
      const old = new Date(now - 8 * 86400000)
      await utimes(path, old, old)
      expect((await openMarket().search({})).available).toBe(false)
    } finally {
      await unlink(path).catch(() => undefined)
      await rmdir(dir)
    }
  })

  it('reopens the public catalog offline and rejects a corrupt disk cache', async () => {
    const cacheDirectory = await mkdtemp(join(tmpdir(), 'dsh-plugin-market-'))
    const path = join(cacheDirectory, 'plugin-market-v1.json')
    const options = { cacheDirectory, sources: ['https://catalog.test'] }
    const catalog = { plugins: [{ npm: 'local', url: 'https://github.com/team/local' }] }
    try {
      const first = new PluginMarketService({
        ...options,
        fetchImpl: () => Promise.resolve(Response.json(catalog)),
      })
      expect((await first.search({})).total).toBe(1)
      await vi.waitFor(async () => expect(await readFile(path, 'utf8')).toBe(JSON.stringify(catalog)))
      const offline = vi.fn(() => Promise.reject(new Error('offline')))
      const restored = new PluginMarketService({ ...options, fetchImpl: offline })
      expect((await restored.search({ sort: 'name' })).items[0]?.name).toBe('local')
      expect(offline).not.toHaveBeenCalled()
      await writeFile(path, 'invalid')
      expect((await new PluginMarketService({ ...options, fetchImpl: offline }).search({})).available).toBe(
        false,
      )
      expect(offline).toHaveBeenCalledTimes(1)
    } finally {
      await unlink(path).catch(() => undefined)
      await rmdir(cacheDirectory)
    }
  })

  it('discards oversized responses and continues to the next source without waiting for the timer', async () => {
    const cancel = vi.fn()
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(new ReadableStream({ cancel }), {
          headers: { 'content-length': String(33 * 1024 * 1024) },
        }),
      )
      .mockResolvedValueOnce(Response.json({ plugins: [{ npm: 'backup' }] }))
    const service = new PluginMarketService({
      sources: ['https://large.test', 'https://backup.test'],
      fetchImpl,
    })
    expect((await service.search({})).items[0]?.name).toBe('backup')
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
  it('extracts plugins.json from npm mirror tarballs, rejects cross-origin tarball metadata, and caches plain JSON', async () => {
    const cacheDirectory = await mkdtemp(join(tmpdir(), 'dsh-plugin-tarball-'))
    const cacheFile = join(cacheDirectory, 'plugin-market-v1.json')
    const catalogJson = JSON.stringify({
      plugins: [
        { npm: 'alpha', stars: 500, downloads: 1200, category: ['tools'] },
        { npm: 'beta', stars: 20, downloads: 9000, category: ['ui'] },
      ],
    })
    const tgz = createTarGz({
      'package/index.json': JSON.stringify({ format: 1, plugins: [] }),
      'package/plugins.json': catalogJson,
    })
    try {
      const fetchImpl = vi.fn((url: string) => {
        if (url === 'https://evil-meta.test/dsh-plugin-catalog/latest') {
          return Promise.resolve(
            Response.json({ dist: { tarball: 'https://other-origin.test/catalog.tgz' } }),
          )
        }
        if (url === 'https://mirror.test/dsh-plugin-catalog/latest') {
          return Promise.resolve(
            Response.json({ dist: { tarball: 'https://mirror.test/dsh-plugin-catalog/-/catalog.tgz' } }),
          )
        }
        if (url === 'https://mirror.test/dsh-plugin-catalog/-/catalog.tgz') {
          return Promise.resolve(
            new Response(new Uint8Array(tgz), {
              status: 200,
              headers: { 'content-type': 'application/octet-stream' },
            }),
          )
        }
        return Promise.resolve(new Response('not found', { status: 404 }))
      })
      const service = new PluginMarketService({
        cacheDirectory,
        sources: [
          'https://evil-meta.test/dsh-plugin-catalog/latest',
          'https://mirror.test/dsh-plugin-catalog/latest',
        ],
        fetchImpl,
      })
      const byStars = await service.search({ sort: 'stars' })
      expect(byStars.available).toBe(true)
      expect(byStars.items.map((item) => item.name)).toEqual(['alpha', 'beta'])
      expect(fetchImpl).not.toHaveBeenCalledWith('https://other-origin.test/catalog.tgz', expect.anything())
      await vi.waitFor(async () => expect(await readFile(cacheFile, 'utf8')).toBe(catalogJson))
    } finally {
      await unlink(cacheFile).catch(() => undefined)
      await rmdir(cacheDirectory)
    }
  })

  it('prefers a ranked Desktop snapshot over a metric-less extension cache and refuses to downgrade on refresh', async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'dsh-ext-cache-'))
    const desktopDir = await mkdtemp(join(tmpdir(), 'dsh-desktop-cache-'))
    const extPath = join(cacheDir, 'plugin-market-v1.json')
    const keyHash = createHash('sha256')
      .update('npm:https://mirrors.cloud.tencent.com/npm/dsh-plugin-catalog')
      .digest('hex')
    const desktopPath = join(desktopDir, keyHash.slice(0, 16) + '.json')
    let now = Date.parse('2026-12-22T10:30:00Z')
    try {
      // Newer extension cache without stars/downloads (e.g. degraded fallback).
      await writeFile(
        extPath,
        JSON.stringify({
          format: 1,
          plugins: [{ name: 'degraded', versions: [{ version: '1.0.0', source: { type: 'npm' } }] }],
        }),
      )
      const extTime = new Date(now - 60_000)
      await utimes(extPath, extTime, extTime)

      // Older Desktop snapshot with full stars and downloads.
      await writeFile(
        desktopPath,
        JSON.stringify({
          schema: 'dsh-market/catalog-served/v1',
          keyHash,
          data: {
            plugins: [
              { npm: 'low-star', stars: 5, downloads: 100, category: ['ui'] },
              { npm: 'high-star', stars: 500, downloads: 50, category: ['tools'] },
            ],
          },
        }),
      )
      const desktopTime = new Date(now - 2 * 3600_000)
      await utimes(desktopPath, desktopTime, desktopTime)

      const fetchImpl = vi.fn(() =>
        Promise.resolve(
          Response.json({
            format: 1,
            plugins: [{ name: 'unranked', versions: [{ version: '1.0.0', source: { type: 'npm' } }] }],
          }),
        ),
      )
      const service = new PluginMarketService({
        cacheDirectory: cacheDir,
        desktopCatalogDirectory: desktopDir,
        sources: ['https://fallback.test/index.json'],
        fetchImpl,
        now: () => now,
      })

      const initial = await service.search({ sort: 'stars' })
      expect(initial.available).toBe(true)
      expect(initial.items.map((item) => item.name)).toEqual(['high-star', 'low-star'])
      // Wait for background refresh returning an unranked catalog; ranked cache must stay intact.
      const waited = await service.search({ sort: 'stars', waitForRefresh: true })
      expect(waited.available).toBe(true)
      expect(waited.items.map((item) => item.name)).toEqual(['high-star', 'low-star'])
      now += 1_000
      const after = await service.search({ category: 'ui', sort: 'stars' })
      expect(after.items.map((item) => item.name)).toEqual(['low-star'])
    } finally {
      await unlink(extPath).catch(() => undefined)
      await unlink(desktopPath).catch(() => undefined)
      await rmdir(cacheDir)
      await rmdir(desktopDir)
    }
  })

  it('returns unavailable network error cleanly when all sources fail', async () => {
    const service = new PluginMarketService({
      sources: ['https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/plugins.json'],
      fetchImpl: () => Promise.resolve(new Response('down', { status: 503 })),
    })

    const result = await service.search({})
    expect(result.available).toBe(false)
    expect(result.error).toBe('network')
    expect(result.items).toEqual([])
  })
})
