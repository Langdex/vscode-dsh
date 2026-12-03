import { useEffect, useRef, useState } from 'react'
import type { SessionSummary } from '@dsh-vscode/domain'

const SEARCH_RESULT_LIMIT = 20
const SEARCH_INTERVAL_MS = 180

/**
 * Dispatch the first query immediately and coalesce rapid edits. Retired requests
 * cannot replace the current results or publish errors after the drawer closes.
 */
export function useSessionContentSearch(options: {
  open: boolean
  query: string
  archiveFilter: string
  onSearch: (
    query: string,
    signal: AbortSignal,
  ) => Promise<{ items: readonly SessionSummary[]; searchHasMore?: boolean }>
}): {
  contentSearch: {
    readonly query: string
    readonly matches: readonly SessionSummary[]
    readonly searchHasMore: boolean
  }
  unavailable: boolean
} {
  const { open, query, archiveFilter, onSearch } = options
  const [contentSearch, setContentSearch] = useState<{
    readonly query: string
    readonly matches: readonly SessionSummary[]
    readonly searchHasMore: boolean
  }>({ query: '', matches: [], searchHasMore: false })
  const [unavailable, setUnavailable] = useState(false)
  const lastDispatch = useRef<number | undefined>(undefined)

  useEffect(() => {
    // The previous query's failure must not linger under a new query.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setUnavailable(false)
    if (!open || query === '' || archiveFilter === 'archived') {
      lastDispatch.current = undefined
      setContentSearch({ query, matches: [], searchHasMore: false })
      return
    }
    const controller = new AbortController()
    const dispatch = (): void => {
      lastDispatch.current = Date.now()
      void onSearch(query, controller.signal)
        .then((page) => {
          if (controller.signal.aborted) return
          setContentSearch({
            query,
            matches: page.items.slice(0, SEARCH_RESULT_LIMIT),
            searchHasMore: page.searchHasMore === true,
          })
          setUnavailable(false)
        })
        .catch(() => {
          if (controller.signal.aborted) return
          // A refused content search leaves the name filter as the only result
          // source; reporting the empty list as "no matches" would claim the
          // host searched and found nothing.
          setContentSearch({ query, matches: [], searchHasMore: false })
          setUnavailable(true)
        })
    }
    // Leading search is immediate. Coalesce subsequent keystrokes during a burst.
    const previous = lastDispatch.current
    const delay = previous === undefined ? 0 : Math.max(0, SEARCH_INTERVAL_MS - (Date.now() - previous))
    const timer = delay > 0 ? window.setTimeout(dispatch, delay) : undefined
    if (timer === undefined) dispatch()
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [archiveFilter, onSearch, open, query])

  return { contentSearch, unavailable }
}
