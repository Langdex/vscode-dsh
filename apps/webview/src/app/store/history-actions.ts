import {
  transcriptIndexPageSchema,
  type TranscriptIndexPage,
  type TranscriptWindow,
} from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import { installTranscript, installTranscriptPrepends, parseTranscript } from './transcript-state.js'
import type { AppState, StateSetter } from './types.js'

/** The Host prepends older rows; the renderer installs its authoritative window. */
export function createHistoryActions(deps: {
  readonly client: ProtocolClient
  readonly getState: () => AppState
  readonly setState: StateSetter
  readonly getOpenVersion?: () => number
}): {
  readonly loadOlderHistory: () => Promise<void>
  readonly readTranscriptIndex: (
    sessionId: string,
    beforeSequence: number,
    signal: AbortSignal,
  ) => Promise<TranscriptIndexPage>
  readonly loadTranscriptThrough: (
    sessionId: string,
    nodeId: string,
    sequence: number,
    signal: AbortSignal,
  ) => Promise<boolean>
  readonly navigateTranscript: (direction: 'newer' | 'latest') => Promise<void>
} {
  let generation = 0
  let olderRead:
    | {
        sessionId: string
        openVersion: number | undefined
        epoch: AppState['connectionEpoch']
        controller: AbortController
        promise: Promise<void>
      }
    | undefined
  const finishHistoryRead = (requestGeneration: number): void => {
    // A failed session open invalidates the page but may leave this read in charge of the loading flag.
    if (requestGeneration === generation && deps.getState().historyLoading)
      deps.setState((current) => ({ ...current, historyLoading: false }))
  }
  const requestOlderPage = (
    sessionId: string,
    revision: number,
    beforeSequence: number | undefined,
    targetSequence?: number,
    signal?: AbortSignal,
  ): Promise<unknown> =>
    deps.client.request<unknown>(
      {
        type: 'session.transcript.navigate',
        requestId: requestId(),
        payload: {
          sessionId,
          revision,
          direction: 'older',
          ...(beforeSequence === undefined ? {} : { beforeSequence }),
          ...(targetSequence === undefined ? {} : { targetSequence }),
        },
      },
      signal,
    )
  const loadOlderHistory = (): Promise<void> => {
    const state = deps.getState()
    const window = state.transcript
    if (window === undefined || !state.historyHasMore) return Promise.resolve()
    const openVersion = deps.getOpenVersion?.()
    const epoch = state.connectionEpoch
    if (
      olderRead?.sessionId === window.sessionId &&
      olderRead.openVersion === openVersion &&
      olderRead.epoch === epoch
    )
      return olderRead.promise
    if (state.historyLoading) return Promise.resolve()
    const requestGeneration = ++generation
    const controller = new AbortController()
    deps.setState((current) => ({ ...current, historyLoading: true }))
    const isCurrent = (): boolean =>
      requestGeneration === generation &&
      deps.getState().activeSessionId === window.sessionId &&
      deps.getState().connectionEpoch === epoch &&
      deps.getOpenVersion?.() === openVersion
    const read = async (): Promise<void> => {
      try {
        let cursor = window
        let beforeSequence = state.historyBeforeSequence
        for (let attempt = 0; attempt < 2; attempt++) {
          let result: unknown
          try {
            result = await requestOlderPage(
              cursor.sessionId,
              cursor.revision,
              beforeSequence,
              undefined,
              controller.signal,
            )
          } catch (reason) {
            // Retiring a history read must never surface an error in the next chat.
            if (!isCurrent()) return
            throw reason
          }
          if (!isCurrent()) return
          const next = parseTranscript(result)
          const retry =
            attempt === 0 &&
            next.hasMore &&
            next.revision > cursor.revision &&
            next.beforeSequence === beforeSequence
          deps.setState((current) => ({
            ...installTranscript(current, next),
            historyLoading: retry,
          }))
          if (!retry) return
          cursor = next
          beforeSequence = next.beforeSequence
        }
      } finally {
        finishHistoryRead(requestGeneration)
      }
    }
    const request = { sessionId: window.sessionId, openVersion, epoch, controller, promise: read() }
    olderRead = request
    const clear = (): void => {
      if (olderRead === request) olderRead = undefined
    }
    void request.promise.then(clear, clear)
    return request.promise
  }
  return {
    loadOlderHistory,
    readTranscriptIndex: async (sessionId, beforeSequence, signal) => {
      const result = await deps.client.request<unknown>(
        {
          type: 'session.transcript.index',
          requestId: requestId(),
          payload: { sessionId, beforeSequence },
        },
        signal,
      )
      const page = transcriptIndexPageSchema.parse(result)
      if (
        (page.nextBeforeSequence !== undefined && page.nextBeforeSequence >= beforeSequence) ||
        page.items.some((item) => item.sequence >= beforeSequence)
      )
        throw new Error('Invalid transcript index cursor.')
      return page
    },
    loadTranscriptThrough: async (sessionId, nodeId, sequence, signal) => {
      const openVersion = deps.getOpenVersion?.()
      const epoch = deps.getState().connectionEpoch
      const sameSession = (): boolean =>
        deps.getState().activeSessionId === sessionId &&
        deps.getState().connectionEpoch === epoch &&
        deps.getOpenVersion?.() === openVersion
      if (signal.aborted || !sameSession()) return false
      const state = deps.getState()
      const isTarget = (node: TranscriptWindow['nodes'][number]): boolean =>
        node.kind === 'user-message' && node.id === nodeId
      if (state.timeline.nodes.some(isTarget)) return true
      if (!state.historyHasMore || state.transcript === undefined) return false
      let before = state.historyBeforeSequence
      if (before === undefined || before <= sequence) return false
      let revision = state.transcript.revision
      const requestGeneration = ++generation
      if (
        olderRead?.sessionId === sessionId &&
        olderRead.openVersion === openVersion &&
        olderRead.epoch === epoch
      ) {
        // This click owns the next publication even if a page was already
        // requested by the "load older" button or by scroll.
        olderRead.controller.abort()
        olderRead = undefined
      }
      const ownsRead = (): boolean => requestGeneration === generation && sameSession()
      deps.setState((current) => (current.historyLoading ? current : { ...current, historyLoading: true }))
      const pages: TranscriptWindow[] = []
      let retriedCursor = false
      try {
        while (before !== undefined && before > sequence) {
          const result = await requestOlderPage(sessionId, revision, before, sequence, signal)
          if (signal.aborted || !ownsRead()) return false
          const page = parseTranscript(result)
          if (page.sessionId !== sessionId) return false
          if (!retriedCursor && page.hasMore && page.revision > revision && page.beforeSequence === before) {
            revision = page.revision
            retriedCursor = true
            continue
          }
          if (
            page.delivery !== 'prepend' ||
            (page.beforeSequence !== undefined && page.beforeSequence >= before)
          )
            return false
          pages.push(page)
          if (page.nodes.some(isTarget)) {
            // Publishing only at the destination keeps intermediate pages
            // from moving the virtual viewport or changing the active marker.
            deps.setState((current) => installTranscriptPrepends(current, pages))
            return true
          }
          if (!page.hasMore) return false
          before = page.beforeSequence
          revision = Math.max(revision, page.revision)
          retriedCursor = false
        }
        return false
      } catch (reason) {
        if (signal.aborted || !ownsRead()) return false
        throw reason
      } finally {
        finishHistoryRead(requestGeneration)
      }
    },
    navigateTranscript: async (direction) => {
      const state = deps.getState()
      const window = state.transcript
      if (window === undefined) return
      const requestGeneration = ++generation
      olderRead = undefined
      const openVersion = deps.getOpenVersion?.()
      const isCurrent = (): boolean =>
        requestGeneration === generation &&
        deps.getState().activeSessionId === window.sessionId &&
        deps.getOpenVersion?.() === openVersion
      if (state.historyLoading) deps.setState((current) => ({ ...current, historyLoading: false }))
      try {
        const result = await deps.client.request<unknown>({
          type: 'session.transcript.navigate',
          requestId: requestId(),
          payload: { sessionId: window.sessionId, revision: window.revision, direction },
        })
        if (isCurrent()) deps.setState((current) => installTranscript(current, parseTranscript(result)))
      } catch (reason) {
        if (isCurrent()) throw reason
      }
    },
  }
}
