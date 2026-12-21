import { describe, expect, it } from 'vitest'
import { parseMarketCatalogDocument, PluginMarketService } from './plugin-market-service.js'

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
