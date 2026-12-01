import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type * as vscode from 'vscode'
import { expect, it, vi } from 'vitest'
import type { ConnectedBackend, SessionDetail, WorkspaceSummary } from '@dsh-vscode/domain'
import { workspaceFolderId } from '../editor/workspace-path-guard.js'
import { createFeatureContext } from './feature-context.js'
import { createParentWorkspaces } from './parent-workspaces.js'

vi.mock('vscode', () => ({
  workspace: { isTrusted: true },
}))

it('pins only proven local ancestors and persists them in workspace storage', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-parent-workspaces-'))
  try {
    const current = path.join(root, 'project', 'frontend')
    const lookalike = path.join(root, 'projec')
    mkdirSync(current, { recursive: true })
    mkdirSync(lookalike, { recursive: true })
    const mockStorage = new Map<string, unknown>()
    function get<T>(key: string): T | undefined
    function get<T>(key: string, fallback: T): T
    function get<T>(key: string, fallback?: T): T | undefined {
      return (mockStorage.get(key) as T | undefined) ?? fallback
    }
    const storage: vscode.Memento = {
      get,
      keys: () => [...mockStorage.keys()],
      update: (key: string, value: unknown) => {
        mockStorage.set(key, value)
        return Promise.resolve()
      },
    }
    const endpoint = { host: '127.0.0.1', port: 5000, baseUrl: 'http://127.0.0.1:5000' }
    let connection = { endpoint, ownership: 'external', localDesktopPairing: true } as ConnectedBackend
    const openFolders = (): vscode.WorkspaceFolder[] =>
      [{ uri: { scheme: 'file', fsPath: current } }] as vscode.WorkspaceFolder[]
    const pins = createParentWorkspaces(storage, openFolders, () => connection)
    const summary = (id: string, directory: string): WorkspaceSummary => ({
      id,
      name: id,
      path: directory,
      sessionCount: 0,
      createdAt: '',
      updatedAt: '',
    })
    const parent = summary('parent', path.dirname(current))
    const workspaces = [parent, summary('current', current), summary('lookalike', lookalike)]
    const signal = new AbortController().signal
    expect([...pins.candidates(workspaces).keys()]).toEqual([parent.id])

    await expect(pins.setPinned(parent, true, signal, () => false)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(pins.pinned(workspaces)).toEqual([])
    await expect(pins.setPinned(parent, true, signal, () => true)).resolves.toBe(true)
    const reopened = createParentWorkspaces(storage, openFolders, () => connection)
    expect(reopened.pinned(workspaces)).toEqual([parent])
    expect(reopened.pinned([summary(parent.id, root)])).toEqual([])

    connection = { endpoint, ownership: 'external' } as ConnectedBackend
    expect(reopened.pinned(workspaces)).toEqual([])
    await expect(reopened.setPinned(parent, false, signal, () => true)).resolves.toBe(true)
    connection = { endpoint, ownership: 'external', localDesktopPairing: true } as ConnectedBackend
    expect(reopened.pinned(workspaces)).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('scopes parent-session editor context to an open descendant and resolves its prefix', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-parent-context-'))
  try {
    const parent = path.join(root, 'project')
    const editorPath = path.join(parent, 'apps', 'frontend')
    const outsidePath = path.join(root, 'project-other')
    mkdirSync(editorPath, { recursive: true })
    mkdirSync(outsidePath, { recursive: true })
    const editor = { uri: { scheme: 'file', fsPath: editorPath } } as vscode.WorkspaceFolder
    const outside = { uri: { scheme: 'file', fsPath: outsidePath } } as vscode.WorkspaceFolder
    const connection = {
      endpoint: { host: '127.0.0.1', port: 5000, baseUrl: 'http://127.0.0.1:5000' },
      ownership: 'external',
      localDesktopPairing: true,
    }
    const context = createFeatureContext({
      backendService: { requireBackend: () => ({ connection }) } as never,
      featureOwner: () => ({ ownerId: 'owner', ownerViewId: 'view', contextStoreGeneration: 1 }),
      currentWorkspaceFolders: () => [editor, outside],
      workspaceFolderIdForSession: () => undefined,
      currentWorkspaceFolderId: () => workspaceFolderId(editor),
    })
    const session = { cwd: parent } as SessionDetail
    expect(context.contextOwnerForSession(session, workspaceFolderId(editor), true)).toMatchObject({
      workspaceFolderId: workspaceFolderId(editor),
      promptPathPrefix: 'apps/frontend',
    })
    expect(() => context.contextOwnerForSession(session, workspaceFolderId(outside), true)).toThrow(
      'Select editor context from a single open folder inside the session directory.',
    )
    expect(() => context.featureWorkspaceFolderId(workspaceFolderId(editor), session)).toThrow()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
