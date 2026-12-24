import { describe, expect, it, vi, type Mock } from 'vitest'

vi.mock('vscode', () => ({
  env: {},
  UIKind: { Desktop: 1, Web: 2 },
  Uri: { parse: (url: string) => url, file: (path: string) => path },
  window: { tabGroups: { all: [] }, visibleTextEditors: [] },
  workspace: { textDocuments: [], workspaceFolders: [] },
  TabInputText: class extends Object {},
  TabInputTextDiff: class extends Object {},
  TabInputCustom: class extends Object {},
  TabInputNotebook: class extends Object {},
  TabInputNotebookDiff: class extends Object {},
}))
import type { EditorContextItem, EditorContextOwner } from '@dsh-vscode/domain'
import {
  createFeatureRequestHandler,
  type FeatureRequestHandlerDependencies,
} from './feature-request-handler.js'

const folderOwner: EditorContextOwner = {
  ownerId: 'owner-1',
  ownerViewId: 'view-1',
  workspaceFolderId: 'folder-1',
  contextStoreGeneration: 1,
}

function contextItem(
  contextRef: string,
  options: { readonly pinned: boolean; readonly automaticSelection?: boolean },
): EditorContextItem {
  return {
    ref: {
      contextRef,
      workspaceFolderId: 'folder-1',
      ownerId: folderOwner.ownerId,
      ownerViewId: folderOwner.ownerViewId,
      contextStoreGeneration: folderOwner.contextStoreGeneration,
      kind: 'selection',
      relativePath: 'src/index.ts',
      range: { start: { line: 0, column: 0 }, end: { line: 0, column: 16 } },
      sizeBytes: 16,
      capturedAt: 1_000,
      contentHash: 'sha256-content',
      expiresAt: 601_000,
    },
    label: 'selection: src/index.ts',
    stale: false,
    previewAvailable: true,
    ...options,
  }
}

interface PinFixture {
  readonly capture: Mock
  readonly setPinned: Mock
  readonly list: Mock
  readonly availability: Mock
  readonly postFeatureEvent: Mock
  readonly postEditorContextAvailabilityEvent: Mock
  readonly handle: (payload: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>
}

function setup(options: { readonly kept?: boolean; readonly captureError?: Error } = {}): PinFixture {
  const draft = contextItem('context-draft', { pinned: false, automaticSelection: true })
  const pinned = contextItem(draft.ref.contextRef, { pinned: true, automaticSelection: true })
  const laterDraft = contextItem('context-draft-2', { pinned: false, automaticSelection: true })
  const owner = vi.fn((workspaceFolderId?: string) =>
    workspaceFolderId === undefined ? folderOwner : { ...folderOwner, workspaceFolderId },
  )
  const capture = options.captureError
    ? vi.fn().mockRejectedValue(options.captureError)
    : vi.fn().mockResolvedValue(draft)
  const setPinned = vi.fn().mockResolvedValue(options.kept ?? true)
  const list = vi.fn().mockResolvedValue([pinned, laterDraft])
  const availability = vi.fn().mockResolvedValue({ availableKinds: ['selection', 'file'] })
  const postFeatureEvent = vi.fn()
  const postEditorContextAvailabilityEvent = vi.fn().mockResolvedValue(undefined)
  const handler = createFeatureRequestHandler({
    featureContextOwner: owner,
    editorContextUseCases: { capture, setPinned, list, availability },
    postFeatureEvent,
    postEditorContextAvailabilityEvent,
  } as unknown as FeatureRequestHandlerDependencies)
  return {
    capture,
    setPinned,
    list,
    availability,
    postFeatureEvent,
    postEditorContextAvailabilityEvent,
    handle: (payload: Record<string, unknown>, signal: AbortSignal) =>
      handler.handleFeatureRequest(
        { type: 'editor.context.pinSelection', requestId: 'pin-selection-1', payload },
        signal,
      ),
  }
}

describe('Host pinSelection editor context action', () => {
  it('captures the live automatic selection and pins that same reference in one request', async () => {
    const fixture = setup()
    const signal = new AbortController().signal
    const result = await fixture.handle({ workspaceFolderId: 'folder-1' }, signal)
    const owner = { ...folderOwner }
    const draft = contextItem('context-draft', { pinned: false, automaticSelection: true })
    expect(fixture.capture).toHaveBeenCalledExactlyOnceWith(
      { kind: 'selection', automaticSelection: true, workspaceFolderId: 'folder-1' },
      owner,
      signal,
    )
    expect(fixture.setPinned).toHaveBeenCalledExactlyOnceWith('context-draft', true, owner, signal)
    expect(fixture.postFeatureEvent).toHaveBeenCalledWith('editor.context.changed', {
      contextRef: draft.ref.contextRef,
      action: 'updated',
    })
    expect(fixture.postEditorContextAvailabilityEvent).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ kind: 'editor.context', availableKinds: ['selection', 'open-document'] })
    const { items } = result as { readonly items: readonly Record<string, unknown>[] }
    expect(items).toEqual([
      expect.objectContaining({
        contextRef: 'context-draft',
        kind: 'selection',
        pinned: true,
        automaticSelection: true,
      }),
      expect.objectContaining({ contextRef: 'context-draft-2', pinned: false }),
    ])
  })

  it('reports a released pin when the capture can no longer be kept and omits a missing workspace folder', async () => {
    const fixture = setup({ kept: false })
    await fixture.handle({}, new AbortController().signal)
    expect(fixture.capture).toHaveBeenCalledWith(
      { kind: 'selection', automaticSelection: true },
      folderOwner,
      expect.any(AbortSignal),
    )
    expect(fixture.postFeatureEvent).toHaveBeenCalledWith('editor.context.changed', {
      contextRef: 'context-draft',
      action: 'released',
    })
  })

  it('does not pin or publish events when there is no capturable selection', async () => {
    const fixture = setup({ captureError: new Error('No active selection') })
    await expect(fixture.handle({}, new AbortController().signal)).rejects.toThrow('No active selection')
    expect(fixture.setPinned).not.toHaveBeenCalled()
    expect(fixture.postFeatureEvent).not.toHaveBeenCalled()
    expect(fixture.postEditorContextAvailabilityEvent).not.toHaveBeenCalled()
    expect(fixture.list).not.toHaveBeenCalled()
  })
})
