// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { EditorContextItem, EditorContextPreview } from '@dsh-vscode/domain'

import { EditorContextChips } from './EditorContextChips.js'

const item: EditorContextItem = {
  ref: {
    contextRef: 'dsh-context:context-1',
    workspaceFolderId: 'workspace-1',
    ownerId: 'owner',
    ownerViewId: 'view',
    contextStoreGeneration: 1,
    kind: 'file',
    relativePath: 'src/main.ts',
    sizeBytes: 12,
    capturedAt: 1_000,
    contentHash: 'a'.repeat(64),
    expiresAt: 2_000,
  },
  label: 'file: src/main.ts',
  stale: false,
  previewAvailable: true,
}

const secondItem: EditorContextItem = {
  ...item,
  ref: { ...item.ref, contextRef: 'dsh-context:context-2', relativePath: 'src/other.ts' },
  label: 'file: src/other.ts',
}

const selectionItem: EditorContextItem = {
  ...item,
  ref: {
    ...item.ref,
    contextRef: 'dsh-context:selection-1',
    kind: 'selection',
    range: { start: { line: 62, column: 0 }, end: { line: 62, column: 12 } },
  },
  label: 'selection: src/main.ts:63–63',
  automaticSelection: true,
  pinned: false,
}

const multiLineSelectionItem: EditorContextItem = {
  ...selectionItem,
  ref: {
    ...selectionItem.ref,
    contextRef: 'dsh-context:selection-2',
    range: { start: { line: 62, column: 4 }, end: { line: 64, column: 11 } },
  },
  label: 'selection: src/main.ts:63–65',
}

const preview: EditorContextPreview = {
  contextRef: item.ref.contextRef,
  text: 'export const a = 1',
  truncated: false,
  expiresAt: 4_000,
}

function renderChips(
  overrides: Partial<Parameters<typeof EditorContextChips>[0]> = {},
): ReturnType<typeof render> {
  const props = {
    items: [item] as readonly EditorContextItem[],
    disabled: false,
    onRemove: vi.fn(),
    onPreview: vi.fn().mockResolvedValue(preview),
    ...overrides,
  }
  return render(<EditorContextChips {...props} />)
}

/** Settle the effects a dialog opened from an awaited Host call still owes. */
async function flushPendingEffects(): Promise<void> {
  await act(() => Promise.resolve())
}

/** The preview is fetched on click; every probe starts from an open dialog. */
async function openPreview(target: EditorContextItem = item): Promise<void> {
  fireEvent.click(
    screen.getByRole('button', {
      name: `Preview file: ${target.ref.relativePath}`,
    }),
  )
  await screen.findByRole('dialog', { name: 'Editor context preview' })
  // The preview text arrives from a Host round trip, so the layer's document
  // listener is armed one task after the dialog becomes visible.
  await flushPendingEffects()
}

describe('EditorContextChips', () => {
  afterEach(() => cleanup())

  it('handles an expired preview without an unhandled rejection', async () => {
    render(
      <EditorContextChips
        items={[item]}
        disabled={false}
        onRemove={vi.fn()}
        onPreview={vi.fn().mockRejectedValue(new Error('expired'))}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Preview file: src/main.ts' }))
    await waitFor(() => expect(screen.getByText('The context preview is no longer available.')).toBeDefined())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('closes the preview on Escape', async () => {
    renderChips()
    await openPreview()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Editor context preview' })).toBeNull()
  })

  it('closes the preview when the pointer goes elsewhere in the composer', async () => {
    renderChips()
    await openPreview()

    fireEvent.pointerDown(document.body)

    expect(screen.queryByRole('dialog', { name: 'Editor context preview' })).toBeNull()
  })

  it('drops the preview when its context chip is removed', async () => {
    const { rerender } = renderChips({ items: [item, secondItem] })
    await openPreview()

    rerender(
      <EditorContextChips
        items={[secondItem]}
        disabled={false}
        onRemove={vi.fn()}
        onPreview={vi.fn().mockResolvedValue(preview)}
      />,
    )

    expect(screen.queryByRole('dialog', { name: 'Editor context preview' })).toBeNull()
  })

  it('keeps the preview while its own chip is still attached', async () => {
    const { rerender } = renderChips({ items: [item, secondItem] })
    await openPreview()

    rerender(
      <EditorContextChips
        items={[item]}
        disabled={false}
        onRemove={vi.fn()}
        onPreview={vi.fn().mockResolvedValue(preview)}
      />,
    )

    expect(screen.getByRole('dialog', { name: 'Editor context preview' })).toBeDefined()
    expect(screen.getByText('export const a = 1')).toBeDefined()
  })

  it('offers pinning only for automatically captured selections', () => {
    renderChips({ items: [item, selectionItem], onPin: vi.fn() })
    expect(screen.getAllByRole('button', { name: 'Pin selection' })).toHaveLength(1)
  })

  it('pins a selection and turns the tooltip into unpin once it is pinned', async () => {
    const onPin = vi.fn().mockResolvedValue(undefined)
    const props = {
      disabled: false,
      onRemove: vi.fn(),
      onPreview: vi.fn().mockResolvedValue(preview),
      onPin,
    }
    const { rerender } = renderChips({ ...props, items: [selectionItem] })
    const pin = screen.getByRole('button', { name: 'Pin selection' })
    expect(pin.getAttribute('title')).toBe('Pin selection')
    expect(pin.getAttribute('aria-pressed')).toBe('false')
    expect(pin.className).toContain('dsh-composer__context-pin')
    expect(pin.className).not.toContain('dsh-composer__context-pin--active')

    fireEvent.click(pin)
    await waitFor(() => expect(onPin).toHaveBeenCalledWith(selectionItem.ref.contextRef, true))

    rerender(<EditorContextChips {...props} items={[{ ...selectionItem, pinned: true }]} />)
    const unpin = screen.getByRole('button', { name: 'Unpin selection' })
    expect(unpin.getAttribute('title')).toBe('Unpin selection')
    expect(unpin.getAttribute('aria-pressed')).toBe('true')
    expect(unpin.className).toContain('dsh-composer__context-pin--active')
    expect(screen.getByText('main.ts#63')).toBeDefined()

    fireEvent.click(unpin)
    await waitFor(() => expect(onPin).toHaveBeenLastCalledWith(selectionItem.ref.contextRef, false))
  })

  it('shows only one line number for a single-line selection and a range for multiple lines', () => {
    renderChips({ items: [selectionItem, multiLineSelectionItem] })

    const singleLabel = screen.getByText('main.ts#63')
    const multiLabel = screen.getByText('main.ts#63–65')
    expect(singleLabel.closest('.dsh-composer__context-chip')?.getAttribute('title')).toBe('src/main.ts:63')
    expect(multiLabel.closest('.dsh-composer__context-chip')?.getAttribute('title')).toBe('src/main.ts:63–65')
    expect(screen.queryByText('main.ts#63–63')).toBeNull()
    expect(screen.getByRole('button', { name: 'Reveal selected code: main.ts#63' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Reveal selected code: main.ts#63–65' })).toBeDefined()
  })

  it('reveals a selection without flashing the preview loading status', async () => {
    let finish!: (value: EditorContextPreview | undefined) => void
    const onPreview = vi.fn(
      () =>
        new Promise<EditorContextPreview | undefined>((resolve) => {
          finish = resolve
        }),
    )
    renderChips({ items: [selectionItem], onPreview })

    fireEvent.click(screen.getByRole('button', { name: 'Reveal selected code: main.ts#63' }))
    await flushPendingEffects()

    expect(onPreview).toHaveBeenCalledExactlyOnceWith(selectionItem.ref.contextRef)
    expect(screen.queryByText('Loading context preview…')).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
    finish(undefined)
    await flushPendingEffects()
    await flushPendingEffects()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.queryByText('The context preview is no longer available.')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('keeps the loading status for an actual preview until its text arrives', async () => {
    let finish!: (value: EditorContextPreview | undefined) => void
    const onPreview = vi.fn(
      () =>
        new Promise<EditorContextPreview | undefined>((resolve) => {
          finish = resolve
        }),
    )
    renderChips({ items: [item], onPreview })

    fireEvent.click(screen.getByRole('button', { name: 'Preview file: src/main.ts' }))
    await flushPendingEffects()
    expect(screen.getByRole('status').textContent).toBe('Loading context preview…')
    expect(screen.queryByRole('dialog')).toBeNull()

    finish(preview)
    await flushPendingEffects()
    await flushPendingEffects()
    expect(screen.queryByRole('status')).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Editor context preview' })).toBeDefined()
    expect(screen.getByText('export const a = 1')).toBeDefined()
  })

  it('shows the matching file-type icon before each selection name', () => {
    const selections: readonly EditorContextItem[] = [
      'src/main.ts',
      'src/AutomationEditor.tsx',
      'CHANGELOG.md',
      'build.cmd',
    ].map((relativePath, index) => ({
      ...selectionItem,
      ref: { ...selectionItem.ref, contextRef: `dsh-context:typed-${index}`, relativePath },
      label: `selection: ${relativePath}`,
      automaticSelection: false,
      pinned: true,
    }))
    const { container } = renderChips({ items: selections })

    for (const [iconName, relativePath] of [
      ['typescript', 'main.ts#63'],
      ['react', 'AutomationEditor.tsx#63'],
      ['time_cop', 'CHANGELOG.md#63'],
      ['windows', 'build.cmd#63'],
    ] as const) {
      const previewButton = screen.getByRole('button', { name: `Reveal selected code: ${relativePath}` })
      const icon = previewButton.querySelector<HTMLElement>(`[data-file-icon="${iconName}"]`)
      expect(icon?.getAttribute('aria-hidden')).toBe('true')
      expect(icon?.nextElementSibling?.textContent).toBe(relativePath)
      expect(icon?.querySelector('img')?.getAttribute('alt')).toBe('')
    }
    expect(container.querySelectorAll('[data-file-icon]').length).toBe(4)
  })

  it('keeps the existing icons for stale selections, non-selection context, and unknown types', () => {
    const stale: EditorContextItem = { ...selectionItem, stale: true }
    const typedFile: EditorContextItem = {
      ...item,
      ref: { ...item.ref, relativePath: 'CHANGELOG.md' },
      label: 'CHANGELOG.md',
    }
    const unknownSelection: EditorContextItem = {
      ...multiLineSelectionItem,
      ref: {
        ...multiLineSelectionItem.ref,
        contextRef: 'dsh-context:unknown',
        relativePath: 'src/notes.unknown',
      },
    }
    const { container } = renderChips({ items: [stale, typedFile, unknownSelection] })

    expect(container.querySelectorAll('[data-file-icon]').length).toBe(0)
    expect(container.querySelectorAll('.dsh-composer__context-chip').length).toBe(3)
    expect(container.querySelectorAll('.dsh-composer__context-preview .dsh-icon').length).toBe(3)
    expect(container.querySelectorAll('.dsh-composer__context-preview > .dsh-icon + span').length).toBe(3)
  })

  it('reports a pin request that the Host could not complete', async () => {
    renderChips({
      items: [selectionItem],
      onPin: vi.fn().mockRejectedValue(new Error('expired')),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Pin selection' }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe('The editor context action could not be completed.'),
    )
  })
})
