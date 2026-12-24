import { describe, expect, it, vi } from 'vitest'
import { AppError } from '@dsh-vscode/domain'
import { Alpha401VersionAdapter } from '../src/versions/alpha401/adapter.js'
import { Rc305VersionAdapter } from '../src/versions/rc305/adapter.js'
import { Rc304VersionAdapter } from '../src/versions/rc304/adapter.js'
import { Rc303VersionAdapter } from '../src/versions/rc303/adapter.js'
import { Rc302VersionAdapter } from '../src/versions/rc302/adapter.js'
import { Rc301VersionAdapter } from '../src/versions/rc301/adapter.js'
import { Alpha234VersionAdapter } from '../src/versions/alpha234/adapter.js'
import { Alpha233VersionAdapter } from '../src/versions/alpha233/adapter.js'
import { Rc212VersionAdapter } from '../src/versions/rc212/adapter.js'
import { Rc213VersionAdapter } from '../src/versions/rc213/adapter.js'
import { Rc215VersionAdapter } from '../src/versions/rc215/adapter.js'
import { Rc223VersionAdapter } from '../src/versions/rc223/adapter.js'
import { Rc224VersionAdapter } from '../src/versions/rc224/adapter.js'
import { Rc225VersionAdapter } from '../src/versions/rc225/adapter.js'
import { acceptsRc212CompatibilityVersion } from '../src/versions/rc212/compatibility.js'
import { VersionedBackendProbe } from '../src/probe.js'
import { candidate, transportOptions } from './support/contract-harness.js'
import { ProbeFixtureTransport } from './support/probe-fixture.js'

function adapterFor(fixture: ProbeFixtureTransport): Rc212VersionAdapter {
  class FixtureAdapter extends Rc212VersionAdapter {
    public override createTransport(): ProbeFixtureTransport {
      return fixture
    }
  }
  return new FixtureAdapter(transportOptions(globalThis.fetch))
}

describe('rc.2 protocol family compatibility', () => {
  it('admits only the bounded modern family, including prereleases and build metadata', () => {
    for (const version of [
      '0.2.1-rc.2',
      '0.2.1-rc.4',
      '0.2.1-rc.10',
      '0.2.1',
      '0.2.2-alpha.1',
      '0.2.1-rc.2+build.01',
    ])
      expect(acceptsRc212CompatibilityVersion(version), version).toBe(true)
    for (const version of [
      '0.2.0-rc.1',
      '0.2.1-alpha.9',
      '0.2.1-rc.1',
      '0.2.1-rc',
      '0.2.1-rc.01',
      '0.2.2-rc.2',
      '0.2.99',
      '0.3.0-0',
      '0.3.0-rc.1',
      '0.3.0',
      '1.2.1',
      'dsh 0.2.1-rc.4',
      'unknown',
    ])
      expect(acceptsRc212CompatibilityVersion(version), version).toBe(false)
  })

  it.each(['0.2.1-rc.4', '0.2.1-rc.6', '0.2.1-rc.8', '0.2.2-alpha.2'])(
    'selects rc.2 for %s, preserves runtime identity and never calls legacy fallback',
    async (version) => {
      const fixture = new ProbeFixtureTransport()
      const legacy = {
        id: 'legacy',
        supportedVersion: '0.1.2-alpha.5',
        fallback: true,
        probe: vi.fn(),
        probeCompatibility: vi.fn(),
        createTransport: vi.fn(),
      }
      const result = await new VersionedBackendProbe([
        new Rc213VersionAdapter(transportOptions(globalThis.fetch)),
        legacy,
        adapterFor(fixture),
      ]).probe(candidate(version))
      expect(result?.capabilities).toMatchObject({
        dshVersion: version,
        protocolVersion: 'rc212',
        adapterId: 'dsh-0.2.1-rc.2',
        compatibilityMode: 'best-effort',
        featureProfile: { source: 'compatibility-fallback' },
      })
      expect(result?.capabilities.compatibilityWarning).toContain('0.2.1-rc.2 protocol baseline')
      expect(fixture.methods).toEqual(['session.list', 'workspace.list'])
      expect(fixture.closeCalls).toBe(1)
      expect(legacy.probeCompatibility).not.toHaveBeenCalled()
    },
  )

  it.each([
    ['0.3.0-rc.5', 'exact', 'rc305', '0.3.0-rc.5'],
    ['0.3.0-rc.4', 'exact', 'rc304', '0.3.0-rc.4'],
    ['0.3.0-rc.3', 'exact', 'rc303', '0.3.0-rc.3'],
    ['0.3.0-rc.2', 'exact', 'rc302', '0.3.0-rc.2'],
    ['0.3.0-rc.6', 'best-effort', 'rc304', '0.3.0-rc.4'],
    ['0.3.0-rc.10+local', 'best-effort', 'rc304', '0.3.0-rc.4'],
    ['0.3.0', 'best-effort', 'rc304', '0.3.0-rc.4'],
    ['0.4.0-alpha.1', 'exact', 'alpha401', '0.4.0-alpha.1'],
    ['0.4.0-alpha.2', 'best-effort', 'alpha401', '0.4.0-alpha.1'],
    ['1.0.0', 'best-effort', 'alpha401', '0.4.0-alpha.1'],
    ['0.3.0-rc.1', 'exact', 'rc301', '0.3.0-rc.1'],
    ['0.2.3-alpha.4', 'exact', 'alpha234', '0.2.3-alpha.4'],
    ['0.2.3-alpha.3', 'exact', 'alpha233', '0.2.3-alpha.3'],
    ['0.2.2-rc.3', 'exact', 'rc223', '0.2.2-rc.3'],
    ['0.2.2-rc.4', 'exact', 'rc224', '0.2.2-rc.4'],
    ['0.2.2-rc.5', 'exact', 'rc225', '0.2.2-rc.5'],
    ['0.2.2-rc.6', 'best-effort', 'rc223', '0.2.2-rc.3'],
    ['0.2.2', 'best-effort', 'rc223', '0.2.2-rc.3'],
  ])('selects %s in %s mode using %s', async (version, mode, protocolVersion, adapterVersion) => {
    const fixture = new ProbeFixtureTransport()
    const older = new ProbeFixtureTransport()
    const adapters = [
      Alpha401VersionAdapter,
      Rc305VersionAdapter,
      Rc304VersionAdapter,
      Rc303VersionAdapter,
      Rc302VersionAdapter,
      Rc301VersionAdapter,
      Alpha234VersionAdapter,
      Alpha233VersionAdapter,
      Rc225VersionAdapter,
      Rc224VersionAdapter,
      Rc223VersionAdapter,
    ].map((Adapter) => {
      class FixtureAdapter extends Adapter {
        public override createTransport(): ProbeFixtureTransport {
          return fixture
        }
      }
      return new FixtureAdapter(transportOptions(globalThis.fetch))
    })
    const result = await new VersionedBackendProbe([adapterFor(older), ...adapters]).probe(candidate(version))
    expect(result?.capabilities).toMatchObject({
      dshVersion: version,
      protocolVersion,
      adapterId: `dsh-${adapterVersion}`,
      compatibilityMode: mode,
      featureProfile: { source: mode === 'exact' ? 'pinned-adapter' : 'compatibility-fallback' },
    })
    expect(result?.capabilities.features.has('account-lifecycle')).toBe(true)
    if (mode === 'exact') expect(result?.capabilities.compatibilityWarning).toBeUndefined()
    expect(fixture.methods).toEqual(['session.list', 'workspace.list'])
    expect(fixture.closeCalls).toBe(1)
    if (['rc302', 'rc303', 'rc304', 'rc305', 'alpha401'].includes(protocolVersion)) {
      if (mode === 'exact') expect(result?.capabilities.workspaceArchiveAll).toBe(true)
      else {
        expect(result?.capabilities.workspaceArchiveAll).not.toBe(true)
        expect(result?.capabilities.compatibilityWarning).toContain(adapterVersion)
      }
    }
    if (protocolVersion === 'rc305') expect(result?.capabilities.queueResume).not.toBe(true)
    expect(older.methods).toEqual([])
  })

  it.each(['malformed', 'business-error', 'protocol-error', 'timeout'] as const)(
    'declines %s responses and releases transport without downgrading to legacy',
    async (mode) => {
      const fixture = new ProbeFixtureTransport(mode)
      const legacy = {
        id: 'legacy',
        supportedVersion: '0.1.2-alpha.5',
        fallback: true,
        probe: vi.fn(),
        probeCompatibility: vi.fn(),
        createTransport: vi.fn(),
      }
      const future = new ProbeFixtureTransport(mode)
      class LatestAdapter extends Rc304VersionAdapter {
        public override createTransport(): ProbeFixtureTransport {
          return future
        }
      }
      const latest = new LatestAdapter(transportOptions(globalThis.fetch))
      expect(await new VersionedBackendProbe([legacy, latest]).probe(candidate('0.3.0-rc.6'))).toBeUndefined()
      expect(future.closeCalls).toBe(1)
      expect(
        await new VersionedBackendProbe([adapterFor(fixture), legacy]).probe(candidate('0.2.1-rc.4')),
      ).toBeUndefined()
      expect(fixture.closeCalls).toBe(1)
      expect(legacy.probeCompatibility).not.toHaveBeenCalled()
    },
  )

  it('keeps rc.3 exact selection and does not give its inherited adapter a family claim', async () => {
    const fixture = new ProbeFixtureTransport()
    class ExactFixtureAdapter extends Rc213VersionAdapter {
      public override createTransport(): ProbeFixtureTransport {
        return fixture
      }
    }
    const exact = new ExactFixtureAdapter(transportOptions(globalThis.fetch))
    const baseline = adapterFor(new ProbeFixtureTransport())
    expect(exact.supportsCompatibilityVersion('0.2.1-rc.4')).toBe(false)
    expect(
      (await new VersionedBackendProbe([baseline, exact]).probe(candidate('0.2.1-rc.3')))?.capabilities,
    ).toMatchObject({
      adapterId: 'dsh-0.2.1-rc.3',
      compatibilityMode: 'exact',
      protocolVersion: 'rc213',
    })
  })

  it('selects rc.5 exactly without a compatibility warning or claiming later releases', async () => {
    const fixture = new ProbeFixtureTransport()
    class ExactFixtureAdapter extends Rc215VersionAdapter {
      public override createTransport(): ProbeFixtureTransport {
        return fixture
      }
    }
    const exact = new ExactFixtureAdapter(transportOptions(globalThis.fetch))
    const baseline = adapterFor(new ProbeFixtureTransport())
    const result = await new VersionedBackendProbe([baseline, exact]).probe(candidate('0.2.1-rc.5'))

    expect(result?.capabilities).toMatchObject({
      dshVersion: '0.2.1-rc.5',
      adapterId: 'dsh-0.2.1-rc.5',
      compatibilityMode: 'exact',
      protocolVersion: 'rc215',
      featureProfile: { source: 'pinned-adapter' },
    })
    expect(result?.capabilities.compatibilityWarning).toBeUndefined()
    expect(exact.supportsCompatibilityVersion('0.2.1-rc.6')).toBe(false)
    expect(fixture.closeCalls).toBe(1)
  })

  it.each(['AUTH_REQUIRED', 'REQUEST_CANCELLED'] as const)(
    'propagates %s and closes the baseline transport',
    async (code) => {
      const controller = new AbortController()
      const failure = new AppError({ code, message: 'Fixture failure', retryable: false })
      class FailingTransport extends ProbeFixtureTransport {
        public override request<TResponse>(): Promise<TResponse> {
          if (code === 'REQUEST_CANCELLED') controller.abort(failure)
          return Promise.reject(failure)
        }
      }
      const fixture = new FailingTransport()
      await expect(
        new VersionedBackendProbe([adapterFor(fixture)]).probe(candidate('0.2.1-rc.4'), controller.signal),
      ).rejects.toBe(failure)
      expect(fixture.closeCalls).toBe(1)
    },
  )
})
