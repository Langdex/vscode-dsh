import { expect, it, vi } from 'vitest'
import { createSessionRequestHandler } from './session-request-handler.js'

vi.mock('vscode', () => ({ workspace: { isTrusted: true } }))

it('remembers an opened conversation across Desktop reloads without changing the stored format or other rows', async () => {
  const saved = new Map<string, boolean>()
  const migrate = vi.fn(() => Promise.resolve('migration-required'))
  const items = ['opened', 'untouched'].map((id) => ({
    id,
    workspaceId: '',
    formatStatus: 'migration-required',
  }))
  const windowHandler = (port: number): ReturnType<typeof createSessionRequestHandler> => {
    const backend = {
      connection: {
        ownership: 'external',
        localDesktopPairing: true,
        endpoint: { baseUrl: 'http://127.0.0.1:' + port },
        capabilities: { adapterId: 'dsh-0.3.0-rc.1' },
      },
      sessions: { activateForMigration: migrate },
    }
    return createSessionRequestHandler({
      backendService: { requireBackend: () => backend },
      context: {
        workspaceState: {
          get: (key: string) => saved.get(key),
          update: (key: string, value: boolean) => Promise.resolve(saved.set(key, value)),
        },
      },
      sessionUseCases: { list: () => Promise.resolve({ items }) },
      currentWorkspaceFolders: () => [],
      readCurrentWorkspaceDirectory: () =>
        Promise.resolve({ workspaces: [], registry: { items: [], archivedSessionIds: new Set() } }),
      workspaceFolderIdForSession: () => undefined,
      requireCurrentWorkspaceSession: (id: string) =>
        Promise.resolve({ id, workspaceId: '', formatStatus: 'current' }),
      publicValue: (value: unknown) => value,
      transcript: {
        begin: () => 1,
        needsRefresh: () => false,
        installWithContext: () => Promise.resolve({ hasMore: false }),
        cancel: () => undefined,
      },
    } as never)
  }
  const signal = new AbortController().signal
  const list = { type: 'session.list', requestId: 'list', payload: { archived: false } } as const
  const first = windowHandler(3210)
  expect(await first(list, signal)).toEqual({ items })
  expect(migrate).not.toHaveBeenCalled()
  await expect(
    first({ type: 'session.open', requestId: 'open', payload: { sessionId: 'opened' } }, signal),
  ).resolves.toMatchObject({
    openedLegacySession: true,
    formatStatus: 'migration-required',
  })
  expect(migrate).toHaveBeenCalledWith('opened', signal)
  expect(await windowHandler(3211)(list, signal)).toEqual({
    items: [{ ...items[0], openedLegacySession: true }, items[1]],
  })
  expect(migrate).toHaveBeenCalledTimes(1)
})

it('archives and restores unopened local ungrouped sessions without opening history or granting editor access', async () => {
  const archivedSessionIds = new Set<string>()
  const registry = { items: [{ id: 'project', sessionIds: ['other'] }], archivedSessionIds }
  const rows = [
    { id: 'old', workspaceId: '', formatStatus: 'migration-required' },
    { id: 'child', workspaceId: '', origin: 'subagent' },
    { id: 'foreign', workspaceId: 'another' },
  ]
  const backend = {
    connection: {
      ownership: 'external',
      localDesktopPairing: true,
      endpoint: { host: '127.0.0.1', port: 3210, baseUrl: 'http://127.0.0.1:3210' },
    },
    sessions: { list: vi.fn().mockResolvedValue({ items: rows }) },
  }
  const setArchived = vi.fn()
  const requireCurrentWorkspaceSession = vi.fn().mockRejectedValue(new Error('outside scope'))
  const handle = createSessionRequestHandler({
    backendService: { requireBackend: () => backend },
    readCurrentWorkspaceDirectory: () => Promise.resolve({ registry, workspaces: [] }),
    requireCurrentWorkspaceSession,
    sessionUseCases: { setArchived },
  } as never)
  const signal = new AbortController().signal
  const archive = (sessionId: string, archived = true): Promise<unknown> =>
    handle(
      {
        type: 'session.archive',
        requestId: 'archive',
        payload: { sessionId, archived },
      },
      signal,
    )
  await archive('old')
  expect(setArchived).toHaveBeenCalledWith('old', true, signal)
  archivedSessionIds.add('old')
  for (const id of ['old', 'child', 'foreign', 'missing'])
    await expect(archive(id)).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
  await archive('old', false)
  expect(setArchived).toHaveBeenCalledWith('old', false, signal)
  expect(requireCurrentWorkspaceSession).not.toHaveBeenCalled()
  await expect(archive('other')).rejects.toThrow('outside scope')
  backend.connection.localDesktopPairing = false
  await expect(archive('old', false)).rejects.toThrow('outside scope')
  expect(setArchived).toHaveBeenCalledTimes(2)
})
