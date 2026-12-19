import { describe, it, expect, vi } from 'vitest'
import { Rc221PluginBundleRepository } from '../src/versions/rc221/plugin-manager-repository.js'
import { projectCostMeter } from '../src/versions/rc221/cost-meter.js'
import type { DshTransport } from '../src/contracts.js'

const now = Date.parse('2026-12-19T09:20:00Z')
const config = {
  currency: 'CNY',
  decimals: 4,
  exchangeRate: 7,
  sidebarTodayMetric: 'both',
  balance: { display: 'both' },
  peakEnabled: true,
  peakWindows: [
    { start: 1, end: 4 },
    { start: 6, end: 10 },
  ],
  peakTimeZone: 'Asia/Shanghai',
}
const state = {
  today: {
    cost: 1,
    apiCost: 0.01,
    apiCostCny: 0.0469,
    input: 200000,
    output: 300000,
    cacheRead: 300000,
    cacheWrite: 100000,
    reasoning: 1000,
  },
  balance: { status: 'ok', totalBalance: 4, currency: 'CNY' },
  config,
  history: ['private'],
}
const active = { entryId: 'include:meter', moduleName: 'dsh-cost-meter', enabled: true, fiberPhase: 'active' }
function fixture(
  plugins: unknown[],
  snapshot: unknown = state,
): {
  repo: Rc221PluginBundleRepository
  remote: ReturnType<typeof vi.fn<(endpoint: string) => Promise<unknown>>>
} {
  const remote = vi.fn<(endpoint: string) => Promise<unknown>>((endpoint) =>
    Promise.resolve({
      ok: true,
      value: endpoint === 'pluginManager/listPlugins' ? plugins : snapshot,
    }),
  )
  const transport: DshTransport = {
    remoteRequest: remote as DshTransport['remoteRequest'],
    request: () => Promise.reject(new Error('unexpected')),
    openEventStream: async function* () {},
    close: async () => {},
  }
  return { repo: new Rc221PluginBundleRepository(transport), remote }
}
describe('optional cost meter', () => {
  it('only projects calendar counts and converted cost, preferring fresh today values', () => {
    const counts = { input: 200000, output: 300000, cacheRead: 300000, cacheWrite: 100000, calls: 12 }
    const today = { ...state.today, date: '2026-12-19', calls: 12, sessions: ['private'] }
    const snapshot = projectCostMeter(
      {
        ...state,
        today,
        total: today,
        meta: { dayKey: today.date },
        history: [
          { ...today, input: 0 },
          { ...today, date: '2026-12-18', apiCostCny: 0.21 },
          { ...today, date: '2026-12-20' },
          { ...today, date: '2026-02-30' },
          { ...today, date: '2026-12-11', calls: -1 },
        ],
      },
      now,
    )
    expect(snapshot?.calendar).toEqual({
      today: today.date,
      total: counts,
      days: [
        { ...counts, date: today.date, cost: 0.0469 },
        { ...counts, date: '2026-12-18', cost: 0.21 },
      ],
    })
  })
  it('projects only sidebar values and computes weekend boundaries in Beijing', () => {
    expect(projectCostMeter(state, now)).toEqual({
      cost: 0.0469,
      currency: 'CNY',
      tokens: 900000,
      decimals: 4,
      balance: { amount: 4, currency: 'CNY', quickHide: false },
      phase: {
        kind: 'weekend',
        start: Date.parse('2026-12-18T16:00Z'),
        end: Date.parse('2026-12-21T01:00Z'),
        timeZone: 'Asia/Shanghai',
      },
    })
  })
  it('honors holidays and billing preferences', () => {
    const result = projectCostMeter(
      {
        ...state,
        config: {
          ...config,
          showTotalWithPlan: true,
          sidebarTodayMetric: 'cost',
          balance: { display: 'settings' },
          peakHolidays: ['2026-12-21'],
        },
      },
      now,
    )
    expect(result).toMatchObject({
      cost: 7,
      tokens: null,
      balance: null,
      phase: { end: Date.parse('2026-12-22T01:00Z') },
    })
    expect(projectCostMeter(state, Date.parse('2026-12-21T01:00Z'))?.phase).toMatchObject({
      kind: 'peak',
      end: Date.parse('2026-12-21T04:00Z'),
    })
    expect(
      projectCostMeter(
        { ...state, config: { ...config, sidebar: false, peakNotice: false, balance: { display: 'off' } } },
        now,
      ),
    ).toBeNull()
  })
  it('only reads an active plugin', async () => {
    for (const plugins of [
      [],
      [{ ...active, enabled: false }],
      [{ ...active, fiberPhase: 'pending' }],
      [{ ...active, moduleName: 'another' }],
    ]) {
      const { repo, remote } = fixture(plugins)
      expect(await repo.readCostMeter()).toBeNull()
      expect(remote).toHaveBeenCalledTimes(1)
    }
    const { repo, remote } = fixture([active])
    expect(await repo.readCostMeter()).toMatchObject({ cost: 0.0469 })
    expect(remote).toHaveBeenLastCalledWith('costMeter/getLocalState', {}, expect.any(AbortSignal))
  })
  it('drops incompatible snapshots and propagates cancellation', async () => {
    const { repo } = fixture([active], { history: ['private'] })
    expect(await repo.readCostMeter()).toBeNull()
    await expect(repo.readCostMeter(AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  })
})
