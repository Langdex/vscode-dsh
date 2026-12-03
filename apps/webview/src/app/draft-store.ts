import { useCallback, useSyncExternalStore, type SetStateAction } from 'react'
import type { AppState } from './store.js'

// Keep drafts local to this Webview and subscribe only from the composer so
// keystrokes don't re-render the application shell.
const drafts = new Map<string, string>()
export interface DraftQuote {
  readonly id: string
  readonly text: string
}

const draftQuotes = new Map<string, readonly DraftQuote[]>()
const emptyQuotes: readonly DraftQuote[] = []
const listeners = new Set<() => void>()
let hasLocalAttachments: (() => boolean) | undefined

/** Native attachment handles and in-flight file reads belong to this composer. */
export function registerDraftAttachments(check: () => boolean): () => void {
  hasLocalAttachments = check
  return () => {
    if (hasLocalAttachments === check) hasLocalAttachments = undefined
  }
}

export function hasDraftAttachments(): boolean {
  return hasLocalAttachments?.() === true
}

export function hasOtherDrafts(key: string): boolean {
  return [...drafts.keys(), ...draftQuotes.keys()].some((other) => other !== key)
}

export function appendMovedDraft(key: string, text: string, quotes: readonly DraftQuote[]): void {
  if (text) setDraft(key, (current) => (current ? current + '\n\n' + text : text))
  if (quotes.length) {
    const previous = readDraftQuotes(key)
    const ids = new Set(previous.map((quote) => quote.id))
    setDraftQuotes(key, [...previous, ...quotes.filter((quote) => !ids.has(quote.id))])
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function sessionDraftKey(sessionId: string): string {
  return `session:${sessionId}`
}

export function pendingDraftKey(revision: number): string {
  return `pending:${revision}`
}

export function selectDraftKey(
  state: Pick<AppState, 'pendingSession' | 'activeSessionId'>,
): string | undefined {
  if (state.pendingSession !== undefined) return pendingDraftKey(state.pendingSession.revision)
  return state.activeSessionId === undefined ? undefined : sessionDraftKey(state.activeSessionId)
}

export function useDraftValue(key: string | undefined): string {
  const get = useCallback(() => readDraft(key), [key])
  return useSyncExternalStore(subscribe, get, get)
}

export function readDraft(key: string | undefined): string {
  return key === undefined ? '' : (drafts.get(key) ?? '')
}

export function setDraft(key: string | undefined, action: SetStateAction<string>): void {
  if (key === undefined) return
  const current = readDraft(key)
  const next = typeof action === 'function' ? action(current) : action
  if (next === current) return
  if (next === '') drafts.delete(key)
  else drafts.set(key, next)
  for (const listener of listeners) listener()
}

export function resetDraft(): void {
  if (drafts.size === 0 && draftQuotes.size === 0) return
  drafts.clear()
  draftQuotes.clear()
  for (const listener of listeners) listener()
}

export function readDraftQuotes(key: string | undefined): readonly DraftQuote[] {
  return key === undefined ? emptyQuotes : (draftQuotes.get(key) ?? emptyQuotes)
}

export function useDraftQuotes(key: string | undefined): readonly DraftQuote[] {
  const get = useCallback(() => readDraftQuotes(key), [key])
  return useSyncExternalStore(subscribe, get, get)
}

function setDraftQuotes(key: string, quotes: readonly DraftQuote[]): void {
  if (quotes.length === 0) draftQuotes.delete(key)
  else draftQuotes.set(key, quotes)
  for (const listener of listeners) listener()
}

export function addDraftQuote(key: string, text: string): void {
  if (text.trim() === '') return
  setDraftQuotes(key, [...readDraftQuotes(key), { id: crypto.randomUUID(), text }])
}

export function removeDraftQuotes(key: string | undefined, ids: readonly string[]): void {
  if (key === undefined || ids.length === 0) return
  const current = readDraftQuotes(key)
  const next = current.filter((quote) => !ids.includes(quote.id))
  if (next.length !== current.length) setDraftQuotes(key, next)
}

export function moveDraftQuotes(from: string, to?: string): void {
  const quotes = readDraftQuotes(from)
  if (quotes.length === 0) return
  draftQuotes.delete(from)
  if (to === undefined) {
    for (const listener of listeners) listener()
  } else setDraftQuotes(to, [...readDraftQuotes(to), ...quotes])
}
