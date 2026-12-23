import { describe, expect, it, vi, type Mock } from 'vitest'
import type { Automation, AutomationAction, AutomationRepository, WorkspaceSummary } from '@dsh-vscode/domain'

import { AutomationUseCases } from '../src/use-cases/schedule-use-cases.js'

const timestamp = '2026-12-22T00:00:00.000Z'

function workspace(id: string, path?: string, sessionIds: readonly string[] = []): WorkspaceSummary {
  return {
    id,
    name: id,
    ...(path === undefined ? {} : { path }),
    sessionIds,
    createdAt: timestamp,
    updatedAt: timestamp,
    sessionCount: sessionIds.length,
  }
}

const base = {
  record: {
    id: 'task-1',
    kind: 'at',
    title: 'Task',
    prompt: 'Prompt',
    scheduledAt: '2026-12-23T09:00:00.000Z',
  },
  status: 'active',
  revision: 'rev-1',
  target: 'new_once',
  running: false,
} satisfies Automation

function taskWith(overrides: Partial<Automation> = {}, cwd?: string): Automation & { cwd?: string } {
  return { ...base, ...overrides, ...(cwd === undefined ? {} : { cwd }) }
}

const update = {
  action: 'update',
  id: 'task-1',
  revision: 'rev-1',
  title: 'Edited',
  prompt: 'Edited prompt',
} as const satisfies AutomationAction

function harness(workspaces: readonly WorkspaceSummary[]): {
  readonly catalog: Mock<AutomationRepository['catalog']>
  readonly execute: Mock<AutomationRepository['execute']>
  readonly samePath: Mock<(left: string, right: string) => boolean>
  readonly useCases: AutomationUseCases
} {
  const catalog = vi.fn<AutomationRepository['catalog']>()
  const execute = vi.fn<AutomationRepository['execute']>().mockResolvedValue('changed')
  const repo = { catalog, execute } as unknown as AutomationRepository
  const samePath = vi.fn((left: string, right: string) => left.toLowerCase() === right.toLowerCase())
  const useCases = new AutomationUseCases(repo, workspaces, samePath)
  return { catalog, execute, samePath, useCases }
}

describe('AutomationUseCases', () => {
  const workspaces = [
    workspace('workspace-a', '/work/a', ['session-a']),
    workspace('workspace-b', '/WORK/B', ['session-b']),
    workspace('workspace-no-path', undefined, ['session-no-path']),
  ]

  it('keeps identity-bound tasks distinct from directory-only tasks and permits reassignment after deletion', async () => {
    const catalog = vi
      .fn<AutomationRepository['catalog']>()
      .mockResolvedValue([taskWith({ workspaceId: 'deleted' }), taskWith({}, '/work/a')])
    const execute = vi.fn<AutomationRepository['execute']>().mockResolvedValue('changed')
    const useCases = new AutomationUseCases(
      { binding: 'workspaceId', catalog, execute },
      workspaces,
      () => true,
    )
    expect(await useCases.catalog()).toEqual([{ ...base, workspaceId: 'deleted' }])
    expect(await useCases.execute({ ...update, target: 'new', workspaceId: 'deleted' })).toBe('conflict')
    expect(await useCases.execute({ ...update, target: 'new', workspaceId: 'workspace-b' })).toBe('changed')
    expect(execute).toHaveBeenCalledTimes(1)
  })
  it('scopes catalog entries and projects host-only workspace identity without cwd', async () => {
    const { catalog, useCases, samePath } = harness(workspaces)
    catalog.mockResolvedValue([
      taskWith({ record: { ...base.record, id: 'folder-b' } }, '/work/b'),
      taskWith({ target: 'session', sessionId: 'session-a' }),
      taskWith({ target: 'session', sessionId: 'session-no-path' }, '/work/elsewhere'),
      taskWith({ record: { ...base.record, id: 'foreign-folder' } }, '/work/foreign'),
      taskWith({ target: 'session', sessionId: 'session-foreign' }),
    ])
    const signal = new AbortController().signal

    const tasks = await useCases.catalog(signal)

    expect(catalog).toHaveBeenCalledWith(signal)
    expect(tasks.map((task) => [task.record.id, task.workspaceId])).toEqual([
      ['folder-b', 'workspace-b'],
      ['task-1', undefined],
      ['task-1', undefined],
    ])
    expect(tasks.every((task) => !('cwd' in task))).toBe(true)
    expect(tasks[0]?.sessionId).toBeUndefined()
    expect(tasks[1]?.sessionId).toBe('session-a')
    expect(samePath).toHaveBeenCalledWith('/WORK/B', '/work/b')
  })

  it('creates in the selected workspace folder and refuses unknown or pathless workspaces', async () => {
    const { catalog, execute, useCases } = harness(workspaces)
    const action = {
      action: 'create',
      workspaceId: 'workspace-a',
      title: 'New rule',
      prompt: 'Run it',
      timing: {
        kind: 'rrule',
        rrule: 'DTSTART;TZID=Asia/Shanghai:20261222T210500\nRRULE:FREQ=DAILY;COUNT=1',
      },
      target: 'new_once',
    } as const satisfies AutomationAction
    const signal = new AbortController().signal

    await expect(useCases.execute(action, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenCalledExactlyOnceWith(action, '/work/a', signal)
    await expect(useCases.execute({ ...action, workspaceId: 'missing' }, signal)).resolves.toBe('conflict')
    await expect(useCases.execute({ ...action, workspaceId: 'workspace-no-path' }, signal)).resolves.toBe(
      'conflict',
    )
    expect(execute).toHaveBeenCalledTimes(1)
    expect(catalog).not.toHaveBeenCalled()
  })

  it('binds a session destination to the task’s own linked session', async () => {
    const { catalog, execute, useCases } = harness(workspaces)
    const bound = taskWith({ target: 'session', sessionId: 'session-a' })
    const unlinked = taskWith(
      { record: { ...base.record, id: 'task-unlinked' }, target: 'new_once' },
      '/work/a',
    )
    catalog.mockResolvedValueOnce([bound]).mockResolvedValueOnce([unlinked])
    const signal = new AbortController().signal
    const action = {
      ...update,
      target: 'session',
      sessionId: 'stale-client-session',
    } as const satisfies AutomationAction

    await expect(useCases.execute(action, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenLastCalledWith({ ...action, sessionId: 'session-a' }, undefined, signal)
    await expect(
      useCases.execute({ ...action, id: 'task-unlinked', revision: 'rev-1' }, signal),
    ).resolves.toBe('conflict')
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('resolves a new-workspace destination from the request or the task binding', async () => {
    const { catalog, execute, useCases } = harness(workspaces)
    const folderTask = taskWith({}, '/work/a')
    catalog.mockResolvedValue([folderTask])
    const signal = new AbortController().signal
    const newEveryRun = { ...update, target: 'new' } as const satisfies AutomationAction

    await expect(useCases.execute(newEveryRun, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenLastCalledWith(
      { ...newEveryRun, workspaceId: 'workspace-a' },
      '/work/a',
      signal,
    )

    const reusableElsewhere = {
      ...update,
      target: 'new_once',
      workspaceId: 'workspace-b',
    } as const satisfies AutomationAction
    await expect(useCases.execute(reusableElsewhere, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenLastCalledWith(reusableElsewhere, '/WORK/B', signal)
    expect(execute).toHaveBeenCalledTimes(2)

    await expect(
      useCases.execute({ ...update, target: 'new', workspaceId: 'missing' }, signal),
    ).resolves.toBe('conflict')
    await expect(
      useCases.execute({ ...update, target: 'new', workspaceId: 'workspace-no-path' }, signal),
    ).resolves.toBe('conflict')
    catalog.mockResolvedValueOnce([taskWith({ target: 'session', sessionId: 'session-a' })])
    await expect(useCases.execute({ ...update, target: 'new' }, signal)).resolves.toBe('conflict')
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('passes text-only edits and lifecycle actions through with optimistic revision checks', async () => {
    const { catalog, execute, useCases } = harness(workspaces)
    catalog.mockResolvedValue([taskWith({}, '/work/a')])
    const signal = new AbortController().signal

    await expect(useCases.execute(update, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenLastCalledWith(update, undefined, signal)
    const pause = { action: 'pause', id: 'task-1', revision: 'rev-1' } as const satisfies AutomationAction
    await expect(useCases.execute(pause, signal)).resolves.toBe('changed')
    expect(execute).toHaveBeenLastCalledWith(pause, undefined, signal)

    await expect(useCases.execute({ ...update, revision: 'stale' }, signal)).resolves.toBe('conflict')
    await expect(useCases.execute({ ...update, id: 'missing' }, signal)).resolves.toBe('conflict')
    expect(execute).toHaveBeenCalledTimes(2)
  })
})
