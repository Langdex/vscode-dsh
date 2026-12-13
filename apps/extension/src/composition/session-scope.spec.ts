import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { DshBackend, SessionDetail, WorkspaceSummary } from '@dsh-vscode/domain'

vi.mock('vscode', () => ({
  workspace: { isTrusted: true },
}))

import { createSessionScope, requireCatalogOwnedSession } from './session-scope.js'

const workspace: WorkspaceSummary = { id: 'ws-1', name: 'project', path: '/project' } as WorkspaceSummary

describe('fork ownership without migration', () => {
  it('checks the catalog and durable parents without reading or opening history', async () => {
    const get = vi.fn()
    const open = vi.fn()
    const backend = {
      sessions: {
        get,
        open,
        list: vi.fn(() =>
          Promise.resolve({
            items: [
              { id: 'old', workspaceId: 'ws-1', formatStatus: 'migration-required' },
              { id: 'foreign', workspaceId: 'ws-2' },
            ],
          }),
        ),
      },
      workspaces: { listArchivedSessionIds: vi.fn(() => Promise.resolve(['archived'])) },
      subagents: { parentOf: (id: string) => (id === 'child' ? 'old' : undefined) },
    } as unknown as DshBackend
    const signal = new AbortController().signal
    await expect(requireCatalogOwnedSession(backend, 'old', [workspace], [], signal)).resolves.toBeUndefined()
    await expect(
      requireCatalogOwnedSession(backend, 'child', [workspace], [], signal),
    ).resolves.toBeUndefined()
    for (const id of ['foreign', 'missing', 'archived'])
      await expect(requireCatalogOwnedSession(backend, id, [workspace], [], signal)).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      })
    expect(get).not.toHaveBeenCalled()
    expect(open).not.toHaveBeenCalled()
  })
})

function scopeWith(overrides: {
  readonly archivedSessionIds?: readonly string[]
  readonly get?: ReturnType<typeof vi.fn>
}): {
  readonly scope: ReturnType<typeof createSessionScope>
  readonly get: ReturnType<typeof vi.fn>
  readonly gate: Promise<void>
  readonly release: () => void
} {
  const get =
    overrides.get ??
    vi.fn((_sessionId: string, _signal: AbortSignal) =>
      Promise.resolve({ id: 's1', workspaceId: workspace.id } as SessionDetail),
    )
  let resolveGate: (() => void) | undefined
  const gate = new Promise<void>((resolve) => {
    resolveGate = resolve
  })
  const scope = createSessionScope({
    backendService: {
      requireBackend: () => ({
        workspaces: {
          listArchivedSessionIds: () => Promise.resolve(overrides.archivedSessionIds ?? ['s1']),
        },
        sessions: { get },
        subagents: {},
      }),
    } as never,
    workspaceUseCases: { list: () => Promise.resolve([workspace]) } as never,
    currentWorkspaceFolders: () => [{ uri: { fsPath: '/project' } }] as never,
    currentWorkspaceFolder: () => ({ uri: { fsPath: '/project' } }) as never,
  })
  return { scope, get, gate, release: () => resolveGate?.() }
}

describe('session scope pending-load reuse', () => {
  it('never hands a pending recovery load to an ordinary route', async () => {
    // The two `allowArchived` routes are the only callers that may reach an
    // archived session. If an ordinary route adopts the in-flight recovery
    // read, the archived-session refusal is decided by whichever route
    // happened to start the load, not by the route's own contract.
    const { scope, gate, release } = scopeWith({})
    const signal = new AbortController().signal

    const recovery = scope.requireCurrentWorkspaceSession('s1', signal, { allowArchived: true })
    const ordinary = scope.requireCurrentWorkspaceSession('s1', signal)
    release()
    await gate

    await expect(recovery).resolves.toMatchObject({ id: 's1' })
    await expect(ordinary).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
      cause: { message: 'The requested session is archived.' },
    })
  })

  it('does not inherit an ordinary load refusal on a recovery route', async () => {
    const { scope, gate, release } = scopeWith({})
    const signal = new AbortController().signal

    const ordinary = scope.requireCurrentWorkspaceSession('s1', signal)
    const recovery = scope.requireCurrentWorkspaceSession('s1', signal, { allowArchived: true })
    release()
    await gate

    await expect(ordinary).rejects.toMatchObject({
      cause: { message: 'The requested session is archived.' },
    })
    await expect(recovery).resolves.toMatchObject({ id: 's1' })
  })
})

it.each(['parent', 'child', 'other'] as const)(
  'authorizes chat and explicit creation in a pinned %s until unpinned',
  async (relation) => {
    const parent = {
      ...workspace,
      id: 'related',
      path: relation === 'other' ? '/unrelated' : relation === 'parent' ? '/project' : '/project/child',
    }
    const child = { ...workspace, path: relation === 'parent' ? '/project/child' : '/project' }
    let pinned = true
    const backend = {
      workspaces: {
        listWithArchiveState: () =>
          Promise.resolve({
            items: [child, parent],
            archivedSessionIds: new Set<string>(),
          }),
      },
      sessions: {
        list: vi.fn(() =>
          Promise.resolve({
            items: [
              { id: 'new-parent-session', workspaceId: parent.id, cwd: parent.path },
              { id: 'foreign', workspaceId: parent.id, cwd: parent.path },
              { id: 'elsewhere', workspaceId: parent.id, cwd: '/another-project' },
            ],
          }),
        ),
        get: (id: string) =>
          Promise.resolve({
            id,
            workspaceId: parent.id,
            ...(id === 'parent-session' ? { cwd: parent.path } : {}),
            ...(id === 'foreign' ? { cwd: '/another-project' } : {}),
          }),
      },
      subagents: {},
    }
    const scope = createSessionScope({
      backendService: { requireBackend: () => backend } as never,
      workspaceUseCases: { list: () => Promise.resolve([child]) } as never,
      currentWorkspaceFolders: () => [{ uri: { fsPath: child.path } }] as never,
      currentWorkspaceFolder: () => undefined,
      parentWorkspaces: {
        relations: () => ({ others: new Map(), parents: new Map(), children: new Map() }),
        pinned: (items) => (pinned ? items.filter(({ id }) => id === parent.id) : []),
        setPinned: () => Promise.resolve(false),
      },
    })
    const signal = new AbortController().signal
    await expect(scope.requireCurrentWorkspaceSession('parent-session', signal)).resolves.toMatchObject({
      id: 'parent-session',
    })
    expect(backend.sessions.list).not.toHaveBeenCalled()
    await expect(scope.requireCurrentWorkspaceSession('foreign', signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(backend.sessions.list).not.toHaveBeenCalled()
    await expect(
      scope.requireCurrentWorkspaceSession('new-parent-session', signal, { fresh: true }),
    ).resolves.toMatchObject({
      id: 'new-parent-session',
      cwd: parent.path,
      workspaceId: parent.id,
    })
    await expect(scope.requireCurrentWorkspaceSession('elsewhere', signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    await expect(scope.requireCurrentWorkspaceSession('missing', signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    await expect(scope.ensureCurrentWorkspace(undefined, signal)).resolves.toMatchObject({ id: child.id })
    await expect(scope.ensureCurrentWorkspace(parent.id, signal)).resolves.toMatchObject({ id: parent.id })
    pinned = false
    scope.invalidateCurrentWorkspaceSessionDetails()
    await expect(scope.requireCurrentWorkspaceSession('parent-session', signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    await expect(scope.requireCurrentWorkspaceSession('new-parent-session', signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    await expect(
      scope.requireCurrentWorkspaceSession('new-parent-session', signal, { controlOnly: true }),
    ).resolves.toMatchObject({ id: 'new-parent-session' })
    await expect(
      scope.requireCurrentWorkspaceSession('foreign', signal, { controlOnly: true }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    await expect(scope.ensureCurrentWorkspace(parent.id, signal)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
  },
)

it('opens local ungrouped history directly and keeps its scope bound to the session and directory', async () => {
  let cwd = process.cwd()
  const backend = {
    connection: {
      ownership: 'managed',
      endpoint: { host: '127.0.0.1', port: 1234, baseUrl: 'http://127.0.0.1:1234' },
    },
    workspaces: {
      listWithArchiveState: () => Promise.resolve({ items: [], archivedSessionIds: new Set<string>() }),
    },
    sessions: { get: (id: string) => Promise.resolve({ id, workspaceId: '', cwd }) },
    subagents: {},
  }
  const scope = createSessionScope({
    backendService: { requireBackend: () => backend } as never,
    workspaceUseCases: {} as never,
    currentWorkspaceFolders: () => [],
    currentWorkspaceFolder: () => undefined,
  })
  const read = (id: string, fresh = false): Promise<SessionDetail> =>
    scope.requireCurrentWorkspaceSession(id, new AbortController().signal, { fresh })
  await expect(read('old', true)).resolves.toMatchObject({ id: 'old' })
  await expect(read('old')).resolves.toMatchObject({ id: 'old' })
  await expect(read('other')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  cwd = path.dirname(cwd)
  await expect(read('old')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  await expect(read('old', true)).resolves.toMatchObject({ cwd })
  backend.connection.endpoint.host = 'example.com'
  await expect(read('old', true)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
})
