import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import type { AppState, StateSetter } from './types.js'

const MAX_AUTO_MARK_ATTEMPTS = 2

export interface PendingVisibleReadAck {
  readonly sessionId: string
  readonly throughTurn: number
  readonly connectionEpoch: number | undefined
}

export interface ReadingSyncHost {
  readonly client: ProtocolClient
  readonly setState: StateSetter
  readonly isDisposed: () => boolean
}

export interface ReadingSyncController {
  readonly recordCompletedTurn: (sessionId: string, turn: number, connectionEpoch: number | undefined) => void
  readonly observedCompletedTurn: (
    sessionId: string,
    connectionEpoch: number | undefined,
  ) => number | undefined
  readonly forgetSession: (sessionId: string) => void
  readonly beginManualMark: (
    sessionId: string,
    unread: boolean,
    connectionEpoch: number | undefined,
  ) => number
  readonly isCurrentGeneration: (
    sessionId: string,
    generation: number,
    connectionEpoch: number | undefined,
  ) => boolean
  readonly acknowledgeVisibleSession: (current: AppState) => {
    readonly state: AppState
    readonly markRead?: PendingVisibleReadAck
  }
  readonly syncAutoMarkRead: (ack: PendingVisibleReadAck) => void
  readonly dispose: () => void
}

const isSessionVisible = (current: AppState, sessionId: string | undefined): sessionId is string =>
  sessionId !== undefined &&
  current.transcript?.sessionId === sessionId &&
  current.activeSubagent === undefined &&
  current.pendingSession === undefined &&
  current.drawer !== 'settings' &&
  document.visibilityState !== 'hidden'

const supportsReadingMarks = (current: AppState): boolean =>
  current.sessions.some((row) => row.reading !== undefined)

export function createReadingSync(host: ReadingSyncHost): ReadingSyncController {
  const { client, setState, isDisposed } = host
  let trackedEpoch: number | undefined = -1
  const observedCompletedTurns = new Map<string, number>()
  const inFlightAutoMarkTurn = new Map<string, number>()
  const autoMarkAttempts = new Map<string, { readonly turn: number; readonly count: number }>()
  const generations = new Map<string, number>()

  const ensureEpoch = (connectionEpoch: number | undefined): void => {
    if (trackedEpoch === connectionEpoch) return
    trackedEpoch = connectionEpoch
    observedCompletedTurns.clear()
    inFlightAutoMarkTurn.clear()
    autoMarkAttempts.clear()
    generations.clear()
  }

  const canAttemptAutoMark = (sessionId: string, throughTurn: number): boolean => {
    if ((inFlightAutoMarkTurn.get(sessionId) ?? -1) >= throughTurn) return false
    const attempt = autoMarkAttempts.get(sessionId)
    return attempt === undefined || attempt.turn < throughTurn || attempt.count < MAX_AUTO_MARK_ATTEMPTS
  }

  return {
    recordCompletedTurn: (sessionId, turn, connectionEpoch) => {
      ensureEpoch(connectionEpoch)
      const previous = observedCompletedTurns.get(sessionId)
      if (previous === undefined || turn > previous) observedCompletedTurns.set(sessionId, turn)
      const attempt = autoMarkAttempts.get(sessionId)
      if (attempt !== undefined && turn > attempt.turn) autoMarkAttempts.delete(sessionId)
    },
    observedCompletedTurn: (sessionId, connectionEpoch) => {
      ensureEpoch(connectionEpoch)
      return observedCompletedTurns.get(sessionId)
    },
    forgetSession: (sessionId) => {
      observedCompletedTurns.delete(sessionId)
      inFlightAutoMarkTurn.delete(sessionId)
      autoMarkAttempts.delete(sessionId)
      generations.delete(sessionId)
    },
    beginManualMark: (sessionId, unread, connectionEpoch) => {
      ensureEpoch(connectionEpoch)
      const generation = (generations.get(sessionId) ?? 0) + 1
      generations.set(sessionId, generation)
      if (unread) {
        inFlightAutoMarkTurn.delete(sessionId)
        autoMarkAttempts.delete(sessionId)
      }
      return generation
    },
    isCurrentGeneration: (sessionId, generation, connectionEpoch) => {
      ensureEpoch(connectionEpoch)
      return generations.get(sessionId) === generation
    },
    acknowledgeVisibleSession: (current) => {
      ensureEpoch(current.connectionEpoch)
      const sessionId = current.activeSessionId
      if (!isSessionVisible(current, sessionId)) return { state: current }
      const row = current.sessions.find((item) => item.id === sessionId)
      const hasLocalUnread = current.unreadCompletedSessionIds.has(sessionId)
      const hasAutoUnread = row?.reading?.unread === true && row.reading.manualUnread !== true
      if (!hasLocalUnread && !hasAutoUnread) return { state: current }

      const observed = observedCompletedTurns.get(sessionId) ?? 0
      const throughTurn = Math.max(observed, row?.reading?.throughTurn ?? 0)
      const shouldSync = supportsReadingMarks(current) && canAttemptAutoMark(sessionId, throughTurn)
      if (!hasLocalUnread && !shouldSync) return { state: current }

      const unreadCompletedSessionIds = hasLocalUnread
        ? (() => {
            const next = new Set(current.unreadCompletedSessionIds)
            next.delete(sessionId)
            return next
          })()
        : current.unreadCompletedSessionIds
      const nextSessions =
        shouldSync && row?.reading !== undefined
          ? current.sessions.map((item) =>
              item.id === sessionId
                ? {
                    ...item,
                    reading: {
                      throughTurn: Math.max(item.reading?.throughTurn ?? 0, throughTurn),
                      unread: false,
                    },
                  }
                : item,
            )
          : current.sessions

      return {
        state:
          unreadCompletedSessionIds === current.unreadCompletedSessionIds && nextSessions === current.sessions
            ? current
            : { ...current, unreadCompletedSessionIds, sessions: nextSessions },
        ...(shouldSync
          ? { markRead: { sessionId, throughTurn, connectionEpoch: current.connectionEpoch } }
          : {}),
      }
    },
    syncAutoMarkRead: ({ sessionId, throughTurn, connectionEpoch }) => {
      if (isDisposed()) return
      ensureEpoch(connectionEpoch)
      if (!canAttemptAutoMark(sessionId, throughTurn)) return
      const previousAttempt = autoMarkAttempts.get(sessionId)
      const nextCount = previousAttempt?.turn === throughTurn ? previousAttempt.count + 1 : 1
      autoMarkAttempts.set(sessionId, { turn: throughTurn, count: nextCount })
      inFlightAutoMarkTurn.set(sessionId, throughTurn)
      const generation = (generations.get(sessionId) ?? 0) + 1
      generations.set(sessionId, generation)

      void client
        .request<unknown>({
          type: 'session.markReading',
          requestId: requestId(),
          payload: { sessionId, unread: false, throughTurn },
        })
        .then(() => {
          if (isDisposed() || trackedEpoch !== connectionEpoch) return
          if (inFlightAutoMarkTurn.get(sessionId) === throughTurn) inFlightAutoMarkTurn.delete(sessionId)
          if (generations.get(sessionId) !== generation) return
          setState((current) => {
            if (current.connectionEpoch !== connectionEpoch) return current
            const currentRow = current.sessions.find((row) => row.id === sessionId)
            if (currentRow?.reading === undefined) return current
            const currentTurn = currentRow.reading.throughTurn
            if (currentTurn > throughTurn) return current
            if (!currentRow.reading.unread && currentTurn === throughTurn && !currentRow.reading.manualUnread)
              return current
            return {
              ...current,
              sessions: current.sessions.map((row) =>
                row.id === sessionId
                  ? {
                      ...row,
                      reading: { throughTurn: Math.max(currentTurn, throughTurn), unread: false },
                    }
                  : row,
              ),
            }
          })
        })
        .catch(() => {
          if (trackedEpoch === connectionEpoch && inFlightAutoMarkTurn.get(sessionId) === throughTurn)
            inFlightAutoMarkTurn.delete(sessionId)
        })
    },
    dispose: () => {
      observedCompletedTurns.clear()
      inFlightAutoMarkTurn.clear()
      autoMarkAttempts.clear()
      generations.clear()
    },
  }
}
