// @vitest-environment jsdom

import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import type { RenderHookResult } from '@testing-library/react'
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { AppStore } from './store.js'
import { useScheduleSessionActions } from './useScheduleSessionActions.js'

type State = ReturnType<AppStore['getState']>

function deferred<T>(): {
  readonly promise: Promise<T>
  readonly resolve: (value: T) => void
  readonly reject: (reason?: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

interface Harness {
  readonly result: RenderHookResult<ReturnType<typeof useScheduleSessionActions>, unknown>['result']
  readonly rerender: () => void
  readonly lookup: ReturnType<typeof deferred<unknown>>
  readonly workspaceBrowser: Mock<AppStore['workspaceBrowser']>
  readonly openSession: Mock<() => Promise<undefined>>
  readonly setDrawer: Mock<() => void>
  readonly current: { value: State }
  readonly setError: Mock<() => void>
}

function harness(): Harness {
  const lookup = deferred<unknown>()
  const workspaceBrowser = vi.fn<AppStore['workspaceBrowser']>(() => lookup.promise)
  const openSession = vi.fn(() => Promise.resolve(undefined))
  const setDrawer = vi.fn()
  const state = {
    backend: { kind: 'connected' },
    connectionEpoch: 7,
    sessionDirectoryStatus: 'ready',
    sessions: [
      {
        id: 'local-session',
        workspaceId: 'workspace-one',
        title: 'Local conversation',
        blank: false,
        status: 'idle',
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    ],
    workspaces: [
      {
        id: 'workspace-one',
        name: 'Current project',
        sessionIds: ['local-session'],
        createdAt: '2026-08-01T00:00:00.000Z',
        updatedAt: '2026-08-01T00:00:00.000Z',
        sessionCount: 1,
      },
    ],
    archivedSessionIds: [],
    activeSessionId: 'local-session',
    drawer: 'schedules',
  } as unknown as State
  const current = { value: state }
  const store = {
    getState: () => current.value,
    workspaceBrowser,
    openSession,
    setDrawer,
    createSession: vi.fn(),
    sendPrompt: vi.fn(),
    watchSessionTurnEnd: vi.fn(),
  } as unknown as AppStore
  const setError = vi.fn()
  const t: Parameters<typeof useScheduleSessionActions>[0]['t'] = (key) => key
  const view = renderHook(() =>
    useScheduleSessionActions({ store, workspaceId: 'workspace-one', setError, t }),
  )
  return { ...view, lookup, workspaceBrowser, openSession, setDrawer, current, setError }
}

afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('useScheduleSessionActions cross-workspace preview', () => {
  it('looks up a missing linked Session once and opens its original workspace in a read-only preview', async () => {
    const h = harness()
    expect(h.result.current.getLinkedSession('remote-session')).toEqual({ status: 'missing' })

    act(() => {
      h.result.current.prepareLinkedSession('remote-session')
      h.result.current.prepareLinkedSession('remote-session')
    })
    expect(h.workspaceBrowser).toHaveBeenCalledTimes(1)
    expect(h.workspaceBrowser).toHaveBeenCalledWith('locateLinkedSession', undefined, 'remote-session')
    expect(h.result.current.getLinkedSession('remote-session')).toEqual({ status: 'loading' })

    await act(async () => {
      h.lookup.resolve({
        status: 'available',
        title: 'Remote review',
        workspaceId: 'workspace-two',
        workspaceName: 'Other project',
      })
      await h.lookup.promise
    })
    await waitFor(() =>
      expect(h.result.current.getLinkedSession('remote-session')).toEqual({
        status: 'available',
        title: 'Remote review',
        preview: { workspaceId: 'workspace-two', workspaceName: 'Other project' },
      }),
    )
    expect(h.result.current.linkedSessionPreview).toBeUndefined()

    act(() => h.result.current.onOpenLinkedSession('remote-session'))
    expect(h.openSession).not.toHaveBeenCalled()
    expect(h.result.current.linkedSessionPreview).toEqual({
      sessionId: 'remote-session',
      title: 'Remote review',
      workspaceId: 'workspace-two',
      workspaceName: 'Other project',
    })

    act(() => h.result.current.onCloseLinkedSessionPreview())
    expect(h.result.current.linkedSessionPreview).toBeUndefined()
    expect(h.workspaceBrowser).toHaveBeenCalledTimes(1)
  })

  it('keeps opening an available Session in the current workspace through the existing action', async () => {
    const h = harness()
    expect(h.result.current.getLinkedSession('local-session')).toEqual({
      status: 'available',
      title: 'Local conversation',
    })
    act(() => h.result.current.prepareLinkedSession('local-session'))
    expect(h.workspaceBrowser).not.toHaveBeenCalled()

    act(() => h.result.current.onOpenLinkedSession('local-session'))
    await waitFor(() => expect(h.setDrawer).toHaveBeenCalledWith(undefined))
    expect(h.openSession).toHaveBeenCalledWith('local-session')
    expect(h.result.current.linkedSessionPreview).toBeUndefined()
  })

  it.each([
    ['archived', { status: 'archived' }, { status: 'archived' }],
    ['missing', { status: 'missing' }, { status: 'missing' }],
    ['malformed', { status: 'available', title: 'No workspace' }, { status: 'error', retryable: true }],
    ['rejected', undefined, { status: 'error', retryable: true }],
  ])('settles a %s lookup without offering a preview', async (_kind, response, expected) => {
    const h = harness()
    act(() => h.result.current.prepareLinkedSession('remote-session'))
    await act(async () => {
      if (response === undefined) h.lookup.reject(new Error('lookup failed'))
      else h.lookup.resolve(response)
      await h.lookup.promise.catch(() => undefined)
    })
    await waitFor(() => expect(h.result.current.getLinkedSession('remote-session')).toEqual(expected))
    act(() => h.result.current.onOpenLinkedSession('remote-session'))
    expect(h.openSession).not.toHaveBeenCalled()
    expect(h.result.current.linkedSessionPreview).toBeUndefined()
  })

  it('retries a failed lookup in the same connection and shares the pending retry', async () => {
    const h = harness()
    h.workspaceBrowser.mockRejectedValueOnce(new Error('Temporary failure'))
    act(() => h.result.current.prepareLinkedSession('remote-session'))
    await waitFor(() =>
      expect(h.result.current.getLinkedSession('remote-session')).toEqual({
        status: 'error',
        retryable: true,
      }),
    )
    act(() => {
      h.result.current.prepareLinkedSession('remote-session')
      h.result.current.prepareLinkedSession('remote-session')
    })
    expect(h.workspaceBrowser).toHaveBeenCalledTimes(2)
    expect(h.result.current.getLinkedSession('remote-session')).toEqual({ status: 'loading' })
    await act(async () => {
      h.lookup.resolve({ status: 'available', workspaceId: 'other', workspaceName: 'Other' })
      await h.lookup.promise
    })
    expect(h.result.current.getLinkedSession('remote-session').status).toBe('available')
    act(() => h.result.current.prepareLinkedSession('remote-session'))
    expect(h.workspaceBrowser).toHaveBeenCalledTimes(2)
  })

  it('ignores a lookup that settles after the connection epoch changed', async () => {
    const h = harness()
    act(() => h.result.current.prepareLinkedSession('remote-session'))
    h.current.value = { ...h.current.value, connectionEpoch: 8 }
    h.rerender()
    await act(async () => {
      h.lookup.resolve({
        status: 'available',
        title: 'Stale conversation',
        workspaceId: 'workspace-two',
        workspaceName: 'Other project',
      })
      await h.lookup.promise
    })
    expect(h.result.current.getLinkedSession('remote-session')).toEqual({ status: 'missing' })
    act(() => h.result.current.onOpenLinkedSession('remote-session'))
    expect(h.result.current.linkedSessionPreview).toBeUndefined()
    expect(h.openSession).not.toHaveBeenCalled()
  })
})
