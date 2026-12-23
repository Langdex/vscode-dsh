import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import path from 'node:path'
import type { RequestGatewayDependencies } from './request-gateway-dependencies.js'
import {
  workspaceBrowser,
  workspaceMenuAction,
  WORKSPACE_HANDOFF,
  WORKSPACE_BROWSER_STARTED_AT,
} from './workspace-browser.js'

const native = vi.hoisted(() => ({
  trusted: true,
  config: undefined as string | undefined,
  execute: vi.fn(),
  stat: vi.fn(),
}))
vi.mock('vscode', () => ({
  workspace: {
    get isTrusted() {
      return native.trusted
    },
    getConfiguration: () => ({ get: () => native.config }),
  },
  commands: { executeCommand: native.execute },
  Uri: { file: (path: string) => ({ fsPath: path }) },
}))
vi.mock('node:fs/promises', () => ({ stat: native.stat }))

interface BrowserFixture {
  readonly deps: RequestGatewayDependencies
  readonly workspace: {
    path: string
    sessionIds?: readonly string[]
    sessionCount: number
  }
  readonly session: { cwd: string }
  readonly backend: {
    connection: { endpoint: { host: string }; pid?: number; localDesktopPairing?: true }
    sessions: { open: Mock; list: Mock }
    workspaces: { listArchivedSessionIds: Mock }
  }
  readonly history: Mock
  readonly get: Mock
  readonly update: Mock
  readonly ensure: Mock
  readonly request: (
    payload: Parameters<typeof workspaceBrowser>[1],
    signal?: AbortSignal,
  ) => Promise<unknown>
}

function fixture(withSnapshot = false): BrowserFixture {
  const workspace = { id: 'w1', name: 'Project', path: '/fixture/project', sessionCount: 1 }
  const session = { id: 's1', title: 'Task', workspaceId: 'w1', cwd: workspace.path, blank: false }
  const history = vi.fn().mockResolvedValue({
    events: [
      { event: { type: 'message.user', messageId: 'u1', markdown: 'fixture question' } },
      { event: { type: 'message.delta', messageId: 'a1', delta: 'fixture ' } },
      { event: { type: 'message.delta', messageId: 'a1', delta: 'reply' } },
    ],
    hasMore: true,
    beforeSequence: 20,
  })
  const get = vi.fn()
  const update = vi.fn().mockResolvedValue(undefined)
  const backend = {
    connection: {
      endpoint: { host: '127.0.0.1', port: 41234, baseUrl: 'http://127.0.0.1:41234' },
      ownership: 'external',
      pid: 123,
    },
    sessions: { list: vi.fn().mockResolvedValue({ items: [session] }), history, open: vi.fn() },
    workspaces: { listArchivedSessionIds: vi.fn().mockResolvedValue([]) },
  }
  const ensure = vi.fn().mockResolvedValue({ id: 'temporary' })
  const other = { id: 'w2', name: 'Other', path: path.resolve('/fixture/other'), sessionCount: 1 }
  const deps = {
    backendService: { requireBackend: () => backend },
    workspaceUseCases: {
      list: vi.fn().mockResolvedValue(withSnapshot ? [workspace, other] : [workspace]),
      rename: vi.fn(),
      remove: vi.fn(),
      archiveAllSessions: vi.fn(),
    },
    listCurrentWorkspaces: vi.fn().mockResolvedValue([workspace]),
    ...(withSnapshot
      ? {
          readCurrentWorkspaceDirectory: vi.fn().mockResolvedValue({
            workspaces: [workspace],
            registry: { items: [workspace, other], archivedSessionIds: new Set(['s2']) },
          }),
        }
      : {}),
    currentWorkspaceFolders: () => [{ uri: { fsPath: workspace.path } }],
    context: { globalState: { get, update } },
    ensureCurrentWorkspace: ensure,
  } as unknown as RequestGatewayDependencies
  const request = (
    payload: Parameters<typeof workspaceBrowser>[1],
    signal = new AbortController().signal,
  ): Promise<unknown> => workspaceBrowser(deps, payload, signal)
  return { deps, workspace, session, backend, history, get, update, ensure, request }
}

beforeEach(() => {
  vi.clearAllMocks()
  native.trusted = true
  native.config = undefined
  native.stat.mockResolvedValue({ isDirectory: () => true })
})

describe('workspace browser Host boundary', () => {
  it('manages registered workspaces outside the window without allowing unknown or untrusted targets', async () => {
    const { deps, backend } = fixture(true)
    const rename = vi.spyOn(deps.workspaceUseCases, 'rename')
    const archive = vi.spyOn(deps.workspaceUseCases, 'archiveAllSessions')
    const remove = vi.spyOn(deps.workspaceUseCases, 'remove')
    const signal = new AbortController().signal
    const run = (
      type: 'workspace.remove' | 'workspace.archiveAllSessions' | 'workspace.reveal',
      workspaceId = 'w2',
    ): Promise<void> =>
      workspaceMenuAction(deps, { type, requestId: 'test', payload: { workspaceId } }, signal)
    await workspaceMenuAction(
      deps,
      { type: 'workspace.rename', requestId: 'test', payload: { workspaceId: 'w2', name: 'New' } },
      signal,
    )
    expect(rename).toHaveBeenCalledWith('w2', 'New', signal)
    await run('workspace.reveal')
    expect(native.execute).toHaveBeenCalledWith('revealFileInOS', { fsPath: path.resolve('/fixture/other') })
    await run('workspace.archiveAllSessions')
    expect(archive).toHaveBeenCalledWith('w2', signal)
    await run('workspace.remove')
    expect(remove).toHaveBeenCalledWith('w2', signal)
    await expect(run('workspace.remove', 'missing')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    delete backend.connection.pid
    await expect(run('workspace.reveal')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    native.trusted = false
    await expect(run('workspace.remove')).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(remove).toHaveBeenCalledTimes(1)
  })

  it('returns only the requested local workspace path in a trusted window', async () => {
    const f = fixture(true)
    f.workspace.path = path.resolve('/fixture/project')
    expect(await f.request({ action: 'pathHint', workspaceId: 'w1' })).toEqual({
      absolutePath: f.workspace.path,
    })
    expect(await f.request({ action: 'pathHint', workspaceId: 'missing' })).toEqual({})
    f.workspace.path = 'relative/project'
    expect(await f.request({ action: 'pathHint', workspaceId: 'w1' })).toEqual({})
    f.workspace.path = path.resolve('/fixture/project')
    native.trusted = false
    expect(await f.request({ action: 'pathHint', workspaceId: 'w1' })).toEqual({})
    native.trusted = true
    f.backend.connection.endpoint.host = 'example.test'
    expect(await f.request({ action: 'pathHint', workspaceId: 'w1' })).toEqual({})
    expect(f.backend.sessions.list).not.toHaveBeenCalled()
  })

  it('loads another workspace session list only on demand and reuses its archive snapshot', async () => {
    const f = fixture(true)
    expect(await f.request({ action: 'list' })).toMatchObject({
      items: [
        { id: 'w1', current: true },
        { id: 'w2', current: false },
      ],
    })
    expect(f.backend.sessions.list).not.toHaveBeenCalled()
    f.backend.sessions.list.mockResolvedValueOnce({
      items: [{ id: 's2', title: 'Other task', blank: false, updatedAt: '2026-01-05T12:34:00.000Z' }],
    })
    expect(await f.request({ action: 'sessions', workspaceId: 'w2' })).toMatchObject({
      items: [{ id: 's2', title: 'Other task', archived: true, updatedAt: '2026-01-05T12:34:00.000Z' }],
    })
    const snapshotOptions: unknown = f.backend.sessions.list.mock.calls[0]?.[2]
    expect(f.backend.sessions.list).toHaveBeenCalledWith(
      { workspaceId: 'w2' },
      expect.any(AbortSignal),
      snapshotOptions,
    )
    expect(snapshotOptions).toMatchObject({
      workspaceSnapshot: { archivedSessionIds: new Set(['s2']) },
    })
    expect(f.backend.workspaces.listArchivedSessionIds).not.toHaveBeenCalled()
  })

  it('keeps forks but excludes subagents and blank sessions even with an empty filter', async () => {
    const f = fixture(true)
    native.config = ''
    f.backend.sessions.list.mockResolvedValue({
      items: [
        { id: 'fork', parentSessionId: 's', blank: false },
        { id: 'child', origin: 'subagent', blank: false },
        { id: 'empty', blank: true },
      ],
    })
    expect(await f.request({ action: 'sessions', workspaceId: 'w2' })).toMatchObject({
      items: [{ id: 'fork' }],
    })
    for (const action of ['preview', 'open'] as const)
      await expect(f.request({ action, workspaceId: 'w2', sessionId: 'child' })).rejects.toMatchObject({
        code: 'PERMISSION_DENIED',
      })
  })

  it('hides external scratch sessions from another workspace list without guessing unloaded counts', async () => {
    const f = fixture(true)
    native.config = 'mnemon-'
    f.workspace.sessionIds = ['s1', 'mnemon-review-v1-aa94ed74']
    f.workspace.sessionCount = 2
    const listed = (await f.request({ action: 'list' })) as {
      items: { id: string; count?: number }[]
    }
    expect(listed.items.find((item) => item.id === 'w1')?.count).toBeUndefined()
    f.backend.sessions.list.mockResolvedValueOnce({
      items: [
        { id: 'mnemon-run-v1-0ebfc150', title: 'Mnemon skill review', blank: false },
        { id: 's2', title: 'Other task', blank: false },
      ],
    })
    expect(await f.request({ action: 'sessions', workspaceId: 'w2' })).toMatchObject({
      items: [{ id: 's2', title: 'Other task' }],
    })
    await expect(
      f.request({ action: 'preview', workspaceId: 'w2', sessionId: 'mnemon-run-v1-0ebfc150' }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  })

  it('hides Sessions matching the configured fragments and lists every Session when it is empty', async () => {
    const f = fixture(true)
    f.workspace.sessionIds = ['s1', 'task.mnemon-run', 'scratch-123']
    f.workspace.sessionCount = 3
    native.config = ' Mnemon , scratch '
    const listed = (await f.request({ action: 'list' })) as {
      items: { id: string; count?: number }[]
    }
    expect(listed.items.find((item) => item.id === 'w1')?.count).toBeUndefined()
    f.backend.sessions.list.mockResolvedValueOnce({
      items: [
        { id: 'task.mnemon-run', title: 'Scratch run', blank: false },
        { id: 'scratch-123', title: 'Scratch note', blank: false },
        { id: 's2', title: 'Other task', blank: false },
      ],
    })
    expect(await f.request({ action: 'sessions', workspaceId: 'w2' })).toMatchObject({
      items: [{ id: 's2', title: 'Other task' }],
    })
    native.config = ''
    const unfiltered = (await f.request({ action: 'list' })) as {
      items: { id: string; count?: number }[]
    }
    expect(unfiltered.items.find((item) => item.id === 'w1')?.count).toBeUndefined()
  })

  it('returns directory metadata without paths and previews without activating a session', async () => {
    const f = fixture()
    expect(await f.request({ action: 'list' })).toEqual({
      items: [{ id: 'w1', name: 'Project', current: true, canOpen: true }],
    })
    expect(
      await f.request({ action: 'preview', workspaceId: 'w1', sessionId: 's1', beforeSequence: 40 }),
    ).toEqual({
      title: 'Task',
      items: [
        { id: 'u1', role: 'user', text: 'fixture question' },
        { id: 'a1', role: 'assistant', text: 'fixture reply' },
      ],
      hasMore: true,
      beforeSequence: 20,
    })
    expect(f.history).toHaveBeenCalledWith('s1', 40, expect.any(AbortSignal), {
      pageSize: 30,
      pagePurpose: 'transcript',
    })
    expect(f.backend.sessions.open).not.toHaveBeenCalled()
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('omits producer-owned context using source metadata while retaining authored prompts and replies', async () => {
    const f = fixture()
    const authored = 'Explain <system-reminder> and <available_skills>; this is an authored question.'
    const repeatedText = 'Runtime context fixture'
    f.history.mockResolvedValue({
      events: [
        {
          event: { type: 'message.user', messageId: 'u1', source: 'user', markdown: authored },
        },
        ...['plugin', 'agent', 'command', 'session-reference', 'user-question-reply', 'future-source'].map(
          (source) => ({
            event: {
              type: 'message.user',
              messageId: `context-${source}`,
              source,
              sourceForm: 'snapshot',
              markdown: repeatedText,
            },
          }),
        ),
        { event: { type: 'message.user', messageId: 'legacy-user', markdown: repeatedText } },
        { event: { type: 'message.delta', messageId: 'a1', delta: 'partial reply' } },
        { event: { type: 'message.completed', messageId: 'a1', markdown: 'Authored question answered.' } },
      ],
      hasMore: false,
      beforeSequence: 5,
    })

    expect(await f.request({ action: 'preview', workspaceId: 'w1', sessionId: 's1' })).toEqual({
      title: 'Task',
      items: [
        { id: 'u1', role: 'user', text: authored },
        { id: 'legacy-user', role: 'user', text: repeatedText },
        { id: 'a1', role: 'assistant', text: 'Authored question answered.' },
      ],
      hasMore: false,
      beforeSequence: 5,
    })
    expect(f.backend.sessions.open).not.toHaveBeenCalled()
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('retains automation schedule triggers and their clock metadata in the preview', async () => {
    const f = fixture()
    const triggeredAt = new Date(2026, 11, 21, 17, 30).getTime()
    f.history.mockResolvedValue({
      events: [
        {
          event: {
            type: 'message.user',
            messageId: 'trigger-1',
            source: 'schedule',
            time: triggeredAt,
            markdown: '**Plan dinner** and keep it simple.',
          },
        },
        {
          event: {
            type: 'message.user',
            messageId: 'context-runtime',
            source: 'runtime-context',
            contextInjectionLabels: ['Runtime context'],
            time: triggeredAt - 5,
            markdown: 'Hidden runtime context.',
          },
        },
        { event: { type: 'message.delta', messageId: 'reply-1', delta: 'Tonight: ' } },
        {
          event: {
            type: 'message.completed',
            messageId: 'reply-1',
            markdown: 'Tonight: **garlic noodles**.',
          },
        },
        {
          event: {
            type: 'message.user',
            messageId: 'trigger-undated',
            source: 'schedule',
            markdown: 'A second scheduled turn.',
          },
        },
        {
          event: {
            type: 'message.user',
            messageId: 'authored',
            source: 'user',
            time: triggeredAt + 5000,
            markdown: 'Please also check tomorrow.',
          },
        },
      ],
      hasMore: false,
      beforeSequence: 9,
    })

    expect(await f.request({ action: 'preview', workspaceId: 'w1', sessionId: 's1' })).toEqual({
      title: 'Task',
      items: [
        {
          id: 'trigger-1',
          role: 'automation-trigger',
          text: '**Plan dinner** and keep it simple.',
          time: triggeredAt,
        },
        { id: 'reply-1', role: 'assistant', text: 'Tonight: **garlic noodles**.' },
        { id: 'trigger-undated', role: 'automation-trigger', text: 'A second scheduled turn.' },
        { id: 'authored', role: 'user', text: 'Please also check tomorrow.' },
      ],
      hasMore: false,
      beforeSequence: 9,
    })
    expect(f.backend.sessions.open).not.toHaveBeenCalled()
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('retains the raw page cursor when a page contains only hidden context', async () => {
    const f = fixture()
    f.history
      .mockResolvedValueOnce({
        events: [
          {
            event: {
              type: 'message.user',
              messageId: 'context-1',
              source: 'plugin',
              markdown: 'Fixture environment and skills snapshot.',
            },
          },
        ],
        hasMore: true,
        beforeSequence: 20,
      })
      .mockResolvedValueOnce({
        events: [{ event: { type: 'message.user', messageId: 'older-user', markdown: 'Earlier question.' } }],
        hasMore: false,
        beforeSequence: 10,
      })

    expect(await f.request({ action: 'preview', workspaceId: 'w1', sessionId: 's1' })).toMatchObject({
      items: [],
      hasMore: true,
      beforeSequence: 20,
    })
    expect(
      await f.request({ action: 'preview', workspaceId: 'w1', sessionId: 's1', beforeSequence: 20 }),
    ).toMatchObject({
      items: [{ id: 'older-user', role: 'user', text: 'Earlier question.' }],
      hasMore: false,
      beforeSequence: 10,
    })
    expect(f.history).toHaveBeenLastCalledWith('s1', 20, expect.any(AbortSignal), {
      pageSize: 30,
      pagePurpose: 'transcript',
    })
  })

  it('rejects unknown workspaces and sessions before reading history or opening folders', async () => {
    const f = fixture()
    for (const payload of [
      { action: 'preview', workspaceId: 'foreign', sessionId: 's1' },
      { action: 'open', workspaceId: 'w1', sessionId: 'foreign' },
    ] as const)
      await expect(f.request(payload)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(f.history).not.toHaveBeenCalled()
    expect(native.stat).not.toHaveBeenCalled()
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('locates a linked Session in another workspace without reading history or opening it', async () => {
    const f = fixture(true)
    f.backend.sessions.list.mockImplementation((query: { workspaceId?: string }) =>
      Promise.resolve({
        items:
          query.workspaceId === 'w2'
            ? [{ id: 's9', title: '  Elsewhere task  ', blank: false }]
            : [f.session],
      }),
    )
    expect(await f.request({ action: 'locateLinkedSession', sessionId: 's9' })).toEqual({
      status: 'available',
      title: '  Elsewhere task  ',
      workspaceId: 'w2',
      workspaceName: 'Other',
    })
    expect(f.backend.sessions.list).toHaveBeenCalledTimes(2)
    const lastListCall = (f.backend.sessions.list.mock.calls as unknown[][]).at(-1)
    expect(lastListCall?.slice(0, 2)).toEqual([{ workspaceId: 'w2' }, expect.any(AbortSignal)])
    const listOptions = lastListCall?.[2] as
      { readonly workspaceSnapshot?: { readonly items?: readonly { readonly id?: unknown }[] } } | undefined
    expect(listOptions?.workspaceSnapshot?.items?.some((item) => item.id === 'w2')).toBe(true)
    expect(f.history).not.toHaveBeenCalled()
    expect(f.backend.sessions.open).not.toHaveBeenCalled()
    expect(f.update).not.toHaveBeenCalled()
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('reports archived and missing linked Sessions without exposing hidden ones', async () => {
    const f = fixture(true)
    expect(await f.request({ action: 'locateLinkedSession', sessionId: 's2' })).toEqual({
      status: 'archived',
    })
    expect(f.backend.sessions.list).not.toHaveBeenCalled()
    f.backend.sessions.list.mockResolvedValue({
      items: [
        { id: 'child', parentSessionId: 's', origin: 'subagent', blank: false },
        { id: 'empty', blank: true },
        { id: 'mnemon-scratch', blank: false },
      ],
    })
    native.config = 'mnemon-'
    for (const sessionId of ['missing', 'child', 'empty', 'mnemon-scratch'])
      expect(await f.request({ action: 'locateLinkedSession', sessionId })).toEqual({
        status: 'missing',
      })
    expect(f.history).not.toHaveBeenCalled()
    expect(f.update).not.toHaveBeenCalled()
  })

  it('rejects an empty linked Session id and honors cancellation while locating', async () => {
    const f = fixture(true)
    await expect(f.request({ action: 'locateLinkedSession', sessionId: '' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    const controller = new AbortController()
    controller.abort()
    await expect(
      f.request({ action: 'locateLinkedSession', sessionId: 's9' }, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
    expect(f.history).not.toHaveBeenCalled()
    expect(f.update).not.toHaveBeenCalled()
  })

  it('opens only the registry path in a new window and stores a validated handoff', async () => {
    const f = fixture()
    delete f.backend.connection.pid
    f.backend.connection.localDesktopPairing = true
    expect(await f.request({ action: 'list' })).toMatchObject({ items: [{ canOpen: true }] })
    await f.request({ action: 'open', workspaceId: 'w1', sessionId: 's1' })
    expect(native.stat).toHaveBeenCalledWith(f.workspace.path)
    expect(f.update).toHaveBeenCalledWith(WORKSPACE_HANDOFF, {
      path: f.workspace.path,
      sessionId: 's1',
      time: expect.any(Number) as unknown,
    })
    expect(native.execute).toHaveBeenCalledWith(
      'vscode.openFolder',
      { fsPath: f.workspace.path },
      { forceNewWindow: true },
    )
  })

  it('opens a workspace folder directly in a new window without storing a session handoff', async () => {
    const f = fixture()
    delete f.backend.connection.pid
    f.backend.connection.localDesktopPairing = true
    await f.request({ action: 'open', workspaceId: 'w1' })
    expect(native.stat).toHaveBeenCalledWith(f.workspace.path)
    expect(f.update).not.toHaveBeenCalled()
    expect(native.execute).toHaveBeenCalledWith(
      'vscode.openFolder',
      { fsPath: f.workspace.path },
      { forceNewWindow: true },
    )
  })

  it('refuses file access for remote instances, untrusted workspaces, mismatched cwd and cancellation', async () => {
    const payload = { action: 'open', workspaceId: 'w1', sessionId: 's1' } as const
    const remote = fixture()
    remote.backend.connection.endpoint.host = 'remote.example'
    await expect(remote.request(payload)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    const forwarded = fixture()
    delete forwarded.backend.connection.pid
    expect(await forwarded.request({ action: 'list' })).toMatchObject({
      items: [{ canOpen: false }],
    })
    await expect(forwarded.request(payload)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(native.stat).not.toHaveBeenCalled()
    const untrusted = fixture()
    native.trusted = false
    await expect(untrusted.request(payload)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    await expect(untrusted.request({ action: 'register', folderId: 'missing' })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(untrusted.ensure).not.toHaveBeenCalled()
    native.trusted = true
    const mismatch = fixture()
    mismatch.session.cwd = '/fixture/other'
    await expect(mismatch.request(payload)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    const controller = new AbortController()
    controller.abort()
    await expect(fixture().request(payload, controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
    expect(native.execute).not.toHaveBeenCalled()
  })

  it('resumes only a current, recent, catalog-owned handoff and consumes it once', async () => {
    const f = fixture()
    f.get.mockReturnValue({ path: f.workspace.path, sessionId: 's1', time: Date.now() - 600_000 })
    expect(await f.request({ action: 'resume' })).toEqual({})
    f.get.mockReturnValue({ path: '/fixture/other', sessionId: 's1', time: WORKSPACE_BROWSER_STARTED_AT - 1 })
    expect(await f.request({ action: 'resume' })).toEqual({})
    f.get.mockReturnValue({
      path: f.workspace.path,
      sessionId: 'foreign',
      time: WORKSPACE_BROWSER_STARTED_AT - 1,
    })
    expect(await f.request({ action: 'resume' })).toEqual({})
    expect(f.update).not.toHaveBeenCalled()
    f.get.mockReturnValue({ path: f.workspace.path, sessionId: 's1', time: WORKSPACE_BROWSER_STARTED_AT + 1 })
    expect(await f.request({ action: 'resume' })).toEqual({})
    f.get.mockReturnValue({ path: f.workspace.path, sessionId: 's1', time: WORKSPACE_BROWSER_STARTED_AT - 1 })
    expect(await f.request({ action: 'resume' })).toEqual({ sessionId: 's1' })
    expect(f.update).toHaveBeenCalledWith(WORKSPACE_HANDOFF, undefined)
    expect(f.backend.sessions.open).not.toHaveBeenCalled()
  })
})
