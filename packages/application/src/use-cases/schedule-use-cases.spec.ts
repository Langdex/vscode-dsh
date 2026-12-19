import { describe, expect, it, vi } from 'vitest'
import type { ScheduleCatalogEntry, ScheduleRepository, ScheduleRecord } from '@dsh-vscode/domain'

import { AutomationUseCases, ScheduleUseCases } from './schedule-use-cases.js'

const record: ScheduleRecord = {
  id: 'schedule-1',
  kind: 'at',
  title: 'Review',
  prompt: '[redacted prompt]',
  scheduledAt: '2026-10-01T09:00:00.000Z',
}
const entry: ScheduleCatalogEntry = { ...record, sessionId: 'session-1', status: 'active' }

describe('ScheduleUseCases', () => {
  it('keeps cwd in the host and rejects cross-workspace or stale automation writes', async () => {
    const task = {
      record,
      status: 'active',
      target: 'new',
      revision: null,
      running: false,
      cwd: '/project',
    } as const
    const execute = vi.fn(() => Promise.resolve('changed' as const))
    const tasks = new AutomationUseCases(
      {
        catalog: () =>
          Promise.resolve([task, { ...task, cwd: '/other', record: { ...record, id: 'other' } }]),
        execute,
      },
      [
        {
          id: 'w',
          name: 'Project',
          path: '/project',
          createdAt: record.scheduledAt,
          updatedAt: record.scheduledAt,
          sessionCount: 0,
        },
      ],
      (a, b) => a === b,
    )
    const items = await tasks.catalog()
    expect(items).toHaveLength(1)
    expect(items[0]).not.toHaveProperty('cwd')
    expect(await tasks.execute({ action: 'delete', id: 'other', revision: null })).toBe('conflict')
    expect(await tasks.execute({ action: 'resume', id: record.id, revision: record.scheduledAt })).toBe(
      'conflict',
    )
    expect(execute).not.toHaveBeenCalled()
  })
  it('delegates every Host Schedule operation with the caller signal and original binding', async () => {
    const methods = {
      catalog: vi.fn(() => Promise.resolve([entry])),
      list: vi.fn(() => Promise.resolve([record])),
      history: vi.fn(() =>
        Promise.resolve({
          id: record.id,
          records: [],
          earlierRecordsUnavailable: false,
          earlierRecordsPruned: false,
          retention: { days: 30, records: 200 },
        }),
      ),
      update: vi.fn(() => Promise.resolve({ id: record.id, updated: true, record })),
      delete: vi.fn(() => Promise.resolve({ id: record.id, deleted: true as const })),
    } satisfies ScheduleRepository
    const useCases = new ScheduleUseCases(methods)
    const signal = new AbortController().signal

    await expect(useCases.catalog(signal)).resolves.toEqual([entry])
    await expect(useCases.list('session-1', signal)).resolves.toEqual([record])
    await expect(
      useCases.history({ sessionId: 'session-1', id: record.id, limit: 20 }, signal),
    ).resolves.toMatchObject({
      id: record.id,
      records: [],
    })
    await expect(
      useCases.update(
        {
          sessionId: 'session-1',
          id: record.id,
          expected: record,
          title: 'Renamed',
        },
        signal,
      ),
    ).resolves.toMatchObject({ updated: true })
    await expect(useCases.delete('session-1', record.id, signal)).resolves.toEqual({
      id: record.id,
      deleted: true,
    })

    expect(methods.catalog).toHaveBeenCalledWith(signal)
    expect(methods.list).toHaveBeenCalledWith('session-1', signal)
    expect(methods.history).toHaveBeenCalledWith({ sessionId: 'session-1', id: record.id, limit: 20 }, signal)
    expect(methods.update).toHaveBeenCalledWith(
      {
        sessionId: 'session-1',
        id: record.id,
        expected: record,
        title: 'Renamed',
      },
      signal,
    )
    expect(methods.delete).toHaveBeenCalledWith('session-1', record.id, signal)
  })

  it('propagates cancellation and repository failures without converting them into success', async () => {
    const error = new Error('cancelled')
    const repository = {
      catalog: vi.fn(() => Promise.reject(error)),
    } as unknown as ScheduleRepository
    await expect(new ScheduleUseCases(repository).catalog(new AbortController().signal)).rejects.toBe(error)
  })
})
