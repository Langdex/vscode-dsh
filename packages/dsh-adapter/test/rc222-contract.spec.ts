import { describe, expect, it, vi } from 'vitest'
import type { ConnectedBackend, PluginBundleRepository } from '@dsh-vscode/domain'
import type { DshTransport } from '../src/contracts.js'
import { Rc6SubagentRepository } from '../src/repositories/subagent-repository.js'
import { SubagentAddressRegistry } from '../src/repositories/shared/subagent-addresses.js'
import { normalizeEnvelope } from '../src/stream-envelopes.js'
import { expandHistoryRecords, normalizeAlphaEvent } from '../src/versions/alpha/session-wire.js'
import type { AlphaLoopbackApiClient } from '../src/versions/alpha/transport.js'
import {
  validAlpha171SessionEvent,
  validAlpha171SessionSnapshot,
} from '../src/versions/alpha171/session-wire.js'
import { alpha213SessionProfile } from '../src/versions/alpha213/session-wire.js'
import { Rc221VersionAdapter } from '../src/versions/rc221/adapter.js'
import { Rc222VersionAdapter } from '../src/versions/rc222/adapter.js'
import { Rc222AccountLifecycleRepository } from '../src/versions/rc222/account-repository.js'
import { mapTeamModeEvent, mapTeamModeValues } from '../src/versions/rc222/agent-team.js'
import { rc222SessionProfile } from '../src/versions/rc222/session-wire.js'
import {
  bodyText,
  candidate,
  endpoint,
  failureResponse,
  transportOptions,
  wrappedResponse,
} from './support/contract-harness.js'
import { ProbeFixtureTransport } from './support/probe-fixture.js'

// dsh-v0.2.2-rc.2 / ddac96760b6edf8fa0fe17cbdcf0b512f4c12b2c.
const namedChild = {
  type: 'subagent/catalog',
  seq: 0,
  time: 1,
  data: {
    version: 3,
    name: 'reviewer',
    childId: 'child-1',
    childCreatedAt: 1,
    mode: 'continuable',
    label: 'Review',
  },
}
const teamMode = { type: 'team/mode', seq: 1, time: 2, data: { enabled: true } }

function snapshot(...events: readonly unknown[]): DiffableSnapshot {
  const cursor = events.length - 1
  const records = events.map((event): { readonly type: 'event'; readonly event: unknown } => ({
    type: 'event',
    event,
  }))
  return {
    type: 'snapshot',
    header: { version: 4, id: 's1', createdAt: 1, isSeeded: false },
    cursor,
    records,
    hasMore: false,
    projections: { asOfSeq: cursor, values: {} },
  }
}

interface DiffableSnapshot extends Record<string, unknown> {
  readonly records: readonly { readonly type: 'event'; readonly event: unknown }[]
}

it('projects recorded context sources through both V4 live and history paths', () => {
  // rc.5 (9c2670d3bce5275e0d1610272958121af87787bb) uses the same V4 user/message shape.
  const entries = [
    [
      {
        kind: 'agent-instructions',
        form: 'instructions',
        changes: [
          { action: 'set', path: 'C:/private/project/AGENTS.md' },
          { action: 'set', path: '/private/other/AGENTS.md' },
          { action: 'set', path: 'docs/CONTRIBUTING.md' },
        ],
      },
      ['AGENTS.md', 'CONTRIBUTING.md'],
    ],
    [{ kind: 'runtime-context', form: 'snapshot', sections: [] }, ['runtime-context']],
    [{ kind: 'skill-catalog', form: 'catalog', entries: [] }, ['skill-catalog']],
    [{ kind: 'time-context', form: 'snapshot', sections: [] }, ['time-context']],
  ] as const
  for (const [seq, [source, labels]] of entries.entries()) {
    const wire = {
      type: 'user/message',
      seq,
      time: seq + 1,
      surfaceOp: 'append',
      data: {
        id: 'context-' + seq,
        role: 'user',
        source,
        content: [
          {
            type: 'text',
            text: 'Recorded instruction\nRead "C:/private/project/AGENTS.md"\napi_key=sample-secret',
          },
        ],
      },
    }
    const { records } = snapshot(wire)
    const expected = {
      type: 'message.user',
      sessionId: 's1',
      sequence: seq,
      messageId: wire.data.id,
      source: source.kind,
      markdown: 'Recorded instruction\nRead [path]\napi_key=[redacted]',
      contextInjectionLabels: labels,
    }
    for (const event of [
      normalizeAlphaEvent(wire, 's1', 'v4', false, rc222SessionProfile),
      expandHistoryRecords(records, 's1', 'v4', false, rc222SessionProfile)[0],
    ])
      expect(normalizeEnvelope({ type: 'session/event', sessionId: 's1', event })).toEqual(expected)
  }
})

describe('DSH 0.2.2-rc.2', () => {
  it('projects the new account watch frames and reads wallets without calling the retired bonus endpoints', async () => {
    const state = {
      status: 'credential-stored',
      attempt: null,
      links: {
        usageUrl: 'https://platform.deepseek.com/usage',
        topUpUrl: 'https://platform.deepseek.com/top_up',
      },
    }
    const wallets = {
      status: 'ready',
      value: [{ currency: 'CNY', balance: '12.34' }],
      bonusWallets: [{ currency: 'CNY', balance: '6.00' }],
    }
    const remoteRequest = vi.fn().mockResolvedValue({ ok: true, value: wallets })
    const openRemoteStream = vi.fn(async function* (): AsyncIterable<unknown> {
      await Promise.resolve()
      yield { type: 'snapshot', state }
      yield { type: 'credentials-changed', state }
      yield { type: 'credentials-changed', state: { ...state, status: 'signed-out' } }
      yield { type: 'unexpected', state }
    })
    const account = new Rc222AccountLifecycleRepository({ remoteRequest, openRemoteStream })
    const signal = new AbortController().signal
    const stream = account.watch(signal)[Symbol.asyncIterator]()
    const signedIn = { status: 'credential-stored', attempt: null }
    await expect(stream.next()).resolves.toMatchObject({ value: signedIn })
    await expect(stream.next()).resolves.toMatchObject({ value: { ...signedIn, credentialsChanged: true } })
    await expect(stream.next()).resolves.toMatchObject({
      value: { ...signedIn, status: 'signed-out', credentialsChanged: true },
    })
    await expect(stream.next()).rejects.toMatchObject({ code: 'PROTOCOL_ERROR' })
    expect(openRemoteStream).toHaveBeenCalledExactlyOnceWith('account/watch', {}, signal)

    const client = { version: '0.1.91', locale: 'zh', timezoneOffsetSeconds: 28_800 }
    await expect(account.getUnnotifiedBonuses()).resolves.toBeNull()
    await expect(account.ackBonusNotified()).resolves.toBe(false)
    await expect(account.getBalance(client, signal)).resolves.toEqual(wallets)
    expect(remoteRequest).toHaveBeenCalledExactlyOnceWith('account/getBalance', { client }, signal)
  })

  it.each([
    ['0.2.2-rc.1', Rc221VersionAdapter, undefined],
    ['0.2.2-rc.2', Rc222VersionAdapter, true],
  ] as const)('advertises the direct parent requirement of %s', async (version, Adapter, supported) => {
    const fixture = new ProbeFixtureTransport()
    const Base: typeof Rc221VersionAdapter = Adapter
    class FixtureAdapter extends Base {
      public override createTransport(): DshTransport {
        return fixture
      }
    }
    const adapter = new FixtureAdapter(transportOptions(globalThis.fetch))
    const capabilities = await adapter.probe(candidate(version))
    expect(capabilities?.dshVersion).toBe(version)
    expect(capabilities?.subagentFollowUpWithoutLiveParent).toBe(supported)
    await fixture.close()
  })

  it('reads the sequenced Team projection only after a successful void receipt', async () => {
    const calls: unknown[] = []
    let writes = 0
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      await Promise.resolve()
      const url = input instanceof Request ? input.url : input instanceof URL ? input.href : input
      calls.push(JSON.parse(bodyText(init)))
      if (url.endsWith('/session/projections'))
        return wrappedResponse(init, {
          kind: 'sequenced',
          asOfSeq: 8,
          values: { agentTeam: { enabled: false, tasks: [] } },
        })
      expect(url).toMatch(/\/agentTeams\/setEnabled$/u)
      writes += 1
      if (writes === 2) return failureResponse(init, 'session/writer-held')
      return wrappedResponse(init, writes === 1 ? undefined : { accepted: true })
    })
    const connected: ConnectedBackend = {
      endpoint,
      ownership: 'external',
      capabilities: {
        dshVersion: '0.2.2-rc.2',
        protocolVersion: 'rc222',
        compatibilityMode: 'exact',
        features: new Set(['session']),
      },
    }
    const backend = await new Rc222VersionAdapter(transportOptions(fetch)).createBackend(connected)
    try {
      expect(backend.account).toBeInstanceOf(Rc222AccountLifecycleRepository)
      await expect(backend.sessions.setAgentTeamMode?.('s1', false)).resolves.toEqual({
        enabled: false,
        sequence: 8,
      })
      await expect(backend.sessions.setAgentTeamMode?.('s1', true)).rejects.toMatchObject({
        code: 'BACKEND_BUSY',
      })
      await expect(backend.sessions.setAgentTeamMode?.('s1', false)).rejects.toMatchObject({
        code: 'PROTOCOL_ERROR',
      })
      expect(calls[0]).toMatchObject({ payload: { args: { agentId: 's1', enabled: false } } })
      expect(calls[1]).toMatchObject({ payload: { args: { request: { sessionId: 's1' } } } })
      const controller = new AbortController()
      controller.abort()
      await expect(backend.sessions.setAgentTeamMode?.('s1', true, controller.signal)).rejects.toMatchObject({
        code: 'REQUEST_CANCELLED',
      })
      expect(fetch).toHaveBeenCalledTimes(4)
    } finally {
      await backend.close()
    }
  })

  it('projects only the saved flag and withholds Team mode on unpinned hosts', () => {
    const agentTeam = { enabled: false, tasks: [{ title: 'private task' }], failure: '/private/path' }
    const values = { title: 'Session', agentTeam }
    expect(mapTeamModeValues(values, true)).toEqual({ title: 'Session', agentTeam: false })
    expect(mapTeamModeValues(values, false)).toEqual({ title: 'Session' })
    expect(mapTeamModeValues({ agentTeam: { enabled: 'false' } }, true)).toEqual({})
    expect(
      mapTeamModeEvent(
        { type: 'session.projection.baseline', projections: { s1: { asOfSequence: 7, values } } },
        true,
      ),
    ).toMatchObject({ projections: { s1: { asOfSequence: 7, values: { agentTeam: false } } } })
    expect(
      mapTeamModeEvent(
        {
          type: 'session.projection',
          sessionId: 's1',
          key: 'agentTeam',
          value: { ...agentTeam, enabled: true },
          sequence: 8,
        },
        true,
      ),
    ).toMatchObject({ value: true, sequence: 8 })
  })

  it('opens complete V4 logs with named children and preserves Team mode sequence', () => {
    const log = snapshot(namedChild, teamMode)
    expect(validAlpha171SessionSnapshot(log, rc222SessionProfile)).toBe(true)
    expect(validAlpha171SessionSnapshot(log, alpha213SessionProfile)).toBe(false)
    const events = expandHistoryRecords(log.records, 's1', 'v4', false, rc222SessionProfile)
    expect(events[1]).toMatchObject({ type: 'system/message', seq: 1 })
    for (const event of [
      events[0],
      normalizeAlphaEvent(namedChild, 's1', 'v4', false, rc222SessionProfile),
    ]) {
      expect(normalizeEnvelope({ type: 'session/event', sessionId: 's1', event })).toMatchObject({
        type: 'subagent.catalog.updated',
        entry: { id: 'child-1', mode: 'continuable', label: 'Review' },
      })
    }
    const external = {
      ...namedChild,
      data: { ...namedChild.data, mode: 'external' },
    }
    const event = normalizeAlphaEvent(external, 's1', 'v4', false, rc222SessionProfile)
    expect(normalizeEnvelope({ type: 'session/event', sessionId: 's1', event })).toMatchObject({
      type: 'subagent.catalog.updated',
      entry: { id: 'child-1', mode: 'external' },
    })
  })

  it('rejects invalid or duplicate sibling names and malformed Team mode', () => {
    for (const name of ['lead', 'bad name', 'UPPERCASE', 'a'.repeat(33)]) {
      expect(
        validAlpha171SessionEvent({ ...namedChild, data: { ...namedChild.data, name } }, rc222SessionProfile),
      ).toBe(false)
    }
    const duplicate = { ...namedChild, seq: 1, data: { ...namedChild.data, childId: 'child-2' } }
    expect(validAlpha171SessionSnapshot(snapshot(namedChild, duplicate), rc222SessionProfile)).toBe(false)
    expect(validAlpha171SessionEvent({ ...teamMode, data: { enabled: 'true' } }, rc222SessionProfile)).toBe(
      false,
    )
    expect(
      validAlpha171SessionEvent({ ...teamMode, data: { enabled: true, extra: true } }, rc222SessionProfile),
    ).toBe(false)
  })

  it('addresses continuations on the target Session and interrupts by user', async () => {
    const calls: { readonly method: string; readonly params: unknown }[] = []
    const transport = {
      request: <TResponse>(method: string, params: unknown) => {
        calls.push({ method, params })
        if (method === 'subagent.list')
          return Promise.resolve({
            result: {
              ok: true,
              value: {
                entries: [
                  {
                    kind: 'child',
                    id: 'child-1',
                    activity: 'inactive',
                    hasChildren: false,
                    mode: 'continuable',
                    label: 'Review',
                  },
                ],
                parentAvailable: true,
              },
            },
          } as TResponse)
        return Promise.resolve({
          result: { ok: true, value: { messageId: 'm1', accepted: true } },
        } as TResponse)
      },
      remoteRequest: <TResponse>() => Promise.reject<TResponse>(new Error('unused')),
      openEventStream: async function* () {
        /* no events */
      },
      close: () => Promise.resolve(),
    } as unknown as AlphaLoopbackApiClient

    class FixtureAdapter extends Rc222VersionAdapter {
      public subagents(api: AlphaLoopbackApiClient): Rc6SubagentRepository {
        return new Rc6SubagentRepository(api, {
          treeScopedSubagentWire: true,
          addresses: new SubagentAddressRegistry(),
        })
      }
    }
    const repository = new FixtureAdapter(transportOptions(globalThis.fetch)).subagents(transport)
    await repository.list('parent')
    await repository.send('child-1', 'next')
    await repository.interrupt('child-1')

    const prompt = calls.find((call) => call.method === 'subagent.prompt')
    expect(prompt?.params).toMatchObject({ childSessionId: 'child-1', delivery: 'queue' })
    expect(prompt?.params).not.toHaveProperty('parentSessionId')
    expect(prompt?.params).not.toHaveProperty('mode')
    expect(calls.find((call) => call.method === 'subagent.interrupt')?.params).toEqual({
      childSessionId: 'child-1',
    })
  })

  it('matches GitHub revisions by repository and subdirectory without returning source URLs', async () => {
    class FixtureAdapter extends Rc222VersionAdapter {
      public bundles(transport: AlphaLoopbackApiClient): PluginBundleRepository {
        return this.createPluginBundleRepository(transport)
      }
    }
    const sources = [
      'github:Author/Private-Repo#path:/tools/one',
      'git+https://github.com/author/private-repo.git#revision&path:/tools/one',
      'https://github.com/author/private-repo#path:/tools/two',
    ]
    const transport = {
      remoteRequest: () =>
        Promise.resolve({
          ok: true,
          value: sources.map((source, index) => ({
            name: 'sample-' + index,
            installed: true,
            enabled: true,
            optional: true,
            removable: true,
            official: false,
            availability: 'profile',
            update: 'git',
            rows: [],
            overrides: [],
            source,
          })),
        }),
    } as unknown as AlphaLoopbackApiClient
    const entries = await new FixtureAdapter(transportOptions(globalThis.fetch))
      .bundles(transport)
      .listBundles()
    expect(entries[0]?.sourceId).toMatch(/^[a-f0-9]{64}$/u)
    expect(entries[1]?.sourceId).toBe(entries[0]?.sourceId)
    expect(entries[2]?.sourceId).not.toBe(entries[0]?.sourceId)
    expect(JSON.stringify(entries)).not.toMatch(/private-repo/iu)
  })

  it('reports rejected plugin replacements without leaking package diagnostics', async () => {
    class FixtureAdapter extends Rc222VersionAdapter {
      public bundles(transport: AlphaLoopbackApiClient): PluginBundleRepository {
        return this.createPluginBundleRepository(transport)
      }
    }
    const spec = '@fixture/plugin@1.0.0'
    const transport = {
      remoteRequest: () =>
        Promise.resolve({
          ok: true,
          value: {
            stage: 'install',
            target: spec,
            enabled: true,
            changed: false,
            application: 'failed',
            error: { code: 'unexpected-package', diagnostic: 'private diagnostic' },
          },
        }),
    } as unknown as AlphaLoopbackApiClient
    const result = await new FixtureAdapter(transportOptions(globalThis.fetch))
      .bundles(transport)
      .installBundle(spec, { requestId: 'request-1' })
    expect(result).toMatchObject({ application: 'failed', changed: false, errorCode: 'unexpected-package' })
    expect(JSON.stringify(result)).not.toContain('private diagnostic')
  })
})
