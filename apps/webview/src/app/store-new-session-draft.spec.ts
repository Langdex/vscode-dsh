// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { HostMessage } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from './protocol-client.js'
import {
  createHostBackedAppStore as createAppStore,
  type FixtureRequest as WebviewRequest,
} from '../test/host-window-store.js'

const configuration = {
  preset: 'standard',
  toolMode: 'native',
  permissionPreset: 'workspace-write',
  planMode: false,
  model: { providerId: '', modelId: '' },
}

function session(id: string): Record<string, unknown> {
  return {
    id,
    workspaceId: 'w1',
    title: id,
    blank: true,
    status: 'idle',
    createdAt: '2026-09-01T00:00:00.000Z',
    updatedAt: '2026-09-01T00:00:00.000Z',
    history: [],
    configuration,
  }
}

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

function fixture(
  failFirstOpen = false,
  beforeList?: () => Promise<void>,
  setTeamMode?: () => void,
  includeParent = false,
  withFolder = false,
): {
  store: ReturnType<typeof createAppStore>
  requests: WebviewRequest[]
  enableAgentTeams: () => void
} {
  const requests: WebviewRequest[] = []
  let created = false
  let openFailures = failFirstOpen ? 1 : 0
  let emit: (message: HostMessage) => void = () => undefined
  const client = {
    subscribe: (listener: (message: HostMessage) => void) => {
      emit = listener
      return () => undefined
    },
    dispose: () => {},
    request: async (request: WebviewRequest) => {
      await Promise.resolve()
      requests.push(request)
      if (request.type === 'workspace.list')
        return {
          ...(withFolder
            ? {
                targets: [
                  { id: 'w1', kind: 'workspace', name: 'Workspace', preferred: false },
                  { id: 'folder-token', kind: 'folder', name: 'Folder', preferred: true },
                ],
              }
            : {}),
          items: [
            {
              id: 'w1',
              name: 'Workspace',
              sessionIds: created ? ['created'] : [],
              sessionCount: created ? 1 : 0,
              createdAt: '2026-09-01T00:00:00.000Z',
              updatedAt: '2026-09-01T00:00:00.000Z',
            },
            ...(includeParent
              ? [
                  {
                    id: 'parent',
                    name: 'Pinned parent',
                    pinnedFolder: 'parent',
                    sessionCount: 0,
                    createdAt: '2026-09-01T00:00:00.000Z',
                    updatedAt: '2026-09-01T00:00:00.000Z',
                  },
                ]
              : []),
          ],
          archivedSessionIds: [],
        }
      if (request.type === 'session.list') {
        await beforeList?.()
        return { items: created ? [session('created')] : [] }
      }
      if (request.type === 'session.create') {
        created = true
        return { id: 'created' }
      }
      if (request.type === 'session.setAgentTeamMode') setTeamMode?.()
      if (request.type === 'session.open') {
        if (openFailures > 0) {
          openFailures -= 1
          throw new Error('Open failed')
        }
        return session(request.payload.sessionId)
      }
      if (request.type === 'subagent.list') return { entries: [], parentAvailable: true }
      if (request.type === 'models.session.list') return { models: [], failures: [], routable: true }
      return []
    },
  }
  const store = createAppStore(client as unknown as ProtocolClient)
  return {
    store,
    requests,
    enableAgentTeams: () =>
      emit({
        type: 'event',
        name: 'connection.snapshot',
        sequence: 1,
        payload: { kind: 'connected', agentTeamsAvailable: true },
      }),
  }
}

describe('New Session draft', () => {
  it('sends only the selected opaque folder when another root is registered', async () => {
    const { store, requests } = fixture(false, undefined, undefined, false, true)
    try {
      await store.refreshSessions()
      await store.stageSession()
      await store.sendPendingPrompt('Hello', [], 'queue')
      const create = requests.find((r) => r.type === 'session.create')
      expect(create?.payload).toMatchObject({ folderId: 'folder-token' })
      expect(create?.payload).not.toHaveProperty('workspaceId')
    } finally {
      store.dispose()
    }
  })
  it('defaults to the current folder and creates in a pinned parent only when requested', async () => {
    const { store, requests } = fixture(false, undefined, undefined, true)
    try {
      await store.refreshSessions()
      await store.stageSession()
      expect(store.getState().pendingSession?.workspaceId).toBe('w1')
      await store.stageSession('parent')
      expect(store.getState().pendingSession?.workspaceId).toBe('parent')
      await store.sendPendingPrompt('Continue in the parent', [], 'queue')
      expect(requests.find(({ type }) => type === 'session.create')).toMatchObject({
        payload: { workspaceId: 'parent' },
      })
    } finally {
      store.dispose()
    }
  })
  it('keeps New local until the first ordinary message is submitted', async () => {
    const { store, requests } = fixture()
    try {
      await store.refreshSessions()
      const before = requests.length
      await store.stageSession('w1')
      expect(requests).toHaveLength(before)
      expect(store.getState().pendingSession?.workspaceId).toBe('w1')
      expect(store.activeSessionId).toBeUndefined()

      await store.sendPendingPrompt('Hello', [], 'queue')
      const createIndex = requests.findIndex((request) => request.type === 'session.create')
      const sendIndex = requests.findIndex((request) => request.type === 'session.sendPrompt')
      expect(createIndex).toBeGreaterThanOrEqual(before)
      expect(sendIndex).toBeGreaterThan(createIndex)
      expect(store.activeSessionId).toBe('created')
      expect(store.getState().pendingSession).toBeUndefined()
    } finally {
      store.dispose()
    }
  })

  it('does not create a session for an empty draft or a command', async () => {
    const { store, requests } = fixture()
    try {
      await store.refreshSessions()
      await store.stageSession('w1')
      await expect(store.sendPendingPrompt(' ', [], 'queue')).rejects.toThrow()
      await expect(store.sendPendingPrompt('/plan', [], 'queue')).rejects.toThrow()
      expect(requests.some((request) => request.type === 'session.create')).toBe(false)
      expect(store.getState().pendingSession).toBeDefined()
    } finally {
      store.dispose()
    }
  })

  it.each([undefined, true, false])(
    'only applies an explicit Team selection (%s), before opening and sending',
    async (enabled) => {
      const { store, requests, enableAgentTeams } = fixture()
      try {
        enableAgentTeams()
        await store.refreshSessions()
        await store.stageSession('w1')
        if (enabled !== undefined) store.setPendingAgentTeamMode(enabled)
        expect(store.getState().pendingSession?.agentTeamEnabled).toBe(enabled)
        expect(requests.some((request) => request.type === 'session.setAgentTeamMode')).toBe(false)

        await store.sendPendingPrompt('Hello', [], 'queue')
        const steps = requests.filter((request) =>
          ['session.create', 'session.setAgentTeamMode', 'session.open', 'session.sendPrompt'].includes(
            request.type,
          ),
        )
        expect(steps.map((request) => request.type)).toEqual(
          enabled === undefined
            ? ['session.create', 'session.open', 'session.sendPrompt']
            : ['session.create', 'session.setAgentTeamMode', 'session.open', 'session.sendPrompt'],
        )
        if (enabled !== undefined) {
          const teamStep = steps[1]
          if (teamStep?.type !== 'session.setAgentTeamMode') throw new Error('Missing Team mode step')
          expect(teamStep.payload).toEqual({ sessionId: 'created', enabled })
        }
      } finally {
        store.dispose()
      }
    },
  )

  it('keeps the draft and retries Team mode on the same session when saving fails', async () => {
    let fail = true
    const { store, requests, enableAgentTeams } = fixture(false, undefined, () => {
      if (fail) throw new Error('Team setting failed')
    })
    try {
      enableAgentTeams()
      await store.refreshSessions()
      await store.stageSession('w1')
      store.setPendingAgentTeamMode(true)
      await expect(store.sendPendingPrompt('Hello', [], 'queue')).rejects.toThrow('Team setting failed')
      expect(store.getState().pendingSession).toMatchObject({
        createdSessionId: 'created',
        agentTeamEnabled: true,
      })
      expect(requests.some((request) => request.type === 'session.sendPrompt')).toBe(false)

      fail = false
      await store.sendPendingPrompt('Hello', [], 'queue')
      expect(requests.filter((request) => request.type === 'session.create')).toHaveLength(1)
      expect(requests.filter((request) => request.type === 'session.setAgentTeamMode')).toHaveLength(2)
      expect(requests.filter((request) => request.type === 'session.sendPrompt')).toHaveLength(1)
    } finally {
      store.dispose()
    }
  })

  it('reuses the created ID when opening fails after the first submission', async () => {
    const { store, requests } = fixture(true)
    try {
      await store.refreshSessions()
      await store.stageSession('w1')
      await expect(store.sendPendingPrompt('Hello', [], 'queue')).rejects.toThrow('Open failed')
      expect(store.getState().pendingSession?.createdSessionId).toBe('created')
      await store.sendPendingPrompt('Hello', [], 'queue')
      expect(requests.filter((request) => request.type === 'session.create')).toHaveLength(1)
      expect(requests.filter((request) => request.type === 'session.sendPrompt')).toHaveLength(1)
    } finally {
      store.dispose()
    }
  })

  it.each(['first-message', 'create-session'] as const)(
    'completes %s before a slow directory refresh and keeps subsequent navigation',
    async (action) => {
      const directory = deferred<void>()
      let slow = false
      const { store, requests } = fixture(false, () => (slow ? directory.promise : Promise.resolve()))
      let operation: Promise<void> | undefined
      try {
        await store.refreshSessions()
        if (action === 'first-message') await store.stageSession('w1')
        slow = true
        let completed = false
        operation = (
          action === 'first-message'
            ? store.sendPendingPrompt('Hello', [], 'queue')
            : store.createSession('w1')
        ).then(() => {
          completed = true
        })
        await vi.waitFor(() => expect(completed).toBe(true))
        expect(store.activeSessionId).toBe('created')
        expect(store.sessions.some((row) => row.id === 'created')).toBe(true)
        if (action === 'first-message')
          expect(requests.filter((request) => request.type === 'session.sendPrompt')).toHaveLength(1)
        await store.openSession('other')
        directory.resolve()
        await vi.waitFor(() => expect(store.workspaces[0]?.sessionCount).toBe(1))
        expect(store.activeSessionId).toBe('other')
      } finally {
        directory.resolve()
        await operation
        store.dispose()
      }
    },
  )

  it.each(['create', 'open'] as const)(
    'rejects a pending send superseded during %s as cancelled instead of resolving as delivered',
    async (phase) => {
      const gates = {
        create: deferred<unknown>(),
        open: deferred<unknown>(),
      }
      const armed = { create: false, open: false }
      const requests: WebviewRequest[] = []
      let created = false
      const client = {
        subscribe: () => () => {},
        dispose: () => {},
        request: async (request: WebviewRequest) => {
          await Promise.resolve()
          requests.push(request)
          if (request.type === 'workspace.list')
            return {
              items: [
                {
                  id: 'w1',
                  name: 'Workspace',
                  sessionIds: created ? ['created'] : [],
                  sessionCount: created ? 1 : 0,
                  createdAt: '2026-09-01T00:00:00.000Z',
                  updatedAt: '2026-09-01T00:00:00.000Z',
                },
              ],
              archivedSessionIds: [],
            }
          if (request.type === 'session.list') return { items: created ? [session('created')] : [] }
          if (request.type === 'session.create') {
            if (phase === 'create') {
              armed.create = true
              await gates.create.promise
            }
            created = true
            return { id: 'created' }
          }
          if (request.type === 'session.open') {
            if (request.payload.sessionId === 'created' && phase === 'open') {
              armed.open = true
              await gates.open.promise
            }
            return session(request.payload.sessionId)
          }
          if (request.type === 'subagent.list') return { entries: [], parentAvailable: true }
          if (request.type === 'models.session.list') return { models: [], failures: [], routable: true }
          return []
        },
      }
      const store = createAppStore(client as unknown as ProtocolClient)
      try {
        await store.refreshSessions()
        await store.stageSession('w1')
        const send = store.sendPendingPrompt('Hello', [], 'queue')
        await vi.waitFor(() => expect(armed[phase]).toBe(true))

        if (phase === 'create') {
          // A newer pending draft replaces this composition while the send is
          // still working toward delivery.
          await store.stageSession('w1')
        } else {
          // The user navigates to an existing session while the send's own
          // open is in flight, so the send's open loses the panel.
          await store.openSession('existing')
        }
        gates[phase].resolve(undefined)

        // Nothing was delivered, so resolving here would run the composer's
        // success cleanup and wipe the draft and attachments the user can
        // still see and edit.
        await expect(send).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' })
        expect(requests.some((request) => request.type === 'session.sendPrompt')).toBe(false)
      } finally {
        store.dispose()
      }
    },
  )
})

it('keeps an upgraded ungrouped session current after switching and refreshing a stale list', async () => {
  const row = (id: string): Record<string, unknown> => ({ ...session(id), workspaceId: '', blank: false })
  const store = createAppStore({
    subscribe: () => () => undefined,
    dispose: () => undefined,
    request: async (request: WebviewRequest) => {
      await Promise.resolve()
      if (request.type === 'workspace.list') return { items: [] }
      if (request.type === 'session.list')
        return {
          items: ['old', 'unopened', 'other'].map((id) => ({
            ...row(id),
            formatStatus: 'migration-required',
          })),
        }
      if (request.type === 'session.open')
        return { ...row(request.payload.sessionId), formatStatus: 'current' }
      return []
    },
  } as unknown as ProtocolClient)
  const status = (id: string): string | undefined =>
    store.getState().sessions.find((item) => item.id === id)?.formatStatus
  try {
    await store.refreshSessions()
    expect(status('old')).toBe('migration-required')
    await store.openSession('old')
    await store.refreshSessions()
    expect(status('old')).toBe('current')
    await store.openSession('other')
    await store.refreshSessions()
    expect(status('old')).toBe('current')
    expect(status('unopened')).toBe('migration-required')
  } finally {
    store.dispose()
  }
})
