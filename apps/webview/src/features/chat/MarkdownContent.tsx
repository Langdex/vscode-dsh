import { createPortal } from 'react-dom'
import {
  useEffect,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from 'react'
import { useI18n } from '../../i18n.js'
import { CopyButton } from './CopyButton.js'
import { ContentFlow } from '../../components/common/ContentFlow.js'
import { useStreamingReveal } from './useStreamingReveal.js'
import { useStreamingTextFade } from './useStreamingTextFade.js'
import { createHighlightKeySubscription, resolveBundledLanguage } from './shiki.js'
import {
  createMarkdownProjector,
  type FrozenBlock,
  type HighlightMemory,
  type TailProjection,
} from './markdown-stream.js'
import 'katex/dist/katex.min.css'

const EMPTY_PRODUCED_FILES: readonly string[] = []
const EMPTY_HIGHLIGHT_KEYS: ReadonlySet<string> = new Set()

// A single unindented prose line with no Markdown delimiters can update one
// React text node. Anything that can change the block structure goes through
// the normal parser, including numbered lists and HTML entities.
const PLAIN_STREAMING_LINE =
  /^[\p{L}\p{Extended_Pictographic}][\p{L}\p{M}\p{N}\p{Extended_Pictographic}\u200D ,.!?:;，。！？、；：]*$/u

const SIMPLE_PARAGRAPH_HTML = /^<p>([^<&]*)<\/p>\n?$/u

export interface MarkdownContentProps {
  readonly markdown: string
  /** Streaming messages render completed blocks separately from the tail. */
  readonly streaming?: boolean
  readonly smoothStreaming?: boolean
  readonly preserveLineBreaks?: boolean
  readonly quoteSource?: boolean
  readonly onOpenLink?: ((href: string) => void) | undefined
  /** Successful mutation paths from the closing assistant turn. */
  readonly producedFiles?: readonly string[]
}

export const MarkdownContent = memo(function MarkdownContent({
  markdown,
  streaming = false,
  smoothStreaming = false,
  preserveLineBreaks = false,
  quoteSource = false,
  onOpenLink,
  producedFiles = EMPTY_PRODUCED_FILES,
}: MarkdownContentProps): ReactElement {
  const { t } = useI18n()
  const contentRef = useRef<HTMLDivElement>(null)
  const markdownProjector = useMemo(() => createMarkdownProjector(preserveLineBreaks), [preserveLineBreaks])
  const highlightMemory = useRef<HighlightMemory>(new Map())
  const [highlightState, setHighlightState] = useState<{
    readonly revision: number
    readonly completedKey: string | undefined
  }>({ revision: 0, completedKey: undefined })
  const highlightSubscription = useMemo(
    () =>
      createHighlightKeySubscription((completedKey) => {
        setHighlightState((current) => ({ revision: current.revision + 1, completedKey }))
      }),
    [],
  )
  useEffect(() => () => highlightSubscription.dispose(), [highlightSubscription])

  const [copyRegions, setCopyRegions] = useState<readonly MountedCopyRegion[]>([])
  // Rich text already arrives in paint-sized batches from the store. Each
  // intermediate reveal would also run the parser and rebuild the live DOM.
  const isPlainLine = smoothStreaming && PLAIN_STREAMING_LINE.test(markdown)
  const visibleMarkdown = useStreamingReveal(markdown, streaming, isPlainLine)
  const plainText = isPlainLine ? visibleMarkdown.trimEnd() : undefined
  const projection = useMemo(
    () =>
      isPlainLine
        ? undefined
        : markdownProjector(
            visibleMarkdown,
            streaming,
            highlightMemory.current,
            highlightState.completedKey,
            highlightState.revision,
          ),
    [
      isPlainLine,
      visibleMarkdown,
      markdownProjector,
      streaming,
      highlightState.completedKey,
      highlightState.revision,
    ],
  )

  const pendingHighlightKeys = projection?.pendingHighlightKeys ?? EMPTY_HIGHLIGHT_KEYS
  useLayoutEffect(() => {
    highlightSubscription.sync(pendingHighlightKeys)
  }, [highlightSubscription, pendingHighlightKeys])

  const fadeSignal =
    plainText ??
    (projection === undefined
      ? ''
      : projection.mode === 'single'
        ? `s:${projection.domRevision}`
        : `t:${projection.domRevision}:${projection.tailRevision}`)

  useStreamingTextFade(contentRef, fadeSignal, streaming || visibleMarkdown !== markdown, smoothStreaming)

  const singleMarkup = useMemo(
    () => (projection?.mode === 'single' ? { __html: projection.html } : undefined),
    [projection],
  )
  const domRevision = projection?.domRevision ?? 0

  useLayoutEffect(() => {
    const container = contentRef.current
    if (container === null) return
    if (streaming) {
      setCopyRegions((current) => (current.length === 0 ? current : []))
      return
    }

    const mounted: MountedCopyRegion[] = []
    for (const region of container.querySelectorAll<HTMLDivElement>('.dsh-markdown__copy-region')) {
      const target = region.querySelector<HTMLElement>('pre, table')
      const mount = region.querySelector<HTMLDivElement>('.dsh-markdown__copy-mount')
      if (target === null || mount === null) continue
      const kind = target.tagName.toLowerCase() === 'table' ? 'table' : 'code'
      const label =
        kind === 'table' ? t('markdown.table') : (codeLanguageLabel(target) ?? t('markdown.plainText'))
      const ariaLabel = kind === 'table' ? label : t('markdown.codeBlock', { language: label })
      const codeAttributes =
        kind === 'code'
          ? ['tabindex', 'role', 'aria-label'].map((name) => ({ name, value: target.getAttribute(name) }))
          : []
      let details: string
      let scrollPort: HTMLElement | null = null
      if (kind === 'table') {
        const columns = target.querySelector<HTMLTableRowElement>('tr')?.cells.length ?? 0
        details = t('markdown.tableDimensions', {
          rows: target.querySelectorAll('tbody tr').length,
          columns,
        })
        scrollPort = target.parentElement
        scrollPort?.setAttribute('tabindex', '0')
        scrollPort?.setAttribute('role', 'region')
        scrollPort?.setAttribute('aria-label', label)
      } else {
        const source = (target.textContent ?? '').replace(/\n$/u, '')
        details = t('markdown.codeLines', { count: source === '' ? 0 : source.split('\n').length })
        target.tabIndex = 0
        target.setAttribute('role', 'region')
        target.setAttribute('aria-label', ariaLabel)
      }
      mounted.push({ region, mount, scrollPort, target, label, ariaLabel, details, codeAttributes })
    }
    // Portals belong to the existing React tree. Separate roots per block made
    // parent cleanup synchronously unmount roots during React's own commit.
    setCopyRegions((current) => (current.length === 0 && mounted.length === 0 ? current : mounted))

    const mentions: MountedFileMention[] = []
    if (onOpenLink !== undefined && producedFiles.length > 0) {
      for (const code of Array.from(container.querySelectorAll<HTMLElement>('code'))) {
        // Fenced blocks are copied as a unit and must never turn individual
        // source-code tokens into file-open actions.
        if (code.closest('pre') !== null) continue
        const value = code.textContent ?? ''
        const path = resolveProducedPath(producedFiles, value)
        if (path === undefined) continue

        const button = document.createElement('button')
        button.type = 'button'
        button.className = 'dsh-inline-reference'
        button.title = path
        button.setAttribute('aria-label', t('timeline.openProduced', { name: path }))
        button.textContent = value
        const handleClick = (): void => onOpenLink(path)
        button.addEventListener('click', handleClick)
        const originalChildren = Array.from(code.childNodes)
        code.replaceChildren(button)
        mentions.push({ button, code, originalChildren, handleClick })
      }
    }

    return () => {
      for (const mention of mentions) {
        mention.button.removeEventListener('click', mention.handleClick)
        if (mention.button.parentNode === mention.code)
          mention.code.replaceChildren(...mention.originalChildren)
      }
      for (const entry of mounted) {
        for (const { name, value } of entry.codeAttributes) {
          if (value === null) entry.target.removeAttribute(name)
          else entry.target.setAttribute(name, value)
        }
        entry.scrollPort?.removeAttribute('tabindex')
        entry.scrollPort?.removeAttribute('role')
        entry.scrollPort?.removeAttribute('aria-label')
      }
    }
  }, [onOpenLink, producedFiles, domRevision, plainText, streaming, t])

  // A single mounted reply can contain dozens of highlighted blocks. Measure
  // after the toolbar portals mount, without forcing layout during React commit.
  useLayoutEffect(() => {
    if (streaming || copyRegions.length === 0 || typeof ResizeObserver === 'undefined') return
    if (!contentRef.current?.closest('.dsh-timeline')) return
    const observer = new ResizeObserver((entries) => {
      for (const { target, contentRect } of entries) {
        if (!(target instanceof HTMLElement) || contentRect.height <= 0) continue
        target.style.setProperty('--dsh-block-height', `${contentRect.height}px`)
        target.dataset.measuredBlock = 'true'
        observer.unobserve(target)
      }
    })
    for (const { region } of copyRegions) observer.observe(region)
    return () => {
      observer.disconnect()
      for (const { region } of copyRegions) {
        delete region.dataset.measuredBlock
        region.style.removeProperty('--dsh-block-height')
      }
    }
  }, [copyRegions, streaming])

  const handleClick = (event: MouseEvent<HTMLDivElement>): void => {
    const target = event.target
    if (!(target instanceof Element)) return
    const link = target.closest<HTMLElement>('[data-dsh-link]')
    const href = link?.getAttribute('data-dsh-link')
    if (href === null || href === undefined || href.trim() === '') return
    event.preventDefault()
    onOpenLink?.(href)
  }

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    const target = event.target
    if (!(target instanceof Element)) return
    const link = target.closest<HTMLElement>('[data-dsh-link]')
    const href = link?.getAttribute('data-dsh-link')
    if (href === null || href === undefined || href.trim() === '') return
    event.preventDefault()
    onOpenLink?.(href)
  }

  return (
    <>
      <ContentFlow
        ref={contentRef}
        className={`dsh-markdown${streaming ? ' dsh-markdown--streaming' : ''}`}
        data-quote-source={quoteSource && !streaming ? '' : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        dangerouslySetInnerHTML={
          plainText === undefined && singleMarkup !== undefined ? singleMarkup : undefined
        }
      >
        {plainText !== undefined ? (
          <p>{plainText}</p>
        ) : projection?.mode === 'split' ? (
          <>
            {projection.frozenBlocks.length > 0 ? (
              <FrozenMarkdown key="frozen" blocks={projection.frozenBlocks} />
            ) : null}
            <StreamingTail key="tail" tail={projection.tail} streaming={streaming} />
          </>
        ) : null}
      </ContentFlow>
      {copyRegions.map((entry, index) =>
        createPortal(
          <div className="dsh-markdown__block-toolbar" role="group" aria-label={entry.ariaLabel}>
            <span className="dsh-markdown__block-label">{entry.label}</span>
            <span className="dsh-markdown__block-meta">{entry.details}</span>
            <CopyButton
              text={copyableMarkdown(entry.target)}
              className="dsh-markdown__copy-button"
              translate={t}
            />
          </div>,
          entry.mount,
          `copy-${index}`,
        ),
      )}
    </>
  )
})

interface MountedFrozenBlock {
  readonly id: number
  html: string
  nodes: ChildNode[]
}

/**
 * Owns the completed block prefix in the live DOM. New blocks append in O(1)
 * via insertAdjacentHTML, and a late Shiki highlight replaces only that single
 * block's DOM nodes without disturbing surrounding paragraphs, tables, or selection.
 */
const FrozenMarkdown = memo(function FrozenMarkdown({
  blocks,
}: {
  readonly blocks: readonly FrozenBlock[]
}): ReactElement {
  const regionRef = useRef<HTMLDivElement>(null)
  const mountedRef = useRef<MountedFrozenBlock[]>([])

  useLayoutEffect(() => {
    const element = regionRef.current
    if (element === null) return

    let entries = mountedRef.current
    if (entries.length > 0 && element.childNodes.length === 0) {
      entries = []
      mountedRef.current = entries
    }

    let prefixMatches = blocks.length >= entries.length
    if (prefixMatches) {
      for (let i = 0; i < entries.length; i += 1) {
        if (entries[i]!.id !== blocks[i]!.id) {
          prefixMatches = false
          break
        }
      }
    }

    if (!prefixMatches) {
      element.textContent = ''
      entries = []
      mountedRef.current = entries
    }

    // Surgically replace any existing block whose HTML changed (e.g. a closed
    // code fence receiving its asynchronous Shiki highlight).
    for (let i = 0; i < entries.length; i += 1) {
      const entry = entries[i]!
      const block = blocks[i]!
      if (entry.html === block.html) continue
      const template = element.ownerDocument.createElement('template')
      template.innerHTML = block.html
      const replacement = Array.from(template.content.childNodes)
      const anchor = entry.nodes[0]
      if (anchor !== undefined && anchor.parentNode === element) {
        for (const node of replacement) element.insertBefore(node, anchor)
        for (const oldNode of entry.nodes) {
          if (oldNode.parentNode === element) element.removeChild(oldNode)
        }
      } else {
        for (const node of replacement) element.appendChild(node)
      }
      entry.html = block.html
      entry.nodes = replacement
    }

    // Append newly frozen blocks in O(1) each.
    for (let i = entries.length; i < blocks.length; i += 1) {
      const block = blocks[i]!
      const previousLast = element.lastChild
      element.insertAdjacentHTML('beforeend', block.html)
      const added: ChildNode[] = []
      for (
        let node = previousLast === null ? element.firstChild : previousLast.nextSibling;
        node !== null;
        node = node.nextSibling
      ) {
        added.push(node)
      }
      entries.push({ id: block.id, html: block.html, nodes: added })
    }
  }, [blocks])

  return <div ref={regionRef} data-dsh-markdown-frozen="true" />
})

type MountedTailState =
  | { readonly kind: 'empty'; revision: number }
  | {
      readonly kind: 'table'
      readonly tableKey: string
      readonly table: HTMLTableElement
      readonly tbody: HTMLTableSectionElement
      gridLocked: boolean
      completedCount: number
      activeTr: HTMLTableRowElement | null
      activeTds: HTMLTableCellElement[]
      activeCellHtmls: string[]
      revision: number
    }
  | {
      readonly kind: 'code'
      readonly codeKey: string
      readonly region: HTMLDivElement
      pre: HTMLPreElement
      highlightedHtml: string | undefined
      remainderNode: Text
      remainder: string
      revision: number
    }
  | {
      readonly kind: 'list'
      readonly listKey: string
      readonly list: HTMLUListElement | HTMLOListElement
      completedCount: number
      activeLi: HTMLLIElement | null
      activeItemHtml: string | undefined
      revision: number
    }
  | {
      readonly kind: 'html'
      html: string
      plainParagraph: { readonly p: HTMLParagraphElement; readonly textNode: Text } | null
      revision: number
    }

/**
 * Surgically patches the active streaming block in place:
 * - Tables keep `<table>`, `<thead>`, and every completed `<tr>` untouched,
 *   appending new rows and updating only the single active trailing `<tr>`.
 * - Fenced code blocks update a single trailing text node on intra-line deltas,
 *   preserving horizontal scroll and avoiding thousands of Shiki DOM recreations.
 * - Flat lists keep all completed `<li>` nodes untouched and update only the tail.
 */
const StreamingTail = memo(function StreamingTail({
  tail,
  streaming,
}: {
  readonly tail: TailProjection
  readonly streaming: boolean
}): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const stateRef = useRef<MountedTailState | undefined>(undefined)

  useLayoutEffect(() => {
    const element = containerRef.current
    if (element === null) return

    let state = stateRef.current
    if (state !== undefined && state.kind !== 'empty' && element.childNodes.length === 0) {
      state = undefined
      stateRef.current = undefined
    }
    if (
      state !== undefined &&
      state.revision === tail.revision &&
      state.kind === tail.kind &&
      !(state.kind === 'table' && state.gridLocked && !streaming)
    ) {
      return
    }

    if (tail.kind === 'empty') {
      if (element.childNodes.length > 0) element.textContent = ''
      stateRef.current = { kind: 'empty', revision: tail.revision }
      return
    }

    if (tail.kind === 'table') {
      if (state?.kind !== 'table' || state.tableKey !== tail.tableKey || !state.tbody.isConnected) {
        element.innerHTML = `${tail.headerHtml}${tail.completedRows.join('')}</tbody></table>\n</div></div>`
        const table = element.querySelector<HTMLTableElement>('table')
        const tbody = element.querySelector<HTMLTableSectionElement>('tbody')
        if (table === null || tbody === null) {
          stateRef.current = undefined
          return
        }
        let activeTr: HTMLTableRowElement | null = null
        let activeTds: HTMLTableCellElement[] = []
        let activeCellHtmls: string[] = []
        if (tail.activeRowCells !== undefined) {
          const created = createActiveTableRow(
            element.ownerDocument,
            tail.aligns,
            tail.activeRowCells,
            streaming,
          )
          tbody.appendChild(created.tr)
          activeTr = created.tr
          activeTds = created.tds
          activeCellHtmls = tail.activeRowCells.slice()
        }
        const nextState: Extract<MountedTailState, { readonly kind: 'table' }> = {
          kind: 'table',
          tableKey: tail.tableKey,
          table,
          tbody,
          gridLocked: false,
          completedCount: tail.completedRows.length,
          activeTr,
          activeTds,
          activeCellHtmls,
          revision: tail.revision,
        }
        if (streaming && tail.completedRows.length >= 2) {
          enableStreamingTableGrid(nextState, tail.aligns.length)
        }
        stateRef.current = nextState
        return
      }

      if (tail.completedRows.length > state.completedCount) {
        if (
          tail.completedRows.length === state.completedCount + 1 &&
          state.activeTr !== null &&
          tail.lastCompletedRowCells !== undefined
        ) {
          // Promote the live <tr> into a completed row in place, updating only
          // cells that changed on the row's final token.
          for (let i = 0; i < tail.lastCompletedRowCells.length; i += 1) {
            const nextHtml = tail.lastCompletedRowCells[i] ?? ''
            if (state.activeCellHtmls[i] === nextHtml) continue
            const td = state.activeTds[i]
            if (td !== undefined) writeCellContent(td, nextHtml)
          }
          state.activeTr = null
          state.activeTds = []
          state.activeCellHtmls = []
          state.completedCount = tail.completedRows.length
        } else {
          if (state.activeTr !== null) {
            state.activeTr.remove()
            state.activeTr = null
            state.activeTds = []
            state.activeCellHtmls = []
          }
          const previousLast = state.tbody.lastElementChild
          state.tbody.insertAdjacentHTML('beforeend', tail.completedRows.slice(state.completedCount).join(''))
          if (streaming) {
            for (
              let row =
                previousLast === null ? state.tbody.firstElementChild : previousLast.nextElementSibling;
              row !== null;
              row = row.nextElementSibling
            ) {
              row.setAttribute('data-stream-row', 'true')
            }
          }
          state.completedCount = tail.completedRows.length
        }
      }

      if (tail.activeRowCells === undefined) {
        if (state.activeTr !== null) {
          state.activeTr.remove()
          state.activeTr = null
          state.activeTds = []
          state.activeCellHtmls = []
        }
      } else if (state.activeTr === null) {
        const created = createActiveTableRow(
          element.ownerDocument,
          tail.aligns,
          tail.activeRowCells,
          streaming,
        )
        state.tbody.appendChild(created.tr)
        state.activeTr = created.tr
        state.activeTds = created.tds
        state.activeCellHtmls = tail.activeRowCells.slice()
      } else {
        for (let i = 0; i < tail.activeRowCells.length; i += 1) {
          const nextHtml = tail.activeRowCells[i] ?? ''
          if (state.activeCellHtmls[i] === nextHtml) continue
          const td = state.activeTds[i]
          if (td !== undefined) writeCellContent(td, nextHtml)
          state.activeCellHtmls[i] = nextHtml
        }
      }

      // After two completed rows establish natural column proportions, switch
      // the streaming table to CSS Grid rows with `content-visibility: auto`
      // so off-screen rows skip Blink layout and paint (O(1) per frame).
      if (streaming && !state.gridLocked && state.completedCount >= 2) {
        enableStreamingTableGrid(state, tail.aligns.length)
      } else if (!streaming && state.gridLocked) {
        disableStreamingTableGrid(state)
      }
      state.revision = tail.revision
      return
    }

    if (tail.kind === 'code') {
      const codeState =
        state?.kind === 'code' && state.codeKey === tail.codeKey && state.region.isConnected
          ? state
          : undefined
      if (
        codeState !== undefined &&
        codeState.highlightedHtml === tail.highlightedHtml &&
        codeState.pre.isConnected
      ) {
        if (tail.remainder !== codeState.remainder) {
          codeState.remainderNode.data = tail.remainder
          codeState.remainder = tail.remainder
        }
        codeState.revision = tail.revision
        return
      }

      const doc = element.ownerDocument
      let region: HTMLDivElement
      let previousPre: HTMLPreElement | null = null
      let scrollLeft = 0
      if (codeState !== undefined) {
        region = codeState.region
        previousPre = codeState.pre
        scrollLeft = previousPre.scrollLeft
      } else {
        element.textContent = ''
        region = doc.createElement('div')
        region.className = 'dsh-markdown__copy-region dsh-markdown__copy-region--code'
        const mount = doc.createElement('div')
        mount.className = 'dsh-markdown__copy-mount'
        region.appendChild(mount)
        element.appendChild(region)
      }

      let pre: HTMLPreElement
      let remainderNode: Text
      if (tail.highlightedHtml !== undefined) {
        const template = doc.createElement('template')
        template.innerHTML = tail.highlightedHtml
        const parsedPre = template.content.firstElementChild as HTMLPreElement | null
        if (parsedPre !== null && parsedPre.tagName.toLowerCase() === 'pre') {
          pre = parsedPre
          if (tail.language !== undefined) pre.setAttribute('data-code-language', tail.language)
          const codeEl = pre.querySelector('code')
          const lastSpan = codeEl?.lastElementChild
          remainderNode = doc.createTextNode(tail.remainder)
          if (lastSpan !== null && lastSpan !== undefined && lastSpan.classList.contains('line')) {
            lastSpan.appendChild(remainderNode)
          } else if (codeEl !== null) {
            const lineSpan = doc.createElement('span')
            lineSpan.className = 'line'
            lineSpan.appendChild(remainderNode)
            codeEl.appendChild(lineSpan)
          }
        } else {
          const fallback = createPlainCodePre(doc, tail.rawLanguageClass, tail.remainder)
          pre = fallback.pre
          remainderNode = fallback.remainderNode
        }
      } else {
        const plain = createPlainCodePre(doc, tail.rawLanguageClass, tail.remainder)
        pre = plain.pre
        remainderNode = plain.remainderNode
      }

      if (previousPre !== null && previousPre.parentNode === region) {
        region.replaceChild(pre, previousPre)
      } else {
        region.appendChild(pre)
      }
      if (scrollLeft > 0) pre.scrollLeft = scrollLeft

      stateRef.current = {
        kind: 'code',
        codeKey: tail.codeKey,
        region,
        pre,
        highlightedHtml: tail.highlightedHtml,
        remainderNode,
        remainder: tail.remainder,
        revision: tail.revision,
      }
      return
    }

    if (tail.kind === 'list') {
      if (state?.kind !== 'list' || state.listKey !== tail.listKey || !state.list.isConnected) {
        const doc = element.ownerDocument
        element.textContent = ''
        const list = doc.createElement(tail.tag)
        if (tail.tag === 'ol' && tail.start !== undefined && tail.start !== 1) {
          list.setAttribute('start', String(tail.start))
        }
        if (tail.completedItems.length > 0) {
          list.insertAdjacentHTML('beforeend', tail.completedItems.join(''))
        }
        let activeLi: HTMLLIElement | null = null
        if (tail.activeItemHtml !== undefined) {
          list.insertAdjacentHTML('beforeend', tail.activeItemHtml)
          activeLi = list.lastElementChild as HTMLLIElement | null
        }
        element.appendChild(list)
        stateRef.current = {
          kind: 'list',
          listKey: tail.listKey,
          list,
          completedCount: tail.completedItems.length,
          activeLi,
          activeItemHtml: tail.activeItemHtml,
          revision: tail.revision,
        }
        return
      }

      if (tail.completedItems.length > state.completedCount) {
        if (tail.completedItems.length === state.completedCount + 1 && state.activeLi !== null) {
          const finalHtml = tail.completedItems[state.completedCount] ?? ''
          if (state.activeItemHtml !== finalHtml) {
            state.activeLi.innerHTML = stripOuterTag(finalHtml, 'li')
          }
          state.activeLi = null
          state.activeItemHtml = undefined
          state.completedCount = tail.completedItems.length
        } else {
          if (state.activeLi !== null) {
            state.activeLi.remove()
            state.activeLi = null
            state.activeItemHtml = undefined
          }
          state.list.insertAdjacentHTML('beforeend', tail.completedItems.slice(state.completedCount).join(''))
          state.completedCount = tail.completedItems.length
        }
      }

      if (tail.activeItemHtml === undefined) {
        if (state.activeLi !== null) {
          state.activeLi.remove()
          state.activeLi = null
          state.activeItemHtml = undefined
        }
      } else if (tail.activeItemHtml !== state.activeItemHtml) {
        if (state.activeLi === null) {
          state.list.insertAdjacentHTML('beforeend', tail.activeItemHtml)
          state.activeLi = state.list.lastElementChild as HTMLLIElement | null
        } else {
          state.activeLi.innerHTML = stripOuterTag(tail.activeItemHtml, 'li')
        }
        state.activeItemHtml = tail.activeItemHtml
      }
      state.revision = tail.revision
      return
    }

    // Generic HTML tail with an O(1) text-node fast path for simple paragraphs.
    const simpleMatch = SIMPLE_PARAGRAPH_HTML.exec(tail.html)
    if (
      simpleMatch !== null &&
      state?.kind === 'html' &&
      state.plainParagraph !== null &&
      state.plainParagraph.p.isConnected
    ) {
      const nextText = simpleMatch[1] ?? ''
      if (state.plainParagraph.textNode.data !== nextText) {
        state.plainParagraph.textNode.data = nextText
      }
      state.html = tail.html
      state.revision = tail.revision
      return
    }

    if (simpleMatch !== null) {
      const doc = element.ownerDocument
      element.textContent = ''
      const p = doc.createElement('p')
      const textNode = doc.createTextNode(simpleMatch[1] ?? '')
      p.appendChild(textNode)
      element.appendChild(p)
      stateRef.current = {
        kind: 'html',
        html: tail.html,
        plainParagraph: { p, textNode },
        revision: tail.revision,
      }
      return
    }

    if (
      state?.kind === 'html' &&
      tail.html.includes('<table') &&
      reconcileFallbackTableInPlace(element, tail.html)
    ) {
      state.html = tail.html
      state.plainParagraph = null
      state.revision = tail.revision
      return
    }

    element.innerHTML = tail.html
    stateRef.current = {
      kind: 'html',
      html: tail.html,
      plainParagraph: null,
      revision: tail.revision,
    }
  }, [tail, streaming])

  return <div ref={containerRef} data-dsh-markdown-tail="true" hidden={tail.kind === 'empty'} />
})

function enableStreamingTableGrid(
  state: Extract<MountedTailState, { readonly kind: 'table' }>,
  columnCount: number,
): void {
  const { table } = state
  const tableWidth = table.getBoundingClientRect().width
  if (tableWidth <= 0) return
  const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>('thead tr:first-child th'))
  if (headers.length !== columnCount) return
  const widths = headers.map((th) => th.getBoundingClientRect().width)
  if (widths.some((width) => width <= 0)) return

  const wide = columnCount >= 4
  if (wide) {
    let total = 0
    const tracks: string[] = []
    for (const width of widths) {
      const clamped = Math.max(88, Math.round(width))
      total += clamped
      tracks.push(`${clamped}px`)
    }
    table.style.setProperty('--dsh-stream-table-cols', tracks.join(' '))
    table.style.width = `${total}px`
  } else {
    const tracks = widths.map((width) => `minmax(0, ${Math.max(0.5, width / 100).toFixed(2)}fr)`)
    table.style.setProperty('--dsh-stream-table-cols', tracks.join(' '))
  }
  table.setAttribute('data-streaming-grid', 'true')
  state.gridLocked = true
}

function disableStreamingTableGrid(state: Extract<MountedTailState, { readonly kind: 'table' }>): void {
  const { table } = state
  table.removeAttribute('data-streaming-grid')
  table.style.removeProperty('--dsh-stream-table-cols')
  table.style.width = ''
  state.gridLocked = false
}

/**
 * Even when a table lives inside a blockquote or nested list and falls back to
 * `tail.kind === 'html'`, preserve existing `<table>`, `<thead>`, and completed
 * `<tr>` nodes so the scrollport and earlier rows are never rebuilt per token.
 */
function reconcileFallbackTableInPlace(element: HTMLDivElement, nextHtml: string): boolean {
  const existingTables = element.querySelectorAll<HTMLTableElement>('table')
  if (existingTables.length !== 1) return false
  const existingTable = existingTables[0]!
  const existingThead = existingTable.tHead
  const existingTbody = existingTable.tBodies[0]
  if (existingThead === null || existingTbody === undefined) return false

  const template = element.ownerDocument.createElement('template')
  template.innerHTML = nextHtml
  const nextTables = template.content.querySelectorAll<HTMLTableElement>('table')
  if (nextTables.length !== 1) return false
  const nextTable = nextTables[0]!
  const nextThead = nextTable.tHead
  const nextTbody = nextTable.tBodies[0]
  if (nextThead === null || nextTbody === undefined) return false
  if (existingThead.innerHTML !== nextThead.innerHTML) return false
  if (
    existingTable.closest('.dsh-markdown__copy-region')?.className !==
    nextTable.closest('.dsh-markdown__copy-region')?.className
  ) {
    return false
  }
  // Ensure there is no trailing content after the table that changed.
  const existingRegion = existingTable.closest('.dsh-markdown__copy-region')
  const nextRegion = nextTable.closest('.dsh-markdown__copy-region')
  if (existingRegion?.nextSibling !== null || nextRegion?.nextSibling !== null) return false

  const existingRows = Array.from(existingTbody.rows)
  const nextRows = Array.from(nextTbody.rows)
  if (nextRows.length < existingRows.length) return false

  // Keep all unchanged leading rows; update only the last existing row if needed
  // and append newly arrived rows.
  const stableLimit = Math.max(0, existingRows.length - 1)
  for (let i = stableLimit; i < existingRows.length; i += 1) {
    const oldRow = existingRows[i]!
    const newRow = nextRows[i]!
    if (oldRow.innerHTML !== newRow.innerHTML) {
      oldRow.innerHTML = newRow.innerHTML
    }
  }
  for (let i = existingRows.length; i < nextRows.length; i += 1) {
    existingTbody.appendChild(nextRows[i]!)
  }
  return true
}

function createActiveTableRow(
  doc: Document,
  aligns: readonly ('' | 'left' | 'center' | 'right')[],
  cells: readonly string[],
  animate: boolean,
): { readonly tr: HTMLTableRowElement; readonly tds: HTMLTableCellElement[] } {
  const tr = doc.createElement('tr')
  if (animate) tr.setAttribute('data-stream-row', 'true')
  const tds: HTMLTableCellElement[] = new Array<HTMLTableCellElement>(aligns.length)
  for (let i = 0; i < aligns.length; i += 1) {
    const td = doc.createElement('td')
    const align = aligns[i] ?? ''
    if (align !== '') td.style.textAlign = align
    writeCellContent(td, cells[i] ?? '')
    tr.appendChild(td)
    tds[i] = td
  }
  return { tr, tds }
}

function writeCellContent(cell: HTMLElement, html: string): void {
  if (!html.includes('<') && !html.includes('&')) {
    const first = cell.firstChild
    if (first !== null && first.nextSibling === null && first.nodeType === Node.TEXT_NODE) {
      if ((first as Text).data !== html) (first as Text).data = html
      return
    }
    cell.textContent = html
  } else {
    cell.innerHTML = html
  }
}

function createPlainCodePre(
  doc: Document,
  rawLanguageClass: string | undefined,
  text: string,
): { readonly pre: HTMLPreElement; readonly remainderNode: Text } {
  const pre = doc.createElement('pre')
  const code = doc.createElement('code')
  if (rawLanguageClass !== undefined) code.className = `language-${rawLanguageClass}`
  const remainderNode = doc.createTextNode(text)
  code.appendChild(remainderNode)
  pre.appendChild(code)
  return { pre, remainderNode }
}

function stripOuterTag(html: string, tag: 'tr' | 'li'): string {
  const open = `<${tag}>`
  const close = `</${tag}>`
  const start = html.indexOf(open)
  const end = html.lastIndexOf(close)
  if (start === -1 || end === -1 || end <= start) return html
  return html.slice(start + open.length, end)
}

interface MountedCopyRegion {
  readonly region: HTMLDivElement
  readonly mount: HTMLDivElement
  readonly scrollPort: HTMLElement | null
  readonly target: HTMLElement
  readonly label: string
  readonly ariaLabel: string
  readonly details: string
  readonly codeAttributes: readonly { readonly name: string; readonly value: string | null }[]
}

/** Language is content metadata, never executable HTML or an unbounded label. */
function codeLanguageLabel(target: HTMLElement): string | undefined {
  const languageClass = Array.from(target.querySelector('code')?.classList ?? []).find((value) =>
    value.startsWith('language-'),
  )
  const raw = target.getAttribute('data-code-language') ?? languageClass?.slice(9)
  if (raw === undefined || raw === null || !/^[a-zA-Z0-9][a-zA-Z0-9_+#.-]{0,39}$/u.test(raw)) return undefined
  return resolveBundledLanguage(raw) ?? raw
}

interface MountedFileMention {
  readonly button: HTMLButtonElement
  readonly code: HTMLElement
  readonly originalChildren: readonly ChildNode[]
  readonly handleClick: () => void
}

function resolveProducedPath(paths: readonly string[], value: string): string | undefined {
  if (paths.includes(value)) return value
  const matches = paths.filter((path) => producedFileBasename(path) === value)
  return matches.length === 1 ? matches[0] : undefined
}

function producedFileBasename(value: string): string {
  const slash = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
  return slash === -1 ? value : value.slice(slash + 1)
}

function copyableMarkdown(target: HTMLElement): string {
  if (target instanceof HTMLTableElement) {
    return Array.from(target.rows, (row) =>
      Array.from(row.cells, (cell) => cell.textContent?.trim() ?? '').join('\t'),
    ).join('\n')
  }
  return target.textContent ?? ''
}
