// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangeSetFile } from '@dsh-vscode/domain'

import { I18nProvider } from '../../i18n.js'
import { PendingChangesBar } from './PendingChangesBar.js'

const identity = {
  backendInstanceId: 'backend-1',
  connectionGeneration: 1,
  stream: 'mux' as const,
  sessionId: 'session-1',
  serverSeq: 1,
}

function makeChange(overrides: Partial<ChangeSetFile> = {}): ChangeSetFile {
  return {
    changeId: 'c-1',
    sessionId: 'session-1',
    workspaceFolderId: 'ws-1',
    relativePath: 'src/main.ts',
    status: 'modified',
    additions: 3,
    deletions: 1,
    locations: [{ path: 'src/main.ts' }],
    evidence: 'structuredToolSuccess',
    applicationState: 'appliedObserved',
    reviewState: 'unreviewed',
    sourceIds: ['tool-1'],
    sourceInteractionIds: [],
    sourceToolCallIds: ['tool-1'],
    firstSeenAt: 1_000,
    lastSeenAt: 1_100,
    identity,
    diffAvailable: true,
    snapshotState: 'ready',
    ...overrides,
  }
}

describe('PendingChangesBar', () => {
  afterEach(() => cleanup())

  it('hides itself when there are no unsettled non-failed live changes', () => {
    const { container } = render(
      <I18nProvider>
        <PendingChangesBar
          changes={[
            makeChange({ reviewState: 'accepted' }),
            makeChange({ changeId: 'c-2', reviewState: 'rejected' }),
            makeChange({ changeId: 'c-3', evidence: 'failed' }),
            makeChange({ changeId: 'c-4', historyOnly: true }),
          ]}
          onOpenDiff={vi.fn().mockResolvedValue(undefined)}
          onAccept={vi.fn().mockResolvedValue([])}
          onReject={vi.fn().mockResolvedValue({ items: [], reverted: [], skipped: [] })}
        />
      </I18nProvider>,
    )
    expect(container.firstChild).toBeNull()
  })

  it('groups multiple changes for the same file, opens diff, and runs accept/reject all', async () => {
    const onOpenDiff = vi.fn().mockResolvedValue(undefined)
    const onAccept = vi.fn().mockResolvedValue([])
    const onReject = vi.fn().mockResolvedValue({
      items: [],
      reverted: ['c-1', 'c-2'],
      skipped: [{ changeId: 'c-3', reason: 'no-snapshot' }],
    })
    render(
      <I18nProvider>
        <PendingChangesBar
          changes={[
            makeChange({ changeId: 'c-1', relativePath: 'src/main.ts', additions: 2, deletions: 1 }),
            makeChange({
              changeId: 'c-2',
              relativePath: 'src/main.ts',
              additions: 1,
              deletions: 0,
              lastSeenAt: 2_000,
            }),
            makeChange({
              changeId: 'c-3',
              relativePath: 'src/other.ts',
              additions: 4,
              deletions: 0,
              snapshotState: 'missing',
            }),
          ]}
          onOpenDiff={onOpenDiff}
          onAccept={onAccept}
          onReject={onReject}
        />
      </I18nProvider>,
    )

    const toggle = screen.getByRole('button', { name: /2 files with changes/u })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Open diff for src/main.ts' }))
    expect(onOpenDiff).toHaveBeenCalledWith('c-2')

    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }))
    await waitFor(() => expect(onAccept).toHaveBeenCalledWith(['c-2', 'c-1', 'c-3']))

    fireEvent.click(screen.getByRole('button', { name: 'Reject all' }))
    await waitFor(() => expect(onReject).toHaveBeenCalledWith(['c-2', 'c-1', 'c-3']))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('no snapshot'))
  })

  it('animates bar entry, list disclosure, row exit, and bar dismissal smoothly', async () => {
    const initial = [
      makeChange({ changeId: 'c-1', relativePath: 'src/a.ts' }),
      makeChange({ changeId: 'c-2', relativePath: 'src/b.ts' }),
    ]
    const props = {
      onOpenDiff: vi.fn().mockResolvedValue(undefined),
      onAccept: vi.fn().mockResolvedValue([]),
      onReject: vi.fn().mockResolvedValue({ items: [], reverted: [], skipped: [] }),
    }
    const { container, rerender } = render(
      <I18nProvider>
        <PendingChangesBar {...props} changes={initial} />
      </I18nProvider>,
    )

    const barSlot = container.querySelector('.dsh-pending-changes-slot')
    expect(barSlot).not.toBeNull()
    await waitFor(() => expect(barSlot?.getAttribute('data-open')).toBe('true'))

    const listSlot = container.querySelector('.dsh-pending-changes__list-slot')
    expect(listSlot?.getAttribute('data-open')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: /2 files with changes/u }))
    expect(listSlot?.getAttribute('data-open')).toBe('true')

    rerender(
      <I18nProvider>
        <PendingChangesBar {...props} changes={[initial[0]!]} />
      </I18nProvider>,
    )
    const exitingRow = container.querySelector('.dsh-pending-changes__row-slot--exiting')
    expect(exitingRow).not.toBeNull()
    await waitFor(() => expect(container.querySelector('.dsh-pending-changes__row-slot--exiting')).toBeNull())

    rerender(
      <I18nProvider>
        <PendingChangesBar {...props} changes={[]} />
      </I18nProvider>,
    )
    expect(container.querySelector('.dsh-pending-changes-slot--closing')).not.toBeNull()
    await waitFor(() => expect(container.querySelector('.dsh-pending-changes-slot')).toBeNull())
  })
})
