// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import type { WorkspaceSummary } from '@dsh-vscode/domain'
import { afterEach, expect, it, vi } from 'vitest'
import type { AppStore } from '../../app/store.js'
import { WorkspaceBrowserGroups } from './WorkspaceBrowserGroups.js'

afterEach(cleanup)

it('opens only Ungrouped for an ungrouped session and keeps manual toggles and search available', async () => {
  const request = vi.fn<AppStore['workspaceBrowser']>(() => Promise.resolve({ items: [] }))
  const groups = (activeWorkspaceId?: string, query = ''): ReactElement => (
    <WorkspaceBrowserGroups
      open
      request={request}
      activeWorkspaceId={activeWorkspaceId}
      workspaces={[{ id: 'current', name: 'Project', sessionCount: 1, createdAt: '', updatedAt: '' }]}
      query={query}
      archiveFilter="hide"
      renderHeader={(workspace, disclosure) => (
        <button aria-expanded={disclosure.expanded} onClick={disclosure.onToggle}>
          {workspace.name}
        </button>
      )}
      renderCurrent={() => null}
      renderUngrouped={() => <span>Loose session</span>}
      onCreate={() => undefined}
    />
  )
  const view = render(groups())
  await waitFor(() => expect(request).toHaveBeenCalledWith('list'))
  const project = screen.getByRole('button', { name: 'Project' })
  const loose = screen.getByRole('button', { name: 'Ungrouped' })
  expect(project.getAttribute('aria-expanded')).toBe('true')
  view.rerender(groups(''))
  expect(project.getAttribute('aria-expanded')).toBe('false')
  expect(loose.getAttribute('aria-expanded')).toBe('true')
  view.rerender(groups('', 'match'))
  expect(project.getAttribute('aria-expanded')).toBe('true')
  view.rerender(groups('current'))
  expect(loose.getAttribute('aria-expanded')).toBe('false')
  view.rerender(groups(''))
  fireEvent.click(project)
  expect(project.getAttribute('aria-expanded')).toBe('true')
})

it('switches the ungrouped folder icon when collapsed and reopened', async () => {
  render(
    <WorkspaceBrowserGroups
      open
      request={() => Promise.resolve({ items: [] })}
      workspaces={[]}
      query=""
      archiveFilter="all"
      renderHeader={(workspace) => workspace.name}
      renderCurrent={() => null}
      renderUngrouped={() => <span>Loose session</span>}
      onCreate={() => undefined}
    />,
  )
  const toggle = await screen.findByRole('button', { name: 'Ungrouped' })
  const folder = (): string => toggle.querySelector('svg:not(.dsh-workspace-browser__chevron)')!.innerHTML
  const opened = folder()
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(folder()).not.toBe(opened)
  fireEvent.click(toggle)
  expect(folder()).toBe(opened)
})

it('requests the workspace path on demand and dismisses it on movement, click or exit', async () => {
  const request = vi.fn<AppStore['workspaceBrowser']>((action, workspaceId) =>
    Promise.resolve(
      action === 'list'
        ? { items: [{ id: 'remote', name: 'Remote project' }] }
        : workspaceId === 'current'
          ? { absolutePath: 'C:\\fixture\\current' }
          : {},
    ),
  )
  render(
    <WorkspaceBrowserGroups
      open
      request={request}
      workspaces={[{ id: 'current', name: 'Current project', sessionCount: 0, createdAt: '', updatedAt: '' }]}
      query=""
      archiveFilter="all"
      renderHeader={(workspace) => workspace.name}
      renderCurrent={() => null}
      onCreate={() => undefined}
    />,
  )
  const remote = await screen.findByRole('button', { name: /Remote project/u })
  expect(request.mock.calls).toEqual([['list']])
  const current = screen.getByText('Current project')
  fireEvent.mouseEnter(current)
  fireEvent.mouseMove(current)
  expect((await screen.findByRole('tooltip')).textContent).toBe('C:\\fixture\\current')
  fireEvent.mouseMove(current)
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.mouseMove(current)
  expect(request.mock.calls.filter(([action]) => action === 'pathHint')).toHaveLength(1)
  fireEvent.mouseLeave(current)
  fireEvent.mouseEnter(current)
  await screen.findByRole('tooltip')
  fireEvent.click(current)
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.mouseLeave(current)
  fireEvent.mouseEnter(current)
  await screen.findByRole('tooltip')
  fireEvent.mouseLeave(current)
  expect(screen.queryByRole('tooltip')).toBeNull()
  fireEvent.mouseEnter(remote)
  await waitFor(() => expect(request).toHaveBeenCalledWith('pathHint', 'remote'))
  expect(screen.queryByRole('tooltip')).toBeNull()
})

it('loads other workspace titles in bounded batches and cancels on a new query', async () => {
  const projects = Array.from({ length: 8 }, (_, index) => ({
    id: 'project-' + index,
    name: 'Other ' + index,
  }))
  const request = vi.fn<AppStore['workspaceBrowser']>((action, workspaceId, _sessionId, _before, signal) => {
    if (action === 'list') return Promise.resolve({ items: projects })
    if (action !== 'sessions') return Promise.resolve({})
    if (workspaceId === 'project-5') {
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), {
          once: true,
        })
      })
    }
    return Promise.resolve({ items: [{ id: workspaceId + '-chat', title: 'Matching conversation' }] })
  })
  const controls = (query: string): ReactElement => (
    <WorkspaceBrowserGroups
      open
      request={request}
      workspaces={[]}
      query={query}
      archiveFilter="all"
      renderHeader={() => null}
      renderCurrent={() => null}
      onCreate={() => undefined}
    />
  )
  const searchMore = (): HTMLElement =>
    screen.getByRole('button', { name: 'Search session titles in more workspaces' })
  const sessionReads = (): Parameters<AppStore['workspaceBrowser']>[] =>
    request.mock.calls.filter(([action]) => action === 'sessions')
  const view = render(controls('matching'))
  await screen.findByRole('button', { name: 'Search session titles in more workspaces' })
  expect(sessionReads()).toHaveLength(0)

  fireEvent.click(searchMore())
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: /Matching conversation/u })).toHaveLength(5),
  )
  expect(sessionReads().map(([, workspaceId]) => workspaceId)).toEqual(
    projects.slice(0, 5).map(({ id }) => id),
  )

  const heading = screen.getByRole('button', { name: /^Other 0/u, expanded: true })
  const panel = document.getElementById(heading.getAttribute('aria-controls') ?? '')
  fireEvent.click(within(heading).getByText('Other 0'))
  expect(heading.getAttribute('aria-expanded')).toBe('false')
  expect(panel?.hasAttribute('inert')).toBe(true)
  fireEvent.click(within(heading).getByText('Other 0'))
  expect(heading.getAttribute('aria-expanded')).toBe('true')
  expect(panel?.hasAttribute('inert')).toBe(false)
  expect(sessionReads()).toHaveLength(5)

  fireEvent.click(searchMore())
  const signal = sessionReads().at(-1)?.[4]
  expect(signal?.aborted).toBe(false)
  view.rerender(controls('conversation'))
  expect(signal?.aborted).toBe(true)
  expect(screen.getAllByRole('button', { name: /Matching conversation/u })).toHaveLength(5)
  await waitFor(() => expect((searchMore() as HTMLButtonElement).disabled).toBe(false))
  expect(sessionReads()).toHaveLength(6)
})

it('previews history with the normal chat cards and keeps reading separate from opening the project', async () => {
  let finishSessions!: (value: unknown) => void
  const sessions = new Promise<unknown>((resolve) => {
    finishSessions = resolve
  })
  const request = vi.fn<AppStore['workspaceBrowser']>((action, _workspaceId, _sessionId, before) => {
    if (action === 'list')
      return Promise.resolve({
        items: [{ id: 'other', name: 'Other project', count: 1, canOpen: true, canPin: true }],
      })
    if (action === 'sessions') return sessions
    if (action === 'preview')
      return Promise.resolve(
        before === undefined
          ? {
              items: [
                { id: 'user-1', role: 'user', text: 'Please review the changes.' },
                { id: 'assistant-1', role: 'assistant', text: 'The **changes** look good.' },
                { id: 'tool-1', role: 'tool', text: 'Internal tool record' },
              ],
              hasMore: true,
              beforeSequence: 20,
            }
          : { items: [{ id: 'older-1', role: 'user', text: 'Earlier request.' }], hasMore: false },
      )
    return Promise.resolve({})
  })
  render(
    <WorkspaceBrowserGroups
      open
      request={request}
      workspaces={[]}
      query=""
      archiveFilter="all"
      renderHeader={() => null}
      renderCurrent={() => null}
      onCreate={() => undefined}
    />,
  )
  const project = await screen.findByRole('button', { name: /Other project/ })
  fireEvent.click(project)
  const panel = document.getElementById(project.getAttribute('aria-controls') ?? '')
  expect(screen.getByRole('status')).toBeDefined()
  expect(panel?.dataset.open).toBe('false')
  const updatedAt = '2026-01-05T12:34:00.000Z'
  act(() =>
    finishSessions({ items: [{ id: 'conversation', title: 'Review changes', archived: false, updatedAt }] }),
  )
  const row = await screen.findByRole('button', { name: /Review changes/ })
  expect(row.querySelector('time')?.dateTime).toBe(updatedAt)
  expect(row.getAttribute('aria-description')).toMatch(/^Last active /u)
  expect(row.querySelector('time > svg')).not.toBeNull()
  expect(row.querySelectorAll('svg')).toHaveLength(1)
  fireEvent.click(project)
  expect(panel?.hasAttribute('inert')).toBe(true)
  expect(screen.queryByRole('button', { name: /Review changes/ })).toBeNull()
  fireEvent.click(project)
  expect(panel?.hasAttribute('inert')).toBe(false)
  expect(request.mock.calls.filter(([action]) => action === 'sessions')).toHaveLength(1)
  fireEvent.click(await screen.findByRole('button', { name: /Review changes/ }))
  const dialog = await screen.findByRole('dialog', { name: 'Review changes' })
  const notice = document.getElementById(dialog.getAttribute('aria-describedby') ?? '')
  expect(notice?.textContent).toContain('Read-only preview')
  expect(notice?.textContent).toContain('Pin to This Window')
  await within(dialog).findByText('Please review the changes.')

  const user = within(dialog).getByRole('article', { name: 'Your message' })
  const assistant = within(dialog).getByRole('article', { name: 'Assistant' })
  expect(user.classList.contains('dsh-timeline__card--user')).toBe(true)
  expect(user.closest('.dsh-timeline__message-stack--user')).not.toBeNull()
  expect(assistant.classList.contains('dsh-timeline__card--assistant')).toBe(true)
  expect(assistant.querySelector('strong')?.textContent).toBe('changes')
  expect(within(dialog).queryByText('User')).toBeNull()
  expect(within(dialog).queryByText('Assistant')).toBeNull()
  expect(within(dialog).queryByText('Internal tool record')).toBeNull()

  fireEvent.click(within(dialog).getByRole('button', { name: 'Load earlier messages' }))
  await within(dialog).findByText('Earlier request.')
  expect(request).toHaveBeenCalledWith('preview', 'other', 'conversation', 20)
  expect(within(dialog).getAllByRole('article', { name: 'Your message' })).toHaveLength(2)
  expect(request.mock.calls.some(([action]) => action === 'open')).toBe(false)

  fireEvent.click(within(dialog).getByRole('button', { name: 'Open project in a new window and continue' }))
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Review changes' })).toBeNull())
  expect(request).toHaveBeenCalledWith('open', 'other', 'conversation')
})

it.each([
  { relation: 'parent', badge: 'Parent folder', title: 'Pin parent workspace?' },
  { relation: 'child', badge: 'Subfolder', title: 'Pin subfolder workspace?' },
] as const)('pins and creates conversations in a $relation folder', async ({ relation, badge, title }) => {
  const child: WorkspaceSummary = {
    id: 'child',
    name: 'Child project',
    sessionCount: 0,
    createdAt: '',
    updatedAt: '',
  }
  const parent: WorkspaceSummary = { ...child, id: 'parent', name: 'Parent project', pinnedFolder: relation }
  const request = vi.fn<AppStore['workspaceBrowser']>((action) =>
    Promise.resolve(
      action === 'list'
        ? {
            items: [
              {
                id: parent.id,
                name: parent.name,
                canPin: true,
                folderName: 'related-directory',
                isChildFolder: relation === 'child',
              },
              { id: 'unrelated', name: 'Unrelated project' },
            ],
          }
        : {},
    ),
  )
  const onCreate = vi.fn()
  const controls = (workspaces: readonly WorkspaceSummary[]): ReactElement => (
    <WorkspaceBrowserGroups
      open
      request={request}
      workspaces={workspaces}
      query=""
      archiveFilter="all"
      renderHeader={(workspace) => workspace.name}
      renderCurrent={(workspace) =>
        workspace.id === parent.id ? <button>Continue parent chat</button> : null
      }
      onCreate={onCreate}
    />
  )
  const view = render(controls([child]))
  const pinButton = await screen.findByRole('button', { name: 'Pin to This Window' })
  const candidate = screen.getByRole('button', { name: new RegExp('Parent project.*' + badge, 'u') })
  expect(within(candidate).getByText(badge)).toBeDefined()
  expect(screen.getAllByRole('button', { name: 'Pin to This Window' })).toEqual([pinButton])
  const unrelated = screen.getByRole('button', { name: /Unrelated project/u })
  expect(within(unrelated).queryByText('Parent folder')).toBeNull()
  expect(within(unrelated).queryByText('Subfolder')).toBeNull()
  fireEvent.click(pinButton)
  const dialog = screen.getByRole('dialog', { name: title })
  expect(within(dialog).getByText(/related-directory/)).toBeDefined()
  expect(request).not.toHaveBeenCalledWith('pin', parent.id)
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(request).not.toHaveBeenCalledWith('pin', parent.id)
  fireEvent.click(pinButton)
  await act(async () => {
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Pin to This Window' }))
    await Promise.resolve()
  })
  expect(request).toHaveBeenCalledWith('pin', parent.id)
  view.rerender(controls([child, parent]))
  const pinned = relation === 'parent' ? 'Pinned parent' : 'Pinned subfolder'
  expect(screen.getByText(pinned)).toBeDefined()
  expect(screen.queryByText(badge)).toBeNull()
  const parentAction = screen.getByRole('button', { name: 'New conversation in Parent project' })
  const others = screen.getByText('Other workspaces')
  expect(parentAction.compareDocumentPosition(others) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Continue parent chat' })).toBeDefined()
  fireEvent.click(parentAction)
  expect(onCreate).toHaveBeenCalledWith(parent.id)
  const unpinButton = screen.getByRole('button', { name: 'Unpin' })
  await act(async () => {
    fireEvent.click(unpinButton)
    await Promise.resolve()
  })
  expect(request).toHaveBeenCalledWith('unpin', parent.id)
  view.rerender(controls([child]))
  await screen.findByRole('button', { name: 'Pin to This Window' })
  expect(screen.getByText(badge)).toBeDefined()
  expect(screen.queryByRole('button', { name: 'Continue parent chat' })).toBeNull()
  expect(screen.queryByText(pinned)).toBeNull()
})

it('keeps current workspace out of Other workspaces and renders a top skeleton while loading', async () => {
  const request = vi.fn<AppStore['workspaceBrowser']>(() =>
    Promise.resolve({
      items: [
        { id: 'current-ws', name: 'vscode-dsh', current: true, canOpen: true },
        { id: 'other-ws', name: 'dsh-vscode-connect', current: false, canOpen: true },
      ],
    }),
  )
  render(
    <WorkspaceBrowserGroups
      open
      loading
      request={request}
      workspaces={[]}
      query=""
      archiveFilter="hide"
      renderHeader={(workspace) => workspace.name}
      renderCurrent={() => null}
      onCreate={() => undefined}
    />,
  )
  const currentTitle = await screen.findByText('vscode-dsh')
  const othersHeading = screen.getByText('Other workspaces')
  const otherButton = screen.getByRole('button', { name: /dsh-vscode-connect/u })
  // Current workspace placeholder sits above "Other workspaces" with loading status and never leaks into others.
  expect(currentTitle.compareDocumentPosition(othersHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(screen.getAllByText('vscode-dsh')).toHaveLength(1)
  expect(screen.getByRole('status', { name: 'Loading…' })).toBeDefined()
  expect(othersHeading.compareDocumentPosition(otherButton) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})
