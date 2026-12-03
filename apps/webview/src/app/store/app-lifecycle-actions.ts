import { diagnosticsSnapshotSchema } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import type { createDshUpdateActions } from './dsh-update.js'
import type { AppActions } from './types.js'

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
  'initialize' | 'reconnect' | 'readDiagnostics' | 'showDiagnostics'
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
