// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SessionPage, SessionSummary, WorkspaceSummary } from '@dsh-vscode/domain'
import { SessionDrawer, type SessionDrawerProps } from './SessionDrawer.js'
import { formatCompactSessionActivity } from './session-drawer-model.js'
import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import { SESSION_EDITOR_DRAG_MIME, sessionEditorDragPayload } from '@dsh-vscode/webview-protocol'

const workspaces: readonly WorkspaceSummary[] = [
  {
    id: 'w1',
    name: 'Alpha',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    sessionIds: ['s1', 's2'],
    sessionCount: 2,
  },
  {
    id: 'w2',
    name: 'Beta',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    sessionIds: ['s3'],
    sessionCount: 1,
  },
]

function session(partial: Partial<SessionSummary> & { id: string; title: string }): SessionSummary {
  return {
    workspaceId: 'w1',
    blank: false,
    status: 'completed',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...partial,
  }
}

const sessions: readonly SessionSummary[] = [
  session({ id: 's1', title: 'Fix login bug', updatedAt: '2026-01-03T00:00:00.000Z' }),
  session({ id: 's2', title: 'Write docs', updatedAt: '2026-01-05T00:00:00.000Z' }),
  session({ id: 's3', title: 'Other workspace note', workspaceId: 'w2' }),
]

function renderDrawer(
  overrides: Partial<Parameters<typeof SessionDrawer>[0]> = {},
  layout?: 'focused',
): ReturnType<typeof render> {
  const onSearch = vi.fn().mockResolvedValue({ items: [] })
  const props = {
    sessions,
    workspaces,
    activeSessionId: 's1',
    open: true,
    showTrigger: false,
    onOpen: vi.fn(),
    onCreate: vi.fn(),
    onAddWorkspace: vi.fn().mockResolvedValue(undefined),
    onArchive: vi.fn().mockResolvedValue(undefined),
    archivedSessions: [],
    onLoadArchived: vi.fn().mockResolvedValue(undefined),
    onRestore: vi.fn().mockResolvedValue(undefined),
    onDelete: vi.fn().mockResolvedValue(undefined),
    onRename: vi.fn().mockResolvedValue(undefined),
    onRenameWorkspace: vi.fn().mockResolvedValue(undefined),
    onRemoveWorkspace: vi.fn().mockResolvedValue(undefined),
    onMoveWorkspace: vi.fn().mockResolvedValue(undefined),
    onMoveSession: vi.fn().mockResolvedValue(undefined),
    onSearch,
    ...overrides,
  }
  return render(
    layout === undefined ? (
      <SessionDrawer {...props} />
    ) : (
      <ConversationLayoutProvider initialLayout={layout}>
        <SessionDrawer {...props} />
      </ConversationLayoutProvider>
    ),
  )
}

function moreButton(title = 'Fix login bug'): HTMLElement {
  return screen.getByRole('button', { name: 'More actions for ' + title })
}

function openActions(title = 'Fix login bug'): HTMLElement {
  const trigger = moreButton(title)
  fireEvent.click(trigger)
  return trigger
}

describe('DSH workspace navigation posture', () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('hides the Ungrouped heading when all sessions belong to workspaces', async () => {
    renderDrawer({ browseWorkspaces: vi.fn().mockResolvedValue({ items: [] }) })
    expect(await screen.findByText('Fix login bug')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Ungrouped' })).toBeNull()
  })

  it('only asks to open untouched legacy rows after restoring the ungrouped list', async () => {
    const legacy = { workspaceId: '', formatStatus: 'migration-required' } as const
    renderDrawer({
      browseWorkspaces: vi.fn().mockResolvedValue({ items: [] }),
      activeSessionId: 'other',
      sessions: [
        session({ ...legacy, id: 'old', title: 'Previously opened', openedLegacySession: true }),
        session({ ...legacy, id: 'unread', title: 'Not opened yet' }),
        session({ workspaceId: '', id: 'other', title: 'Active conversation' }),
      ],
    })
    const opened = (await screen.findByText('Previously opened')).closest('button')!
    expect(within(opened).queryByText('Open to upgrade this conversation')).toBeNull()
    const untouched = screen.getByText('Not opened yet').closest('button')!
    expect(within(untouched).getByText('Open to upgrade this conversation')).toBeDefined()
  })

  it('shows Archive Manager installation help even when deletion is unavailable', () => {
    renderDrawer({ canDeleteSessions: false })

    const help = screen.getByRole('button', { name: 'How to delete sessions' })
    const pluginName = '@michengai/dsh-archive-manager'
    expect(help.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: pluginName })).toBeNull()

    fireEvent.click(help)
    expect(help.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('link', { name: pluginName }).getAttribute('href')).toBe(
      'https://github.com/MichengAI/dsh-archive-manager',
    )

    fireEvent.click(help)
    expect(help.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: pluginName })).toBeNull()
  })

  it('confirms archiving the entire workspace before dispatch', async () => {
    const archive = vi.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined)
    renderDrawer({ onArchiveWorkspace: archive })
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Alpha' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Archive all sessions' }))
    expect(archive).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Archive all sessions' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(archive).toHaveBeenCalledWith('w1')
  })

  it('suppresses native tooltips on workspace and session names', () => {
    renderDrawer()

    expect(screen.getByText('Alpha', { selector: '.dsh-session-switcher__workspace-name' }).title).toBe('')
    expect(screen.getByText('Fix login bug', { selector: 'strong' }).getAttribute('title')).toBe('')
  })

  it('shares workspace actions with pinned and other groups and refreshes after a change', async () => {
    const onRemoveWorkspace = vi.fn().mockResolvedValue(undefined)
    const browseWorkspaces = vi.fn((action: string) =>
      Promise.resolve({
        items:
          action === 'list' && !onRemoveWorkspace.mock.calls.length
            ? [{ id: 'w3', name: 'Gamma', canOpen: true }]
            : [],
      }),
    )
    const onRevealWorkspace = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      browseWorkspaces,
      workspaces: [workspaces[0]!, { ...workspaces[1]!, pinnedFolder: 'child' }],
      onRemoveWorkspace,
      onRevealWorkspace,
      onArchiveWorkspace: vi.fn(),
    })
    const other = await screen.findByRole('button', { name: 'More actions for Gamma' })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'Expand or collapse Beta' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show in folder' }))
    expect(onRevealWorkspace).toHaveBeenCalledWith('w2')
    fireEvent.click(other)
    expect(screen.getByRole('menuitem', { name: 'Rename workspace Gamma' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Open in new window' })).toBeDefined()
    expect(screen.getByRole('menuitem', { name: 'Archive all sessions' })).toBeDefined()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open in new window' }))
    expect(browseWorkspaces).toHaveBeenCalledWith('open', 'w3')
    fireEvent.click(other)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace Gamma' }))
    expect(onRemoveWorkspace).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Delete workspace' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'More actions for Gamma' })).toBeNull())
    expect(onRemoveWorkspace).toHaveBeenCalledWith('w3')
  })

  it('toggles current and pinned workspace groups from their titles and chevrons', async () => {
    const browseWorkspaces = vi.fn().mockResolvedValue({ items: [] })
    renderDrawer({
      activeSessionId: 's3',
      workspaces: [workspaces[0]!, { ...workspaces[1]!, pinnedFolder: 'parent' }],
      browseWorkspaces,
    })
    await waitFor(() => expect(browseWorkspaces).toHaveBeenCalledWith('list'))

    const child = screen.getByRole('button', { name: 'Expand or collapse Alpha' })
    const parent = screen.getByRole('button', { name: 'Expand or collapse Beta' })
    expect(child.getAttribute('aria-expanded')).toBe('false')
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    expect(within(screen.getByRole('list', { name: 'Beta' })).getByText('Other workspace note')).toBeDefined()

    const folderIcon = child.querySelector('.dsh-session-switcher__workspace-icon svg')
    if (folderIcon === null) throw new Error('Missing workspace folder icon')
    const closedIcon = folderIcon.innerHTML
    fireEvent.click(within(child).getByText('Alpha'))
    expect(child.getAttribute('aria-expanded')).toBe('true')
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    expect(folderIcon.innerHTML).not.toBe(closedIcon)
    const chevron = child.querySelector('.dsh-workspace-browser__chevron')
    if (chevron === null) throw new Error('Missing workspace chevron')
    fireEvent.click(chevron)
    expect(child.getAttribute('aria-expanded')).toBe('false')
    expect(folderIcon.innerHTML).toBe(closedIcon)

    fireEvent.click(within(parent).getByText('Beta'))
    expect(parent.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(within(parent).getByText('Beta'))
    expect(parent.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Alpha' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename workspace Alpha' }))
    expect(child.getAttribute('aria-expanded')).toBe('false')
  })

  it('renders the left overlay sidebar when presentation is sidebar and closes on outside click, selection, or explicit close', () => {
    const onOpen = vi.fn()
    const onOpenChange = vi.fn()
    renderDrawer({ open: true, presentation: 'sidebar', onOpen, onOpenChange }, 'focused')
    const nav = screen.getByRole('navigation', { name: 'Sessions' })
    expect(nav.dataset.sidebarMode).toBe('overlay')

    fireEvent.pointerDown(document.body)
    expect(onOpenChange).toHaveBeenLastCalledWith(false)

    fireEvent.click(screen.getByRole('button', { name: /^CompletedWrite docs/u }))
    expect(onOpen).toHaveBeenCalledWith('s2')
    expect(onOpenChange).toHaveBeenLastCalledWith(false)

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace navigation' }))
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('opens plugins and automations from the focused sidebar', () => {
    const onPlugins = vi.fn(),
      onAutomations = vi.fn()
    renderDrawer(
      { open: true, presentation: 'sidebar', sidebarDocked: true, onPlugins, onAutomations },
      'focused',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Plugins' }))
    fireEvent.click(screen.getByRole('button', { name: 'Automations' }))
    expect(onPlugins).toHaveBeenCalledOnce()
    expect(onAutomations).toHaveBeenCalledOnce()
  })
  it('docks the sidebar side-by-side on wide viewports and keeps it open until collapsed', () => {
    const onOpen = vi.fn()
    const onOpenChange = vi.fn()
    renderDrawer(
      { open: true, presentation: 'sidebar', sidebarDocked: true, onOpen, onOpenChange },
      'focused',
    )
    const nav = screen.getByRole('navigation', { name: 'Sessions' })
    expect(nav.dataset.sidebarMode).toBe('docked')

    fireEvent.pointerDown(document.body)
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: /^CompletedWrite docs/u }))
    expect(onOpen).toHaveBeenCalledWith('s2')
    expect(onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Close workspace navigation' }))
    expect(onOpenChange).toHaveBeenLastCalledWith(false)
  })

  it('keeps the anchored popover dialog for the toolbar history trigger in focused and classic layouts', () => {
    renderDrawer({ presentation: 'popover' }, 'focused')
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeDefined()
    expect(screen.queryByRole('navigation')).toBeNull()

    cleanup()
    renderDrawer({})
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeDefined()
    expect(screen.queryByRole('navigation')).toBeNull()
  })

  it('formats uniform compact dates for sidebar rows', () => {
    const now = Date.parse('2026-12-18T11:30:00.000Z')
    expect(formatCompactSessionActivity('2026-12-18T11:29:40.000Z', 'zh', now)).toBe('12/18')
    expect(formatCompactSessionActivity('2026-12-18T05:30:00.000Z', 'en', now)).toBe('12/18')
    expect(formatCompactSessionActivity('2026-12-04T09:29:00.000Z', 'zh', now)).toBe('12/04')
    expect(formatCompactSessionActivity('2026-10-26T10:33:00.000Z', 'zh', now)).toBe('10/26')
    expect(formatCompactSessionActivity('2025-11-08T10:33:00.000Z', 'zh', now)).toBe('25/11/08')
  })
})

describe('session dragging respects cancellation and explicit opening', () => {
  afterEach(cleanup)

  function stubWidePanel(): void {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  }

  function sessionRow(): HTMLElement {
    const row = screen.getAllByRole('button', { name: /Fix login bug/u })[0]?.closest('li')
    if (row === null || row === undefined) throw new Error('the session row is missing')
    return row
  }

  it('does not interpret an unaccepted external drop as an editor-open request', () => {
    const onOpenInEditor = vi.fn()
    stubWidePanel()
    renderDrawer({ onOpenInEditor }, 'focused')
    const row = sessionRow()
    const dataTransfer = createDataTransfer()

    fireEvent.dragStart(row, { dataTransfer })
    // The editor area is outside the Webview viewport. jsdom's DragEvent drops
    // MouseEvent coordinates, so the native event is dispatched directly.
    const outside = new Event('drag', { bubbles: true })
    Object.assign(outside, { clientX: 5_000, clientY: 5_000 })
    document.dispatchEvent(outside)
    dataTransfer.dropEffect = 'none'
    fireEvent.dragEnd(row, { dataTransfer })

    expect(onOpenInEditor).not.toHaveBeenCalled()
  })

  it('does not interpret dragleave and cancellation as an editor-open request', () => {
    const onOpenInEditor = vi.fn()
    stubWidePanel()
    renderDrawer({ onOpenInEditor }, 'focused')
    const row = sessionRow()
    const dataTransfer = createDataTransfer()

    fireEvent.dragStart(row, { dataTransfer })
    fireEvent.dragLeave(document, { relatedTarget: null })
    fireEvent.keyDown(document, { key: 'Escape' })
    dataTransfer.dropEffect = 'none'
    fireEvent.dragEnd(row, { dataTransfer })

    expect(onOpenInEditor).not.toHaveBeenCalled()
  })

  it.each([
    ['the pointer stayed inside the panel', false, 'none'],
    ['a drop target accepted the drag', true, 'move'],
  ])('opens nothing when %s', (_name, leftPanel: boolean, dropEffect: string) => {
    const onOpenInEditor = vi.fn()
    stubWidePanel()
    renderDrawer({ onOpenInEditor }, 'focused')
    const row = sessionRow()
    const dataTransfer = createDataTransfer()

    fireEvent.dragStart(row, { dataTransfer })
    if (leftPanel) {
      const outside = new Event('drag', { bubbles: true })
      Object.assign(outside, { clientX: 5_000, clientY: 5_000 })
      document.dispatchEvent(outside)
    }
    dataTransfer.dropEffect = dropEffect
    fireEvent.dragEnd(row, { dataTransfer })

    expect(onOpenInEditor).not.toHaveBeenCalled()
  })

  it('exports a native editor resource even when recency order prevents reordering', () => {
    const onOpenInEditor = vi.fn()
    stubWidePanel()
    renderDrawer({ onOpenInEditor }, 'focused')

    // Recency order disables reordering, while opening by native drop stays available.
    const row = moreButton().closest('li')
    if (row === null) throw new Error('the session row is missing')
    expect(row.getAttribute('draggable')).toBe('true')

    const dataTransfer = createDataTransfer()
    fireEvent.dragStart(row, { dataTransfer })
    expect(dataTransfer.getData(SESSION_EDITOR_DRAG_MIME)).toBe(sessionEditorDragPayload('s1'))
    expect(dataTransfer.effectAllowed).toBe('copy')
    fireEvent.dragLeave(document, { relatedTarget: null })
    dataTransfer.dropEffect = 'none'
    fireEvent.dragEnd(row, { dataTransfer })

    expect(onOpenInEditor).not.toHaveBeenCalled()
    expect(screen.queryByTitle('Open in Editor Area')).toBeNull()
  })

  it('still reorders without opening a tab when the list is in manual order', () => {
    const onOpenInEditor = vi.fn()
    const onMoveSession = vi.fn().mockResolvedValue(undefined)
    stubWidePanel()
    renderDrawer({ onOpenInEditor, onMoveSession }, 'focused')
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))

    const rows = screen.getAllByTitle(/Drag to reorder session/u)
    const dataTransfer = createDataTransfer()
    fireEvent.dragStart(rows[1]!, { dataTransfer })
    expect(dataTransfer.getData(SESSION_EDITOR_DRAG_MIME)).toBe(sessionEditorDragPayload('s2'))
    const outside = new Event('drag', { bubbles: true })
    Object.assign(outside, { clientX: 5_000, clientY: 5_000 })
    document.dispatchEvent(outside)
    fireEvent.dragOver(rows[0]!, { dataTransfer })
    fireEvent.drop(rows[0]!, { dataTransfer })
    dataTransfer.dropEffect = 'none'
    fireEvent.dragEnd(rows[1]!, { dataTransfer })

    expect(onMoveSession).toHaveBeenCalledTimes(1)
    expect(onOpenInEditor).not.toHaveBeenCalled()
  })

  it('does not export an editor resource while a row mutation locks the list', () => {
    stubWidePanel()
    renderDrawer({ onOpenInEditor: vi.fn(), onArchive: () => new Promise<void>(() => undefined) }, 'focused')
    fireEvent.click(screen.getByRole('button', { name: 'Archive session Fix login bug' }))
    const row = sessionRow()
    expect(row.getAttribute('draggable')).toBe('false')
    const dataTransfer = createDataTransfer()
    expect(fireEvent.dragStart(row, { dataTransfer })).toBe(false)
    expect(dataTransfer.getData(SESSION_EDITOR_DRAG_MIME)).toBe('')
  })
})

describe('session action menus', () => {
  afterEach(cleanup)

  it('opens the same session menu by right click and restores focus on Escape', () => {
    const onOpen = vi.fn()
    renderDrawer({ onOpen, canDeleteSessions: true, onOpenInEditor: vi.fn() }, 'focused')
    const trigger = moreButton()
    expect(trigger.parentElement?.querySelectorAll('button')).toHaveLength(2)
    expect(fireEvent.contextMenu(screen.getByText('Fix login bug'), { clientX: 120, clientY: 150 })).toBe(
      false,
    )
    const items = screen.getAllByRole('menuitem')
    expect(items.map((item) => item.textContent)).toEqual([
      'Rename session',
      'Copy Session ID',
      'Archive session',
      'Permanently delete sessionArchive Manager',
    ])
    expect(document.activeElement).toBe(items[0])
    fireEvent.keyDown(items[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(items[1])
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('offers plugin actions, pins in registry order, and targets the selected session', async () => {
    const onFork = vi.fn().mockResolvedValue(undefined)
    const browseWorkspaces = vi.fn().mockImplementation((action: string) =>
      Promise.resolve(
        action === 'relocateSession'
          ? { changed: true }
          : action === 'sessionActions'
            ? {
                pinned: ['s1'],
                favorites: ['s1'],
                targets: [
                  { id: 'w1', name: 'Alpha' },
                  { id: 'w2', name: 'Beta' },
                ],
              }
            : { items: [] },
      ),
    )
    renderDrawer({ onFork, browseWorkspaces, canDeleteSessions: true, onOpenInEditor: vi.fn() }, 'focused')
    await screen.findByTitle('Favorite')
    expect(
      screen.getByText('Fix login bug').compareDocumentPosition(screen.getByText('Write docs')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    openActions()
    expect(screen.queryByTitle('Open in Editor Area')).toBeNull()
    expect(screen.getByText('Remove from favorites')).toBeDefined()
    expect(screen.getByText('Unpin conversation')).toBeDefined()
    fireEvent.click(screen.getByText('Remove from favorites'))
    expect(browseWorkspaces).toHaveBeenCalledWith('unfavoriteSession', undefined, 's1')
    await waitFor(() => expect(moreButton().hasAttribute('disabled')).toBe(false))
    openActions()
    fireEvent.click(screen.getByText('Unpin conversation'))
    expect(browseWorkspaces).toHaveBeenCalledWith('unpinSession', undefined, 's1')
    await waitFor(() => expect(moreButton().hasAttribute('disabled')).toBe(false))
    const listsBefore = browseWorkspaces.mock.calls.filter(([action]) => action === 'list').length
    openActions()
    fireEvent.mouseEnter(screen.getByText('Move to workspace'))
    const targets = screen.getByRole('menu', { name: 'Move to workspace' })
    expect(within(targets).queryByText('Alpha')).toBeNull()
    fireEvent.click(within(targets).getByRole('menuitem', { name: 'Beta' }))
    expect(browseWorkspaces).toHaveBeenCalledWith('relocateSession', 'w2', 's1')
    await waitFor(() => expect(moreButton().hasAttribute('disabled')).toBe(false))
    await waitFor(() =>
      expect(browseWorkspaces.mock.calls.filter(([action]) => action === 'list')).toHaveLength(
        listsBefore + 1,
      ),
    )
    openActions()
    fireEvent.click(screen.getByText('Fork conversation'))
    await waitFor(() => expect(onFork).toHaveBeenCalledWith('s1'))
  })

  it('shows no such action when the surface cannot host an editor tab', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
    renderDrawer({}, 'focused')

    openActions()
    expect(screen.queryByTitle('Open in Editor Area')).toBeNull()
  })
})

function createDataTransfer(): {
  effectAllowed: string
  dropEffect: string
  setData: Mock<(type: string, value: string) => void>
  getData: Mock<(type: string) => string>
} {
  const values = new Map<string, string>()
  return {
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn((type: string, next: string) => {
      values.set(type, next)
    }),
    getData: vi.fn((type: string) => values.get(type) ?? ''),
  }
}

const archiveFilterLabels = {
  hide: 'Hide archived',
  all: 'All conversations',
  archived: 'Archived only',
} as const

/** The filter is a themed menu, not a native `<select>`. */
function chooseArchiveFilter(value: keyof typeof archiveFilterLabels): void {
  fireEvent.click(screen.getByRole('button', { name: /Archived conversation filter/u }))
  fireEvent.click(screen.getByRole('option', { name: archiveFilterLabels[value] }))
}

describe('SessionDrawer', () => {
  afterEach(() => cleanup())

  it('counts visible root conversations instead of raw workspace membership', () => {
    renderDrawer({
      workspaces: [{ ...workspaces[0]!, sessionCount: 11, sessionIds: ['s1', 's2', 'blank', 'child'] }],
      sessions: [
        sessions[0]!,
        sessions[1]!,
        session({ id: 'blank', title: 'New Session', blank: true }),
        session({ id: 'child', title: 'Subagent', origin: 'subagent', parentSessionId: 's1' }),
      ],
    })
    const workspaceButton = within(screen.getByLabelText('Workspaces')).getByText('Alpha').closest('button')
    expect(workspaceButton?.querySelector('.dsh-session-switcher__workspace-count')?.textContent).toBe('2')
  })

  it('localizes the default workspace display name and preserves user names', async () => {
    const onRenameWorkspace = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      workspaces: [
        { ...workspaces[0]!, name: 'default-workspace' },
        { ...workspaces[1]!, name: 'My named workspace' },
      ],
      onRenameWorkspace,
    })

    expect(screen.getAllByText('Default workspace')).toHaveLength(2)
    expect(screen.getByText('My named workspace')).toBeDefined()
    expect(screen.queryByText('default-workspace')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'More actions for Default workspace' }))

    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename workspace Default workspace' }))
    const dialog = screen.getByRole('dialog', { name: 'Rename workspace' })
    const input = within(dialog).getByLabelText('Workspace name')
    if (!(input instanceof HTMLInputElement)) throw new Error('Workspace name field is not an input.')
    expect(input.value).toBe('Default workspace')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Rename workspace' })).toBeNull())
    expect(onRenameWorkspace).not.toHaveBeenCalled()
  })

  it('filters archived conversations and hides workspaces without archived sessions', async () => {
    const onLoadArchived = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      archivedSessions: [session({ id: 'old', title: 'Archived chat', workspaceId: 'w1' })],
      onLoadArchived,
    })

    expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull()
    expect(screen.getByText('Fix login bug', { exact: true })).toBeDefined()

    chooseArchiveFilter('all')
    expect(await screen.findByRole('button', { name: 'Unarchive session Archived chat' })).toBeDefined()
    expect(screen.getByText('Fix login bug', { exact: true })).toBeDefined()
    expect(onLoadArchived).toHaveBeenCalled()

    chooseArchiveFilter('archived')
    expect(await screen.findByRole('button', { name: 'Unarchive session Archived chat' })).toBeDefined()
    expect(screen.queryByText('Fix login bug', { exact: true })).toBeNull()
    const workspaceList = screen.getByLabelText('Workspaces')
    expect(within(workspaceList).getByText('Alpha')).toBeDefined()
    expect(within(workspaceList).queryByText('Beta')).toBeNull()

    chooseArchiveFilter('hide')
    expect(screen.queryByRole('button', { name: 'Unarchive session Archived chat' })).toBeNull()
    expect(screen.getByText('Fix login bug', { exact: true })).toBeDefined()
  })

  it('uses title-only search for archived conversations', async () => {
    const onSearch = vi.fn().mockRejectedValue(new Error('content search is unavailable'))
    renderDrawer({
      archivedSessions: [
        session({ id: 'old-chat', title: 'Archived chat', workspaceId: 'w1' }),
        session({ id: 'old-report', title: 'Older report', workspaceId: 'w1' }),
      ],
      onSearch,
    })

    chooseArchiveFilter('archived')
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'report' },
    })

    expect(await screen.findByRole('button', { name: 'Unarchive session Older report' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Unarchive session Archived chat' })).toBeNull()
    await new Promise((resolve) => window.setTimeout(resolve, 300))
    expect(onSearch).not.toHaveBeenCalled()
    expect(screen.queryByText('Content search is unavailable')).toBeNull()

    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'missing' },
    })
    expect(await screen.findByText('No archived sessions.')).toBeDefined()
    expect(onSearch).not.toHaveBeenCalled()
  })

  it('ignores in-flight content results while closed and searches again when reopened', async () => {
    let resolveFirst!: (page: SessionPage) => void
    let resolveSecond!: (page: SessionPage) => void
    const firstSearch = new Promise<SessionPage>((resolve) => {
      resolveFirst = resolve
    })
    const secondSearch = new Promise<SessionPage>((resolve) => {
      resolveSecond = resolve
    })
    const onSearch = vi
      .fn<(query: string) => Promise<SessionPage>>()
      .mockReturnValueOnce(firstSearch)
      .mockReturnValueOnce(secondSearch)
    renderDrawer({ open: undefined, showTrigger: true, onSearch })

    const trigger = screen.getByRole('button', { name: 'Switch session: Fix login bug' })
    fireEvent.click(trigger)
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })
    await waitFor(() => expect(onSearch).toHaveBeenCalledExactlyOnceWith('note', expect.any(AbortSignal)))

    fireEvent.click(trigger)
    expect(screen.queryByLabelText('Search sessions by title or content')).toBeNull()
    resolveFirst({ items: [sessions[2]!] })
    await Promise.resolve()

    fireEvent.click(trigger)
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(2))
    expect(screen.queryByText('Other workspace note')).toBeNull()

    resolveSecond({ items: [session({ id: 'fresh', title: 'Fresh note', workspaceId: 'w2' })] })
    expect(await screen.findByText('Fresh note')).toBeDefined()
  })

  it('marks computer-use questions as pending approvals', () => {
    renderDrawer({
      sessions: sessions.map((entry) => ({ ...entry, workspaceId: 'w1', status: 'running' })),
      questions: [
        {
          id: 'approval-question:1',
          sessionId: 's1',
          prompt: 'Control this app?',
          detail: 'Session only',
          allowFreeText: false,
          intent: { kind: 'approval', approve: 'Allow', reject: 'Deny' },
        },
      ],
    })
    expect(screen.getByRole('img', { name: 'Waiting for approval' })).toBeDefined()
    expect(screen.queryByRole('img', { name: 'Waiting for answer' })).toBeNull()
  })

  it('prioritizes approval, plan review and answers over running indicators', () => {
    renderDrawer({
      sessions: sessions.map((entry) => ({ ...entry, workspaceId: 'w1', status: 'running' })),
      permissions: [
        { id: 'p', sessionId: 's1', title: 'Approve', description: '', risk: 'low', options: [] },
      ],
      questions: [
        {
          id: 'q1',
          sessionId: 's2',
          prompt: 'Plan',
          allowFreeText: false,
          intent: { kind: 'plan-review', approve: 'yes' },
        },
        { id: 'q2', sessionId: 's3', prompt: 'Answer', allowFreeText: true },
      ],
    })
    for (const label of ['Waiting for approval', 'Waiting for plan review', 'Waiting for answer']) {
      expect(screen.getByRole('img', { name: label })).toBeDefined()
    }
    expect(screen.queryByRole('img', { name: 'Running' })).toBeNull()
  })

  it('shows unread completion separately from the last run status', () => {
    renderDrawer({
      sessions: sessions.map((entry) => ({ ...entry, workspaceId: 'w1', status: 'idle' })),
      unreadCompletedSessionIds: new Set(['s1']),
    })
    const mark = screen.getByRole('img', { name: 'Completed' })
    expect(mark.closest('button')?.dataset.sessionStatus).toBe('completed-unread')
    expect(screen.queryByRole('img', { name: 'Idle' })).toBeNull()
  })

  it('distinguishes sessions with the same title by their own last activity', () => {
    const first = '2026-01-03T12:34:00.000Z'
    const second = '2026-01-05T12:34:00.000Z'
    renderDrawer({
      sessions: [
        session({ id: 's1', title: 'Repeated title', updatedAt: first, status: 'idle' }),
        session({ id: 's2', title: 'Repeated title', updatedAt: second, status: 'idle' }),
        session({ id: 's3', title: 'No valid date', workspaceId: 'w1', updatedAt: '' }),
      ],
    })
    const rows = screen
      .getAllByRole('button', { name: /Repeated title/u })
      .filter((button) => button.classList.contains('dsh-session-item__button'))
    expect(rows.map((row) => row.querySelector('time')?.dateTime).sort()).toEqual([first, second])
    const activityLabels = rows.map((row) => row.getAttribute('aria-description'))
    expect(new Set(activityLabels).size).toBe(2)
    expect(activityLabels.every((label) => label?.startsWith('Last active '))).toBe(true)
    expect(screen.getByText('No valid date').closest('button')?.querySelector('time')).toBeNull()
  })

  it('filters the current workspace instantly by title substring', () => {
    renderDrawer()
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'login' },
    })
    expect(screen.getByText('Fix login bug')).toBeDefined()
    expect(screen.queryByText('Write docs')).toBeNull()
  })

  it('waits for IME commit and cancels a superseded content search', async () => {
    const onSearch = vi.fn<SessionDrawerProps['onSearch']>().mockResolvedValue({ items: [] })
    renderDrawer({ onSearch })
    const input = screen.getByLabelText('Search sessions by title or content')
    fireEvent.compositionStart(input)
    fireEvent.change(input, { target: { value: 'pin' } })
    expect(onSearch).not.toHaveBeenCalled()
    fireEvent.compositionEnd(input, { target: { value: '拼' } })
    expect(onSearch).toHaveBeenCalledTimes(1)
    const signal = onSearch.mock.calls[0]![1]
    fireEvent.change(input, { target: { value: '拼音' } })
    expect(signal.aborted).toBe(true)
    fireEvent.change(input, { target: { value: '拼音输入' } })
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(2))
    expect(onSearch.mock.calls[1]?.[0]).toBe('拼音输入')
  })

  it('starts host content search immediately and surfaces other-workspace matches', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[2]] })
    renderDrawer({ onSearch })
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('note', expect.any(AbortSignal)))
    await waitFor(() => expect(screen.getByText('Other workspace note')).toBeDefined())
    await waitFor(() => expect(screen.getAllByText('Beta').length).toBeGreaterThan(0))
    expect(screen.getByText('Content matches')).toBeDefined()
  })

  it('surfaces host content matches without the retired grouping toggle', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[2]] })
    renderDrawer({ onSearch })
    expect(screen.queryByTitle('Show sessions grouped by workspace')).toBeNull()
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })
    expect(await screen.findByText('Other workspace note')).toBeDefined()
    expect(onSearch).toHaveBeenCalledWith('note', expect.any(AbortSignal))
    expect(screen.getByText('Content matches')).toBeDefined()
  })

  it('keeps search results uncluttered and restores workspace controls after clearing the query', () => {
    renderDrawer()
    const search = screen.getByLabelText('Search sessions by title or content')
    const results = document.querySelector<HTMLElement>('.dsh-session-switcher__results')!
    results.scrollTop = 500
    fireEvent.change(search, { target: { value: 'login' } })
    expect(results.scrollTop).toBe(0)
    expect(screen.getByText('Fix login bug')).toBeDefined()
    expect(screen.queryByText('Write docs')).toBeNull()
    expect(
      screen
        .getByText('Fix login bug')
        .compareDocumentPosition(screen.getByRole('group', { name: 'Workspaces' })) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    fireEvent.change(search, { target: { value: 'no matching session' } })
    expect(screen.getAllByText('No sessions match this search.')).toHaveLength(1)
    fireEvent.change(search, { target: { value: '' } })
    expect(screen.getByRole('group', { name: 'Workspaces' })).toBeDefined()
    expect(screen.getByText('Write docs')).toBeDefined()
  })

  it('surfaces the active session when only its content matches the query', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[0]] })
    renderDrawer({ onSearch })
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'a word from its conversation' },
    })

    await waitFor(() =>
      expect(onSearch).toHaveBeenCalledWith('a word from its conversation', expect.any(AbortSignal)),
    )
    expect(await screen.findByText('Fix login bug')).toBeDefined()
    expect(screen.getByText('Content matches')).toBeDefined()
  })

  it('explains when the host search returned only its first 20 matches', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[2]], searchHasMore: true })
    renderDrawer({ onSearch })
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('note', expect.any(AbortSignal)))
    expect(await screen.findByText(/Only the first 20 are shown/u)).toBeDefined()
    expect(screen.getByText('Other workspace note')).toBeDefined()
  })

  it('does not show the bounded-search notice when the host reports a complete result window', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[2]], searchHasMore: false })
    renderDrawer({ onSearch })
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })

    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('note', expect.any(AbortSignal)))
    await waitFor(() => expect(screen.getByText('Other workspace note')).toBeDefined())
    expect(screen.queryByText(/Only the first 20 are shown/u)).toBeNull()
  })

  it('keeps a pasted search query inside the session.search wire contract', async () => {
    const onSearch = vi.fn().mockResolvedValue({ items: [] })
    renderDrawer({ onSearch })
    const input = screen.getByLabelText('Search sessions by title or content')

    // The host refuses a query over 500 UTF-16 code units or one carrying a NUL
    // with `bad-request`, so the field and the request must both stay inside the
    // wire contract instead of sending text the host can only reject.
    fireEvent.change(input, { target: { value: `${'x'.repeat(600)}\u0000tail` } })

    await waitFor(() => expect(onSearch).toHaveBeenCalled())
    const sent = onSearch.mock.calls.at(-1)?.[0] as string
    expect(sent).toHaveLength(500)
    expect(sent).not.toContain('\u0000')

    // Truncation must not cut a surrogate pair in half: the leading 499 units
    // plus an astral character would be 501, so the whole pair is dropped.
    fireEvent.change(input, { target: { value: `${'y'.repeat(499)}\u{1f600}` } })
    await waitFor(() => expect(onSearch).toHaveBeenCalledTimes(2))
    expect(onSearch.mock.calls.at(-1)?.[0]).toBe('y'.repeat(499))
  })

  it('reports an unavailable content search instead of an empty result set', async () => {
    const onSearch = vi.fn().mockRejectedValue(new Error('the host index is disabled'))
    renderDrawer({ onSearch })
    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })

    // A refused content search is not "no sessions match": the host never
    // answered. The name filter above still applies, so the notice explains
    // which half of the search produced nothing.
    await waitFor(() => expect(onSearch).toHaveBeenCalledWith('note', expect.any(AbortSignal)))
    const notice = await screen.findByRole('status')
    expect(notice.textContent).toContain('Content search is unavailable')
  })

  it('defaults to last-updated ordering and can switch to manual order', () => {
    renderDrawer()
    const titles = (): (string | null)[] =>
      Array.from(
        screen.getAllByRole('list')[0]?.querySelectorAll('.dsh-session-item__copy strong') ?? [],
      ).map((node) => node.textContent)
    expect(titles()).toEqual(['Write docs', 'Fix login bug'])
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))
    expect(titles()).toEqual(['Fix login bug', 'Write docs'])
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by last updated' }))
    expect(titles()).toEqual(['Write docs', 'Fix login bug'])
  })

  it('pins the active blank New Session row before stale manual order', () => {
    const blank = session({
      id: 'blank',
      title: 'New Session',
      blank: true,
      status: 'idle',
      updatedAt: '2026-01-06T00:00:00.000Z',
    })
    renderDrawer({
      sessions: [sessions[0]!, blank, sessions[1]!],
      activeSessionId: 'blank',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))
    const titles = Array.from(
      screen.getAllByRole('list')[0]?.querySelectorAll('.dsh-session-item__copy strong') ?? [],
    ).map((node) => node.textContent)
    expect(titles).toEqual(['New Session', 'Fix login bug', 'Write docs'])
  })

  it('keeps the sort control beside the new-session action', () => {
    renderDrawer()
    const sort = screen.getByTitle('Sort: last updated. Switch to manual.')
    const create = screen.getByRole('button', { name: 'New Session' })

    expect(sort.parentElement).toBe(create.parentElement)
    expect(sort.parentElement?.classList.contains('dsh-session-switcher__panel-actions')).toBe(true)
  })

  it('hides subagent children from the root conversation picker', () => {
    const subagent = session({
      id: 'child',
      title: 'Inspect the project layout',
      origin: 'subagent',
      parentSessionId: 's1',
      updatedAt: '2026-01-06T00:00:00.000Z',
    })
    renderDrawer({ sessions: [...sessions, subagent] })
    expect(screen.getByText('Fix login bug')).toBeDefined()
    expect(screen.getByText('Write docs')).toBeDefined()
    expect(screen.queryByText('Inspect the project layout')).toBeNull()
  })

  it('hides the active session when it is a subagent child', () => {
    const subagent = session({
      id: 'child',
      title: 'Inspect the project layout',
      origin: 'subagent',
      parentSessionId: 's1',
    })
    renderDrawer({ sessions: [...sessions, subagent], activeSessionId: 'child' })
    // Even while a subagent conversation is open, the root picker stays clean:
    // only user-facing root sessions are listed, so switching back to the
    // parent is one click away.
    expect(screen.getByText('Fix login bug')).toBeDefined()
    expect(screen.getByText('Write docs')).toBeDefined()
    expect(screen.queryByText('Inspect the project layout')).toBeNull()
  })

  it('opens an existing root session when no session is active yet', () => {
    const onOpen = vi.fn()
    renderDrawer({ activeSessionId: undefined, onOpen })

    const sessionButton = screen.getByText('Fix login bug').closest('button')
    expect(sessionButton).not.toBeNull()
    fireEvent.click(sessionButton!)

    expect(onOpen).toHaveBeenCalledWith('s1')
  })

  it('marks a session through the last observed turn', () => {
    const onMarkReading = vi.fn()
    renderDrawer({
      onMarkReading,
      sessions: sessions.map((row) => ({ ...row, reading: { unread: true, throughTurn: 3 } })),
    })
    openActions('Fix login bug')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as read' }))
    expect(onMarkReading).toHaveBeenCalledWith('s1', false, 3)
  })

  it('opens a session rename dialog, warns about a duplicate, and saves the edited title', async () => {
    const onRename = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onRename })

    openActions('Fix login bug')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Fix login bug' }))
    const input = screen.getByLabelText('Session name')
    fireEvent.change(input, { target: { value: 'Write docs' } })

    expect(screen.getByText('Another session in this workspace already uses this name.')).toBeDefined()
    fireEvent.change(input, { target: { value: 'Rename me' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onRename).toHaveBeenCalledWith('s1', 'Rename me'))
    expect(screen.queryByRole('dialog', { name: 'Rename session' })).toBeNull()
  })

  it('scopes a rename conflict warning to the renamed session workspace', async () => {
    const peer = session({ id: 's4', title: 'Beta notes', workspaceId: 'w2' })
    const onSearch = vi.fn().mockResolvedValue({ items: [sessions[2]!] })
    renderDrawer({ sessions: [...sessions, peer], onSearch })

    fireEvent.change(screen.getByLabelText('Search sessions by title or content'), {
      target: { value: 'note' },
    })
    await waitFor(() => expect(screen.getByText('Other workspace note')).toBeDefined())

    openActions('Other workspace note')
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Other workspace note' }))
    const input = screen.getByLabelText('Session name')

    // "Write docs" only exists in Alpha; Beta has no such title.
    fireEvent.change(input, { target: { value: 'Write docs' } })
    expect(screen.queryByText('Another session in this workspace already uses this name.')).toBeNull()

    // "Beta notes" does live in Beta, the workspace this row belongs to.
    fireEvent.change(input, { target: { value: 'Beta notes' } })
    expect(screen.getByText('Another session in this workspace already uses this name.')).toBeDefined()
  })

  it('reveals the selected workspace and requires confirmation before removing it', async () => {
    const onRemoveWorkspace = vi.fn().mockResolvedValue(undefined)
    const onRevealWorkspace = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onRemoveWorkspace, onRevealWorkspace })
    const more = screen.getByRole('button', { name: 'More actions for Alpha' })
    fireEvent.click(more)
    expect(screen.queryByRole('menuitem', { name: /Archive all/ })).toBeNull()
    expect(screen.queryByText('Copy session ID')).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Show in folder' }))
    expect(onRevealWorkspace).toHaveBeenCalledWith('w1')
    const remove = (): HTMLElement => {
      fireEvent.click(more)
      fireEvent.click(screen.getByRole('menuitem', { name: 'Delete workspace Alpha' }))
      return screen.getByRole('alertdialog', { name: 'Delete workspace' })
    }
    fireEvent.click(within(remove()).getByRole('button', { name: 'Cancel' }))
    expect(onRemoveWorkspace).not.toHaveBeenCalled()
    const dialog = within(remove())
    expect(dialog.getByText(/Ungrouped/)).toBeDefined()
    fireEvent.click(dialog.getByRole('button', { name: 'Delete workspace' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onRemoveWorkspace).toHaveBeenCalledWith('w1')
  })

  it('dismisses the switcher on Escape and returns focus to its trigger', () => {
    const onOpenChange = vi.fn()
    renderDrawer({ open: true, showTrigger: true, onOpenChange })
    const trigger = screen.getByRole('button', { name: 'Switch session: Fix login bug' })
    trigger.focus()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('returns focus to the alternate opener when the desktop trigger is hidden', () => {
    const opener = document.createElement('button')
    document.body.append(opener)
    opener.focus()
    const onOpenChange = vi.fn()
    const view = renderDrawer({
      open: true,
      showTrigger: true,
      onOpenChange,
      fallbackFocusRef: { current: opener },
    })
    const trigger = screen.getByRole('button', { name: 'Switch session: Fix login bug' })
    trigger.style.display = 'none'
    screen.getByRole('dialog', { name: 'Sessions' }).focus()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(onOpenChange).toHaveBeenCalledWith(false)
    expect(document.activeElement).toBe(opener)
    view.unmount()
    opener.remove()
  })

  it('dismisses the switcher when the pointer goes elsewhere', () => {
    const onOpenChange = vi.fn()
    renderDrawer({ open: true, onOpenChange })

    fireEvent.pointerDown(document.body)

    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('closes the switcher when its own trigger is pressed again', () => {
    renderDrawer({ open: undefined, showTrigger: true })
    const trigger = screen.getByRole('button', { name: 'Switch session: Fix login bug' })
    fireEvent.click(trigger)
    expect(trigger.getAttribute('aria-expanded')).toBe('true')

    // A real press is pointerdown then click. The layer only owns the panel, so
    // the pointerdown on the trigger reads as an outside press and closes the
    // switcher; the click then toggles it back open, and the trigger can never
    // close what it opened.
    fireEvent.pointerDown(trigger)
    fireEvent.click(trigger)

    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('lets Escape dismiss the rename dialog before the switcher', () => {
    const onOpenChange = vi.fn()
    const onRename = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ open: true, onOpenChange, onRename })

    const trigger = openActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Fix login bug' }))
    expect(screen.getByRole('dialog', { name: 'Rename session' })).toBeDefined()

    fireEvent.keyDown(document, { key: 'Escape' })

    // The dialog is the innermost layer: the switcher underneath survives.
    expect(screen.queryByRole('dialog', { name: 'Rename session' })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(onRename).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps a pointer inside the rename dialog from dismissing the switcher', () => {
    const onOpenChange = vi.fn()
    renderDrawer({ open: true, onOpenChange })

    openActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Fix login bug' }))
    fireEvent.pointerDown(screen.getByLabelText('Session name'))

    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Rename session' })).toBeDefined()
  })

  it('switches workspaces through their rows and exposes explicit status badges', () => {
    renderDrawer()
    expect(screen.queryByTitle('Show sessions grouped by workspace')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Beta1' }))
    expect(screen.getByText('Other workspace note')).toBeDefined()
    expect(screen.queryByText('Fix login bug')).toBeNull()
    expect(screen.getAllByText('Completed').length).toBeGreaterThan(0)
  })

  it('moves workspaces and sessions through host-backed drop targets', async () => {
    const onMoveWorkspace = vi.fn().mockResolvedValue(undefined)
    const onMoveSession = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onMoveWorkspace, onMoveSession })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))
    const dataTransfer = {
      effectAllowed: '',
      dropEffect: '',
      value: '',
      setData: vi.fn((_type: string, value: string) => {
        dataTransfer.value = value
      }),
      getData: vi.fn(() => dataTransfer.value),
    }
    const workspaceCards = screen.getAllByTitle('Drag to reorder workspace')
    fireEvent.dragStart(workspaceCards[1]!, { dataTransfer })
    fireEvent.drop(workspaceCards[0]!, { dataTransfer })
    await waitFor(() => expect(onMoveWorkspace).toHaveBeenCalledWith('w2', 'w1'))

    const sessionRows = screen.getAllByTitle('Drag to reorder session')
    fireEvent.dragStart(sessionRows[1]!, { dataTransfer })
    fireEvent.drop(sessionRows[0]!, { dataTransfer })
    await waitFor(() => expect(onMoveSession).toHaveBeenCalledWith('w1', 's2', 's1'))
  })

  it('reports a rejected session move instead of dropping it silently', async () => {
    const onMoveSession = vi.fn().mockRejectedValue(new Error('Session order is stale.'))
    renderDrawer({ onMoveSession })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))

    const dataTransfer = createDataTransfer()
    const sessionRows = screen.getAllByTitle('Drag to reorder session')
    fireEvent.dragStart(sessionRows[1]!, { dataTransfer })
    fireEvent.drop(sessionRows[0]!, { dataTransfer })

    await waitFor(() => expect(onMoveSession).toHaveBeenCalledWith('w1', 's2', 's1'))
    expect((await screen.findByRole('alert')).textContent).toBe('Session order is stale.')
  })

  it('reports a rejected workspace move instead of dropping it silently', async () => {
    const onMoveWorkspace = vi.fn().mockRejectedValue(new Error('Workspace order is stale.'))
    renderDrawer({ onMoveWorkspace })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))

    const dataTransfer = createDataTransfer()
    const workspaceCards = screen.getAllByTitle('Drag to reorder workspace')
    fireEvent.dragStart(workspaceCards[1]!, { dataTransfer })
    fireEvent.drop(workspaceCards[0]!, { dataTransfer })

    await waitFor(() => expect(onMoveWorkspace).toHaveBeenCalledWith('w2', 'w1'))
    expect((await screen.findByRole('alert')).textContent).toBe('Workspace order is stale.')
  })

  it('falls back to a translated message when a move rejects without an Error', async () => {
    const onMoveSession = vi.fn().mockRejectedValue('nope')
    renderDrawer({ onMoveSession })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))

    const dataTransfer = createDataTransfer()
    const sessionRows = screen.getAllByTitle('Drag to reorder session')
    fireEvent.dragStart(sessionRows[1]!, { dataTransfer })
    fireEvent.drop(sessionRows[0]!, { dataTransfer })

    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Unable to reorder.'))
  })

  it('cycles Tab in both directions inside the top rename dialog above the switcher', () => {
    renderDrawer({ open: true })

    const trigger = openActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Fix login bug' }))
    const dialog = screen.getByRole('dialog', { name: 'Rename session' })
    const input = within(dialog).getByLabelText('Session name')
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    const save = within(dialog).getByRole('button', { name: 'Save' })

    input.focus()
    expect(fireEvent.keyDown(input, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(cancel)
    expect(fireEvent.keyDown(cancel, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(save)
    expect(fireEvent.keyDown(save, { key: 'Tab' })).toBe(false)
    expect(document.activeElement).toBe(input)
    expect(fireEvent.keyDown(input, { key: 'Tab', shiftKey: true })).toBe(false)
    expect(document.activeElement).toBe(save)

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: 'Rename session' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Sessions' })).toBeDefined()
    expect(document.activeElement).toBe(trigger)
  })

  it('returns focus to the renamed row after the rename dialog closes', () => {
    renderDrawer()

    const trigger = openActions()
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename session Fix login bug' }))
    const input = screen.getByLabelText('Session name')
    expect(document.activeElement).toBe(input)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog', { name: 'Rename session' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('clears a reported move failure once a later move succeeds', async () => {
    const onMoveSession = vi
      .fn()
      .mockRejectedValueOnce(new Error('Session order is stale.'))
      .mockResolvedValue(undefined)
    renderDrawer({ onMoveSession })
    fireEvent.click(screen.getByRole('button', { name: 'Sort sessions by manual order' }))

    const dataTransfer = createDataTransfer()
    const dragSecondOntoFirst = (): void => {
      const sessionRows = screen.getAllByTitle('Drag to reorder session')
      fireEvent.dragStart(sessionRows[1]!, { dataTransfer })
      fireEvent.drop(sessionRows[0]!, { dataTransfer })
    }
    dragSecondOntoFirst()
    await waitFor(() => expect(screen.getByRole('alert')).toBeDefined())

    dragSecondOntoFirst()
    await waitFor(() => expect(onMoveSession).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('workspace folder picker', () => {
  afterEach(() => cleanup())
  it('does not expose the retired folder picker inside the session browser', () => {
    const onAddWorkspace = vi.fn()
    renderDrawer({ onAddWorkspace })
    expect(screen.queryByRole('button', { name: 'Add folder to workspace' })).toBeNull()
    expect(onAddWorkspace).not.toHaveBeenCalled()
  })
  it('keeps workspace navigation available without a folder picker', () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('button', { name: 'Beta1' }))
    expect(screen.getByText('Other workspace note')).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Add folder to workspace' })).toBeNull()
  })
})

afterEach(() => cleanup())

it.each([false, true])('gates archived restore on advertised support: %s', async (canRestoreSessions) => {
  const onRestore = vi.fn().mockResolvedValue(undefined)
  renderDrawer({
    canRestoreSessions,
    onRestore,
    archivedSessions: [session({ id: 'old', title: 'Archived chat' })],
  })
  chooseArchiveFilter('all')
  const button = await screen.findByRole('button', { name: 'Unarchive session Archived chat' })
  const archive = screen.getByRole('button', { name: 'Archive session Fix login bug' })
  const archiveBox = archive.querySelector('svg rect')
  expect(archiveBox).not.toBeNull()
  expect(button.querySelector('svg rect')?.outerHTML).toBe(archiveBox?.outerHTML)
  expect(button.querySelector('svg')?.innerHTML).not.toBe(archive.querySelector('svg')?.innerHTML)
  expect((button as HTMLButtonElement).disabled).toBe(!canRestoreSessions)
  fireEvent.click(button)
  expect(onRestore).toHaveBeenCalledTimes(canRestoreSessions ? 1 : 0)
})

it.each([false, true])('offers permanent deletion in each filter when available: %s', async (available) => {
  const onDelete = vi.fn().mockResolvedValue(undefined)
  renderDrawer({
    browseWorkspaces: vi.fn().mockResolvedValue({ items: [] }),
    canDeleteSessions: available,
    onDelete,
    archivedSessions: [session({ id: 'old', title: 'Archived chat' })],
  })
  const action = 'Permanently delete session Archived chat'
  const normalAction = 'Permanently delete session Fix login bug'
  expect(screen.queryByRole('button', { name: 'More actions for Archived chat' })).toBeNull()
  openActions()
  const normalButton = screen.queryByRole('menuitem', { name: normalAction })
  expect(normalButton !== null).toBe(available)
  if (normalButton !== null) {
    fireEvent.click(normalButton)
    expect(screen.getByRole('alertdialog').textContent).toContain('Fix login bug')
    expect(onDelete).not.toHaveBeenCalled()
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(onDelete).toHaveBeenCalledExactlyOnceWith('s1')
    onDelete.mockClear()
  } else fireEvent.keyDown(document, { key: 'Escape' })
  chooseArchiveFilter('all')
  expect(await screen.findByText('Archived chat')).toBeDefined()
  openActions('Archived chat')
  expect(screen.queryByRole('menuitem', { name: action }) !== null).toBe(available)
  fireEvent.keyDown(document, { key: 'Escape' })
  openActions()
  expect(screen.queryByRole('menuitem', { name: normalAction }) !== null).toBe(available)
  fireEvent.keyDown(document, { key: 'Escape' })
  chooseArchiveFilter('archived')
  expect(await screen.findByText('Archived chat')).toBeDefined()
  expect(screen.queryByRole('button', { name: 'More actions for Fix login bug' })).toBeNull()
  openActions('Archived chat')
  const button = screen.queryByRole('menuitem', { name: action })
  if (!available) {
    expect(button).toBeNull()
    return
  }
  expect(button).not.toBeNull()
  fireEvent.click(button!)
  const dialog = screen.getByRole('alertdialog', { name: 'Permanently delete session' })
  expect(onDelete).not.toHaveBeenCalled()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
  await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  expect(onDelete).toHaveBeenCalledExactlyOnceWith('old')
})

describe('session archive failures', () => {
  it('explains how to archive a session with active work in the drawer', async () => {
    const onArchive = vi
      .fn()
      .mockRejectedValue(new Error('The DSH instance is busy. DSH code: workspace-session-active.'))
    renderDrawer({ onArchive })
    fireEvent.click(screen.getByRole('button', { name: 'Archive session Fix login bug' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This session still has active work. Stop it before archiving.',
    )
  })

  it('shows the upstream active-session rejection and releases the row action', async () => {
    const message = "cannot archive session 's1': the session is active (turn)"
    const onArchive = vi.fn().mockRejectedValue(new Error(message))
    renderDrawer({ onArchive })

    const archiveButton = screen.getByRole('button', { name: 'Archive session Fix login bug' })
    fireEvent.click(archiveButton)

    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(screen.getByText('Fix login bug')).toBeDefined()
    await waitFor(() => expect(archiveButton.hasAttribute('disabled')).toBe(false))
  })

  it('shows an ordinary RPC error instead of silently keeping the session', async () => {
    const message = 'The workspace archive request failed.'
    const onArchive = vi.fn().mockRejectedValue(new Error(message))
    renderDrawer({ onArchive })

    fireEvent.click(screen.getByRole('button', { name: 'Archive session Fix login bug' }))

    expect((await screen.findByRole('alert')).textContent).toContain(message)
    expect(screen.getByText('Fix login bug')).toBeDefined()
  })

  it('uses the existing archive error translation when rejection has no message', async () => {
    const onArchive = vi.fn().mockRejectedValue('rejected')
    renderDrawer({ onArchive })

    fireEvent.click(screen.getByRole('button', { name: 'Archive session Fix login bug' }))

    expect((await screen.findByRole('alert')).textContent).toContain('Unable to archive session.')
  })

  it('continues to show restore failures in the archived section', async () => {
    const onRestore = vi.fn().mockRejectedValue(new Error('The restore RPC failed.'))
    renderDrawer({
      canRestoreSessions: true,
      onRestore,
      archivedSessions: [session({ id: 'old', title: 'Archived chat' })],
    })

    chooseArchiveFilter('all')
    fireEvent.click(await screen.findByRole('button', { name: 'Unarchive session Archived chat' }))

    expect((await screen.findByRole('alert')).textContent).toContain('The restore RPC failed.')
  })
})

describe('archived rows in the current workspace browser', () => {
  it.each(['all', 'archived'] as const)(
    'unarchives instead of archiving with the %s filter',
    async (filter) => {
      const onArchive = vi.fn().mockResolvedValue(undefined)
      const onRestore = vi.fn().mockResolvedValue(undefined)
      const onOpen = vi.fn()
      const onOpenInEditor = vi.fn()
      renderDrawer({
        browseWorkspaces: vi.fn().mockResolvedValue({ items: [] }),
        canRestoreSessions: true,
        archivedSessions: [session({ id: 'old', title: 'Archived chat' })],
        onArchive,
        onRestore,
        onOpen,
        onOpenInEditor,
      })

      chooseArchiveFilter(filter)
      const restore = await screen.findByRole('button', { name: 'Unarchive session Archived chat' })
      const row = restore.closest('li')
      if (row === null) throw new Error('Archived conversation row is missing.')
      expect(row.dataset.archived).toBe('true')
      expect(within(row).getByText('Archived', { exact: true })).toBeDefined()
      expect(row.draggable).toBe(false)
      expect(screen.queryByRole('button', { name: 'Archive session Archived chat' })).toBeNull()
      openActions('Archived chat')
      expect(screen.queryByRole('menuitem', { name: 'Rename session Archived chat' })).toBeNull()
      expect(screen.queryByRole('menuitem', { name: 'Open Archived chat in the editor area' })).toBeNull()
      fireEvent.keyDown(document, { key: 'Escape' })
      fireEvent.click(within(row).getByTitle('Unarchive to continue this conversation.'))
      expect(onOpen).not.toHaveBeenCalled()
      expect(onOpenInEditor).not.toHaveBeenCalled()

      fireEvent.click(restore)
      await waitFor(() => expect(onRestore).toHaveBeenCalledWith('old'))
      expect(onArchive).not.toHaveBeenCalled()
      if (filter === 'all') {
        const normal = screen.getByText('Fix login bug').closest('li')
        expect(normal?.dataset.archived).toBe('false')
        expect(screen.getByRole('button', { name: 'Archive session Fix login bug' })).toBeDefined()
      }
    },
  )

  it('locks row actions during unarchive and shows a refused request with a retry', async () => {
    let rejectRestore!: (reason: Error) => void
    const pending = new Promise<void>((_resolve, reject) => {
      rejectRestore = reject
    })
    const onRestore = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined)
    const onArchive = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      browseWorkspaces: vi.fn().mockResolvedValue({ items: [] }),
      canRestoreSessions: true,
      archivedSessions: [session({ id: 'old', title: 'Archived chat' })],
      onRestore,
      onArchive,
    })
    chooseArchiveFilter('all')
    const restore = await screen.findByRole('button', { name: 'Unarchive session Archived chat' })
    fireEvent.click(restore)
    expect(restore.hasAttribute('disabled')).toBe(true)
    const archive = screen.getByRole('button', { name: 'Archive session Fix login bug' })
    expect(archive.hasAttribute('disabled')).toBe(true)
    fireEvent.click(restore)
    fireEvent.click(archive)
    expect(onRestore).toHaveBeenCalledTimes(1)
    expect(onArchive).not.toHaveBeenCalled()

    rejectRestore(new Error('Unarchive request refused.'))
    expect((await screen.findByRole('alert')).textContent).toContain('Unarchive request refused.')
    await waitFor(() => expect(restore.hasAttribute('disabled')).toBe(false))
    fireEvent.click(restore)
    await waitFor(() => expect(onRestore).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
