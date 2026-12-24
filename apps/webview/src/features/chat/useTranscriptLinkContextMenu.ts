import { useEffect } from 'react'
import {
  TRANSCRIPT_LINK_HREF_KEY,
  TRANSCRIPT_LINK_MENU_SECTION,
  TRANSCRIPT_LINK_NAME_KEY,
} from '@dsh-vscode/webview-protocol'

const ROW_SELECTOR = '.dsh-timeline__row[data-node-id]'
const LINK_SELECTOR = '[data-dsh-link]'
const CONTEXT_ATTRIBUTE = 'data-vscode-context'

interface TranscriptLinkText {
  readonly name: string
  readonly href: string
}

/**
 * Publishes the addressed or selected hyperlink to VS Code's native Webview
 * context menu.
 *
 * The menu contribution is only visible when the right-clicked element and
 * its ancestors resolve to our `webviewSection`. Leaving
 * `preventDefaultContextMenuItems` unset keeps the native cut/copy/paste
 * entries and the transcript copy fallback working as before.
 */
export function useTranscriptLinkContextMenu(): void {
  useEffect(() => {
    let published:
      { readonly element: Element; readonly previous: string | null; readonly value: string } | undefined

    const clear = (): void => {
      if (published === undefined) return
      const { element, previous, value } = published
      published = undefined
      // Never remove or rewrite an attribute another owner has replaced.
      if (element.getAttribute(CONTEXT_ATTRIBUTE) !== value) return
      if (previous === null) element.removeAttribute(CONTEXT_ATTRIBUTE)
      else element.setAttribute(CONTEXT_ATTRIBUTE, previous)
    }

    const handleContextMenu = (event: Event): void => {
      clear()
      const target = event.target
      if (!(target instanceof Element)) return
      const row = target.closest(ROW_SELECTOR)
      if (row === null) return
      const link = selectedLink(target, row)
      if (link === undefined) return
      // An unrelated static context on this exact element keeps precedence.
      const previous = target.getAttribute(CONTEXT_ATTRIBUTE)
      if (previous !== null) return
      const value = JSON.stringify({
        webviewSection: TRANSCRIPT_LINK_MENU_SECTION,
        [TRANSCRIPT_LINK_NAME_KEY]: link.name,
        [TRANSCRIPT_LINK_HREF_KEY]: link.href,
      })
      target.setAttribute(CONTEXT_ATTRIBUTE, value)
      published = { element: target, previous, value }
    }

    const forget = (): void => clear()
    document.addEventListener('contextmenu', handleContextMenu, true)
    document.addEventListener('pointerdown', forget, true)
    document.addEventListener('keydown', forget, true)
    return () => {
      document.removeEventListener('contextmenu', handleContextMenu, true)
      document.removeEventListener('pointerdown', forget, true)
      document.removeEventListener('keydown', forget, true)
      clear()
    }
  }, [])
}

/**
 * Resolves the hyperlink addressed by this right-click inside a transcript
 * row. Right-clicking a link itself works without selecting any text, just
 * like a regular hyperlink. Without a directly addressed link, a single
 * selected link wins even when the right-click lands beside it. When a
 * selection spans several links, right-clicking plain text is ambiguous.
 */
function selectedLink(target: Element, row: Element): TranscriptLinkText | undefined {
  const addressed = target.closest(LINK_SELECTOR)
  if (addressed !== null && row.contains(addressed)) return linkText(addressed)
  const selection = document.getSelection()
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return undefined
  const range = selection.getRangeAt(0)
  const selected: Element[] = []
  for (const anchor of row.querySelectorAll(LINK_SELECTOR)) {
    if (!range.intersectsNode(anchor)) continue
    if (linkText(anchor) !== undefined) selected.push(anchor)
  }
  return selected.length === 1 ? linkText(selected[0] as Element) : undefined
}

function linkText(anchor: Element): TranscriptLinkText | undefined {
  const name = (anchor.textContent ?? '').trim()
  const href = anchor.getAttribute('data-dsh-link') ?? ''
  if (name.length === 0 || href.trim().length === 0) return undefined
  return { name, href }
}
