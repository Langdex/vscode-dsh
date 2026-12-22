import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type {
  BackendCapabilities,
  BackendState,
  DshBackend,
  SessionSummary,
  TaskSummary,
} from '@dsh-vscode/domain'
import { DshRestartService, type DesktopRestartTransport } from './dsh-restart.js'

const CAPABILITIES = {} as unknown as BackendCapabilities

const MANAGED_CONNECTED: BackendState = {
  kind: 'connected',
  backend: {
    endpoint: { host: '127.0.0.1', port: 43100, baseUrl: 'http://127.0.0.1:43100' },
    ownership: 'managed',
    connectionSource: 'cli',
    capabilities: CAPABILITIES,
  },
}

const DESKTOP_CONNECTED: BackendState = {
  kind: 'connected',
  backend: {
    endpoint: { host: '127.0.0.1', port: 43200, baseUrl: 'http://127.0.0.1:43200' },
    ownership: 'external',
    connectionSource: 'desktop',
    localDesktopPairing: true,
    capabilities: CAPABILITIES,
  },
}

const EXTERNAL_CLI_CONNECTED: BackendState = {
  kind: 'connected',
  backend: {
    endpoint: { host: '127.0.0.1', port: 43300, baseUrl: 'http://127.0.0.1:43300' },
    ownership: 'external',
    connectionSource: 'cli',
    capabilities: CAPABILITIES,
  },
}

function makeBackend(sessions: readonly Partial<SessionSummary>[] = []): DshBackend {
  return {
    sessions: {
      list: vi.fn(() => Promise.resolve({ items: sessions as SessionSummary[] })),
    },
  } as unknown as DshBackend
}

const resolved = (): Promise<void> => Promise.resolve()

describe('DshRestartService', () => {
  it('restarts an idle managed CLI process and invalidates runtime discovery', async () => {
    const invalidateRuntime = vi.fn()
    const reconnectAfterManagedRestart = vi.fn(resolved)
    const activeStates: boolean[] = []
    const service = new DshRestartService({
      getConnectionState: () => MANAGED_CONNECTED,
      getBackend: () => makeBackend([{ id: 's1', title: 'Done', status: 'idle' }]),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [],
      invalidateRuntime,
      disconnectBeforeRestart: vi.fn(resolved),
      reconnectAfterManagedRestart,
      reconnectAfterDesktopRestart: vi.fn(resolved),
      onRestartActiveChange: (active) => activeStates.push(active),
      dshHome: () => path.join(tmpdir(), 'non-existent-dsh-home-idle'),
    })

    const status = await service.status()
    expect(status.target).toBe('managed-cli')
    expect(status.availability).toBe('ready')
    expect(status.busy.active).toBe(false)
    expect(status.busy.blocked).toBe(false)

    const result = await service.execute()
    expect(result).toEqual({ outcome: 'restarted', target: 'managed-cli' })
    expect(invalidateRuntime).toHaveBeenCalledTimes(1)
    expect(reconnectAfterManagedRestart).toHaveBeenCalledTimes(1)
    expect(activeStates).toEqual([true, false])
  })

  it('hard-blocks managed CLI restart during active plugin install even when force=true', async () => {
    const dshHome = mkdtempSync(path.join(tmpdir(), 'dsh-restart-cli-'))
    try {
      const pmDir = path.join(dshHome, 'profiles', 'web', '.plugin-manager')
      mkdirSync(pmDir, { recursive: true })
      writeFileSync(path.join(pmDir, 'run.json'), JSON.stringify({ pid: 9999, grouped: false }))

      const reconnectAfterManagedRestart = vi.fn(resolved)
      const service = new DshRestartService({
        getConnectionState: () => MANAGED_CONNECTED,
        getBackend: () => makeBackend(),
        hasActiveLocalPluginInstall: () => false,
        listActiveTasks: () => [],
        invalidateRuntime: vi.fn(),
        disconnectBeforeRestart: vi.fn(resolved),
        reconnectAfterManagedRestart,
        reconnectAfterDesktopRestart: vi.fn(resolved),
        dshHome: () => dshHome,
        probePid: () => 'alive',
      })

      const result = await service.execute({ force: true })
      expect(result.outcome).toBe('blocked-install')
      expect(result.busy?.blocked).toBe(true)
      expect(reconnectAfterManagedRestart).not.toHaveBeenCalled()
    } finally {
      rmSync(dshHome, { recursive: true, force: true })
    }
  })

  it('requires confirmation when managed CLI has active sessions or background jobs, then allows force=true', async () => {
    const reconnectAfterManagedRestart = vi.fn(resolved)
    const activeJob: Partial<TaskSummary> = {
      taskId: 'job-1',
      kind: 'job',
      sessionId: 's1',
      title: 'Run tests',
      status: 'running',
    }
    const service = new DshRestartService({
      getConnectionState: () => MANAGED_CONNECTED,
      getBackend: () => makeBackend([{ id: 's1', title: 'Refactor auth', status: 'running' }]),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [activeJob as TaskSummary],
      invalidateRuntime: vi.fn(),
      disconnectBeforeRestart: vi.fn(resolved),
      reconnectAfterManagedRestart,
      reconnectAfterDesktopRestart: vi.fn(resolved),
      dshHome: () => path.join(tmpdir(), 'non-existent-dsh-home-busy'),
    })

    const first = await service.execute({ force: false })
    expect(first.outcome).toBe('confirm-busy')
    expect(first.busy?.turns).toBe(1)
    expect(first.busy?.jobs).toBe(1)
    expect(first.busy?.sessions).toEqual([{ id: 's1', title: 'Refactor auth' }])
    expect(first.busy?.jobNames).toEqual(['Run tests'])
    expect(reconnectAfterManagedRestart).not.toHaveBeenCalled()

    const forced = await service.execute({ force: true })
    expect(forced.outcome).toBe('restarted')
    expect(reconnectAfterManagedRestart).toHaveBeenCalledTimes(1)
  })

  it('restarts Desktop via dsh-vscode-connect, waits for old listener close, and reconnects automatically', async () => {
    const calls: string[] = []
    let oldEndpointChecks = 0
    const desktopTransport: DesktopRestartTransport = {
      readDesktopRestartStatus: vi.fn(() =>
        Promise.resolve({
          kind: 'available' as const,
          body: {
            supported: true,
            platform: 'win32',
            expectedRecovery: 'automatic',
            inProgress: false,
            busy: {
              known: true,
              blocked: false,
              active: false,
              installing: false,
              installState: 'idle',
              turns: 0,
              queued: 0,
              jobs: 0,
              sessions: [],
              jobNames: [],
            },
          },
        }),
      ),
      requestDesktopRestart: vi.fn(() => {
        calls.push('request-restart')
        return Promise.resolve({
          kind: 'accepted' as const,
          body: { accepted: true, restartId: 'r-1', expectedRecovery: 'automatic' },
        })
      }),
      isLoopbackApiAlive: vi.fn(() => {
        oldEndpointChecks += 1
        calls.push(`probe-${oldEndpointChecks}`)
        return Promise.resolve(oldEndpointChecks < 2)
      }),
    }
    const service = new DshRestartService({
      getConnectionState: () => DESKTOP_CONNECTED,
      getBackend: () => makeBackend(),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [],
      desktopTransport,
      invalidateRuntime: vi.fn(),
      disconnectBeforeRestart: vi.fn(() => {
        calls.push('disconnect')
        return Promise.resolve()
      }),
      reconnectAfterManagedRestart: vi.fn(resolved),
      reconnectAfterDesktopRestart: vi.fn(() => {
        calls.push('reconnect-desktop')
        return Promise.resolve()
      }),
      sleep: resolved,
      shutdownGraceDelayMs: 0,
    })

    const result = await service.execute()
    expect(result).toEqual({ outcome: 'restarted', target: 'desktop' })
    expect(calls).toEqual(['request-restart', 'disconnect', 'probe-1', 'probe-2', 'reconnect-desktop'])
  })

  it('reports upgrade-connector when older dsh-vscode-connect rejects restart-status with INVALID_CONTROL', async () => {
    const desktopTransport: DesktopRestartTransport = {
      readDesktopRestartStatus: vi.fn(() => Promise.resolve({ kind: 'unsupported-connector' as const })),
      requestDesktopRestart: vi.fn(() => Promise.resolve({ kind: 'unsupported-connector' as const })),
      isLoopbackApiAlive: vi.fn(() => Promise.resolve(false)),
    }
    const service = new DshRestartService({
      getConnectionState: () => DESKTOP_CONNECTED,
      getBackend: () => makeBackend(),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [],
      desktopTransport,
      invalidateRuntime: vi.fn(),
      disconnectBeforeRestart: vi.fn(resolved),
      reconnectAfterManagedRestart: vi.fn(resolved),
      reconnectAfterDesktopRestart: vi.fn(resolved),
    })

    const status = await service.status()
    expect(status.target).toBe('desktop')
    expect(status.availability).toBe('upgrade-connector')
    expect(await service.execute()).toEqual({ outcome: 'upgrade-connector', target: 'desktop' })
  })

  it('identifies external CLI cleanly when /api/vscode-desktop-connect returns 404', async () => {
    const desktopTransport: DesktopRestartTransport = {
      readDesktopRestartStatus: vi.fn(() => Promise.resolve({ kind: 'not-desktop' as const })),
      requestDesktopRestart: vi.fn(() => Promise.resolve({ kind: 'failed' as const, code: 'HTTP_404' })),
      isLoopbackApiAlive: vi.fn(() => Promise.resolve(false)),
    }
    const service = new DshRestartService({
      getConnectionState: () => EXTERNAL_CLI_CONNECTED,
      getBackend: () => makeBackend(),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [],
      desktopTransport,
      invalidateRuntime: vi.fn(),
      disconnectBeforeRestart: vi.fn(resolved),
      reconnectAfterManagedRestart: vi.fn(resolved),
      reconnectAfterDesktopRestart: vi.fn(resolved),
    })

    const status = await service.status()
    expect(status.target).toBe('external-cli')
    expect(status.availability).toBe('external-cli')
    expect(await service.execute()).toEqual({ outcome: 'external-cli', target: 'external-cli' })
  })

  it('handles macOS Desktop manual-reconnect outcome cleanly', async () => {
    const disconnectBeforeRestart = vi.fn(resolved)
    const reconnectAfterDesktopRestart = vi.fn(resolved)
    const desktopTransport: DesktopRestartTransport = {
      readDesktopRestartStatus: vi.fn(() =>
        Promise.resolve({
          kind: 'available' as const,
          body: {
            supported: true,
            platform: 'darwin',
            expectedRecovery: 'manual',
            inProgress: false,
            busy: {
              known: true,
              blocked: false,
              active: false,
              installing: false,
              installState: 'idle',
              turns: 0,
              queued: 0,
              jobs: 0,
              sessions: [],
              jobNames: [],
            },
          },
        }),
      ),
      requestDesktopRestart: vi.fn(() =>
        Promise.resolve({
          kind: 'accepted' as const,
          body: { accepted: true, restartId: 'r-mac', expectedRecovery: 'manual' },
        }),
      ),
      isLoopbackApiAlive: vi.fn(() => Promise.resolve(false)),
    }
    const service = new DshRestartService({
      getConnectionState: () => DESKTOP_CONNECTED,
      getBackend: () => makeBackend(),
      hasActiveLocalPluginInstall: () => false,
      listActiveTasks: () => [],
      desktopTransport,
      invalidateRuntime: vi.fn(),
      disconnectBeforeRestart,
      reconnectAfterManagedRestart: vi.fn(resolved),
      reconnectAfterDesktopRestart,
    })

    const result = await service.execute()
    expect(result).toEqual({ outcome: 'restarting-manual-reconnect', target: 'desktop' })
    expect(disconnectBeforeRestart).toHaveBeenCalledTimes(1)
    expect(reconnectAfterDesktopRestart).not.toHaveBeenCalled()
  })
})
