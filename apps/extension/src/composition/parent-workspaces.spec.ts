import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type * as vscode from 'vscode'
import { expect, it, vi } from 'vitest'
import type { ConnectedBackend, SessionDetail, WorkspaceSummary } from '@dsh-vscode/domain'
import { encodeEditorSelectionAttachment, parseEditorSelectionAttachment } from '@dsh-vscode/domain'
import { workspaceFolderId } from '../editor/workspace-path-guard.js'
import { createFeatureContext } from './feature-context.js'
import { createParentWorkspaces } from './parent-workspaces.js'
import { workspaceBrowser } from './workspace-browser.js'
import { projectEditorSelectionLink, resolveLinkTarget } from '../navigation/link-target.js'

vi.mock('vscode', () => ({
  workspace: { isTrusted: true, getConfiguration: () => ({ get: () => undefined }) },
}))

it('pins proven local ancestors and descendants and persists them in workspace storage', async () => {
  const root = mkdtempSync(path.join(tmpdir(), 'dsh-parent-workspaces-'))
  try {
    const current = path.join(root, 'project', 'frontend')
    const nested = path.join(current, 'packages', 'ui')
    const lookalike = path.join(root, 'project', 'frontend-copy')
    mkdirSync(nested, { recursive: true })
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
    const open = summary('current', current)
    const child = summary('child', nested)
    const workspaces = [parent, open, child, summary('lookalike', lookalike)]
    const signal = new AbortController().signal
    const list = (): Promise<unknown> =>
      workspaceBrowser(
        {
          parentWorkspaces: pins,
          backendService: { requireBackend: () => ({ connection }) },
          workspaceUseCases: { list: () => Promise.resolve(workspaces) },
          listCurrentWorkspaces: () => Promise.resolve([open]),
        } as never,
        { action: 'list' },
        signal,
      )
    expect(await list()).toEqual({
      items: [
        {
          id: 'parent',
          name: 'parent',
          count: 0,
          current: false,
          canOpen: true,
          canPin: true,
          folderName: 'project',
        },
        { id: 'current', name: 'current', count: 0, current: true, canOpen: true },
        {
          id: 'child',
          name: 'child',
          count: 0,
          current: false,
          canOpen: true,
          isChildFolder: true,
          canPin: true,
          folderName: 'ui',
        },
        { id: 'lookalike', name: 'lookalike', count: 0, current: false, canOpen: true },
      ],
    })
    await expect(pins.setPinned(workspaces[3]!, true, signal, () => true)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })

    await expect(pins.setPinned(parent, true, signal, () => false)).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(pins.pinned(workspaces)).toEqual([])
    await expect(pins.setPinned(parent, true, signal, () => true)).resolves.toBe(true)
    await expect(pins.setPinned(child, true, signal, () => true)).resolves.toBe(true)
    const reopened = createParentWorkspaces(storage, openFolders, () => connection)
    expect(reopened.pinned(workspaces)).toEqual([
      { ...parent, pinnedFolder: 'parent' },
      { ...child, pinnedFolder: 'child' },
    ])
    expect(reopened.pinned([summary(parent.id, root)])).toEqual([])

    connection = { endpoint, ownership: 'external' } as ConnectedBackend
    expect(await list()).not.toHaveProperty('items.2.isChildFolder')
    expect(reopened.pinned(workspaces)).toEqual([])
    await expect(reopened.setPinned(parent, false, signal, () => true)).resolves.toBe(true)
    await expect(reopened.setPinned(child, false, signal, () => true)).resolves.toBe(true)
    connection = { endpoint, ownership: 'external', localDesktopPairing: true } as ConnectedBackend
    expect(reopened.pinned(workspaces)).toEqual([])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('reopens child-session selections from anywhere in the containing VS Code folder', () => {
  const temp = mkdtempSync(path.join(tmpdir(), 'dsh-child-context-'))
  try {
    const root = path.join(temp, 'project')
    const child = path.join(root, 'packages', 'ui')
    const file = path.join(child, 'index.ts')
    const sharedFile = path.join(root, 'shared.ts')
    mkdirSync(child, { recursive: true })
    writeFileSync(file, 'Selection')
    writeFileSync(sharedFile, 'Shared')
    writeFileSync(path.join(temp, 'outside.ts'), 'Outside')
    const folder = { uri: { scheme: 'file', fsPath: root } } as vscode.WorkspaceFolder
    const connection = {
      endpoint: { host: '127.0.0.1', port: 5000, baseUrl: 'http://127.0.0.1:5000' },
      ownership: 'external',
      localDesktopPairing: true,
    }
    const context = createFeatureContext({
      backendService: { requireBackend: () => ({ connection }) } as never,
      featureOwner: () => ({ ownerId: 'owner', ownerViewId: 'view', contextStoreGeneration: 1 }),
      currentWorkspaceFolders: () => [folder],
      workspaceFolderIdForSession: () => undefined,
      currentWorkspaceFolderId: () => workspaceFolderId(folder),
    })
    const owner = context.contextOwnerForSession(
      { cwd: child } as SessionDetail,
      workspaceFolderId(folder),
      true,
    )
    const range = { start: { line: 0, column: 0 }, end: { line: 0, column: 9 } }
    for (const [relativePath, expectedPromptPath, expectedFile] of [
      ['packages/ui/index.ts', 'index.ts', file],
      ['shared.ts', '../../shared.ts', sharedFile],
    ] as const) {
      const promptPath = owner.promptPathFor?.(relativePath)
      expect(promptPath).toBe(expectedPromptPath)
      const stored = parseEditorSelectionAttachment(
        encodeEditorSelectionAttachment(promptPath!, range, 'Selection', true),
      )
      const href = projectEditorSelectionLink(stored!.sourceLink, child, [root])
      expect(resolveLinkTarget({ href: href!, roots: [root], basePath: root })).toEqual({
        kind: 'file',
        path: expectedFile,
        range,
      })
    }
    expect(() => owner.promptPathFor?.('../outside.ts')).toThrow('inside the open VS Code folder')
    expect(projectEditorSelectionLink('./../../../outside.ts#L1C1-L1C2', child, [root])).toBeUndefined()
  } finally {
    rmSync(temp, { recursive: true, force: true })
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
