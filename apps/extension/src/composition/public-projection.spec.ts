import { describe, expect, it } from 'vitest'
import { CONNECTION_PHASES } from '@dsh-vscode/domain'
import { publicState } from './public-projection.js'

describe('public connection progress', () => {
  it('projects the runtime source without forwarding the endpoint or process', () => {
    expect(
      publicState({
        kind: 'connected',
        backend: {
          endpoint: { host: '127.0.0.1', port: 3939, baseUrl: 'http://127.0.0.1:3939' },
          pid: 1234,
          ownership: 'external',
          connectionSource: 'desktop',
          capabilities: {
            protocolVersion: 'fixture',
            dshVersion: 'fixture',
            features: new Set(),
            subagentFollowUpWithoutLiveParent: true,
          },
        },
      }),
    ).toEqual({
      kind: 'connected',
      connectionSource: 'desktop',
      dshVersion: 'fixture',
      sessionRestore: false,
      jobController: false,
      accountLifecycleAvailable: false,
      subagentFollowUpWithoutLiveParent: true,
    })
  })

  it.each(CONNECTION_PHASES)('projects only the safe phase for %s', (phase) => {
    expect(
      publicState({
        kind: 'connecting',
        phase,
        candidate: {
          endpoint: { host: '127.0.0.1', port: 3939, baseUrl: 'http://127.0.0.1:3939' },
          source: 'process-scan',
          confidence: 100,
          pid: 1234,
          commandLine: 'private-runtime --token=fixture-private',
        },
      }),
    ).toEqual({ kind: 'connecting', phase })
    expect(publicState({ kind: 'discovering', attempt: 3, phase })).toEqual({ kind: 'discovering', phase })
  })

  it.each(['exact', 'best-effort'] as const)(
    'only advertises Agent Teams for a pinned adapter (%s)',
    (compatibilityMode) => {
      const snapshot = publicState({
        kind: 'connected',
        backend: {
          endpoint: { host: '127.0.0.1', port: 3939, baseUrl: 'http://127.0.0.1:3939' },
          ownership: 'external',
          capabilities: {
            protocolVersion: 'fixture',
            dshVersion: 'fixture',
            compatibilityMode,
            features: new Set(['agent-teams']),
          },
        },
      })
      if (compatibilityMode === 'exact') expect(snapshot).toHaveProperty('agentTeamsAvailable', true)
      else expect(snapshot).not.toHaveProperty('agentTeamsAvailable')
    },
  )

  it('keeps old snapshots compatible and local runtime details private', () => {
    expect(publicState({ kind: 'discovering', attempt: 1 })).toEqual({ kind: 'discovering' })
    expect(
      publicState({
        kind: 'starting',
        runtime: {
          executable: '/private/runtime',
          version: '0.2.1-rc.2',
          supported: true,
          source: 'configured',
        },
      }),
    ).toEqual({ kind: 'starting' })
  })
})
