import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'

import {
  PreWriteSnapshotStore,
  parsePorcelainPaths,
  type GitCommandResult,
  type SnapshotWorkspaceAccess,
} from './pre-write-snapshot-store.js'

function sha256(content: string | Uint8Array): string {
  return createHash('sha256')
    .update(typeof content === 'string' ? Buffer.from(content, 'utf8') : content)
    .digest('hex')
}

interface FakeWorkspace {
  readonly files: Map<string, Uint8Array>
  readonly dirtyOpen: Set<string>
  readonly access: SnapshotWorkspaceAccess
}

function createFakeWorkspace(
  initial: Record<string, string>,
  opts: { trusted?: boolean } = {},
): FakeWorkspace {
  const files = new Map<string, Uint8Array>(
    Object.entries(initial).map(([key, value]) => [key, Buffer.from(value, 'utf8')]),
  )
  const dirtyOpen = new Set<string>()
  const access: SnapshotWorkspaceAccess = {
    isTrusted: () => opts.trusted ?? true,
    resolveFolderPath: (id) => (id === 'ws-1' ? '/repo' : undefined),
    readRegularFile: vi.fn((_ws: string, relativePath: string) => {
      const value = files.get(relativePath)
      return Promise.resolve(value === undefined ? undefined : Uint8Array.from(value))
    }),
    readCurrentState: vi.fn((_ws: string, relativePath: string) => {
      const value = files.get(relativePath)
      if (value === undefined) return Promise.resolve({ kind: 'absent' as const })
      return Promise.resolve({
        kind: 'bytes' as const,
        bytes: Uint8Array.from(value),
        ...(dirtyOpen.has(relativePath) ? { openDirty: true } : {}),
      })
    }),
    restoreBytes: vi.fn(
      (
        _ws: string,
        relativePath: string,
        bytes: Uint8Array,
        options: { readonly allowOverwriteDirtyBuffer: boolean },
      ) => {
        if (dirtyOpen.has(relativePath) && !options.allowOverwriteDirtyBuffer)
          return Promise.resolve('user-modified' as const)
        files.set(relativePath, Uint8Array.from(bytes))
        dirtyOpen.delete(relativePath)
        return Promise.resolve('reverted' as const)
      },
    ),
    deleteCreatedFile: vi.fn((_ws: string, relativePath: string) => {
      if (dirtyOpen.has(relativePath)) return Promise.resolve('user-modified' as const)
      files.delete(relativePath)
      return Promise.resolve('reverted' as const)
    }),
  }
  return { files, dirtyOpen, access }
}

function gitOk(text: string): GitCommandResult {
  return { exitCode: 0, stdout: Buffer.from(text, 'utf8') }
}

describe('PreWriteSnapshotStore', () => {
  it('parses NUL-delimited porcelain status including renames and copies', () => {
    const raw = Buffer.from(' M src/a.ts\0?? src/new file.ts\0R  src/renamed.ts\0src/old.ts\0', 'utf8')
    expect(parsePorcelainPaths(raw)).toEqual(['src/a.ts', 'src/new file.ts', 'src/renamed.ts', 'src/old.ts'])
  })

  it('captures pre-turn Git baseline and reverts clean tracked, pre-dirty, and newly created files', async () => {
    const ws = createFakeWorkspace({
      'src/clean.ts': 'clean-before',
      'src/dirty.ts': 'user-dirty-before',
    })
    const git = vi.fn((_cwd: string, args: readonly string[]): Promise<GitCommandResult | undefined> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return Promise.resolve(gitOk('/repo\n'))
      if (args[0] === 'rev-parse' && args[1] === '--verify') return Promise.resolve(gitOk('deadbeef\n'))
      if (args[0] === 'status') return Promise.resolve(gitOk(' M src/dirty.ts\0'))
      if (args[0] === 'show' && args[1] === 'deadbeef:src/clean.ts')
        return Promise.resolve(gitOk('clean-before'))
      if (args[0] === 'show' && args[1] === 'deadbeef:src/created.ts')
        return Promise.resolve({ exitCode: 128, stdout: Buffer.alloc(0) })
      if (args[0] === 'check-ignore' && args[3] === 'src/created.ts')
        return Promise.resolve({ exitCode: 1, stdout: Buffer.alloc(0) })
      return Promise.resolve({ exitCode: 1, stdout: Buffer.alloc(0) })
    })
    const store = new PreWriteSnapshotStore({ workspace: ws.access, git })

    await store.captureTurnBaseline('s-1', 'ws-1')
    // Simulate DSH modifying clean, dirty, and creating a brand-new file.
    ws.files.set('src/clean.ts', Buffer.from('clean-after', 'utf8'))
    ws.files.set('src/dirty.ts', Buffer.from('dirty-after-ai', 'utf8'))
    ws.files.set('src/created.ts', Buffer.from('new-by-ai', 'utf8'))

    await store.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/clean.ts',
      proposalNewHash: sha256('clean-after'),
      status: 'modified',
    })
    await store.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/dirty.ts',
      proposalNewHash: sha256('dirty-after-ai'),
      status: 'modified',
    })
    await store.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/created.ts',
      proposalNewHash: sha256('new-by-ai'),
      status: 'added',
    })

    expect(store.stateFor('s-1', 'ws-1', 'src/clean.ts')).toBe('ready')
    expect(store.stateFor('s-1', 'ws-1', 'src/dirty.ts')).toBe('ready')
    expect(store.stateFor('s-1', 'ws-1', 'src/created.ts')).toBe('ready')

    expect(await store.revertFile('s-1', 'ws-1', 'src/clean.ts')).toEqual({ ok: true })
    expect(Buffer.from(ws.files.get('src/clean.ts')!).toString('utf8')).toBe('clean-before')

    expect(await store.revertFile('s-1', 'ws-1', 'src/dirty.ts')).toEqual({ ok: true })
    expect(Buffer.from(ws.files.get('src/dirty.ts')!).toString('utf8')).toBe('user-dirty-before')

    expect(await store.revertFile('s-1', 'ws-1', 'src/created.ts')).toEqual({ ok: true })
    expect(ws.files.has('src/created.ts')).toBe(false)
  })

  it('does not treat a git-ignored file as absent when not in HEAD or status', async () => {
    const ws = createFakeWorkspace({ '.env.local': 'SECRET=1' })
    const git = vi.fn((_cwd: string, args: readonly string[]): Promise<GitCommandResult | undefined> => {
      if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return Promise.resolve(gitOk('/repo\n'))
      if (args[0] === 'rev-parse' && args[1] === '--verify') return Promise.resolve(gitOk('deadbeef\n'))
      if (args[0] === 'status') return Promise.resolve(gitOk(''))
      if (args[0] === 'show') return Promise.resolve({ exitCode: 128, stdout: Buffer.alloc(0) })
      if (args[0] === 'check-ignore') return Promise.resolve({ exitCode: 0, stdout: Buffer.alloc(0) })
      return Promise.resolve({ exitCode: 1, stdout: Buffer.alloc(0) })
    })
    const store = new PreWriteSnapshotStore({ workspace: ws.access, git })
    await store.captureTurnBaseline('s-1', 'ws-1')
    await store.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: '.env.local',
      status: 'modified',
    })
    expect(store.stateFor('s-1', 'ws-1', '.env.local')).toBeUndefined()
    expect(await store.revertFile('s-1', 'ws-1', '.env.local')).toEqual({ ok: false, reason: 'no-snapshot' })
    expect(ws.files.has('.env.local')).toBe(true)
  })

  it('keeps earliest unreviewed companion snapshot across multiple edits and refuses concurrent user changes', async () => {
    const ws = createFakeWorkspace({ 'src/app.ts': 'v0' })
    const store = new PreWriteSnapshotStore({ workspace: ws.access, git: () => Promise.resolve(undefined) })

    store.recordCompanionBeforeEdit({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/app.ts',
      before: 'v0',
      after: 'v1',
    })
    ws.files.set('src/app.ts', Buffer.from('v1', 'utf8'))

    store.recordCompanionBeforeEdit({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/app.ts',
      before: 'v1',
      after: 'v2',
    })
    ws.files.set('src/app.ts', Buffer.from('user-edited-v3', 'utf8'))

    expect(await store.revertFile('s-1', 'ws-1', 'src/app.ts')).toEqual({
      ok: false,
      reason: 'user-modified',
    })
    expect(Buffer.from(ws.files.get('src/app.ts')!).toString('utf8')).toBe('user-edited-v3')

    ws.files.set('src/app.ts', Buffer.from('v2', 'utf8'))
    expect(await store.revertFile('s-1', 'ws-1', 'src/app.ts')).toEqual({ ok: true })
    expect(Buffer.from(ws.files.get('src/app.ts')!).toString('utf8')).toBe('v0')
  })

  it('detects a lost race in async tool-call snapshots via proposalOldHash and write-content matching', async () => {
    const ws = createFakeWorkspace({ 'src/race.ts': 'after-write' })
    const store = new PreWriteSnapshotStore({ workspace: ws.access, git: () => Promise.resolve(undefined) })

    await store.captureBeforeToolCall('s-1', 'ws-1', 'src/race.ts')
    expect(store.stateFor('s-1', 'ws-1', 'src/race.ts')).toBe('ready')

    await store.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/race.ts',
      proposalOldHash: sha256('true-before'),
      proposalNewHash: sha256('after-write'),
      status: 'modified',
    })
    expect(store.stateFor('s-1', 'ws-1', 'src/race.ts')).toBe('conflict')
    expect(await store.revertFile('s-1', 'ws-1', 'src/race.ts')).toEqual({
      ok: false,
      reason: 'user-modified',
    })

    const ws2 = createFakeWorkspace({ 'src/write.ts': 'new-body' })
    const store2 = new PreWriteSnapshotStore({ workspace: ws2.access, git: () => Promise.resolve(undefined) })
    await store2.captureBeforeToolCall('s-1', 'ws-1', 'src/write.ts')
    await store2.observeToolResult({
      sessionId: 's-1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/write.ts',
      diffs: [{ oldText: null, newText: 'new-body' }],
      status: 'added',
    })
    expect(store2.stateFor('s-1', 'ws-1', 'src/write.ts')).toBe('conflict')
  })
})
