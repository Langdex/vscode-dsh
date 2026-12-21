import { randomUUID } from 'node:crypto'
import * as vscode from 'vscode'

import {
  WorkspacePathGuard,
  workspaceFolderId as computeWorkspaceFolderId,
} from '../editor/workspace-path-guard.js'
import type { SnapshotContent, SnapshotWorkspaceAccess } from './pre-write-snapshot-store.js'
import {
  buildSideBySideFromHunks,
  buildSideBySideFromUnifiedDiff,
  safeVirtualFileName,
  type SideBySideDiffTexts,
} from './historical-diff-text.js'

export { buildSideBySideFromHunks, buildSideBySideFromUnifiedDiff, type SideBySideDiffTexts }

export const SNAPSHOT_DIFF_SCHEME = 'dsh-snapshot'

/**
 * VS Code implementation of `SnapshotWorkspaceAccess`. Rejects non-file
 * schemes, traversal paths, and symlinks on every operation.
 */
export function createVscodeSnapshotWorkspaceAccess(
  workspace: typeof vscode.workspace = vscode.workspace,
): SnapshotWorkspaceAccess {
  const guard = new WorkspacePathGuard(workspace)
  return {
    isTrusted: () => workspace.isTrusted,
    resolveFolderPath: (workspaceFolderId) => {
      const folder = workspace.workspaceFolders?.find(
        (candidate) => computeWorkspaceFolderId(candidate) === workspaceFolderId,
      )
      if (folder === undefined || folder.uri.scheme !== 'file') return undefined
      return folder.uri.fsPath
    },
    readRegularFile: async (workspaceFolderId, relativePath) => {
      const resolved = guard.resolve(workspaceFolderId, relativePath)
      if (resolved.workspaceFolder.uri.scheme !== 'file') throw new Error('unsupported-scheme')
      let stat: vscode.FileStat
      try {
        stat = await workspace.fs.stat(resolved.uri)
      } catch (error) {
        if (isFileNotFound(error)) return undefined
        throw error
      }
      if ((stat.type & vscode.FileType.File) === 0 || (stat.type & vscode.FileType.SymbolicLink) !== 0)
        throw new Error('not-regular-file')
      return workspace.fs.readFile(resolved.uri)
    },
    readCurrentState: async (workspaceFolderId, relativePath) => {
      const resolved = guard.resolve(workspaceFolderId, relativePath)
      if (resolved.workspaceFolder.uri.scheme !== 'file') throw new Error('unsupported-scheme')
      const openDoc = workspace.textDocuments.find((doc) => doc.uri.toString() === resolved.uri.toString())
      if (openDoc !== undefined && openDoc.isDirty) {
        return {
          kind: 'bytes',
          bytes: Buffer.from(openDoc.getText(), 'utf8'),
          openDirty: true,
        }
      }
      let stat: vscode.FileStat
      try {
        stat = await workspace.fs.stat(resolved.uri)
      } catch (error) {
        if (isFileNotFound(error)) return { kind: 'absent' }
        throw error
      }
      if ((stat.type & vscode.FileType.File) === 0 || (stat.type & vscode.FileType.SymbolicLink) !== 0)
        throw new Error('not-regular-file')
      return { kind: 'bytes', bytes: await workspace.fs.readFile(resolved.uri) }
    },
    restoreBytes: async (workspaceFolderId, relativePath, bytes, options) => {
      let resolved: ReturnType<WorkspacePathGuard['resolve']>
      try {
        resolved = guard.resolve(workspaceFolderId, relativePath)
        if (resolved.workspaceFolder.uri.scheme !== 'file') return 'path-unsafe'
      } catch {
        return 'path-unsafe'
      }
      try {
        let stat: vscode.FileStat | undefined
        try {
          stat = await workspace.fs.stat(resolved.uri)
        } catch (error) {
          if (!isFileNotFound(error)) return 'path-unsafe'
        }
        if (stat !== undefined) {
          if ((stat.type & vscode.FileType.File) === 0 || (stat.type & vscode.FileType.SymbolicLink) !== 0)
            return 'path-unsafe'
        }
        const openDoc = workspace.textDocuments.find((doc) => doc.uri.toString() === resolved.uri.toString())
        if (openDoc !== undefined && stat !== undefined && isValidUtf8(bytes)) {
          if (openDoc.isDirty && !options.allowOverwriteDirtyBuffer) return 'user-modified'
          const decoded = Buffer.from(bytes).toString('utf8')
          const edit = new vscode.WorkspaceEdit()
          const last = openDoc.lineAt(Math.max(0, openDoc.lineCount - 1))
          edit.replace(
            resolved.uri,
            new vscode.Range(0, 0, Math.max(0, openDoc.lineCount - 1), last.text.length),
            decoded,
          )
          if (!(await workspace.applyEdit(edit))) return 'io-error'
          await openDoc.save()
          return 'reverted'
        }
        if (openDoc !== undefined && openDoc.isDirty && !options.allowOverwriteDirtyBuffer)
          return 'user-modified'
        await workspace.fs.writeFile(resolved.uri, bytes)
        return 'reverted'
      } catch {
        return 'io-error'
      }
    },
    deleteCreatedFile: async (workspaceFolderId, relativePath) => {
      let resolved: ReturnType<WorkspacePathGuard['resolve']>
      try {
        resolved = guard.resolve(workspaceFolderId, relativePath)
        if (resolved.workspaceFolder.uri.scheme !== 'file') return 'path-unsafe'
      } catch {
        return 'path-unsafe'
      }
      try {
        let stat: vscode.FileStat | undefined
        try {
          stat = await workspace.fs.stat(resolved.uri)
        } catch (error) {
          if (isFileNotFound(error)) return 'reverted'
          return 'path-unsafe'
        }
        if ((stat.type & vscode.FileType.File) === 0 || (stat.type & vscode.FileType.SymbolicLink) !== 0)
          return 'path-unsafe'
        const openDoc = workspace.textDocuments.find((doc) => doc.uri.toString() === resolved.uri.toString())
        if (openDoc !== undefined && openDoc.isDirty) return 'user-modified'
        await workspace.fs.delete(resolved.uri, { recursive: false, useTrash: false })
        return 'reverted'
      } catch {
        return 'io-error'
      }
    },
  }
}

/**
 * In-memory read-only content provider backing native `vscode.diff` previews
 * for pre-write snapshots. Only opaque tokens appear in the URI — never workspace roots.
 */
export class SnapshotDiffContentProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly documents = new Map<string, string>()
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>()
  public readonly onDidChange = this.emitter.event

  public register(relativePath: string, content: SnapshotContent): vscode.Uri {
    const text = content.kind === 'absent' ? '' : Buffer.from(content.bytes).toString('utf8')
    return this.registerText(relativePath, text)
  }

  public registerText(fileNameOrPath: string, text: string): vscode.Uri {
    const token = randomUUID()
    const baseName = safeVirtualFileName(fileNameOrPath)
    this.documents.set(token, text)
    while (this.documents.size > 64) {
      const oldest = this.documents.keys().next().value
      if (oldest === undefined) break
      this.documents.delete(oldest)
    }
    return vscode.Uri.from({
      scheme: SNAPSHOT_DIFF_SCHEME,
      path: `/${token}/${baseName}`,
    })
  }

  public provideTextDocumentContent(uri: vscode.Uri): string {
    const token = uri.path.split('/')[1]
    if (token === undefined) return ''
    return this.documents.get(token) ?? ''
  }

  public clear(): void {
    this.documents.clear()
  }

  public dispose(): void {
    this.clear()
    this.emitter.dispose()
  }
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'FileNotFound'
  )
}

function isValidUtf8(bytes: Uint8Array): boolean {
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return true
  } catch {
    return false
  }
}
