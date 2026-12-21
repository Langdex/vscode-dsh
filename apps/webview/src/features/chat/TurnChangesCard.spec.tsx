// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChangeDetail } from '@dsh-vscode/domain'
import { translate } from '../../i18n.js'
import { TurnChangesCard } from './TurnChangesCard.js'
import type { TurnChangesSummary } from './turn-changes.js'

afterEach(() => {
  cleanup()
})

const SAMPLE_SUMMARY: TurnChangesSummary = {
  turn: 3,
  totalAdditions: 5,
  totalDeletions: 2,
  hasStats: true,
  hasUnsettledPending: false,
  files: [
    {
      key: 'src/a.ts',
      displayPath: 'src/a.ts',
      openPath: 'src/a.ts',
      fileName: 'a.ts',
      directory: 'src',
      additions: 2,
      deletions: 1,
      hasStats: true,
      toolDiffs: [{ path: 'src/a.ts', oldText: 'oldA\n', newText: 'newA1\nnewA2\n' }],
      canOpenDiff: true,
      canPreviewInline: true,
      unsettledPending: false,
    },
    {
      key: 'src/b.ts',
      displayPath: 'src/b.ts',
      openPath: 'src/b.ts',
      fileName: 'b.ts',
      directory: 'src',
      additions: 3,
      deletions: 1,
      hasStats: true,
      toolDiffs: [],
      changeId: 'upstream:s1:3:1',
      canOpenDiff: true,
      canPreviewInline: true,
      unsettledPending: false,
    },
  ],
}

describe('TurnChangesCard', () => {
  it('renders a collapsed summary row and opens VS Code diff when clicking a file', () => {
    const onOpenChangeDiff = vi.fn().mockResolvedValue(undefined)
    const onOpenTurnDiff = vi.fn().mockResolvedValue(undefined)
    const onOpenLink = vi.fn()

    render(
      <TurnChangesCard
        summary={SAMPLE_SUMMARY}
        onOpenChangeDiff={onOpenChangeDiff}
        onOpenTurnDiff={onOpenTurnDiff}
        onOpenLink={onOpenLink}
        t={translate}
      />,
    )

    const toggle = screen.getByRole('button', { name: /2 files changed/i })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')

    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Open diff for src/a.ts in editor' }))
    expect(onOpenTurnDiff).toHaveBeenCalledWith({
      fileName: 'a.ts',
      title: 'src/a.ts (Turn 3 Diff)',
      diffs: [{ oldText: 'oldA\n', newText: 'newA1\nnewA2\n' }],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Open diff for src/b.ts in editor' }))
    expect(onOpenChangeDiff).toHaveBeenCalledWith('upstream:s1:3:1')

    fireEvent.click(screen.getByRole('button', { name: 'Open current file src/a.ts' }))
    expect(onOpenLink).toHaveBeenCalledWith('src/a.ts')
  })

  it('toggles inline diff preview for tool diffs and lazily loads upstream change detail', async () => {
    const detail: ChangeDetail = {
      changeId: 'upstream:s1:3:1',
      sessionId: 's1',
      workspaceFolderId: 'ws-1',
      relativePath: 'src/b.ts',
      status: 'modified',
      additions: 3,
      deletions: 1,
      locations: [],
      evidence: 'filesystemObserved',
      applicationState: 'appliedObserved',
      reviewState: 'unreviewed',
      sourceIds: ['workspace/changes:12'],
      sourceInteractionIds: [],
      sourceToolCallIds: [],
      firstSeenAt: 1,
      lastSeenAt: 2,
      identity: {
        stream: 'mux',
        sessionId: 's1',
        serverSeq: 12,
        backendInstanceId: 'inst',
        connectionGeneration: 1,
      },
      diffAvailable: true,
      redactedDiff: '@@ -1,1 +1,2 @@\n-beforeB\n+afterB1\n+afterB2',
      diffTruncated: false,
    }
    const onGetChangeDetail = vi.fn().mockResolvedValue(detail)

    render(
      <TurnChangesCard
        summary={SAMPLE_SUMMARY}
        onOpenTurnDiff={vi.fn().mockResolvedValue(undefined)}
        onGetChangeDetail={onGetChangeDetail}
        t={translate}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: /2 files changed/i }))

    fireEvent.click(screen.getByRole('button', { name: 'Toggle inline diff preview for src/a.ts' }))
    expect(screen.getByText('newA1')).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Toggle inline diff preview for src/b.ts' }))
    await waitFor(() => {
      expect(onGetChangeDetail).toHaveBeenCalledWith('upstream:s1:3:1')
      expect(screen.getByText('afterB1')).toBeDefined()
    })
  })

  it('surfaces and dismisses an alert notice when opening a diff fails', async () => {
    const onOpenTurnDiff = vi.fn().mockRejectedValue(new Error('boom'))
    render(<TurnChangesCard summary={SAMPLE_SUMMARY} onOpenTurnDiff={onOpenTurnDiff} t={translate} />)

    fireEvent.click(screen.getByRole('button', { name: /2 files changed/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Open diff for src/a.ts in editor' }))

    await waitFor(() => {
      expect(screen.getByRole('alert').textContent).toContain('Could not open diff in editor.')
    })

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
