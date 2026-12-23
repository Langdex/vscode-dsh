import { useEffect, useRef, useState } from 'react'
import type { AppStore } from './store.js'
import type { useI18n } from '../i18n.js'
import { useStableCallback } from './useStableCallback.js'
import {
  parseLinkedSessionLookup,
  resolveScheduleSessionLink,
  type ScheduleSessionLink,
} from '../features/schedules/session-link.js'
import { isDefinitePromptRejection } from '../features/schedules/prompt-rejection.js'

export interface ScheduleLinkedSessionPreview {
  readonly sessionId: string
  readonly title: string
  readonly workspaceId: string
  readonly workspaceName: string
}

type RemoteEntry =
  { readonly status: 'pending' } | { readonly status: 'settled'; readonly link: ScheduleSessionLink }
type CurrentState = ReturnType<AppStore['getState']>

function resolveLocal(current: CurrentState, sessionId: string): ScheduleSessionLink {
  return resolveScheduleSessionLink(
    sessionId,
    current.backend.kind === 'connected' ? (current.sessionDirectoryStatus ?? 'loading') : 'loading',
    current.sessions,
    current.workspaces,
    current.archivedSessionIds,
  )
}

interface ScheduleSessionActions {
  readonly getLinkedSession: (sessionId: string) => ScheduleSessionLink
  readonly prepareLinkedSession: (sessionId: string) => void
  readonly onOpenLinkedSession: (sessionId: string) => void
  readonly onStartSession: (prompt: string) => Promise<string>
  readonly linkedSessionPreview: ScheduleLinkedSessionPreview | undefined
  readonly onCloseLinkedSessionPreview: () => void
}

export function useScheduleSessionActions({
  store,
  workspaceId,
  setError,
  t,
}: {
  readonly store: AppStore
  readonly workspaceId: string | undefined
  readonly setError: (message: string | undefined) => void
  readonly t: ReturnType<typeof useI18n>['t']
}): ScheduleSessionActions {
  const [, setRevision] = useState(0)
  const [linkedSessionPreview, setLinkedSessionPreview] = useState<ScheduleLinkedSessionPreview>()
  const mounted = useRef(true)
  const remote = useRef<{
    readonly epoch: number | undefined
    readonly entries: Map<string, RemoteEntry>
  }>({ epoch: undefined, entries: new Map() })
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const entriesFor = (epoch: number | undefined): Map<string, RemoteEntry> => {
    if (remote.current.epoch !== epoch) remote.current = { epoch, entries: new Map<string, RemoteEntry>() }
    return remote.current.entries
  }
  const getLinkedSession = useStableCallback((sessionId: string) => {
    const current = store.getState()
    const local = resolveLocal(current, sessionId)
    if (local.status !== 'missing') return local
    if (remote.current.epoch !== current.connectionEpoch) return local
    const entry = remote.current.entries.get(sessionId)
    if (entry === undefined) return local
    if (entry.status === 'pending') return { status: 'loading' as const }
    return entry.link.status === 'error' ? { ...entry.link, retryable: true } : entry.link
  })
  const prepareLinkedSession = useStableCallback((sessionId: string): void => {
    const current = store.getState()
    if (current.backend.kind !== 'connected') return
    if (resolveLocal(current, sessionId).status !== 'missing') return
    const entries = entriesFor(current.connectionEpoch)
    const previous = entries.get(sessionId)
    if (previous && (previous.status === 'pending' || previous.link.status !== 'error')) return
    const epoch = current.connectionEpoch
    entries.set(sessionId, { status: 'pending' })
    setRevision((revision) => revision + 1)
    void store
      .workspaceBrowser('locateLinkedSession', undefined, sessionId)
      .then((value) => {
        if (!mounted.current || store.getState().connectionEpoch !== epoch) return
        entriesFor(epoch).set(sessionId, {
          status: 'settled',
          link: parseLinkedSessionLookup(value, sessionId),
        })
        setRevision((revision) => revision + 1)
      })
      .catch(() => {
        if (!mounted.current || store.getState().connectionEpoch !== epoch) return
        entriesFor(epoch).set(sessionId, { status: 'settled', link: { status: 'error' } })
        setRevision((revision) => revision + 1)
      })
  })
  const onOpenLinkedSession = useStableCallback((sessionId: string): void => {
    const current = store.getState()
    if (current.backend.kind !== 'connected') return
    if (resolveLocal(current, sessionId).status === 'available') {
      void store
        .openSession(sessionId)
        .then(() => {
          const opened = store.getState()
          if (opened.activeSessionId === sessionId && opened.drawer === 'schedules')
            store.setDrawer(undefined)
        })
        .catch((reason: unknown) =>
          setError(reason instanceof Error ? reason.message : t('app.error.openSession')),
        )
      return
    }
    if (remote.current.epoch !== current.connectionEpoch) return
    const entry = remote.current.entries.get(sessionId)
    if (entry?.status !== 'settled' || entry.link.status !== 'available' || entry.link.preview === undefined)
      return
    setLinkedSessionPreview({
      sessionId,
      title: entry.link.title,
      workspaceId: entry.link.preview.workspaceId,
      workspaceName: entry.link.preview.workspaceName,
    })
  })
  const onCloseLinkedSessionPreview = useStableCallback((): void => {
    setLinkedSessionPreview(undefined)
  })
  const onStartSession = useStableCallback(async (prompt: string): Promise<string> => {
    await store.createSession(workspaceId)
    const sessionId = store.getState().activeSessionId
    if (sessionId === undefined) throw new Error(t('schedules.createSessionFailed'))
    const turn = store.watchSessionTurnEnd(sessionId)
    try {
      try {
        await store.sendPrompt(sessionId, prompt, [], 'queue')
      } catch (reason) {
        if (isDefinitePromptRejection(reason)) throw reason
        // A transport failure can arrive after the Host admitted the prompt.
        // Keep this creation locked until the Session proves the turn ended.
      }
      await turn.completion
      return sessionId
    } catch (reason) {
      if (reason instanceof Error && reason.name === 'SessionTurnWatchDisposedError') {
        const uncertain = new Error('The schedule creation turn ended without a terminal Session event.')
        const indeterminate = uncertain as Error & { scheduleCreateIndeterminate?: boolean }
        indeterminate.scheduleCreateIndeterminate = true
        throw uncertain
      }
      throw reason
    } finally {
      turn.dispose()
    }
  })
  return {
    getLinkedSession,
    prepareLinkedSession,
    onOpenLinkedSession,
    onStartSession,
    linkedSessionPreview,
    onCloseLinkedSessionPreview,
  }
}
