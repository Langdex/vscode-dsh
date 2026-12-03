// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useSessionContentSearch } from './useSessionContentSearch.js'

afterEach(() => vi.useRealTimers())

describe('Session content search dispatch', () => {
  it('starts immediately, coalesces edits, and cancels stale or closed searches', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const reads = new Map<
      string,
      { resolve: (value: { items: [] }) => void; reject: (reason: Error) => void; signal: AbortSignal }
    >()
    const onSearch = vi.fn(
      (query: string, signal: AbortSignal) =>
        new Promise<{ items: [] }>((resolve, reject) => {
          reads.set(query, { resolve, reject, signal })
        }),
    )
    const { result, rerender } = renderHook(
      ({ query, open }) =>
        useSessionContentSearch({
          query,
          open,
          archiveFilter: 'active',
          onSearch,
        }),
      { initialProps: { query: 'old', open: true } },
    )
    expect(onSearch.mock.calls.map(([query]) => query)).toEqual(['old'])
    rerender({ query: 'intermediate', open: true })
    rerender({ query: 'new', open: true })
    expect(reads.get('old')?.signal.aborted).toBe(true)
    act(() => {
      vi.advanceTimersByTime(179)
    })
    expect(onSearch).toHaveBeenCalledTimes(1)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onSearch.mock.calls.map(([query]) => query)).toEqual(['old', 'new'])
    await act(async () => {
      reads.get('new')!.resolve({ items: [] })
      await Promise.resolve()
    })
    expect(result.current.contentSearch.query).toBe('new')
    await act(async () => {
      reads.get('old')!.reject(new Error('stale failure'))
      await Promise.resolve()
    })
    expect(result.current.unavailable).toBe(false)
    expect(result.current.contentSearch.query).toBe('new')
    rerender({ query: 'closed', open: true })
    act(() => {
      vi.advanceTimersByTime(180)
    })
    expect(onSearch.mock.calls.map(([query]) => query)).toEqual(['old', 'new', 'closed'])
    rerender({ query: 'closed', open: false })
    expect(reads.get('closed')?.signal.aborted).toBe(true)
    await act(async () => {
      reads.get('closed')!.resolve({ items: [] })
      await Promise.resolve()
    })
    expect(result.current.contentSearch).toEqual({ query: 'closed', matches: [], searchHasMore: false })
    expect(result.current.unavailable).toBe(false)
  })
})
