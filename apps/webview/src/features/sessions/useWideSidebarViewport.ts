import { useSyncExternalStore } from 'react'

export const WIDE_SIDEBAR_MEDIA_QUERY = '(min-width: 860px)'

function readWideSidebarViewport(): boolean {
  if (typeof window === 'undefined') return false
  if (typeof window.matchMedia === 'function') return window.matchMedia(WIDE_SIDEBAR_MEDIA_QUERY).matches
  return window.innerWidth >= 860
}

function subscribeWideSidebarViewport(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const media = window.matchMedia(WIDE_SIDEBAR_MEDIA_QUERY)
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener)
    return () => media.removeEventListener('change', listener)
  }
  media.addListener?.(listener)
  return () => media.removeListener?.(listener)
}

/** Tracks whether the viewport is wide enough to dock the session sidebar alongside the conversation. */
export function useWideSidebarViewport(): boolean {
  return useSyncExternalStore(subscribeWideSidebarViewport, readWideSidebarViewport, () => false)
}
