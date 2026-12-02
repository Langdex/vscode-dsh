// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import type { ProtocolClient } from './protocol-client.js'
import {
  createHostBackedAppStore as createAppStore,
  type FixtureRequest as WebviewRequest,
} from '../test/host-window-store.js'

function session(id: string): Record<string, unknown> {
  return {
    id,
    workspaceId: 'workspace',
    title: id,
    blank: false,
    status: 'idle',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    history: [],
    permissionPresets: ['workspace-write'],
    configuration: {
      preset: 'standard',
      toolMode: 'native',
      permissionPreset: 'workspace-write',
      planMode: false,
      model: { providerId: 'provider', modelId: 'model' },
    },
  }
}

describe('session removal navigation', () => {
  it('moves an acknowledged archive into the cached archive list before a slow directory refresh', async () => {
    const acknowledgement = deferred<void>()
    const refreshStarted = deferred<void>()
    const refreshResult = deferred<void>()
    let archiving = false
    let archiveReads = 0
    const client = {
      subscribe: () => () => {},
      dispose: () => {},
      request: async (request: WebviewRequest): Promise<unknown> => {
        if (request.type === 'session.archive') {
          await acknowledgement.promise
          archiving = true
          return {}
        }
        if (request.type === 'session.list') {
          if (request.payload?.archived === true) {
            archiveReads += 1
            return { items: [session('already-archived')] }
          }
          if (archiving) {
            refreshStarted.resolve()
            await refreshResult.promise
          }
          // The normal list may still contain the just-archived row until
          // DSH publishes its archive echo. It must not reappear as normal.
          return { items: [session('to-archive'), session('other')] }
        }
        if (request.type === 'workspace.list') return { items: [] }
        return []
      },
    }
    const store = createAppStore(client as unknown as ProtocolClient)
    try {
      await store.refreshSessions()
      await store.loadArchivedSessions()
      const archivingSession = store.removeSession('to-archive')
      expect(store.sessions.map((entry) => entry.id)).toContain('to-archive')
      expect(store.getState().archivedSessions.map((entry) => entry.id)).toEqual(['already-archived'])

      acknowledgement.resolve()
      await refreshStarted.promise
      expect(store.sessions.map((entry) => entry.id)).toEqual(['other'])
      expect(store.getState().archivedSessions.map((entry) => entry.id)).toEqual([
        'to-archive',
        'already-archived',
      ])

      refreshResult.resolve()
      await archivingSession
      expect(store.sessions.map((entry) => entry.id)).toEqual(['other'])
      expect(store.getState().archivedSessions.map((entry) => entry.id)).toEqual([
        'to-archive',
        'already-archived',
      ])
      expect(archiveReads).toBe(1)
    } finally {
      store.dispose()
    }
  })

  it.each(['removeSession', 'deleteSession'] as const)(
    '%s preserves a newer session selection',
    async (operation) => {
      let finish: () => void = () => {
        throw new Error('Mutation not requested')
      }
      const opened: string[] = []
      const client = {
        subscribe: () => () => {},
        dispose: () => {},
        request: async (request: WebviewRequest) => {
          if (request.type === 'session.open') {
            opened.push(request.payload.sessionId)
            return session(request.payload.sessionId)
          }
          if (request.type === 'session.archive' || request.type === 'session.remove') {
            await new Promise<void>((resolve) => {
              finish = resolve
            })
            return {}
          }
          if (request.type === 'session.list') return { items: [session('replacement'), session('new')] }
          if (request.type === 'subagent.list') return { entries: [], parentAvailable: true }
          if (request.type === 'models.session.list') return { models: [], failures: [], routable: true }
          return []
        },
      }
      const store = createAppStore(client as unknown as ProtocolClient)
      try {
        await store.openSession('old')
        const mutation = store[operation]('old')
        await store.openSession('new')
        finish()
        await mutation
        expect(opened).toEqual(['old', 'new'])
        expect(store.activeSessionId).toBe('new')
        expect(store.timeline.sessionId).toBe('new')
      } finally {
        store.dispose()
      }
    },
  )
})

describe('created session navigation', () => {
  it.each([
    ['create', true, false],
    ['fork', true, false],
    ['create', false, false],
    ['fork', false, false],
    ['fork', true, true],
    ['fork', false, true],
  ] as const)(
    '%s respects newer navigation: %s, rename failure: %s',
    async (operation, switchSession, renameFails) => {
      let finish: () => void = () => {
        throw new Error('Creation not requested')
      }
      let created = false
      const client = {
        subscribe: () => () => {},
        dispose: () => {},
        request: async (request: WebviewRequest) => {
          if (request.type === 'session.open') return session(request.payload.sessionId)
          if (request.type === 'session.create' || request.type === 'session.fork') {
            await new Promise<void>((resolve) => {
              finish = resolve
            })
            created = true
            return session('created')
          }
          if (request.type === 'session.list')
            return { items: [session('old'), session('new'), ...(created ? [session('created')] : [])] }
          if (request.type === 'session.rename' && renameFails) throw new Error('Rename failed')
          if (request.type === 'subagent.list') return { entries: [], parentAvailable: true }
          if (request.type === 'models.session.list') return { models: [], failures: [], routable: true }
          return []
        },
      }
      const store = createAppStore(client as unknown as ProtocolClient)
      try {
        await store.openSession('old')
        const creation = operation === 'create' ? store.createSession() : store.forkSession('old')
        if (switchSession) await store.openSession('new')
        finish()
        if (renameFails) await expect(creation).rejects.toThrow('Rename failed')
        else await creation
        expect(store.activeSessionId).toBe(switchSession ? 'new' : 'created')
        expect(store.sessions.some((entry) => entry.id === 'created')).toBe(true)
      } finally {
        store.dispose()
      }
    },
  )
})

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function historyEntry(sessionId: string, sequence: number, markdown: string): unknown {
  return {
    sequence,
    time: '2026-09-01T00:00:00.000Z',
    event: { type: 'message.user', sessionId, messageId: `message-${sequence}`, markdown },
  }
}

describe('pagination ownership across a failed navigation', () => {
  it.each(['older page', 'timeline jump'] as const)(
    'releases the loading flag for a %s after an open failure',
    async (kind) => {
      const firstPage = deferred<unknown>()
      let historyRequests = 0
      const client = {
        subscribe: () => () => {},
        dispose: () => {},
        request: async (request: WebviewRequest) => {
          if (request.type === 'session.open') {
            if (request.payload.sessionId === 'session-b')
              throw Object.assign(new Error('session-b left the current workspace'), { retryable: false })
            return {
              ...session('session-a'),
              history: [historyEntry('session-a', 20, 'newest visible')],
              historyHasMore: true,
              historyBeforeSequence: 20,
            }
          }
          if (request.type === 'session.history') {
            historyRequests += 1
            if (historyRequests === 1) return firstPage.promise
            return {
              events: [historyEntry('session-a', 10, 'older after recovery')],
              hasMore: false,
              beforeSeq: 10,
            }
          }
          if (request.type === 'session.list') return { items: [session('session-a')] }
          if (request.type === 'subagent.list') return { entries: [], parentAvailable: true }
          return []
        },
      }
      const store = createAppStore(client as unknown as ProtocolClient)
      try {
        await store.openSession('session-a')
        const paging =
          kind === 'older page'
            ? store.loadOlderHistory()
            : store.loadTranscriptThrough('session-a', 'message-15', 15, new AbortController().signal)
        // The navigation claims the open barrier before it can fail, so the page
        // below answers to a session that no longer owns the open version.
        await expect(store.openSession('session-b')).rejects.toThrow('session-b left the current workspace')
        firstPage.resolve({
          events: [historyEntry('session-a', 15, 'in-flight page')],
          hasMore: true,
          beforeSeq: 15,
        })
        await expect(paging).resolves.toBe(kind === 'older page' ? undefined : false)

        // The late page is discarded for the superseded open, but the user is
        // still reading session-a: the shared pagination flag must be released
        // so older pages stay reachable.
        expect(store.getState().historyLoading).toBe(false)
        expect(store.timeline.nodes.map((node) => node.id)).toEqual(['message-20'])

        await store.loadOlderHistory()
        expect(historyRequests).toBe(2)
        expect(store.timeline.nodes.map((node) => node.id)).toEqual(['message-10', 'message-20'])
        expect(store.historyBeforeSequence).toBe(10)
        expect(store.historyHasMore).toBe(false)
        expect(store.getState().historyLoading).toBe(false)
      } finally {
        store.dispose()
      }
    },
  )
})
