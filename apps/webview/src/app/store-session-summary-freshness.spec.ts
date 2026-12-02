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

  public request<T>(request: WebviewRequest): Promise<T> {
    switch (request.type) {
      case 'session.list':
        return Promise.resolve({ items: [listed] } as T)
      case 'session.open':
        return Promise.resolve(opened as T)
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
