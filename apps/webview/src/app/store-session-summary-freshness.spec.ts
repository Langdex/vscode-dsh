// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import type { SessionDetail, SessionSummary, TurnEndReasonKind } from '@dsh-vscode/domain'
import type { HostMessage } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from './protocol-client.js'
import {
  createHostBackedAppStore as createAppStore,
  type FixtureRequest as WebviewRequest,
} from '../test/host-window-store.js'

const SESSION = 'fresh-summary'
const CREATED = 1_700_000_000_000
const PROMPT = CREATED + 60_000

const listed: SessionSummary = {
  id: SESSION,
  workspaceId: 'workspace-1',
  title: 'Old title',
  blank: true,
  status: 'running',
  createdAt: new Date(CREATED).toISOString(),
  updatedAt: new Date(CREATED).toISOString(),
}
const opened: SessionDetail = {
  ...listed,
  title: 'Accepted title',
  blank: false,
  status: 'idle',
  updatedAt: new Date(PROMPT).toISOString(),
  agentPreset: 'review',
  history: [],
  historyHasMore: false,
  configuration: {
    preset: 'review',
    toolMode: 'native',
    permissionPreset: 'workspace-write',
    planMode: false,
    model: { providerId: '', modelId: '' },
  },
}

// UI boundary regression: a structured event is actually delivered to the
// store before the refreshed detail arrives. Adapter races are tested at the
// repository boundary; neither suite substitutes for an Extension Host replay.
class SummaryClient {
  private readonly listeners = new Set<(message: HostMessage) => void>()
  private sequence = 0
  public listedItem: SessionSummary = listed
  public readonly markReadingCalls: Array<{ sessionId: string; unread: boolean; throughTurn: number }> = []
  public failMarkReading = false

  public request<T>(request: WebviewRequest): Promise<T> {
    switch (request.type) {
      case 'session.list':
        return Promise.resolve({ items: [this.listedItem] } as T)
      case 'session.open':
        return Promise.resolve(opened as T)
      case 'session.markReading': {
        const payload = (request as { payload: { sessionId: string; unread: boolean; throughTurn: number } })
          .payload
        this.markReadingCalls.push(payload)
        return this.failMarkReading ? Promise.reject(new Error('mark failed')) : Promise.resolve({} as T)
      }
      case 'subagent.list':
        return Promise.resolve({ entries: [], parentAvailable: true } as T)
      default:
        return Promise.resolve([] as T)
    }
  }

  public subscribe(listener: (message: HostMessage) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  public dispose(): void {
    this.listeners.clear()
  }

  public idle(): void {
    this.emit('session.status', { sessionId: SESSION, status: 'idle' })
  }

  public end(turn: number, reason: TurnEndReasonKind): void {
    this.emit('turn.ended', { sessionId: SESSION, turn, reason })
  }

  private emit(name: string, payload: unknown): void {
    this.sequence += 1
    for (const listener of this.listeners) listener({ type: 'event', sequence: this.sequence, name, payload })
  }
}

describe('Reopened session summaries in the Webview store', () => {
  it('marks successful background completions until the conversation is viewed', async () => {
    const client = new SummaryClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.refreshSessions()
      client.end(1, 'aborted')
      client.idle()
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)

      client.end(2, 'completed')
      client.idle()
      await store.refreshSessions()
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)

      await store.openSession(SESSION)
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
      client.end(3, 'completed')
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)

      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      try {
        client.end(4, 'completed')
        expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)

        visibility.mockReturnValue('visible')
        document.dispatchEvent(new Event('visibilitychange'))
        expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
      } finally {
        visibility.mockRestore()
      }
      expect(client.markReadingCalls).toEqual([])
    } finally {
      store.dispose()
    }
  })

  it('syncs reading marks to DSH when watching a turn finish or returning to a visible session', async () => {
    const client = new SummaryClient()
    client.listedItem = { ...listed, reading: { throughTurn: 0, unread: false } }
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.refreshSessions()
      await store.openSession(SESSION)
      expect(client.markReadingCalls).toEqual([])

      // Watching turn 1 complete immediately acknowledges it locally and in DSH.
      client.end(1, 'completed')
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
      expect(store.getState().sessions[0]?.reading).toEqual({ throughTurn: 1, unread: false })
      expect(client.markReadingCalls).toEqual([{ sessionId: SESSION, unread: false, throughTurn: 1 }])

      // Turn 2 completes while the webview is hidden: stays unread until the user returns.
      const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
      try {
        client.end(2, 'completed')
        expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)
        expect(store.getState().sessions[0]?.reading).toEqual({ throughTurn: 2, unread: true })
        expect(client.markReadingCalls).toHaveLength(1)

        visibility.mockReturnValue('visible')
        document.dispatchEvent(new Event('visibilitychange'))
        expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
        expect(store.getState().sessions[0]?.reading).toEqual({ throughTurn: 2, unread: false })
        expect(client.markReadingCalls).toEqual([
          { sessionId: SESSION, unread: false, throughTurn: 1 },
          { sessionId: SESSION, unread: false, throughTurn: 2 },
        ])
      } finally {
        visibility.mockRestore()
      }

      // Turn 3 completes while the Settings drawer covers the conversation; closing it syncs read.
      store.setDrawer('settings')
      client.end(3, 'completed')
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)
      expect(client.markReadingCalls).toHaveLength(2)

      store.setDrawer(undefined)
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
      expect(store.getState().sessions[0]?.reading).toEqual({ throughTurn: 3, unread: false })
      expect(client.markReadingCalls).toEqual([
        { sessionId: SESSION, unread: false, throughTurn: 1 },
        { sessionId: SESSION, unread: false, throughTurn: 2 },
        { sessionId: SESSION, unread: false, throughTurn: 3 },
      ])
    } finally {
      store.dispose()
    }
  })

  it('auto-clears unseen completion on refresh while preserving explicit manual unread marks', async () => {
    const client = new SummaryClient()
    client.listedItem = { ...listed, reading: { throughTurn: 2, unread: true } }
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.openSession(SESSION)
      await store.refreshSessions()
      expect(store.getState().sessions[0]?.reading).toEqual({ throughTurn: 2, unread: false })
      expect(client.markReadingCalls).toEqual([{ sessionId: SESSION, unread: false, throughTurn: 2 }])

      // Explicitly marking the currently visible session unread must stick across visibility and refreshes.
      await store.markReading?.(SESSION, true, 2)
      expect(store.getState().sessions[0]?.reading).toEqual({
        throughTurn: 2,
        unread: true,
        manualUnread: true,
      })
      client.listedItem = { ...listed, reading: { throughTurn: 2, unread: true, manualUnread: true } }
      await store.refreshSessions()
      expect(store.getState().sessions[0]?.reading).toEqual({
        throughTurn: 2,
        unread: true,
        manualUnread: true,
      })
      expect(client.markReadingCalls).toEqual([
        { sessionId: SESSION, unread: false, throughTurn: 2 },
        { sessionId: SESSION, unread: true, throughTurn: 2 },
      ])
    } finally {
      store.dispose()
    }
  })

  it('reconciles local unread badges when DSH reports a background session was read elsewhere', async () => {
    const client = new SummaryClient()
    client.listedItem = { ...listed, reading: { throughTurn: 0, unread: false } }
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.refreshSessions()
      // Turn 2 completes while no session is open in VS Code.
      client.end(2, 'completed')
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)

      // A stale list at turn 1 must not clear the turn 2 badge.
      client.listedItem = { ...listed, reading: { throughTurn: 1, unread: false } }
      await store.refreshSessions()
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(true)

      // Once DSH reports turn 2 read (e.g. opened in DSH Desktop), clear the local badge too.
      client.listedItem = { ...listed, reading: { throughTurn: 2, unread: false } }
      await store.refreshSessions()
      expect(store.getState().unreadCompletedSessionIds.has(SESSION)).toBe(false)
    } finally {
      store.dispose()
    }
  })

  it('bounds auto-mark retries when DSH fails to clear an unseen completion', async () => {
    const client = new SummaryClient()
    client.failMarkReading = true
    client.listedItem = { ...listed, reading: { throughTurn: 1, unread: true } }
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.openSession(SESSION)
      await store.refreshSessions()
      await store.refreshSessions()
      await store.refreshSessions()
      expect(client.markReadingCalls).toHaveLength(2)
    } finally {
      store.dispose()
    }
  })

  it('keeps a received idle status and refreshed durable fields across repeated opens', async () => {
    const client = new SummaryClient()
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.refreshSessions()
      expect(store.getState().sessions[0]?.status).toBe('running')
      client.idle()
      expect(store.getState().sessions[0]?.status).toBe('idle')
      for (let attempt = 0; attempt < 2; attempt += 1) {
        await store.openSession(SESSION)
        expect(store.getState().sessions[0]).toMatchObject({
          title: 'Accepted title',
          blank: false,
          status: 'idle',
          updatedAt: new Date(PROMPT).toISOString(),
          agentPreset: 'review',
        })
        expect(store.getState().configuration?.preset).toBe('review')
      }
    } finally {
      store.dispose()
    }
  })
})
