import { useEffect, useState } from 'react'
import type { TranscriptIndexEntry, TranscriptIndexPage } from '@dsh-vscode/webview-protocol'

export type ReadTranscriptIndex = (
  sessionId: string,
  beforeSequence: number,
  signal: AbortSignal,
) => Promise<TranscriptIndexPage>

interface IndexState {
  readonly key: string
  readonly start: number
  readonly before: number | undefined
  readonly entries: readonly TranscriptIndexEntry[]
  readonly failed: boolean
}

interface IndexOptions {
  readonly sessionId: string
  readonly sessionKey: string
  readonly open: boolean
  readonly historyBefore: number | undefined
  readonly hasMore: boolean
  readonly read: ReadTranscriptIndex | undefined
}

const EMPTY_ENTRIES: readonly TranscriptIndexEntry[] = []

export function useTranscriptNavigationIndex(options: IndexOptions): {
  readonly entries: readonly TranscriptIndexEntry[]
  readonly loading: boolean
  readonly failed: boolean
  readonly retry: () => void
} {
  const { sessionId, sessionKey, open, historyBefore, hasMore, read } = options
  const [state, setState] = useState<IndexState>()
  const reusable = state?.key === sessionKey && (historyBefore === undefined || historyBefore <= state.start)
  const index = reusable ? state : undefined
  const start = index?.start ?? historyBefore
  const before = index === undefined ? historyBefore : index.before
  const failed = hasMore && index?.failed === true
  const loading = open && hasMore && !failed && before !== undefined && read !== undefined

  useEffect(() => {
    if (!loading || read === undefined || start === undefined || before === undefined) return
    const request = new AbortController()
    const fetchPage = async (): Promise<void> => {
      try {
        const page = await read(sessionId, before, request.signal)
        if (request.signal.aborted) return
        setState((previous) => ({
          key: sessionKey,
          start,
          before: page.nextBeforeSequence,
          entries: [
            ...page.items,
            ...(previous?.key === sessionKey && previous.start === start ? previous.entries : []),
          ],
          failed: false,
        }))
      } catch {
        if (request.signal.aborted) return
        setState((previous) => ({
          key: sessionKey,
          start,
          before,
          entries:
            previous?.key === sessionKey && previous.start === start ? previous.entries : EMPTY_ENTRIES,
          failed: true,
        }))
      }
    }
    void fetchPage()
    return () => request.abort()
  }, [before, loading, read, sessionId, sessionKey, start])

  return {
    entries: hasMore ? (index?.entries ?? EMPTY_ENTRIES) : EMPTY_ENTRIES,
    loading,
    failed,
    retry: () =>
      setState((previous) => (previous === undefined ? undefined : { ...previous, failed: false })),
  }
}
