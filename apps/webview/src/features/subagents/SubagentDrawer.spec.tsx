// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionSummary, SubagentCatalog, SubagentView } from '@dsh-vscode/domain'
import { SubagentDrawer } from './SubagentDrawer.js'

function child(overrides: Partial<SubagentView> & Pick<SubagentView, 'id'>): SubagentView {
  return {
    kind: 'child',
    activity: 'inactive',
    parentSessionId: 'root',
    mode: 'one-shot',
    hasChildren: false,
    ...overrides,
  }
}

const ROOT: readonly SubagentView[] = [
  child({ id: 'c1', label: 'Researcher', activity: 'running', mode: 'continuable', hasChildren: true }),
  child({ id: 'c2', label: 'Coder' }),
]

function catalog(entries: SubagentCatalog['entries'], parentAvailable = true): SubagentCatalog {
  return { entries, parentAvailable }
}

describe('SubagentDrawer tree', () => {
  afterEach(() => cleanup())

  it('shows external executions without opening or loading a nonexistent child conversation', () => {
    const onOpenChild = vi.fn()
    const onLoadChildren = vi.fn()
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'external-1', mode: 'external' })])}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />,
    )
    fireEvent.click(screen.getByRole('button'))
    const entry = screen.getByRole('treeitem', { name: /External/ })
    expect(entry.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(entry)
    fireEvent.keyDown(entry, { key: 'Enter' })
    expect(onOpenChild).not.toHaveBeenCalled()
    expect(onLoadChildren).not.toHaveBeenCalled()
  })

  it('renders nothing until the session has children', () => {
    const { container } = render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([])}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )
    expect(container.firstChild).toBeNull()
  })

  it('keeps the trigger to an icon and count with a descriptive accessible name', () => {
    const { container } = render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'c1', label: 'Researcher' })])}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )

    const trigger = screen.getByRole('button', { name: 'Subagents: 1' })
    expect(trigger.textContent).toBe('1')
    expect(trigger.title).toBe('Subagents: 1')
    expect(container.querySelector('.dsh-subagent-tree__trigger-count')?.textContent).toBe('1')
  })

  it('keeps the tree at a single tab stop and leaves diagnostic rows out of it', () => {
    const { container } = render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([
          child({ id: 'c1', label: 'Researcher', activity: 'running', mode: 'continuable' }),
          { kind: 'diagnostic', id: 'lost-1', reason: 'unavailable', parentSessionId: 'root' },
          child({ id: 'c2', label: 'Coder' }),
        ])}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Subagents: 2/u }))

    const items = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]'))
    // Arrow keys roam the rows, so Tab must enter and leave the tree without
    // stepping through every row.
    // The diagnostic row has no tabindex at all: it is not a focus target.
    expect(items.map((item) => item.getAttribute('tabindex'))).toEqual(['0', null, '-1'])
  })

  it('moves the single tab stop with the arrow-driven focus', () => {
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={vi.fn().mockResolvedValue(catalog([]))}
        onOpenChild={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 2, 1 running' }))

    const researcher = screen.getByRole('treeitem', { name: 'Researcher · Continuable · Running' })
    const coder = screen.getByRole('treeitem', { name: 'Coder · One-shot · Inactive' })
    researcher.focus()
    expect(document.activeElement).toBe(researcher)

    // The roving tab stop follows the arrows: with the focused row holding the
    // only tabindex=0, Shift+Tab leaves the tree from it instead of snapping
    // back to the first row, and Tab re-enters at the same row.
    fireEvent.keyDown(researcher, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(coder)
    expect(coder.getAttribute('tabindex')).toBe('0')
    expect(researcher.getAttribute('tabindex')).toBe('-1')

    fireEvent.keyDown(coder, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(researcher)
    expect(researcher.getAttribute('tabindex')).toBe('0')
    expect(coder.getAttribute('tabindex')).toBe('-1')
  })

  it('moves the tab stop to a selectable row when the focused child becomes diagnostic', () => {
    const onLoadChildren = vi.fn().mockResolvedValue(catalog([]))
    const onOpenChild = vi.fn()
    const { rerender } = render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'c1', label: 'Researcher' }), child({ id: 'c2', label: 'Coder' })])}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 2' }))
    screen.getByRole('treeitem', { name: 'Coder · One-shot · Inactive' }).focus()

    rerender(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([
          child({ id: 'c1', label: 'Researcher' }),
          { kind: 'diagnostic', id: 'c2', reason: 'unavailable', parentSessionId: 'root' },
        ])}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />,
    )
    expect(
      screen.getByRole('treeitem', { name: 'Researcher · One-shot · Inactive' }).getAttribute('tabindex'),
    ).toBe('0')
  })

  it('shows the official token and elapsed-time metrics from the session projection', async () => {
    const summary: SessionSummary = {
      id: 'c1',
      workspaceId: 'w1',
      title: 'Researcher',
      blank: false,
      status: 'completed',
      createdAt: '',
      updatedAt: '',
      projection: {
        asOfSequence: 8,
        values: {
          tokenUsage: {
            uncachedInputTokens: 1200,
            cacheReadTokens: 300,
            cacheWriteTokens: 0,
            outputTokens: 500,
          },
          subagentTiming: { settledMs: 125_000 },
        },
      },
    }
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'c1', label: 'Researcher' })])}
        summaries={[summary]}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 1' }))
    await waitFor(() => expect(screen.getByText('2K tok · 2m 05s')).toBeDefined())
  })

  it('does not use settled time when the active timing interval is malformed', async () => {
    const summary: SessionSummary = {
      id: 'c1',
      workspaceId: 'w1',
      title: 'Researcher',
      blank: false,
      status: 'completed',
      createdAt: '',
      updatedAt: '',
      projection: {
        asOfSequence: 8,
        values: { subagentTiming: { settledMs: 125_000, active: { since: 1_000 } } },
      },
    }
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'c1', label: 'Researcher' })])}
        summaries={[summary]}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 1' }))
    await waitFor(() => expect(screen.queryByText('2m 05s')).toBeNull())
  })

  it('positions the catalog as a viewport-clamped floating menu', () => {
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={vi.fn().mockResolvedValue(catalog(ROOT))}
        onOpenChild={vi.fn()}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Subagents: 2, 1 running' })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 430,
      y: 8,
      top: 8,
      right: 498,
      bottom: 38,
      left: 430,
      width: 68,
      height: 30,
      toJSON: () => ({}),
    })

    fireEvent.click(trigger)

    const menu = screen.getByRole('tree')
    expect(menu.style.position).toBe('')
    expect(menu.style.top).toBe('44px')
    expect(menu.style.width).toBe('272px')
    expect(menu.style.left).toBe('430px')
  })

  it('opens upward when the trigger is close to the viewport bottom', () => {
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={vi.fn().mockResolvedValue(catalog(ROOT))}
        onOpenChild={vi.fn()}
      />,
    )
    const trigger = screen.getByRole('button', { name: 'Subagents: 2, 1 running' })
    vi.spyOn(trigger, 'getBoundingClientRect').mockReturnValue({
      x: 430,
      y: window.innerHeight - 38,
      top: window.innerHeight - 38,
      right: 498,
      bottom: window.innerHeight - 8,
      left: 430,
      width: 68,
      height: 30,
      toJSON: () => ({}),
    })

    fireEvent.click(trigger)

    const menu = screen.getByRole('tree')
    expect(Number.parseFloat(menu.style.top)).toBeLessThan(window.innerHeight - 8)
    expect(Number.parseFloat(menu.style.maxHeight)).toBeGreaterThan(0)
  })

  it('opens a third-level child with its catalog ancestry', async () => {
    const grandchild = child({ id: 'g1', parentSessionId: 'c1', label: 'Grandchild', hasChildren: true })
    const leaf = child({ id: 'leaf', parentSessionId: 'g1', label: 'Leaf' })
    const onLoadChildren = vi.fn((id: string) =>
      Promise.resolve(id === 'c1' ? catalog([grandchild], false) : catalog([leaf])),
    )
    const onOpenChild = vi.fn()
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 2, 1 running' }))
    fireEvent.click(screen.getByRole('button', { name: 'Expand Researcher' }))
    await waitFor(() => expect(onLoadChildren).toHaveBeenCalledWith('c1'))
    await waitFor(() =>
      expect(screen.getByRole('treeitem', { name: 'Grandchild · One-shot · Inactive' })).toBeDefined(),
    )
    expect(
      screen.getByRole('treeitem', { name: 'Grandchild · One-shot · Inactive' }).getAttribute('aria-level'),
    ).toBe('2')
    fireEvent.click(screen.getByRole('button', { name: 'Expand Grandchild' }))
    const leafRow = await screen.findByRole('treeitem', { name: 'Leaf · One-shot · Inactive' })
    expect(leafRow.getAttribute('aria-level')).toBe('3')
    fireEvent.click(leafRow)
    expect(onOpenChild).toHaveBeenCalledWith(leaf, true, [
      { entry: ROOT[0], parentAvailable: true },
      { entry: grandchild, parentAvailable: false },
    ])
  })

  it('widens a tree expanded to eight levels and compresses its indentation in a narrow viewport', async () => {
    const chain = Array.from({ length: 8 }, (_, index) =>
      child({
        id: `child-${index + 1}`,
        label: `Worker ${index + 1}`,
        parentSessionId: index === 0 ? 'root' : `child-${index}`,
        hasChildren: index < 7,
      }),
    )
    const onOpenChild = vi.fn()
    const onLoadChildren = (id: string): Promise<SubagentCatalog> =>
      Promise.resolve(catalog(chain.filter((entry) => entry.parentSessionId === id)))
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(chain.slice(0, 1))}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />,
    )
    const trigger = await screen.findByRole('button', { name: 'Subagents: 8' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(trigger)
    expect(screen.getAllByRole('treeitem')).toHaveLength(1)
    for (let level = 1; level < 8; level += 1) {
      fireEvent.click(await screen.findByRole('button', { name: `Expand Worker ${level}` }))
    }

    const leaf = await screen.findByRole('treeitem', { name: /^Worker 8 ·/u })
    const menu = screen.getByRole('tree')
    expect(leaf.getAttribute('aria-level')).toBe('8')
    await waitFor(() => expect(menu.style.width).toBe('370px'))
    expect(leaf.style.paddingInlineStart).toContain('63px')

    vi.stubGlobal('innerWidth', 260)
    try {
      fireEvent(window, new Event('resize'))
      expect(menu.style.width).toBe('236px')
      expect(menu.dataset.compact).toBe('true')
      expect(leaf.style.paddingInlineStart).toContain('21px')
      fireEvent.click(leaf)
      expect(onOpenChild).toHaveBeenCalledWith(
        chain[7],
        true,
        chain.slice(0, 7).map((entry) => ({ entry, parentAvailable: true })),
      )
      fireEvent.click(screen.getByRole('button', { name: 'Collapse Worker 1' }))
      expect(screen.getByRole('button', { name: 'Subagents: 8' }).textContent).toBe('8')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('updates the closed button when a loaded descendant spawns another child', async () => {
    const root = catalog(ROOT)
    const grandchild = child({ id: 'g1', parentSessionId: 'c1' })
    const leaf = child({ id: 'leaf', parentSessionId: 'g1' })
    let spawned = false
    const onLoadChildren = vi.fn((id: string) =>
      Promise.resolve(id === 'c1' ? catalog([{ ...grandchild, hasChildren: spawned }]) : catalog([leaf])),
    )
    const onOpenChild = vi.fn()
    const summary = (entry: SubagentView): SessionSummary => ({
      id: entry.id,
      parentSessionId: entry.parentSessionId,
      origin: 'subagent',
      workspaceId: 'w1',
      title: entry.id,
      blank: false,
      status: 'completed',
      createdAt: '',
      updatedAt: '',
    })
    const renderDrawer = (summaries: readonly SessionSummary[]): React.ReactElement => (
      <SubagentDrawer
        parentSessionId="root"
        catalog={root}
        summaries={summaries}
        onLoadChildren={onLoadChildren}
        onOpenChild={onOpenChild}
      />
    )
    const initial = [...ROOT, grandchild].map(summary)
    const view = render(renderDrawer(initial))
    await screen.findByRole('button', { name: 'Subagents: 3, 1 running' })

    spawned = true
    view.rerender(renderDrawer([...initial, summary(leaf)]))
    const trigger = await screen.findByRole('button', { name: 'Subagents: 4, 1 running' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('reports a failed branch load and retries after collapsing and expanding it again', async () => {
    let branchAttempts = 0
    const onLoadChildren = vi.fn((sessionId: string) => {
      if (sessionId === 'root') return Promise.resolve(catalog(ROOT))
      branchAttempts += 1
      return branchAttempts === 1
        ? Promise.reject(new Error('offline'))
        : Promise.resolve(catalog([child({ id: 'g1', label: 'Grandchild' })]))
    })
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={onLoadChildren}
        onOpenChild={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 2, 1 running' }))
    const disclosure = screen.getByRole('button', { name: 'Expand Researcher' })
    fireEvent.click(disclosure)
    await waitFor(() => expect(screen.getByText('Unable to load · expand to retry')).toBeDefined())

    fireEvent.click(screen.getByRole('button', { name: 'Collapse Researcher' }))
    fireEvent.click(screen.getByRole('button', { name: 'Expand Researcher' }))

    await waitFor(() => expect(screen.getByText('Grandchild')).toBeDefined())
    expect(branchAttempts).toBe(2)
  })

  it('opens a child session on Enter and toggles branches with arrow keys', () => {
    const onOpenChild = vi.fn()
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog(ROOT)}
        onLoadChildren={vi.fn().mockResolvedValue(catalog([]))}
        onOpenChild={onOpenChild}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 2, 1 running' }))
    const coder = screen.getByRole('treeitem', { name: 'Coder · One-shot · Inactive' })
    fireEvent.keyDown(coder, { key: 'Enter' })
    expect(onOpenChild).toHaveBeenCalledWith(ROOT[1], true, [])
    const researcher = screen.getByRole('treeitem', { name: 'Researcher · Continuable · Running' })
    fireEvent.keyDown(researcher, { key: 'ArrowRight' })
    expect(researcher.getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(researcher, { key: 'ArrowLeft' })
    expect(researcher.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps diagnostic rows visible and disabled without counting them as healthy children', () => {
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([
          child({ id: 'c1', label: 'Researcher' }),
          { kind: 'diagnostic', id: 'broken', parentSessionId: 'root', reason: 'corrupt' },
        ])}
        onLoadChildren={vi.fn()}
        onOpenChild={vi.fn()}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 1, 1 unavailable' }))
    const diagnostic = screen.getByRole('treeitem', { name: 'broken · Corrupt child record' })
    expect(diagnostic.getAttribute('aria-disabled')).toBe('true')
  })

  it('preserves parent availability when opening a continuable child', () => {
    const onOpenChild = vi.fn()
    render(
      <SubagentDrawer
        parentSessionId="root"
        catalog={catalog([child({ id: 'c1', label: 'Researcher', mode: 'continuable' })], false)}
        onLoadChildren={vi.fn()}
        onOpenChild={onOpenChild}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Subagents: 1' }))
    fireEvent.click(
      screen.getByRole('treeitem', {
        name: 'Researcher · Continuable · Inactive · Parent unavailable',
      }),
    )
    expect(onOpenChild).toHaveBeenCalledWith(expect.objectContaining({ id: 'c1' }), false, [])
  })
})
