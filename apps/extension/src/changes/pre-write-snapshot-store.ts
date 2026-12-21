import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import path from 'node:path'

import type {
  ChangeDiff,
  ChangeFileStatus,
  ChangeRejectSkipReason,
  ChangeSnapshotState,
} from '@dsh-vscode/domain'
import { isCanonicalWorkspaceRelativePath } from '@dsh-vscode/domain'

import { isPathWithin } from '../backend/path-safety.js'

const MAX_FILE_BYTES = 4 * 1024 * 1024
const MAX_TOTAL_BYTES = 32 * 1024 * 1024
const MAX_ENTRIES = 400
const MAX_GIT_DIRTY_FILES = 200
const MAX_GIT_BASELINE_BYTES = 16 * 1024 * 1024
const GIT_TIMEOUT_MS = 2_000
const GIT_MAX_BUFFER = 8 * 1024 * 1024

export type SnapshotSource = 'editor-companion' | 'git-baseline' | 'tool-call'

export type SnapshotContent =
  { readonly kind: 'bytes'; readonly bytes: Uint8Array; readonly hash: string } | { readonly kind: 'absent' }

export interface SnapshotWorkspaceAccess {
  /** Return undefined only when the target does not exist; throw on unsafe/non-regular/symlink paths. */
  readRegularFile(workspaceFolderId: string, relativePath: string): Promise<Uint8Array | undefined>
  /** Read current disk state plus optional unsaved editor text if the file is open in VS Code. */
  readCurrentState(
    workspaceFolderId: string,
    relativePath: string,
  ): Promise<{
    readonly kind: 'absent' | 'bytes'
    readonly bytes?: Uint8Array
    readonly openDirty?: boolean
  }>
  /** Restore bytes into the file (and open buffer when safe). Return 'saved' or 'user-modified' or 'io-error'. */
  restoreBytes(
    workspaceFolderId: string,
    relativePath: string,
    bytes: Uint8Array,
    options: { readonly allowOverwriteDirtyBuffer: boolean },
  ): Promise<'reverted' | 'user-modified' | 'path-unsafe' | 'io-error'>
  /** Delete a file that did not exist before the change. */
  deleteCreatedFile(
    workspaceFolderId: string,
    relativePath: string,
  ): Promise<'reverted' | 'user-modified' | 'path-unsafe' | 'io-error'>
  resolveFolderPath(workspaceFolderId: string): string | undefined
  isTrusted(): boolean
}

export interface GitCommandResult {
  readonly exitCode: number
  readonly stdout: Buffer
}

export type GitRunner = (
  cwd: string,
  args: readonly string[],
  timeoutMs?: number,
) => Promise<GitCommandResult | undefined>

export interface PreWriteSnapshotStoreOptions {
  readonly workspace: SnapshotWorkspaceAccess
  readonly git?: GitRunner
  readonly now?: () => number
}

interface SnapshotEntry {
  readonly key: string
  readonly sessionId: string
  readonly workspaceFolderId: string
  readonly relativePath: string
  readonly source: SnapshotSource
  readonly state: ChangeSnapshotState
  readonly content?: SnapshotContent
  expectedAfterHash?: string
  readonly createdAt: number
  byteLength: number
}

interface GitDirtyEntry {
  readonly kind: 'bytes' | 'absent' | 'too-large'
  readonly bytes?: Uint8Array
  readonly hash?: string
}

interface GitTurnBaseline {
  readonly repoRoot: string
  readonly folderPath: string
  readonly headCommit?: string
  readonly dirtyFiles: ReadonlyMap<string, GitDirtyEntry>
  readonly complete: boolean
  readonly capturedAt: number
}

export type RevertFileOutcome =
  { readonly ok: true } | { readonly ok: false; readonly reason: ChangeRejectSkipReason }

/**
 * Default git runner executing `git` directly without a shell and with bounded
 * runtime and buffer size. Returns `undefined` when git is unavailable or times out.
 */
export function runGitCommand(
  cwd: string,
  args: readonly string[],
  timeoutMs = GIT_TIMEOUT_MS,
): Promise<GitCommandResult | undefined> {
  return new Promise((resolve) => {
    execFile(
      'git',
      [...args],
      {
        cwd,
        encoding: 'buffer',
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: GIT_MAX_BUFFER,
      },
      (error, stdout) => {
        if (error !== null) {
          const code = (error as { readonly code?: unknown }).code
          if (typeof code === 'number' && Number.isInteger(code)) {
            resolve({ exitCode: code, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0) })
            return
          }
          resolve(undefined)
          return
        }
        resolve({ exitCode: 0, stdout: Buffer.isBuffer(stdout) ? stdout : Buffer.alloc(0) })
      },
    )
  })
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function sourceRank(source: SnapshotSource): number {
  switch (source) {
    case 'tool-call':
      return 1
    case 'git-baseline':
      return 2
    case 'editor-companion':
      return 3
  }
}

/**
 * Host-only pre-write snapshot store enabling safe file reverts ("Reject") for
 * both Editor Companion edits and DSH backend tool writes.
 *
 * Capture tiers (strongest to fallback):
 * 1. `editor-companion`: exact buffer text captured synchronously before `workspace.applyEdit`.
 * 2. `git-baseline`: HEAD commit + pre-turn dirty/untracked file snapshot captured before `session.sendPrompt`.
 * 3. `tool-call`: best-effort disk snapshot taken when a non-terminal `tool.updated` names a file
 *    (covers non-Git workspaces and turns initiated outside VS Code, e.g. DSH Desktop).
 */
export class PreWriteSnapshotStore {
  private readonly entries = new Map<string, SnapshotEntry>()
  private readonly baselines = new Map<string, GitTurnBaseline>()
  private readonly pendingCaptures = new Map<string, Promise<void>>()
  private readonly git: GitRunner
  private readonly now: () => number
  private totalBytes = 0
  private generation = 0

  public constructor(private readonly options: PreWriteSnapshotStoreOptions) {
    this.git = options.git ?? runGitCommand
    this.now = options.now ?? (() => Date.now())
  }

  public clear(): void {
    this.generation += 1
    this.entries.clear()
    this.baselines.clear()
    this.pendingCaptures.clear()
    this.totalBytes = 0
  }

  public dispose(): void {
    this.clear()
  }

  /**
   * Capture a Git turn baseline right before sending a prompt from VS Code.
   * Before replacing the previous baseline for a session, materialize snapshots
   * for any unreviewed change paths that have not yet been pinned.
   */
  public async captureTurnBaseline(
    sessionId: string,
    workspaceFolderId: string,
    unsettledPaths: readonly string[] = [],
  ): Promise<void> {
    if (!this.options.workspace.isTrusted()) return
    const folderPath = this.options.workspace.resolveFolderPath(workspaceFolderId)
    if (folderPath === undefined) return
    const captureGeneration = this.generation
    const previous = this.baselines.get(baselineKey(sessionId, workspaceFolderId))
    if (previous !== undefined && unsettledPaths.length > 0) {
      await Promise.all(
        unsettledPaths.map((relativePath) =>
          this.materializeFromBaseline(
            sessionId,
            workspaceFolderId,
            relativePath,
            previous,
            captureGeneration,
          ),
        ),
      )
    }
    if (this.generation !== captureGeneration) return
    const next = await this.buildGitBaseline(folderPath, workspaceFolderId)
    if (next === undefined || this.generation !== captureGeneration) return
    this.baselines.set(baselineKey(sessionId, workspaceFolderId), next)
  }

  /**
   * Record an exact pre-write snapshot from the Editor Companion right before
   * applying `vscode.workspace.applyEdit`.
   */
  public recordCompanionBeforeEdit(input: {
    readonly sessionId: string
    readonly workspaceFolderId: string
    readonly relativePath: string
    readonly before: string
    readonly after: string
  }): void {
    if (!isCanonicalWorkspaceRelativePath(input.relativePath)) return
    const key = entryKey(input.sessionId, input.workspaceFolderId, input.relativePath)
    const afterHash = sha256Hex(Buffer.from(input.after, 'utf8'))
    const existing = this.entries.get(key)
    if (existing !== undefined && sourceRank(existing.source) >= sourceRank('editor-companion')) {
      existing.expectedAfterHash = afterHash
      return
    }
    const beforeBytes = Buffer.from(input.before, 'utf8')
    if (beforeBytes.byteLength > MAX_FILE_BYTES) {
      this.setEntry({
        key,
        sessionId: input.sessionId,
        workspaceFolderId: input.workspaceFolderId,
        relativePath: input.relativePath,
        source: 'editor-companion',
        state: 'missing',
        expectedAfterHash: afterHash,
        createdAt: this.now(),
        byteLength: 0,
      })
      return
    }
    this.setEntry({
      key,
      sessionId: input.sessionId,
      workspaceFolderId: input.workspaceFolderId,
      relativePath: input.relativePath,
      source: 'editor-companion',
      state: 'ready',
      content: { kind: 'bytes', bytes: beforeBytes, hash: sha256Hex(beforeBytes) },
      expectedAfterHash: afterHash,
      createdAt: this.now(),
      byteLength: beforeBytes.byteLength,
    })
  }

  /**
   * Capture a pre-write snapshot when a non-terminal tool event names a path.
   * Uses the pre-turn Git baseline when available; otherwise reads disk immediately.
   */
  public async captureBeforeToolCall(
    sessionId: string,
    workspaceFolderId: string,
    relativePath: string,
  ): Promise<void> {
    if (!this.options.workspace.isTrusted() || !isCanonicalWorkspaceRelativePath(relativePath)) return
    const key = entryKey(sessionId, workspaceFolderId, relativePath)
    const existing = this.entries.get(key)
    if (existing !== undefined) return
    const inflight = this.pendingCaptures.get(key)
    if (inflight !== undefined) return inflight
    const captureGeneration = this.generation
    const task = (async (): Promise<void> => {
      const baseline = this.baselines.get(baselineKey(sessionId, workspaceFolderId))
      if (baseline !== undefined) {
        await this.materializeFromBaseline(
          sessionId,
          workspaceFolderId,
          relativePath,
          baseline,
          captureGeneration,
        )
        if (this.entries.has(key) || this.generation !== captureGeneration) return
      }
      let bytes: Uint8Array | undefined
      try {
        bytes = await this.options.workspace.readRegularFile(workspaceFolderId, relativePath)
      } catch {
        return
      }
      if (this.generation !== captureGeneration || this.entries.has(key)) return
      if (bytes === undefined) {
        this.setEntry({
          key,
          sessionId,
          workspaceFolderId,
          relativePath,
          source: 'tool-call',
          state: 'ready',
          content: { kind: 'absent' },
          createdAt: this.now(),
          byteLength: 0,
        })
        return
      }
      if (bytes.byteLength > MAX_FILE_BYTES) {
        this.setEntry({
          key,
          sessionId,
          workspaceFolderId,
          relativePath,
          source: 'tool-call',
          state: 'missing',
          createdAt: this.now(),
          byteLength: 0,
        })
        return
      }
      this.setEntry({
        key,
        sessionId,
        workspaceFolderId,
        relativePath,
        source: 'tool-call',
        state: 'ready',
        content: { kind: 'bytes', bytes: Uint8Array.from(bytes), hash: sha256Hex(bytes) },
        createdAt: this.now(),
        byteLength: bytes.byteLength,
      })
    })().finally(() => {
      if (this.pendingCaptures.get(key) === task) this.pendingCaptures.delete(key)
    })
    this.pendingCaptures.set(key, task)
    return task
  }

  /**
   * Ensure a file reported in a settled tool result or `workspace/changes` summary
   * has its pre-turn Git baseline materialized when one exists, and validate any
   * fallback `tool-call` snapshot against reported hashes/diffs to detect races.
   */
  public async observeToolResult(input: {
    readonly sessionId: string
    readonly workspaceFolderId: string
    readonly relativePath: string
    readonly proposalOldHash?: string
    readonly proposalNewHash?: string
    readonly observedHash?: string
    readonly diffs?: readonly ChangeDiff[]
    readonly status: ChangeFileStatus
  }): Promise<void> {
    if (!isCanonicalWorkspaceRelativePath(input.relativePath)) return
    const key = entryKey(input.sessionId, input.workspaceFolderId, input.relativePath)
    const captureGeneration = this.generation
    const inflight = this.pendingCaptures.get(key)
    if (inflight !== undefined) await inflight
    if (this.generation !== captureGeneration) return
    let entry = this.entries.get(key)
    const baseline = this.baselines.get(baselineKey(input.sessionId, input.workspaceFolderId))
    if (baseline !== undefined && (entry === undefined || entry.source === 'tool-call')) {
      await this.materializeFromBaseline(
        input.sessionId,
        input.workspaceFolderId,
        input.relativePath,
        baseline,
        captureGeneration,
      )
      if (this.generation !== captureGeneration) return
      entry = this.entries.get(key)
    }
    if (entry === undefined) return
    const afterHash = input.observedHash ?? input.proposalNewHash
    if (afterHash !== undefined) entry.expectedAfterHash = afterHash

    // Verify async fallback snapshots against tool evidence so a lost race
    // never overwrites unknown original bytes.
    if (entry.source === 'tool-call' && entry.state === 'ready' && entry.content !== undefined) {
      let conflict = false
      if (input.proposalOldHash !== undefined) {
        if (entry.content.kind === 'absent') conflict = true
        else if (entry.content.hash !== input.proposalOldHash) conflict = true
      } else if (entry.content.kind === 'bytes') {
        if (input.proposalNewHash !== undefined && entry.content.hash === input.proposalNewHash) {
          conflict = true
        } else if (
          input.diffs !== undefined &&
          input.diffs.length === 1 &&
          input.diffs[0]?.oldText === null &&
          sha256Hex(Buffer.from(input.diffs[0].newText, 'utf8')) === entry.content.hash
        ) {
          conflict = true
        }
      }
      if (conflict) {
        this.replaceState(entry, 'conflict')
      }
    }
  }

  public stateFor(
    sessionId: string,
    workspaceFolderId: string,
    relativePath: string,
  ): ChangeSnapshotState | undefined {
    const entry = this.entries.get(entryKey(sessionId, workspaceFolderId, relativePath))
    return entry?.state
  }

  public snapshotFor(
    sessionId: string,
    workspaceFolderId: string,
    relativePath: string,
  ): { readonly state: ChangeSnapshotState; readonly content?: SnapshotContent } | undefined {
    const entry = this.entries.get(entryKey(sessionId, workspaceFolderId, relativePath))
    if (entry === undefined) return undefined
    return entry.content === undefined
      ? { state: entry.state }
      : { state: entry.state, content: entry.content }
  }

  public clearFile(sessionId: string, workspaceFolderId: string, relativePath: string): void {
    this.deleteEntry(entryKey(sessionId, workspaceFolderId, relativePath))
  }

  /**
   * Revert one workspace file to its pinned pre-write snapshot while protecting
   * concurrent user edits. Does not clear the snapshot on failure.
   */
  public async revertFile(
    sessionId: string,
    workspaceFolderId: string,
    relativePath: string,
  ): Promise<RevertFileOutcome> {
    if (!this.options.workspace.isTrusted()) return { ok: false, reason: 'untrusted' }
    if (!isCanonicalWorkspaceRelativePath(relativePath)) return { ok: false, reason: 'path-unsafe' }
    const key = entryKey(sessionId, workspaceFolderId, relativePath)
    const entry = this.entries.get(key)
    if (entry === undefined || entry.state !== 'ready' || entry.content === undefined) {
      return { ok: false, reason: entry?.state === 'conflict' ? 'user-modified' : 'no-snapshot' }
    }
    let current: Awaited<ReturnType<SnapshotWorkspaceAccess['readCurrentState']>>
    try {
      current = await this.options.workspace.readCurrentState(workspaceFolderId, relativePath)
    } catch {
      return { ok: false, reason: 'path-unsafe' }
    }
    if (current.openDirty && entry.source !== 'editor-companion') {
      return { ok: false, reason: 'user-modified' }
    }
    const currentHash =
      current.kind === 'bytes' && current.bytes !== undefined ? sha256Hex(current.bytes) : undefined

    if (entry.content.kind === 'absent') {
      if (current.kind === 'absent') {
        this.deleteEntry(key)
        return { ok: true }
      }
      if (entry.expectedAfterHash !== undefined && currentHash !== entry.expectedAfterHash) {
        return { ok: false, reason: 'user-modified' }
      }
      const outcome = await this.options.workspace.deleteCreatedFile(workspaceFolderId, relativePath)
      if (outcome !== 'reverted') return { ok: false, reason: outcome }
      this.deleteEntry(key)
      return { ok: true }
    }

    // Restoring original bytes.
    if (currentHash === entry.content.hash) {
      this.deleteEntry(key)
      return { ok: true }
    }
    if (entry.expectedAfterHash !== undefined && currentHash !== entry.expectedAfterHash) {
      return { ok: false, reason: 'user-modified' }
    }
    const outcome = await this.options.workspace.restoreBytes(
      workspaceFolderId,
      relativePath,
      entry.content.bytes,
      { allowOverwriteDirtyBuffer: entry.source === 'editor-companion' },
    )
    if (outcome !== 'reverted') return { ok: false, reason: outcome }
    this.deleteEntry(key)
    return { ok: true }
  }

  private async buildGitBaseline(
    folderPath: string,
    workspaceFolderId: string,
  ): Promise<GitTurnBaseline | undefined> {
    const top = await this.git(folderPath, ['rev-parse', '--show-toplevel'])
    if (top === undefined || top.exitCode !== 0) return undefined
    const rawRepoRoot = top.stdout.toString('utf8').trim()
    if (rawRepoRoot === '') return undefined
    const repoRoot = path.resolve(rawRepoRoot)

    const headResult = await this.git(folderPath, ['rev-parse', '--verify', 'HEAD'])
    const headCommit =
      headResult !== undefined && headResult.exitCode === 0
        ? headResult.stdout.toString('utf8').trim() || undefined
        : undefined

    const statusResult = await this.git(repoRoot, ['status', '--porcelain=v1', '-z', '-uall'])
    if (statusResult === undefined || statusResult.exitCode !== 0) return undefined

    const dirtyPaths = parsePorcelainPaths(statusResult.stdout)
    const dirtyFiles = new Map<string, GitDirtyEntry>()
    let complete = dirtyPaths.length <= MAX_GIT_DIRTY_FILES
    let usedBytes = 0

    for (const repoRelativePath of dirtyPaths.slice(0, MAX_GIT_DIRTY_FILES)) {
      const absPath = path.resolve(repoRoot, ...repoRelativePath.split('/'))
      if (!isPathWithin(folderPath, absPath)) continue
      const wsRelativePath = path.relative(folderPath, absPath).split(path.sep).join('/')
      if (!isCanonicalWorkspaceRelativePath(wsRelativePath)) continue
      let bytes: Uint8Array | undefined
      try {
        bytes = await this.options.workspace.readRegularFile(workspaceFolderId, wsRelativePath)
      } catch {
        dirtyFiles.set(repoRelativePath, { kind: 'too-large' })
        complete = false
        continue
      }
      if (bytes === undefined) {
        dirtyFiles.set(repoRelativePath, { kind: 'absent' })
        continue
      }
      if (bytes.byteLength > MAX_FILE_BYTES || usedBytes + bytes.byteLength > MAX_GIT_BASELINE_BYTES) {
        dirtyFiles.set(repoRelativePath, { kind: 'too-large' })
        complete = false
        continue
      }
      usedBytes += bytes.byteLength
      dirtyFiles.set(repoRelativePath, {
        kind: 'bytes',
        bytes: Uint8Array.from(bytes),
        hash: sha256Hex(bytes),
      })
    }

    return {
      repoRoot,
      folderPath,
      ...(headCommit === undefined ? {} : { headCommit }),
      dirtyFiles,
      complete,
      capturedAt: this.now(),
    }
  }

  private async materializeFromBaseline(
    sessionId: string,
    workspaceFolderId: string,
    relativePath: string,
    baseline: GitTurnBaseline,
    captureGeneration: number,
  ): Promise<void> {
    const key = entryKey(sessionId, workspaceFolderId, relativePath)
    const existing = this.entries.get(key)
    if (existing !== undefined && sourceRank(existing.source) >= sourceRank('git-baseline')) return
    const absPath = path.resolve(baseline.folderPath, ...relativePath.split('/'))
    if (!isPathWithin(baseline.repoRoot, absPath)) return
    const repoRelativePath = path.relative(baseline.repoRoot, absPath).split(path.sep).join('/')
    if (!isCanonicalWorkspaceRelativePath(repoRelativePath)) return

    const dirty = baseline.dirtyFiles.get(repoRelativePath)
    if (dirty !== undefined) {
      if (this.generation !== captureGeneration) return
      if (dirty.kind === 'too-large') {
        this.setEntry({
          key,
          sessionId,
          workspaceFolderId,
          relativePath,
          source: 'git-baseline',
          state: 'missing',
          createdAt: baseline.capturedAt,
          byteLength: 0,
        })
        return
      }
      if (dirty.kind === 'absent') {
        this.setEntry({
          key,
          sessionId,
          workspaceFolderId,
          relativePath,
          source: 'git-baseline',
          state: 'ready',
          content: { kind: 'absent' },
          createdAt: baseline.capturedAt,
          byteLength: 0,
        })
        return
      }
      this.setEntry({
        key,
        sessionId,
        workspaceFolderId,
        relativePath,
        source: 'git-baseline',
        state: 'ready',
        content: { kind: 'bytes', bytes: dirty.bytes!, hash: dirty.hash! },
        createdAt: baseline.capturedAt,
        byteLength: dirty.bytes!.byteLength,
      })
      return
    }

    if (baseline.headCommit !== undefined) {
      const shown = await this.git(baseline.repoRoot, ['show', `${baseline.headCommit}:${repoRelativePath}`])
      if (this.generation !== captureGeneration) return
      if (shown !== undefined && shown.exitCode === 0) {
        if (shown.stdout.byteLength > MAX_FILE_BYTES) {
          this.setEntry({
            key,
            sessionId,
            workspaceFolderId,
            relativePath,
            source: 'git-baseline',
            state: 'missing',
            createdAt: baseline.capturedAt,
            byteLength: 0,
          })
          return
        }
        const bytes = Uint8Array.from(shown.stdout)
        this.setEntry({
          key,
          sessionId,
          workspaceFolderId,
          relativePath,
          source: 'git-baseline',
          state: 'ready',
          content: { kind: 'bytes', bytes, hash: sha256Hex(bytes) },
          createdAt: baseline.capturedAt,
          byteLength: bytes.byteLength,
        })
        return
      }
      if (shown === undefined) return
    }

    // Not in HEAD and not in dirty/untracked set: only treat as absent when
    // baseline was complete and the file is not git-ignored.
    if (!baseline.complete) return
    const ignored = await this.git(baseline.repoRoot, ['check-ignore', '-q', '--', repoRelativePath])
    if (this.generation !== captureGeneration) return
    // exitCode 0 => ignored; exitCode 1 => not ignored; undefined / other => uncertain.
    if (ignored === undefined || ignored.exitCode !== 1) return
    this.setEntry({
      key,
      sessionId,
      workspaceFolderId,
      relativePath,
      source: 'git-baseline',
      state: 'ready',
      content: { kind: 'absent' },
      createdAt: baseline.capturedAt,
      byteLength: 0,
    })
  }

  private setEntry(entry: SnapshotEntry): void {
    const previous = this.entries.get(entry.key)
    if (previous !== undefined) this.totalBytes -= previous.byteLength
    this.entries.delete(entry.key)
    this.entries.set(entry.key, entry)
    this.totalBytes += entry.byteLength
    this.trim()
  }

  private replaceState(entry: SnapshotEntry, state: ChangeSnapshotState): void {
    this.totalBytes -= entry.byteLength
    this.entries.set(entry.key, {
      key: entry.key,
      sessionId: entry.sessionId,
      workspaceFolderId: entry.workspaceFolderId,
      relativePath: entry.relativePath,
      source: entry.source,
      state,
      ...(entry.expectedAfterHash === undefined ? {} : { expectedAfterHash: entry.expectedAfterHash }),
      createdAt: entry.createdAt,
      byteLength: 0,
    })
  }

  private deleteEntry(key: string): void {
    const existing = this.entries.get(key)
    if (existing === undefined) return
    this.totalBytes -= existing.byteLength
    this.entries.delete(key)
  }

  private trim(): void {
    while (this.entries.size > MAX_ENTRIES || this.totalBytes > MAX_TOTAL_BYTES) {
      const oldestKey = this.entries.keys().next().value
      if (oldestKey === undefined) break
      this.deleteEntry(oldestKey)
    }
  }
}

function entryKey(sessionId: string, workspaceFolderId: string, relativePath: string): string {
  return `${sessionId}\u0000${workspaceFolderId}\u0000${relativePath}`
}

function baselineKey(sessionId: string, workspaceFolderId: string): string {
  return `${sessionId}\u0000${workspaceFolderId}`
}

/**
 * Parse `git status --porcelain=v1 -z -uall` output into repo-relative paths.
 * For rename/copy records (`R`/`C`), both destination and source paths are emitted.
 */
export function parsePorcelainPaths(output: Buffer): readonly string[] {
  const tokens = output.toString('utf8').split('\0')
  const paths: string[] = []
  const seen = new Set<string>()
  const push = (value: string): void => {
    const normalized = value.split(path.sep).join('/')
    if (normalized === '' || seen.has(normalized)) return
    seen.add(normalized)
    paths.push(normalized)
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    if (token === undefined || token.length < 4) continue
    const x = token[0]
    const y = token[1]
    const target = token.slice(3)
    push(target)
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      const original = tokens[index + 1]
      if (original !== undefined && original !== '') push(original)
      index += 1
    }
  }
  return paths
}
