import {
  AppError,
  EDITOR_CONTEXT_LIMITS,
  parseEditorSelectionAttachment,
  type EditorContextItem,
  type EditorContextOwner,
  type EditorContextResolveInput,
} from '@dsh-vscode/domain'
import { describe, expect, it } from 'vitest'

import { EditorContextStore } from './editor-context-store.js'

const owner: EditorContextOwner = {
  ownerId: 'owner',
  ownerViewId: 'view',
  contextStoreGeneration: 1,
  workspaceFolderId: 'workspace-1',
}

const binding = (sessionId = 'session-1'): EditorContextResolveInput => ({
  ...owner,
  sessionId,
  backendInstanceId: 'backend-1',
  connectionGeneration: 3,
  contextRefs: [],
})

function capture(
  store: EditorContextStore,
  text: string,
  options: {
    readonly path?: string
    readonly version?: number
    readonly automaticSelection?: boolean
    readonly readCurrent?: () => Promise<{ readonly bytes: Uint8Array; readonly documentVersion?: number }>
  } = {},
): EditorContextItem {
  return store.capture({
    workspaceFolderId: owner.workspaceFolderId!,
    ownerId: owner.ownerId,
    ownerViewId: owner.ownerViewId,
    contextStoreGeneration: owner.contextStoreGeneration,
    kind: 'selection',
    relativePath: options.path ?? 'src/index.ts',
    range: {
      start: { line: 0, column: 0 },
      end: { line: 0, column: text.length },
    },
    label: 'selection: src/index.ts',
    bytes: Buffer.from(text),
    mimeType: 'text/typescript',
    ...(options.automaticSelection === undefined ? {} : { automaticSelection: options.automaticSelection }),
    ...(options.version === undefined ? {} : { documentVersion: options.version }),
    ...(options.readCurrent === undefined ? {} : { readCurrent: options.readCurrent }),
  })
}

function expectAppError(promise: Promise<unknown>, code: AppError['code']): Promise<void> {
  return expect(promise).rejects.toMatchObject({ code })
}

function deferred<T>(): { readonly promise: Promise<T>; readonly resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

describe('EditorContextStore', () => {
  it('sends a child folder selection with a session-relative path while retaining its original reference', async () => {
    const store = new EditorContextStore()
    const item = capture(store, 'const value = 1')
    const [resolved] = await store.resolveForPrompt({
      ...binding(),
      contextRefs: [item.ref.contextRef],
      promptPathPrefix: 'apps/frontend',
    })
    const data = resolved?.attachment.uri.split(',')[1] ?? ''
    const selection = parseEditorSelectionAttachment(Buffer.from(data, 'base64').toString('utf8'))
    expect(selection).toEqual({
      sourceLink: 'apps/frontend/src/index.ts#L1C1-L1C16',
      text: 'const value = 1',
    })
    expect(resolved?.attachment.name).toBe('apps/frontend/src/index.ts:1-1')
    expect((await store.list(owner))[0]?.ref.relativePath).toBe('src/index.ts')
  })
  it('sends an explicitly selected shared file from a child session using a session-relative link', async () => {
    const store = new EditorContextStore()
    const item = capture(store, 'shared', { path: 'src/shared.ts' })
    const [resolved] = await store.resolveForPrompt({
      ...binding(),
      contextRefs: [item.ref.contextRef],
      promptPathFor: (relativePath) => `../../${relativePath}`,
    })
    const data = resolved?.attachment.uri.split(',')[1] ?? ''
    expect(parseEditorSelectionAttachment(Buffer.from(data, 'base64').toString('utf8'))).toEqual({
      sourceLink: './../../src/shared.ts#L1C1-L1C7',
      text: 'shared',
    })
  })

  it('replaces only the automatic draft selection and preserves manually attached snippets', async () => {
    const store = new EditorContextStore()
    const manual = capture(store, 'manual')
    const first = capture(store, 'one', { automaticSelection: true })
    expect(capture(store, 'one', { automaticSelection: true }).ref.contextRef).toBe(first.ref.contextRef)
    const latest = capture(store, 'two', { path: 'src/other.ts', automaticSelection: true })
    expect((await store.list(owner)).map((item) => item.ref.contextRef)).toEqual([
      latest.ref.contextRef,
      manual.ref.contextRef,
    ])
    await expectAppError(store.preview(first.ref.contextRef, owner), 'CONTEXT_EXPIRED')
  })

  it('keeps several pinned selections while live drafts are replaced or cleared', async () => {
    const store = new EditorContextStore(
      () => 1_000,
      (() => {
        let next = 0
        return () => `context-${++next}`
      })(),
    )
    const first = capture(store, 'one', { automaticSelection: true })
    expect(first.pinned).toBe(false)
    expect(store.setPinned(first.ref.contextRef, owner, true)).toMatchObject({
      automaticSelection: true,
      pinned: true,
    })
    const second = capture(store, 'two', { path: 'src/other.ts', automaticSelection: true })
    expect(second.pinned).toBe(false)
    expect(store.setPinned(second.ref.contextRef, owner, true).pinned).toBe(true)
    const draft = capture(store, 'three', { path: 'src/third.ts', automaticSelection: true })
    expect(draft.pinned).toBe(false)
    // Pinned items keep capture order (oldest first); live drafts follow,
    // newest first.
    expect((await store.list(owner)).map((item) => [item.ref.contextRef, item.pinned])).toEqual([
      [first.ref.contextRef, true],
      [second.ref.contextRef, true],
      [draft.ref.contextRef, false],
    ])
    expect(store.clearAutomaticSelections(owner)).toEqual([draft.ref.contextRef])
    expect((await store.list(owner)).map((item) => item.ref.contextRef)).toEqual([
      first.ref.contextRef,
      second.ref.contextRef,
    ])
    const replacement = capture(store, 'four', { path: 'src/fourth.ts', automaticSelection: true })
    expect((await store.list(owner)).map((item) => [item.ref.contextRef, item.pinned])).toEqual([
      [first.ref.contextRef, true],
      [second.ref.contextRef, true],
      [replacement.ref.contextRef, false],
    ])
  })

  it('reuses a pinned selection instead of adding a second chip for the same text', async () => {
    const store = new EditorContextStore()
    const first = capture(store, 'one', { automaticSelection: true })
    store.setPinned(first.ref.contextRef, owner, true)
    const draft = capture(store, 'two', { path: 'src/other.ts', automaticSelection: true })
    const again = capture(store, 'one', { automaticSelection: true })
    expect(again.ref.contextRef).toBe(first.ref.contextRef)
    expect(again.pinned).toBe(true)
    expect((await store.list(owner)).map((item) => item.ref.contextRef)).toEqual([first.ref.contextRef])
    expect(() => store.setPinned(again.ref.contextRef, owner, false)).not.toThrow()
    expect(store.clearAutomaticSelections(owner)).toEqual([first.ref.contextRef])
    await expectAppError(store.preview(draft.ref.contextRef, owner), 'CONTEXT_EXPIRED')
  })

  it('refuses to pin manually attached snippets', async () => {
    const store = new EditorContextStore()
    const manual = capture(store, 'manual')
    expect(() => store.setPinned(manual.ref.contextRef, owner, true)).toThrowError(
      /automatically captured selection/,
    )
    expect((await store.list(owner))[0]?.pinned).toBe(false)
  })

  it('refuses to send an unpinned automatic draft until it is pinned', async () => {
    const store = new EditorContextStore()
    const draft = capture(store, 'draft only', { automaticSelection: true })
    expect(draft.pinned).toBe(false)
    await expectAppError(
      store.resolveForPrompt({ ...binding(), contextRefs: [draft.ref.contextRef] }),
      'INVALID_CONFIGURATION',
    )
    expect(await store.list(owner)).toMatchObject([
      { ref: { contextRef: draft.ref.contextRef }, pinned: false },
    ])

    store.setPinned(draft.ref.contextRef, owner, true)
    const resolved = await store.resolveForPrompt({ ...binding(), contextRefs: [draft.ref.contextRef] })
    expect(resolved).toHaveLength(1)
    expect(resolved[0]?.attachment.name).toBe('src/index.ts:1-1')
  })

  it('preserves a pinned automatic selection while a prompt is resolving it and keeps its replacement draft', async () => {
    const store = new EditorContextStore()
    const reading = deferred<{ bytes: Uint8Array }>()
    const first = capture(store, 'one', {
      automaticSelection: true,
      readCurrent: () => reading.promise,
    })
    store.setPinned(first.ref.contextRef, owner, true)
    const resolution = store.resolveForPrompt({ ...binding(), contextRefs: [first.ref.contextRef] })
    const latest = capture(store, 'two', { automaticSelection: true })
    reading.resolve({ bytes: Buffer.from('one') })
    await expect(resolution).resolves.toHaveLength(1)
    expect((await store.list(owner)).map((item) => [item.ref.contextRef, item.pinned])).toEqual([
      [first.ref.contextRef, true],
      [latest.ref.contextRef, false],
    ])
  })

  it('reuses an unchanged file and replaces its stale capture without accumulating handles', async () => {
    let nextId = 0
    const store = new EditorContextStore(
      () => 1_000,
      () => `context-${++nextId}`,
    )
    const file = (text: string, version: number): EditorContextItem =>
      store.capture({
        ...owner,
        workspaceFolderId: owner.workspaceFolderId!,
        kind: 'file' as const,
        relativePath: 'src/index.ts',
        label: 'file: src/index.ts',
        bytes: Buffer.from(text),
        mimeType: 'text/typescript',
        documentVersion: version,
      })

    const first = file('one', 1)
    expect(file('one', 1).ref.contextRef).toBe(first.ref.contextRef)
    expect(store.size).toBe(1)

    const refreshed = file('two', 2)
    expect(refreshed.ref.contextRef).not.toBe(first.ref.contextRef)
    expect((await store.list(owner)).map((item) => item.ref.contextRef)).toEqual([refreshed.ref.contextRef])
    await expectAppError(store.preview(first.ref.contextRef, owner), 'CONTEXT_EXPIRED')
  })

  it('keeps bytes host-side and resolves a fresh context exactly once for a session', async () => {
    let current = Buffer.from('const value = 1')
    let version = 7
    const store = new EditorContextStore(
      () => 1_000,
      () => 'context-1',
    )
    const item = capture(store, current.toString(), {
      version,
      readCurrent: () => Promise.resolve({ bytes: current, documentVersion: version }),
    })

    expect(item.ref.contextRef).toBe('dsh-context:context-1')
    expect(item.ref.contentHash).toHaveLength(64)
    expect(Object.keys(item)).toEqual([
      'ref',
      'label',
      'stale',
      'previewAvailable',
      'automaticSelection',
      'pinned',
    ])
    expect(item).toMatchObject({ automaticSelection: false, pinned: false })
    expect(await store.preview(item.ref.contextRef, owner)).toMatchObject({
      contextRef: item.ref.contextRef,
      text: 'const value = 1',
      truncated: false,
    })

    const input = { ...binding(), contextRefs: [item.ref.contextRef] }
    const resolved = await store.resolveForPrompt(input)
    expect(resolved).toHaveLength(1)
    expect(resolved[0]?.attachment.uri).toContain('data:text/typescript;base64,')
    expect(resolved[0]?.attachment.name).toBe('src/index.ts:1-1')
    expect((await store.list(owner))[0]?.ref.sessionId).toBe('session-1')

    current = Buffer.from('const value = 2')
    version += 1
    await expectAppError(store.preview(item.ref.contextRef, owner), 'CONTEXT_STALE')
    const next = { ...binding('session-2'), contextRefs: [item.ref.contextRef] }
    await expectAppError(store.resolveForPrompt(next), 'GENERATION_MISMATCH')
  })

  it('rejects a batch atomically when one item is stale', async () => {
    let second = Buffer.from('second')
    let nextId = 0
    const store = new EditorContextStore(
      () => 1_000,
      () => `context-${++nextId}`,
    )
    const first = capture(store, 'first')
    const secondItem = capture(store, 'second', { readCurrent: () => Promise.resolve({ bytes: second }) })
    second = Buffer.from('changed')

    const input = { ...binding(), contextRefs: [first.ref.contextRef, secondItem.ref.contextRef] }
    await expectAppError(store.resolveForPrompt(input), 'CONTEXT_STALE')
    expect((await store.list(owner)).map((item) => item.ref.sessionId)).toEqual([undefined, undefined])
  })

  it('reserves an unbound context before an async read so another session cannot claim it', async () => {
    const current = deferred<{ readonly bytes: Uint8Array }>()
    const store = new EditorContextStore(
      () => 1_000,
      () => 'context-1',
    )
    const item = capture(store, 'stable', { readCurrent: () => current.promise })
    const first = store.resolveForPrompt({ ...binding('session-1'), contextRefs: [item.ref.contextRef] })

    await expectAppError(
      store.resolveForPrompt({ ...binding('session-2'), contextRefs: [item.ref.contextRef] }),
      'GENERATION_MISMATCH',
    )
    current.resolve({ bytes: Buffer.from('stable') })
    await expect(first).resolves.toHaveLength(1)
  })

  it('does not finish a pending resolution after the view clears its handles', async () => {
    const current = deferred<{ readonly bytes: Uint8Array }>()
    const store = new EditorContextStore(
      () => 1_000,
      () => 'context-1',
    )
    const item = capture(store, 'stable', { readCurrent: () => current.promise })
    const resolving = store.resolveForPrompt({ ...binding(), contextRefs: [item.ref.contextRef] })
    store.clear()
    current.resolve({ bytes: Buffer.from('stable') })

    await expectAppError(resolving, 'CONTEXT_EXPIRED')
  })

  it('marks stale items, enforces ownership and releases the exact view', async () => {
    let current = Buffer.from('stable')
    const store = new EditorContextStore(
      () => 1_000,
      () => 'context-1',
    )
    const item = capture(store, current.toString(), {
      readCurrent: () => Promise.resolve({ bytes: current }),
    })
    current = Buffer.from('different')
    expect((await store.list(owner))[0]).toMatchObject({ stale: true, previewAvailable: false })

    expect(await store.list({ ...owner, ownerId: 'other' })).toEqual([])
    await expectAppError(
      store.preview(item.ref.contextRef, { ...owner, contextStoreGeneration: 2 }),
      'GENERATION_MISMATCH',
    )
    store.release([item.ref.contextRef], owner)
    expect(store.size).toBe(0)
  })

  it('expires entries and enforces item, total and reference-count limits', async () => {
    let now = 10_000
    let nextId = 0
    const store = new EditorContextStore(
      () => now,
      () => `context-${++nextId}`,
    )
    const item = capture(store, 'short')
    now += EDITOR_CONTEXT_LIMITS.ttlMs
    expect(store.size).toBe(0)
    await expectAppError(store.preview(item.ref.contextRef, owner), 'CONTEXT_EXPIRED')

    const oversized = new EditorContextStore(
      () => 1_000,
      () => 'large',
    )
    expect(() =>
      oversized.capture({
        workspaceFolderId: owner.workspaceFolderId!,
        ownerId: owner.ownerId,
        ownerViewId: owner.ownerViewId,
        contextStoreGeneration: 1,
        kind: 'file',
        relativePath: 'large.txt',
        label: 'large',
        bytes: new Uint8Array(EDITOR_CONTEXT_LIMITS.maxItemBytes + 1),
        mimeType: 'text/plain',
      }),
    ).toThrowError(AppError)

    let limitedNextId = 0
    const limited = new EditorContextStore(
      () => 1_000,
      () => `context-${++limitedNextId}`,
      {
        ...EDITOR_CONTEXT_LIMITS,
        maxItems: 1,
      },
    )
    capture(limited, 'one')
    expect(() => capture(limited, 'two')).toThrowError(AppError)
    const input = { ...binding(), contextRefs: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'] }
    await expectAppError(limited.resolveForPrompt(input), 'CONTEXT_LIMIT')
  })

  it('clears all handles on view disposal', () => {
    const store = new EditorContextStore(
      () => 1_000,
      () => 'context-1',
    )
    capture(store, 'content')
    store.clear()
    expect(store.size).toBe(0)
  })
})
