import { diagnosticsSnapshotSchema } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import type { createDshUpdateActions } from './dsh-update.js'
import type {
  AppActions,
  DshRestartAvailabilityView,
  DshRestartBusySessionView,
  DshRestartBusyView,
  DshRestartExecutionView,
  DshRestartStatusView,
  DshRestartTargetView,
} from './types.js'

type DshUpdateActions = ReturnType<typeof createDshUpdateActions>

export interface AppLifecycleActionDependencies {
  readonly applyBusyEnterPreference: () => Promise<void>
  readonly checkDshUpdates: DshUpdateActions['checkDshUpdates']
  readonly client: ProtocolClient
  readonly invalidateFeedback: () => void
  readonly isConnected: () => boolean
  readonly markStartupRestoreArmed: () => void
  readonly setConnectionInitializing: (pending: boolean) => void
  readonly refresh: () => Promise<void>
}

export function createAppLifecycleActions(deps: AppLifecycleActionDependencies): Pick<
  AppActions,
  'initialize' | 'reconnect' | 'readRestartDshStatus' | 'restartDsh' | 'readDiagnostics' | 'showDiagnostics'
> & {
  readonly refreshOnConnected: () => void
} {
  const {
    applyBusyEnterPreference,
    checkDshUpdates,
    client,
    invalidateFeedback,
    markStartupRestoreArmed,
    refresh,
  } = deps

  let initialization: Promise<void> | undefined
  let awaitingReady: { connected: boolean } | undefined
  const refreshOnConnected = (): void => {
    if (awaitingReady !== undefined) {
      awaitingReady.connected = true
      return
    }
    void refresh().catch(() => undefined)
  }

  const initialize = async (): Promise<void> => {
    let armed = false
    const handshake = { connected: false }
    awaitingReady = handshake
    deps.setConnectionInitializing(true)
    try {
      try {
        await client.request<unknown>({ type: 'app.ready', requestId: requestId() })
      } finally {
        awaitingReady = undefined
        deps.setConnectionInitializing(false)
      }
      // The Host sends its connection snapshot and surface assignment before
      // replying. Read the directory once, after both can inform restoration.
      markStartupRestoreArmed()
      armed = true
      const refreshPromise = refresh()
      // The busy-Enter preference is independent of the directory snapshot.
      void applyBusyEnterPreference()
      await refreshPromise
    } finally {
      if (!armed) {
        markStartupRestoreArmed()
        if (handshake.connected && deps.isConnected()) refreshOnConnected()
      }
      // Runtime/npm inspection competes with connection and session reads.
      // Start it after startup settles, including when connection failed.
      void checkDshUpdates(false).catch(() => undefined)
    }
  }

  return {
    refreshOnConnected,
    initialize: () => {
      initialization ??= initialize().finally(() => {
        initialization = undefined
      })
      return initialization
    },
    reconnect: async () => {
      invalidateFeedback()
      await client.request<unknown>({ type: 'connection.retry', requestId: requestId() })
      await refresh()
    },
    readRestartDshStatus: async () => {
      const raw = await client.request<unknown>({
        type: 'runtime.restart.status',
        requestId: requestId(),
      })
      return parseRestartStatus(raw)
    },
    restartDsh: async (force = false) => {
      const raw = await client.request<unknown>({
        type: 'runtime.restart.execute',
        requestId: requestId(),
        payload: { force },
      })
      const parsed = parseRestartExecution(raw)
      if (parsed?.outcome === 'restarted') {
        invalidateFeedback()
        await refresh()
      }
      return parsed
    },
    readDiagnostics: async () => {
      const parsed = diagnosticsSnapshotSchema.safeParse(
        await client.request<unknown>({ type: 'diagnostics.snapshot', requestId: requestId() }),
      )
      if (!parsed.success) return undefined
      return {
        extensionVersion: parsed.data.extensionVersion,
        ...(parsed.data.dshVersion === undefined ? {} : { dshVersion: parsed.data.dshVersion }),
        state: parsed.data.state,
        ...(parsed.data.endpointKind === undefined ? {} : { endpointKind: parsed.data.endpointKind }),
        canReconnect: parsed.data.canReconnect,
        recentEvents: parsed.data.recentEvents,
      }
    },
    showDiagnostics: async () => {
      await client.request<unknown>({ type: 'diagnostics.show', requestId: requestId() })
    },
  }
}

const RESTART_TARGETS = new Set<DshRestartTargetView>([
  'managed-cli',
  'desktop',
  'external-cli',
  'not-connected',
])

const RESTART_AVAILABILITIES = new Set<DshRestartAvailabilityView>([
  'ready',
  'in-progress',
  'upgrade-connector',
  'unsupported-host',
  'external-cli',
  'not-connected',
])

const RESTART_OUTCOMES = new Set<DshRestartExecutionView['outcome']>([
  'restarted',
  'restarting-manual-reconnect',
  'blocked-install',
  'confirm-busy',
  'confirm-unknown',
  'in-progress',
  'upgrade-connector',
  'unsupported-host',
  'external-cli',
  'not-connected',
  'failed',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseBusy(raw: unknown): DshRestartBusyView | undefined {
  if (!isRecord(raw)) return undefined
  const installState =
    raw.installState === 'running' || raw.installState === 'unknown' ? raw.installState : 'idle'
  const sessions: DshRestartBusySessionView[] = []
  if (Array.isArray(raw.sessions)) {
    for (const item of raw.sessions) {
      if (!isRecord(item)) continue
      sessions.push({
        id: typeof item.id === 'string' ? item.id : '',
        title: typeof item.title === 'string' ? item.title : '',
      })
    }
  }
  const jobNames: string[] = []
  if (Array.isArray(raw.jobNames)) {
    for (const item of raw.jobNames) {
      if (typeof item === 'string' && item.trim() !== '') jobNames.push(item)
    }
  }
  return {
    known: raw.known === true,
    blocked: raw.blocked === true,
    active: raw.active === true,
    installing: raw.installing === true,
    installState,
    turns: typeof raw.turns === 'number' && Number.isInteger(raw.turns) ? raw.turns : 0,
    queued: typeof raw.queued === 'number' && Number.isInteger(raw.queued) ? raw.queued : 0,
    jobs: typeof raw.jobs === 'number' && Number.isInteger(raw.jobs) ? raw.jobs : 0,
    sessions,
    jobNames,
  }
}

function parseRestartStatus(raw: unknown): DshRestartStatusView | undefined {
  if (!isRecord(raw)) return undefined
  const target = raw.target as DshRestartTargetView
  const availability = raw.availability as DshRestartAvailabilityView
  const busy = parseBusy(raw.busy)
  if (!RESTART_TARGETS.has(target) || !RESTART_AVAILABILITIES.has(availability) || busy === undefined)
    return undefined
  return {
    target,
    availability,
    expectedRecovery: raw.expectedRecovery === 'manual' ? 'manual' : 'automatic',
    busy,
  }
}

function parseRestartExecution(raw: unknown): DshRestartExecutionView | undefined {
  if (!isRecord(raw)) return undefined
  const outcome = raw.outcome as DshRestartExecutionView['outcome']
  const target = raw.target as DshRestartTargetView
  if (!RESTART_OUTCOMES.has(outcome) || !RESTART_TARGETS.has(target)) return undefined
  const busy = parseBusy(raw.busy)
  const code = typeof raw.code === 'string' ? raw.code : undefined
  return {
    outcome,
    target,
    ...(busy === undefined ? {} : { busy }),
    ...(code === undefined ? {} : { code }),
  }
}
