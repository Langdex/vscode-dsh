import { describe, expect, it } from 'vitest'
import type { SessionSummary, WorkspaceSummary } from '@dsh-vscode/domain'
import { parseLinkedSessionLookup, resolveScheduleSessionLink } from './session-link.js'

const session: SessionSummary = {
  id: 'session-one',
  workspaceId: 'workspace-one',
  title: 'Planning conversation',
  blank: false,
  status: 'idle',
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-01T00:00:00.000Z',
}

const workspace: WorkspaceSummary = {
  id: 'workspace-one',
  name: 'Current workspace',
  sessionIds: ['session-one'],
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
  sessionCount: 1,
}

describe('resolveScheduleSessionLink', () => {
  it('exposes only a loaded, current-workspace, unarchived Session', () => {
    expect(resolveScheduleSessionLink('session-one', 'ready', [session], [workspace], [])).toEqual({
      status: 'available',
      title: 'Planning conversation',
    })
  })

  it('uses the Session id if its title is empty', () => {
    expect(
      resolveScheduleSessionLink('session-one', 'ready', [{ ...session, title: '  ' }], [workspace], []),
    ).toEqual({ status: 'available', title: 'session-one' })
  })

  it('blocks archived, missing and unconfirmed Workspace membership', () => {
    expect(
      resolveScheduleSessionLink('session-one', 'ready', [session], [workspace], ['session-one']),
    ).toEqual({
      status: 'archived',
    })
    expect(resolveScheduleSessionLink('session-missing', 'ready', [session], [workspace], [])).toEqual({
      status: 'missing',
    })
    expect(
      resolveScheduleSessionLink('session-one', 'ready', [session], [{ ...workspace, sessionIds: [] }], []),
    ).toEqual({ status: 'missing' })
    expect(resolveScheduleSessionLink('session-one', 'ready', [session], [], [])).toEqual({
      status: 'missing',
    })
  })

  it('does not infer availability from stale rows while metadata is loading or failed', () => {
    expect(resolveScheduleSessionLink('session-one', 'loading', [session], [workspace], [])).toEqual({
      status: 'loading',
    })
    expect(resolveScheduleSessionLink('session-one', 'error', [session], [workspace], [])).toEqual({
      status: 'error',
    })
  })
})

describe('parseLinkedSessionLookup', () => {
  it('returns the original workspace metadata for a located Session', () => {
    expect(
      parseLinkedSessionLookup(
        {
          status: 'available',
          title: '  Remote review  ',
          workspaceId: ' workspace-two ',
          workspaceName: ' Other project ',
        },
        'remote-session',
      ),
    ).toEqual({
      status: 'available',
      title: 'Remote review',
      preview: { workspaceId: 'workspace-two', workspaceName: 'Other project' },
    })
  })

  it('falls back to the Session id for an empty title', () => {
    expect(
      parseLinkedSessionLookup(
        {
          status: 'available',
          title: '   ',
          workspaceId: 'workspace-two',
          workspaceName: 'Other project',
        },
        'remote-session',
      ),
    ).toEqual({
      status: 'available',
      title: 'remote-session',
      preview: { workspaceId: 'workspace-two', workspaceName: 'Other project' },
    })
  })

  it('preserves archived and missing results', () => {
    expect(parseLinkedSessionLookup({ status: 'archived' }, 'remote-session')).toEqual({
      status: 'archived',
    })
    expect(parseLinkedSessionLookup({ status: 'missing' }, 'remote-session')).toEqual({
      status: 'missing',
    })
  })

  it.each([
    null,
    [],
    'available',
    {},
    { status: 'available' },
    { status: 'available', title: 'Task', workspaceId: '', workspaceName: 'Other' },
    { status: 'available', title: 'Task', workspaceId: 'workspace-two', workspaceName: '   ' },
    { status: 'available', title: 'Task', workspaceId: 2, workspaceName: 'Other' },
    { status: 'unknown' },
  ])('rejects a malformed or unknown lookup response %#', (value) => {
    expect(parseLinkedSessionLookup(value, 'remote-session')).toEqual({ status: 'error' })
  })
})
