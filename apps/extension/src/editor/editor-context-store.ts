import { createHash, randomUUID } from 'node:crypto'

import {
  AppError,
  EDITOR_CONTEXT_LIMITS,
  encodeEditorSelectionAttachment,
  isCanonicalWorkspaceRelativePath,
  isSessionRelativeEditorPath,
  isValidEditorContextRange,
  type EditorContextItem,
  type EditorContextOwner,
  type EditorContextPreview,
  type EditorContextRef,
  type EditorContextResolveInput,
  type EditorContextRange,
  type ResolvedEditorContext,
} from '@dsh-vscode/domain'

export interface CurrentEditorContextContent {
  readonly bytes: Uint8Array
  readonly documentVersion?: number
}

export interface StoredEditorContextInput {
  readonly automaticSelection?: boolean
  readonly workspaceFolderId: string
  readonly ownerId: string
  readonly ownerViewId: string
  readonly contextStoreGeneration: number
  readonly kind: EditorContextRef['kind']
  readonly relativePath: string
  readonly sourceCandidateId?: string
  readonly range?: EditorContextRange
  readonly label: string
  readonly bytes: Uint8Array
  readonly mimeType: string
  readonly documentVersion?: number
  readonly readCurrent?: () => Promise<CurrentEditorContextContent>
}

interface StoredEditorContext {
  readonly automaticSelection: boolean
  pinned: boolean
  ref: EditorContextRef
  readonly label: string
  readonly mimeType: string
  readonly capturedBytes: Uint8Array
  readonly readCurrent?: () => Promise<CurrentEditorContextContent>
}

interface PendingContextBinding {
  readonly sessionId: string
  readonly backendInstanceId: string
  readonly connectionGeneration: number
}

/**
 * Host-only editor context storage. The Webview receives only the ref and
 * metadata; captured bytes remain in this short-lived in-memory store until a
 * successful prompt admission or explicit release.
 */
export class EditorContextStore {
  private readonly entries = new Map<string, StoredEditorContext>()
  private readonly pendingBindings = new Map<string, PendingContextBinding>()
  private lastCapturedAt = 0

  public constructor(
    private readonly now: () => number = () => Date.now(),
    private readonly makeId: () => string = () => randomUUID(),
    private readonly limits = EDITOR_CONTEXT_LIMITS,
  ) {}

  public capture(input: StoredEditorContextInput): EditorContextItem {
    const now = this.now()
    this.prune(now)
    if (!Number.isSafeInteger(input.contextStoreGeneration) || input.contextStoreGeneration < 0)
      throw invalidContext('The editor context store generation is invalid.')
    if (!isCanonicalWorkspaceRelativePath(input.relativePath))
      throw new AppError({
        code: 'PATH_NOT_ALLOWED',
        message: 'Only a canonical workspace-relative path can be stored.',
        retryable: false,
      })
    if (input.range !== undefined && !isValidEditorContextRange(input.range))
      throw invalidContext('The editor context range is invalid.')
    if (input.bytes.byteLength > this.limits.maxItemBytes)
      throw contextLimit('The selected editor context is too large.')
    const contentHash = hashBytes(input.bytes)
    // Whole-file captures and the live automatic selection replace their own
    // unsent draft. Explicit snippets and pinned selections remain separate.
    // Bound or resolving refs may belong to an in-flight prompt, so later
    // captures get their own handle.
    const replaceable =
      input.kind === 'file' || (input.kind === 'selection' && input.automaticSelection === true)
        ? [...this.entries.values()]
            .reverse()
            .find(
              (entry) =>
                entry.ref.kind === input.kind &&
                (input.kind === 'file' || (entry.automaticSelection && !entry.pinned)) &&
                entry.ref.workspaceFolderId === input.workspaceFolderId &&
                entry.ref.ownerId === input.ownerId &&
                entry.ref.ownerViewId === input.ownerViewId &&
                entry.ref.contextStoreGeneration === input.contextStoreGeneration &&
                (input.kind === 'selection' || entry.ref.relativePath === input.relativePath) &&
                entry.ref.sessionId === undefined &&
                !this.pendingBindings.has(entry.ref.contextRef),
            )
        : undefined
    // Re-selecting text that is already pinned is still the same attached
    // context. Retire any other live draft instead of showing a second chip
    // for the same lines.
    if (input.kind === 'selection' && input.automaticSelection === true) {
      const pinned = [...this.entries.values()].find(
        (entry) =>
          entry.pinned &&
          entry.ref.kind === 'selection' &&
          entry.ref.workspaceFolderId === input.workspaceFolderId &&
          entry.ref.ownerId === input.ownerId &&
          entry.ref.ownerViewId === input.ownerViewId &&
          entry.ref.contextStoreGeneration === input.contextStoreGeneration &&
          entry.ref.relativePath === input.relativePath &&
          JSON.stringify(entry.ref.range) === JSON.stringify(input.range) &&
          entry.ref.contentHash === contentHash &&
          entry.ref.documentVersion === input.documentVersion &&
          entry.ref.sessionId === undefined &&
          !this.pendingBindings.has(entry.ref.contextRef),
      )
      if (pinned !== undefined) {
        if (replaceable !== undefined) this.entries.delete(replaceable.ref.contextRef)
        return this.toItem(pinned, false)
      }
    }
    if (
      replaceable !== undefined &&
      replaceable.ref.relativePath === input.relativePath &&
      JSON.stringify(replaceable.ref.range) === JSON.stringify(input.range) &&
      replaceable.ref.contentHash === contentHash &&
      replaceable.ref.documentVersion === input.documentVersion
    )
      return this.toItem(replaceable, false)
    if (this.entries.size - (replaceable === undefined ? 0 : 1) >= this.limits.maxItems)
      throw contextLimit('Too many editor context items are already attached.')
    const existing = [...this.entries.values()].map((entry) => entry.ref)
    const nextSize =
      existing.reduce((total, entry) => total + entry.sizeBytes, 0) -
      (replaceable?.ref.sizeBytes ?? 0) +
      input.bytes.byteLength
    if (nextSize > this.limits.maxTotalBytes) throw contextLimit('The combined editor context is too large.')

    const capturedAt = Math.max(now, this.lastCapturedAt + 1)
    const contextRef = `dsh-context:${this.makeId()}`
    const ref: EditorContextRef = {
      contextRef,
      workspaceFolderId: input.workspaceFolderId,
      ownerId: input.ownerId,
      ownerViewId: input.ownerViewId,
      contextStoreGeneration: input.contextStoreGeneration,
      kind: input.kind,
      relativePath: input.relativePath,
      ...(input.sourceCandidateId === undefined ? {} : { sourceCandidateId: input.sourceCandidateId }),
      ...(input.range === undefined ? {} : { range: input.range }),
      sizeBytes: input.bytes.byteLength,
      capturedAt,
      ...(input.documentVersion === undefined ? {} : { documentVersion: input.documentVersion }),
      contentHash,
      expiresAt: capturedAt + this.limits.ttlMs,
    }
    const entry: StoredEditorContext = {
      automaticSelection: input.kind === 'selection' && input.automaticSelection === true,
      pinned: false,
      ref,
      label: input.label,
      mimeType: input.mimeType,
      capturedBytes: new Uint8Array(input.bytes),
      ...(input.readCurrent === undefined ? {} : { readCurrent: input.readCurrent }),
    }
    if (replaceable !== undefined) this.entries.delete(replaceable.ref.contextRef)
    this.entries.set(contextRef, entry)
    this.lastCapturedAt = capturedAt
    return this.toItem(entry, false)
  }

  public async list(owner: EditorContextOwner): Promise<readonly EditorContextItem[]> {
    this.assertOwner(owner)
    this.prune(this.now())
    const items: EditorContextItem[] = []
    for (const entry of this.entries.values()) {
      if (!this.matchesOwner(entry.ref, owner)) continue
      if (!this.matchesWorkspace(entry.ref, owner.workspaceFolderId)) continue
      items.push(this.toItem(entry, await this.isStale(entry)))
    }
    // Pinned contexts stay in front of live drafts in capture order, so the
    // newest pinned context sits closest to the live drafts. Drafts keep the
    // newest capture first.
    return items.sort((left, right) => {
      const pinnedOrder = Number(right.pinned === true) - Number(left.pinned === true)
      if (pinnedOrder !== 0) return pinnedOrder
      return left.pinned === true
        ? left.ref.capturedAt - right.ref.capturedAt
        : right.ref.capturedAt - left.ref.capturedAt
    })
  }

  public async preview(contextRef: string, owner: EditorContextOwner): Promise<EditorContextPreview> {
    const entry = this.requireEntry(contextRef, owner)
    const current = await this.readFresh(entry)
    const previewBytes =
      current.bytes.byteLength > this.limits.maxPreviewBytes
        ? current.bytes.slice(0, this.limits.maxPreviewBytes)
        : current.bytes
    return {
      contextRef,
      text: Buffer.from(previewBytes).toString('utf8'),
      truncated: current.bytes.byteLength > this.limits.maxPreviewBytes,
      expiresAt: entry.ref.expiresAt,
    }
  }

  public clearAutomaticSelections(owner: EditorContextOwner): readonly string[] {
    this.assertOwner(owner)
    const removed: string[] = []
    for (const [contextRef, entry] of this.entries) {
      if (
        !entry.automaticSelection ||
        entry.pinned ||
        entry.ref.kind !== 'selection' ||
        !this.matchesOwner(entry.ref, owner) ||
        !this.matchesWorkspace(entry.ref, owner.workspaceFolderId) ||
        entry.ref.sessionId !== undefined ||
        this.pendingBindings.has(contextRef)
      )
        continue
      this.entries.delete(contextRef)
      removed.push(contextRef)
    }
    return removed
  }

  /** The stored reference for a handle this owner still holds. */
  public getRef(contextRef: string, owner: EditorContextOwner): EditorContextRef {
    return this.requireEntry(contextRef, owner).ref
  }

  /**
   * Pin keeps a live automatic selection attached across selection changes.
   * Unpinning only flips the flag; the Provider releases the handle when the
   * editor no longer holds that selection, so it can return to its live draft.
   */
  public setPinned(contextRef: string, owner: EditorContextOwner, pinned: boolean): EditorContextItem {
    const entry = this.requireEntry(contextRef, owner)
    if (entry.ref.kind !== 'selection' || !entry.automaticSelection)
      throw invalidContext('Only an automatically captured selection can be pinned.')
    entry.pinned = pinned
    return this.toItem(entry, false)
  }

  public release(contextRefs: readonly string[], owner: EditorContextOwner): void {
    this.assertOwner(owner)
    for (const contextRef of new Set(contextRefs)) {
      const entry = this.entries.get(contextRef)
      if (entry === undefined) continue
      this.assertEntryOwner(entry.ref, owner)
      this.entries.delete(contextRef)
    }
  }

  /**
   * Resolve all refs before the caller invokes DSH. No partial result is
   * returned: one expired, stale, or mismatched ref rejects the whole batch.
   * The first successful resolution binds a ref to the exact session and
   * connection generation, preventing cross-session replay.
   */
  public async resolveForPrompt(input: EditorContextResolveInput): Promise<readonly ResolvedEditorContext[]> {
    this.assertOwner(input)
    if (input.contextRefs.length === 0) return []
    const prefix = input.promptPathPrefix
    const sessionRelative = input.promptPathFor !== undefined
    const validatePromptPath = sessionRelative
      ? isSessionRelativeEditorPath
      : isCanonicalWorkspaceRelativePath
    if (prefix !== undefined && !isCanonicalWorkspaceRelativePath(prefix))
      throw invalidContext('The editor context path is invalid.')
    if (input.contextRefs.length > this.limits.maxItems)
      throw contextLimit('The editor context reference count is too large.')

    const uniqueRefs = [...new Set(input.contextRefs)]
    if (uniqueRefs.length !== input.contextRefs.length)
      throw invalidContext('The editor context contains duplicate references.')
    const resolved: Array<{
      readonly entry: StoredEditorContext
      readonly content: CurrentEditorContextContent
      readonly promptPath: string
    }> = []
    const reservations: string[] = []
    let totalBytes = 0
    try {
      for (const contextRef of input.contextRefs) {
        const entry = this.requireEntry(contextRef, input)
        if (entry.automaticSelection && !entry.pinned)
          throw invalidContext('An unpinned selection draft cannot be sent as editor context.')
        this.assertSessionBinding(entry.ref, input)
        this.reserveBinding(entry.ref.contextRef, input, reservations)
        const content = await this.readFresh(entry)
        totalBytes += content.bytes.byteLength
        if (content.bytes.byteLength > this.limits.maxItemBytes || totalBytes > this.limits.maxTotalBytes)
          throw contextLimit('The resolved editor context is too large.')
        const relative = entry.ref.relativePath
        const promptPath =
          input.promptPathFor?.(relative) ?? (prefix === undefined ? relative : `${prefix}/${relative}`)
        if (!validatePromptPath(promptPath)) throw invalidContext('The editor context path is invalid.')
        resolved.push({ entry, content, promptPath })
      }

      const result: ResolvedEditorContext[] = []
      for (const { entry, content, promptPath } of resolved) {
        if (this.entries.get(entry.ref.contextRef) !== entry)
          throw contextExpired('The editor context is no longer available.')
        entry.ref = {
          ...entry.ref,
          sessionId: input.sessionId,
          backendInstanceId: input.backendInstanceId,
          connectionGeneration: input.connectionGeneration,
        }
        result.push({
          contextRef: entry.ref.contextRef,
          contentHash: hashBytes(content.bytes),
          sizeBytes: content.bytes.byteLength,
          attachment: {
            uri: `data:${entry.mimeType};base64,${Buffer.from(
              entry.ref.kind === 'selection' && entry.ref.range !== undefined
                ? encodeEditorSelectionAttachment(
                    promptPath,
                    entry.ref.range,
                    Buffer.from(content.bytes).toString('utf8'),
                    sessionRelative,
                  )
                : content.bytes,
            ).toString('base64')}`,
            name:
              entry.ref.kind === 'selection' && entry.ref.range !== undefined
                ? `${promptPath}:${entry.ref.range.start.line + 1}-${
                    entry.ref.range.end.line +
                    (entry.ref.range.end.column === 0 && entry.ref.range.end.line > entry.ref.range.start.line
                      ? 0
                      : 1)
                  }`
                : promptPath,
            mimeType: entry.mimeType,
          },
        })
      }
      return result
    } finally {
      for (const contextRef of reservations) this.pendingBindings.delete(contextRef)
    }
  }

  public clear(): void {
    this.entries.clear()
    this.pendingBindings.clear()
  }

  public get size(): number {
    this.prune(this.now())
    return this.entries.size
  }

  private requireEntry(contextRef: string, owner: EditorContextOwner): StoredEditorContext {
    this.prune(this.now())
    const entry = this.entries.get(contextRef)
    if (entry === undefined) throw contextExpired('The editor context is no longer available.')
    this.assertEntryOwner(entry.ref, owner)
    return entry
  }

  private assertOwner(owner: EditorContextOwner): void {
    if (owner.ownerId === '' || owner.ownerViewId === '') throw resourceNotOwned()
    if (!Number.isSafeInteger(owner.contextStoreGeneration) || owner.contextStoreGeneration < 0)
      throw generationMismatch()
  }

  private assertEntryOwner(ref: EditorContextRef, owner: EditorContextOwner): void {
    if (ref.ownerId !== owner.ownerId || ref.ownerViewId !== owner.ownerViewId) throw resourceNotOwned()
    if (ref.contextStoreGeneration !== owner.contextStoreGeneration) throw generationMismatch()
    if (!this.matchesWorkspace(ref, owner.workspaceFolderId)) throw resourceNotOwned()
  }

  private assertSessionBinding(ref: EditorContextRef, input: EditorContextResolveInput): void {
    if (
      (ref.sessionId !== undefined && ref.sessionId !== input.sessionId) ||
      (ref.backendInstanceId !== undefined && ref.backendInstanceId !== input.backendInstanceId) ||
      (ref.connectionGeneration !== undefined && ref.connectionGeneration !== input.connectionGeneration)
    )
      throw generationMismatch()
  }

  private reserveBinding(contextRef: string, input: EditorContextResolveInput, reservations: string[]): void {
    const current = this.pendingBindings.get(contextRef)
    if (
      current !== undefined &&
      (current.sessionId !== input.sessionId ||
        current.backendInstanceId !== input.backendInstanceId ||
        current.connectionGeneration !== input.connectionGeneration)
    )
      throw generationMismatch()
    if (current === undefined) {
      this.pendingBindings.set(contextRef, {
        sessionId: input.sessionId,
        backendInstanceId: input.backendInstanceId,
        connectionGeneration: input.connectionGeneration,
      })
      reservations.push(contextRef)
    }
  }

  private matchesWorkspace(ref: EditorContextRef, workspaceFolderId: string | undefined): boolean {
    return workspaceFolderId === undefined || ref.workspaceFolderId === workspaceFolderId
  }

  private matchesOwner(ref: EditorContextRef, owner: EditorContextOwner): boolean {
    return (
      ref.ownerId === owner.ownerId &&
      ref.ownerViewId === owner.ownerViewId &&
      ref.contextStoreGeneration === owner.contextStoreGeneration
    )
  }

  private async isStale(entry: StoredEditorContext): Promise<boolean> {
    try {
      await this.readFresh(entry)
      return false
    } catch (error) {
      return error instanceof AppError && (error.code === 'CONTEXT_STALE' || error.code === 'CONTEXT_LIMIT')
    }
  }

  private async readFresh(entry: StoredEditorContext): Promise<CurrentEditorContextContent> {
    const now = this.now()
    if (entry.ref.expiresAt <= now) {
      this.entries.delete(entry.ref.contextRef)
      throw contextExpired('The editor context has expired.')
    }
    let current: CurrentEditorContextContent
    try {
      current =
        entry.readCurrent === undefined
          ? {
              bytes: entry.capturedBytes,
              ...(entry.ref.documentVersion === undefined
                ? {}
                : { documentVersion: entry.ref.documentVersion }),
            }
          : await entry.readCurrent()
    } catch {
      throw contextStale()
    }
    if (
      entry.ref.documentVersion !== undefined &&
      (current.documentVersion === undefined || current.documentVersion !== entry.ref.documentVersion)
    )
      throw contextStale()
    if (current.bytes.byteLength > this.limits.maxItemBytes)
      throw contextLimit('The editor context is too large.')
    if (hashBytes(current.bytes) !== entry.ref.contentHash) throw contextStale()
    return current
  }

  private toItem(entry: StoredEditorContext, stale: boolean): EditorContextItem {
    return {
      ref: entry.ref,
      label: entry.label,
      stale,
      previewAvailable: !stale,
      automaticSelection: entry.automaticSelection,
      pinned: entry.pinned,
    }
  }

  private prune(now: number): void {
    for (const [contextRef, entry] of this.entries)
      if (entry.ref.expiresAt <= now) {
        this.entries.delete(contextRef)
        this.pendingBindings.delete(contextRef)
      }
  }
}

function hashBytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function contextLimit(message: string): AppError {
  return new AppError({ code: 'CONTEXT_LIMIT', message, retryable: false })
}

function contextExpired(message: string): AppError {
  return new AppError({ code: 'CONTEXT_EXPIRED', message, retryable: false })
}

function contextStale(): AppError {
  return new AppError({
    code: 'CONTEXT_STALE',
    message: 'The editor document changed after this context was captured.',
    retryable: false,
  })
}

function invalidContext(message: string): AppError {
  return new AppError({ code: 'INVALID_CONFIGURATION', message, retryable: false })
}

function resourceNotOwned(): AppError {
  return new AppError({
    code: 'RESOURCE_NOT_OWNED',
    message: 'The editor context is not owned by this view.',
    retryable: false,
  })
}

function generationMismatch(): AppError {
  return new AppError({
    code: 'GENERATION_MISMATCH',
    message: 'The editor context belongs to an older view or connection generation.',
    retryable: false,
  })
}
