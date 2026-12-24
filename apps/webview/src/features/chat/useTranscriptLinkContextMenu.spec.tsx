// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  TRANSCRIPT_LINK_HREF_KEY,
  TRANSCRIPT_LINK_MENU_SECTION,
  TRANSCRIPT_LINK_NAME_KEY,
} from '@dsh-vscode/webview-protocol'
import { useTranscriptLinkContextMenu } from './useTranscriptLinkContextMenu.js'

const DOCS_HREF = 'https://example.com/docs?lang=zh#start'
const SECOND_HREF = 'https://second.example/path'

function MenuHarness(): ReactElement {
  useTranscriptLinkContextMenu()
  return (
    <div>
      <div className="dsh-timeline__row" data-node-id="assistant-1">
        <p data-testid="answer">
          查看{' '}
          <a data-testid="docs-link" data-dsh-link={DOCS_HREF} role="link" tabIndex={0}>
            <strong data-testid="docs-emphasis">DSH</strong> 文档
          </a>
          ，再读{' '}
          <a data-testid="second-link" data-dsh-link={SECOND_HREF}>
            第二篇
          </a>
          。
        </p>
        <span data-testid="plain-text">普通文字</span>
      </div>
      <div className="dsh-timeline__row" data-node-id="user-1">
        <p data-testid="other-row">
          其他{' '}
          <a data-testid="other-link" data-dsh-link="https://other.example/">
            其他链接
          </a>{' '}
          内容
        </p>
      </div>
      <div data-testid="outside">
        <a data-testid="outside-link" data-dsh-link="https://outside.example/">
          外部链接
        </a>
      </div>
    </div>
  )
}

function selection(): Selection {
  const current = document.getSelection()
  expect(current).not.toBeNull()
  return current as Selection
}

function selectRange(range: Range): void {
  const current = selection()
  current.removeAllRanges()
  current.addRange(range)
}

function selectContents(element: Element): void {
  const range = document.createRange()
  range.selectNodeContents(element)
  selectRange(range)
}

function contextAt(element: Element): Record<string, unknown> | undefined {
  const raw = element.getAttribute('data-vscode-context')
  return raw === null ? undefined : (JSON.parse(raw) as Record<string, unknown>)
}

function linkContext(name: string, href: string): Record<string, unknown> {
  return {
    webviewSection: TRANSCRIPT_LINK_MENU_SECTION,
    [TRANSCRIPT_LINK_NAME_KEY]: name,
    [TRANSCRIPT_LINK_HREF_KEY]: href,
  }
}

describe('useTranscriptLinkContextMenu', () => {
  afterEach(() => {
    cleanup()
    document.getSelection()?.removeAllRanges()
  })

  it('publishes a directly right-clicked hyperlink without selecting any text', () => {
    render(<MenuHarness />)
    const emphasis = screen.getByTestId('docs-emphasis')
    expect(selection().isCollapsed).toBe(true)
    const atWindow = vi.fn((event: Event) => contextAt(event.target as Element))
    window.addEventListener('contextmenu', atWindow, { once: true })
    const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    emphasis.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(atWindow).toHaveReturnedWith(linkContext('DSH 文档', DOCS_HREF))
    expect(contextAt(emphasis)).toEqual(linkContext('DSH 文档', DOCS_HREF))
  })

  it('publishes the whole link name when only part of a formatted link is selected', () => {
    render(<MenuHarness />)
    const text = screen.getByTestId('docs-emphasis').firstChild as Text
    const range = document.createRange()
    range.setStart(text, 0)
    range.setEnd(text, 3)
    selectRange(range)
    const emphasis = screen.getByTestId('docs-emphasis')
    fireEvent.contextMenu(emphasis)

    expect(contextAt(emphasis)).toEqual(linkContext('DSH 文档', DOCS_HREF))
  })

  it('keeps a single selected link addressable when the menu opens beside it', () => {
    render(<MenuHarness />)
    const paragraph = screen.getByTestId('other-row')
    selectContents(paragraph)
    fireEvent.contextMenu(paragraph)

    expect(contextAt(paragraph)).toEqual(linkContext('其他链接', 'https://other.example/'))
  })

  it('keeps a collapsed caret inside a link addressable but ignores plain-text selections', () => {
    render(<MenuHarness />)
    const link = screen.getByTestId('docs-link')
    const emphasis = screen.getByTestId('docs-emphasis')
    const text = emphasis.firstChild as Text
    const caret = document.createRange()
    caret.setStart(text, 1)
    caret.collapse(true)
    selectRange(caret)
    fireEvent.contextMenu(emphasis)
    expect(contextAt(emphasis)).toEqual(linkContext('DSH 文档', DOCS_HREF))

    const plain = screen.getByTestId('plain-text')
    selectContents(plain)
    fireEvent.contextMenu(plain)
    expect(contextAt(plain)).toBeUndefined()
    expect(contextAt(emphasis)).toBeUndefined()
    expect(contextAt(link)).toBeUndefined()
  })

  it('does not publish context when the right-click is outside the selected link row', () => {
    render(<MenuHarness />)
    selectContents(screen.getByTestId('docs-link'))
    const otherRow = screen.getByTestId('other-row')
    fireEvent.contextMenu(otherRow)
    expect(contextAt(otherRow)).toBeUndefined()

    const outside = screen.getByTestId('outside-link')
    selectContents(outside)
    fireEvent.contextMenu(outside)
    expect(contextAt(outside)).toBeUndefined()
  })

  it('publishes only the directly addressed link when several are selected', () => {
    render(<MenuHarness />)
    const docs = screen.getByTestId('docs-link')
    const second = screen.getByTestId('second-link')
    const emphasis = screen.getByTestId('docs-emphasis')
    const answer = screen.getByTestId('answer')
    const range = document.createRange()
    range.setStartBefore(docs)
    range.setEndAfter(second)
    selectRange(range)

    fireEvent.contextMenu(emphasis)
    expect(contextAt(emphasis)).toEqual(linkContext('DSH 文档', DOCS_HREF))
    expect(contextAt(docs)).toBeUndefined()

    fireEvent.contextMenu(second)
    expect(contextAt(emphasis)).toBeUndefined()
    expect(contextAt(second)).toEqual(linkContext('第二篇', SECOND_HREF))

    fireEvent.contextMenu(answer)
    expect(contextAt(answer)).toBeUndefined()
    expect(contextAt(second)).toBeUndefined()
  })

  it('clears its published context on pointer input, keyboard input and unmount', () => {
    const { unmount } = render(<MenuHarness />)
    const link = screen.getByTestId('docs-link')
    selectContents(link)
    fireEvent.contextMenu(link)
    expect(contextAt(link)).toBeDefined()
    fireEvent.pointerDown(document.body)
    expect(contextAt(link)).toBeUndefined()

    fireEvent.contextMenu(link)
    expect(contextAt(link)).toBeDefined()
    fireEvent.keyDown(document, { key: 'Shift' })
    expect(contextAt(link)).toBeUndefined()

    fireEvent.contextMenu(link)
    expect(contextAt(link)).toBeDefined()
    unmount()
    expect(contextAt(link)).toBeUndefined()
  })

  it('preserves an unrelated context attribute already present on the target', () => {
    render(<MenuHarness />)
    const link = screen.getByTestId('docs-link')
    const existing = JSON.stringify({ webviewSection: 'other', existing: true })
    link.setAttribute('data-vscode-context', existing)
    selectContents(link)
    fireEvent.contextMenu(link)
    expect(link.getAttribute('data-vscode-context')).toBe(existing)
    fireEvent.pointerDown(document.body)
    expect(link.getAttribute('data-vscode-context')).toBe(existing)
  })
})
