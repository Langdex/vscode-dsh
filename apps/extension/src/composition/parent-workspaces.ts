import { realpathSync, statSync } from 'node:fs'
import path from 'node:path'
import * as vscode from 'vscode'
import { AppError, type ConnectedBackend, type WorkspaceSummary } from '@dsh-vscode/domain'
import { hasLocalWorkspaceAuthority } from '../view/session-workspace-scope.js'

const STORAGE_KEY = 'dsh.pinnedParentWorkspaces'

function directoryPath(value: string | undefined): string | undefined {
  if (value === undefined || !path.isAbsolute(value)) return undefined
  try {
    const resolved = realpathSync.native(value)
    return statSync(resolved).isDirectory() ? resolved : undefined
  } catch {
    return undefined
  }
}

function parentOf(parent: string, child: string): boolean {
  const relative = path.relative(parent, child)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  )
}

export function workspaceFolderPathFromSession(
  cwd: string,
  folder: vscode.WorkspaceFolder,
): string | undefined {
  if (folder.uri.scheme !== 'file') return undefined
  const parent = directoryPath(cwd)
  const child = directoryPath(folder.uri.fsPath)
  if (parent === undefined || child === undefined) return undefined
  const relative = path.relative(parent, child)
  if (relative === '' || parentOf(parent, child)) return relative.split(path.sep).join('/')
  return undefined
}

export function isParentSessionDirectory(
  cwd: string | undefined,
  folders: readonly vscode.WorkspaceFolder[],
): boolean {
  if (
    cwd === undefined ||
    folders.some(({ uri }) => uri.scheme === 'file' && path.relative(cwd, uri.fsPath) === '')
  )
    return false
  const parent = directoryPath(cwd)
  if (parent === undefined) return false
  const roots = localDirectories(folders)
  return (
    roots.some((root) => parentOf(parent, root)) && !roots.some((root) => path.relative(parent, root) === '')
  )
}

function localDirectories(folders: readonly vscode.WorkspaceFolder[]): string[] {
  return folders
    .filter(({ uri }) => uri.scheme === 'file')
    .map(({ uri }) => directoryPath(uri.fsPath))
    .filter((root): root is string => root !== undefined)
}

export function createParentWorkspaces(
  storage: vscode.Memento,
  folders: () => readonly vscode.WorkspaceFolder[],
  connection: () => ConnectedBackend | undefined,
): ParentWorkspaces {
  const read = (): readonly { readonly id: string; readonly directory: string }[] =>
    storage.get(STORAGE_KEY, [])
  let write: Promise<void> = Promise.resolve()
  const candidates = (workspaces: readonly WorkspaceSummary[]): ReadonlyMap<string, string> => {
    if (!vscode.workspace.isTrusted || !hasLocalWorkspaceAuthority(connection())) return new Map()
    const roots = localDirectories(folders())
    const matches = new Map<string, string>()
    if (roots.length === 0) return matches
    for (const workspace of workspaces) {
      const directory = directoryPath(workspace.path)
      if (
        directory !== undefined &&
        roots.some((root) => parentOf(directory, root)) &&
        !roots.some((root) => path.relative(directory, root) === '')
      )
        matches.set(workspace.id, directory)
    }
    return matches
  }
  return {
    candidates,
    pinned: (workspaces) => {
      const pins = read()
      if (pins.length === 0) return []
      const stored = new Map(pins.map(({ id, directory }) => [id, directory]))
      const possible = workspaces.filter(({ id }) => stored.has(id))
      const current = candidates(possible)
      return possible.filter(({ id }) => current.get(id) === stored.get(id))
    },
    setPinned: async (workspace, enabled, signal, stillConnected) => {
      const directory = enabled ? candidates([workspace]).get(workspace.id) : undefined
      if (enabled && directory === undefined) throw parentUnavailable()
      const operation = write.then(async () => {
        signal.throwIfAborted()
        if (!stillConnected() || (enabled && candidates([workspace]).get(workspace.id) !== directory))
          throw parentUnavailable()
        const pins = read()
        const remaining = pins.filter(({ id }) => id !== workspace.id)
        if (enabled && directory !== undefined) {
          if (pins.some((pin) => pin.id === workspace.id && pin.directory === directory)) return false
          await storage.update(STORAGE_KEY, [...remaining, { id: workspace.id, directory }])
        } else {
          if (remaining.length === pins.length) return false
          await storage.update(STORAGE_KEY, remaining)
        }
        return true
      })
      write = operation.then(
        () => undefined,
        () => undefined,
      )
      return operation
    },
  }
}

export interface ParentWorkspaces {
  candidates(workspaces: readonly WorkspaceSummary[]): ReadonlyMap<string, string>
  pinned(workspaces: readonly WorkspaceSummary[]): readonly WorkspaceSummary[]
  setPinned(
    workspace: WorkspaceSummary,
    enabled: boolean,
    signal: AbortSignal,
    stillConnected: () => boolean,
  ): Promise<boolean>
}

export function parentUnavailable(): AppError {
  return new AppError({
    code: 'PERMISSION_DENIED',
    message: 'The requested workspace is no longer available in this window.',
    retryable: false,
  })
}
