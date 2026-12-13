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
