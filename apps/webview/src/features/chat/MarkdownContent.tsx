import MarkdownIt from 'markdown-it'
import * as katex from 'katex'
import texmath from 'markdown-it-texmath'
import { createPortal } from 'react-dom'
import {
  useEffect,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactElement,
} from 'react'
import { useI18n } from '../../i18n.js'
import { CopyButton } from './CopyButton.js'
import { ContentFlow } from '../../components/common/ContentFlow.js'
import { useStreamingReveal } from './useStreamingReveal.js'
import { useStreamingTextFade } from './useStreamingTextFade.js'
import {
  cachedCodeHighlight,
  codeHighlightVersion,
  requestCodeHighlight,
  resolveBundledLanguage,
  subscribeCodeHighlights,
  type WebviewLanguage,
} from './shiki.js'
import 'katex/dist/katex.min.css'

const EMPTY_PRODUCED_FILES: readonly string[] = []

// A single unindented prose line with no Markdown delimiters can update one
// React text node. Anything that can change the block structure goes through
// the normal parser, including numbered lists and HTML entities.
const PLAIN_STREAMING_LINE =
  /^[\p{L}\p{Extended_Pictographic}][\p{L}\p{M}\p{N}\p{Extended_Pictographic}\u200D ,.!?:;，。！？、；：]*$/u

// Each line starts as prose, so none can open a list, fence, block math or a
// link reference definition. Blank lines isolate their inline Markdown.
const INDEPENDENT_PARAGRAPHS = /^\p{L}[^\r\n]*(?:\n\n\p{L}[^\r\n]*)*$/u

const MAX_STREAMING_MATH_CACHE_LENGTH = 512 * 1024

/**
 * A streaming block is highlighted again once it has grown by this fraction of
 * its own size. Tokenizing a prefix costs as much as the whole block, so a
 * fixed step would make long blocks quadratic in the number of deltas; scaling
 * the step keeps a block at a bounded number of runs.
 */
const STREAMING_HIGHLIGHT_GROWTH = 8
const STREAMING_HIGHLIGHT_MIN_GROWTH = 256

/**
 * Shiki closes a highlighted block with an empty line for whatever follows its
 * last newline. Streaming code reuses that line for the text still being
 * written, so the in-progress line shows up immediately instead of waiting for
 * the next highlight.
 */
const TRAILING_EMPTY_LINE = '<span class="line"></span></code></pre>'

function createMarkdownRenderer(options: { readonly breaks: boolean }): MarkdownIt {
  const renderer = new MarkdownIt({
    // Model output often contains soft-wrapped source lines. Standard Markdown
    // whitespace keeps those wraps from becoming accidental visual line breaks;
    // explicit hard breaks and blank lines still retain their meaning.
    breaks: options.breaks,
    html: false,
    linkify: false,
    typographer: false,
  })

  // Markdown is untrusted content. Do not leave a native href in the
  // Webview: a browser navigation must never happen before the extension host
  // has received an explicit user gesture and applied its own policy.
  renderer.renderer.rules.link_open = (tokens, index, renderOptions, _env, self): string => {
    const token = tokens[index]
    const href = token?.attrGet('href')
    if (token === undefined || href === null || href === undefined || href.startsWith('#')) {
      return self.renderToken(tokens, index, renderOptions)
    }

    token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'href')
    token.attrSet('data-dsh-link', href)
    token.attrSet('role', 'link')
    token.attrSet('tabindex', '0')
    return self.renderToken(tokens, index, renderOptions)
  }

  // Model output is untrusted UI input. Keep raw HTML and remote images out of the
  // webview while retaining the common Markdown used in conversations.
  renderer.disable(['image'])
  renderer.use(texmath, {
    engine: katex,
    delimiters: 'dollars',
    katexOptions: {
      // Model output is untrusted. KaTeX's generated markup is safe when macro
      // expansion and HTML trust are disabled; malformed TeX falls back to a
      // visible error instead of aborting the whole message.
      throwOnError: false,
      trust: false,
      output: 'htmlAndMathml',
    },
  })

  for (const name of ['math_inline', 'math_inline_double', 'math_block', 'math_block_eqno']) {
    const renderMath = renderer.renderer.rules[name]
    if (renderMath === undefined) continue
    renderer.renderer.rules[name] = (tokens, index, renderOptions, env: MarkdownRenderEnvironment, self) => {
      const cache = env.mathCache
      const token = tokens[index]
      if (cache === undefined || token === undefined)
        return renderMath(tokens, index, renderOptions, env, self)

      const key = JSON.stringify([name, token.content, token.info])
      const previous = cache.entries.get(key)
      if (previous !== undefined) return previous

      const html = renderMath(tokens, index, renderOptions, env, self)
      const length = cache.length + key.length + html.length
      if (length <= MAX_STREAMING_MATH_CACHE_LENGTH) {
        cache.entries.set(key, html)
        cache.length = length
      }
      return html
    }
  }
  return renderer
}

const markdownRenderer = createMarkdownRenderer({ breaks: false })

// User-authored text keeps the line breaks its sender typed: a single newline
// in a prompt is deliberate, unlike a soft-wrapped line of model output.
const userMarkdownRenderer = createMarkdownRenderer({ breaks: true })

interface MarkdownRenderEnvironment {
  readonly mathCache?: { readonly entries: Map<string, string>; length: number }
}

export interface MarkdownContentProps {
  readonly markdown: string
  /** Streaming messages render completed blocks separately from the tail. */
  readonly streaming?: boolean
  readonly smoothStreaming?: boolean
  readonly quoteSource?: boolean
  /** User-authored text keeps the single newlines its sender typed. */
  readonly preserveLineBreaks?: boolean
  readonly onOpenLink?: ((href: string) => void) | undefined
  /** Successful mutation paths from the closing assistant turn. */
  readonly producedFiles?: readonly string[]
}

export const MarkdownContent = memo(function MarkdownContent({
  markdown,
  streaming = false,
  smoothStreaming = false,
  quoteSource = false,
  preserveLineBreaks = false,
  onOpenLink,
  producedFiles = EMPTY_PRODUCED_FILES,
}: MarkdownContentProps): ReactElement {
  const { t } = useI18n()
  const contentRef = useRef<HTMLDivElement>(null)
  const markdownProjector = useMemo(
    () => createMarkdownProjector(preserveLineBreaks ? userMarkdownRenderer : markdownRenderer),
    [preserveLineBreaks],
  )
  const renderPrimaryRegion = useMemo(createPrimaryRegionRenderer, [])
  const highlightMemory = useRef<HighlightMemory>(new Map())
  const [copyRegions, setCopyRegions] = useState<readonly MountedCopyRegion[]>([])
  // Rich text already arrives in paint-sized batches from the store. Each
  // intermediate reveal would also run the parser and rebuild the live DOM.
  const isPlainLine = smoothStreaming && PLAIN_STREAMING_LINE.test(markdown)
  const visibleMarkdown = useStreamingReveal(markdown, streaming, isPlainLine)
  const plainText = isPlainLine ? visibleMarkdown.trimEnd() : undefined
  const projection = useMemo(
    () => (isPlainLine ? undefined : markdownProjector(visibleMarkdown, streaming)),
    [isPlainLine, visibleMarkdown, markdownProjector, streaming],
  )
  // Shiki stays off the render path: a missing highlight is requested during
  // render. The highlight cache lives outside React, so the memos below read it
  // indirectly and `highlightVersion` is their invalidation key rather than an
  // argument.
  const highlightVersion = useSyncExternalStore(subscribeCodeHighlights, codeHighlightVersion)
  const frozenHtml = useMemo(
    () =>
      renderPrimaryRegion(
        projection?.primaryHtml ?? '',
        streaming,
        highlightMemory.current,
        highlightVersion,
      ),
    [renderPrimaryRegion, projection?.primaryHtml, streaming, highlightVersion],
  )
  const projectedTail = projection?.tailHtml ?? null
  const tailHtml = useMemo(
    () =>
      projectedTail === null ? null : renderRegionHtml(projectedTail, streaming, highlightMemory.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectedTail, streaming, highlightVersion],
  )
  useStreamingTextFade(
    contentRef,
    plainText ?? (tailHtml || frozenHtml),
    streaming || visibleMarkdown !== markdown,
    smoothStreaming,
  )
  // Keep the frozen prefix as its own React-owned DOM region. Combining it
  // with the changing tail in one innerHTML string replaced every completed
  // paragraph/code block on each token, despite their cached HTML.
  const primaryMarkup = useMemo(() => ({ __html: frozenHtml }), [frozenHtml])
  const tailMarkup = useMemo(() => ({ __html: tailHtml ?? '' }), [tailHtml])

  useEffect(() => {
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
      mounted.push({ mount, scrollPort, target, label, ariaLabel, details, codeAttributes })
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
  }, [onOpenLink, producedFiles, frozenHtml, tailHtml, streaming, t])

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
        dangerouslySetInnerHTML={plainText === undefined && tailHtml === null ? primaryMarkup : undefined}
      >
        {plainText !== undefined ? (
          <p>{plainText}</p>
        ) : tailHtml === null ? null : (
          <>
            <FrozenMarkdown html={frozenHtml} />
            {tailHtml === '' ? null : (
              <div data-dsh-markdown-tail="true" dangerouslySetInnerHTML={tailMarkup} />
            )}
          </>
        )}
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

const FrozenMarkdown = memo(function FrozenMarkdown({ html }: { readonly html: string }): ReactElement {
  const region = useRef<HTMLDivElement>(null)
  const rendered = useRef('')

  useLayoutEffect(() => {
    const element = region.current
    if (element === null || html === rendered.current) return
    // Both strings consist of complete blocks generated by the Markdown
    // renderer. Append only a verified suffix so existing nodes keep their
    // selection and focus. A structural rewrite still installs the full region.
    if (html.startsWith(rendered.current))
      element.insertAdjacentHTML('beforeend', html.slice(rendered.current.length))
    else element.innerHTML = html
    rendered.current = html
  }, [html])

  return <div ref={region} data-dsh-markdown-frozen="true" />
})

interface MarkdownProjection {
  /** Whole message, or the frozen prefix while a streaming message is split. */
  readonly primaryHtml: string
  /** Tail region, or `null` when the message renders as one region. */
  readonly tailHtml: string | null
}

interface HighlightedBlock {
  readonly code: string
  readonly html: string
}

interface HighlightSlot {
  /** Highlight currently on screen for this block, `undefined` before the first. */
  readonly shown: HighlightedBlock | undefined
  /** Length of the code text whose highlight was requested last. */
  readonly requested: number
}

/**
 * Per-block highlight state. It lets a delta extend the colors already on
 * screen and spaces out Shiki runs for a block that is still being written.
 */
type HighlightMemory = Map<string, HighlightSlot>

function createMarkdownProjector(
  renderer: MarkdownIt,
): (markdown: string, streaming: boolean) => MarkdownProjection {
  let mathCache: MarkdownRenderEnvironment['mathCache']
  // MarkdownIt populates reference definitions on the environment, so share
  // only the math cache between renders. Each parse still owns its definitions.
  const render = (markdown: string): string =>
    renderer.render(markdown, mathCache === undefined ? {} : { mathCache })
  let previousFrozenSource: string | undefined
  let previousFrozenHtml: string | undefined
  let frozenParagraphsAreIndependent = false
  let previousStreamingMarkdown: string | undefined
  let previousStreamingBlocks: readonly string[] | undefined
  let previousProjection: MarkdownProjection | undefined
  let terminal: { readonly markdown: string; readonly projection: MarkdownProjection } | undefined

  return (markdown, streaming) => {
    if (!streaming) {
      if (terminal?.markdown === markdown) return terminal.projection
      const fullHtml = render(markdown)
      let split = previousProjection
      if (previousStreamingMarkdown !== markdown) {
        const prefix = previousFrozenSource === undefined ? undefined : `${previousFrozenSource}\n\n`
        split =
          split !== undefined && prefix !== undefined && markdown.startsWith(prefix)
            ? {
                primaryHtml: split.primaryHtml,
                tailHtml: render(markdown.slice(prefix.length)),
              }
            : undefined
      }
      // Preserve the DOM regions when the complete parse agrees with the split.
      // References and lists can cross the boundary, so the full parse still wins.
      const projection =
        split !== undefined && split.tailHtml !== null && split.primaryHtml + split.tailHtml === fullHtml
          ? split
          : { primaryHtml: fullHtml, tailHtml: null }
      previousStreamingMarkdown = undefined
      previousStreamingBlocks = undefined
      previousProjection = undefined
      mathCache = undefined
      terminal = { markdown, projection }
      return projection
    }
    terminal = undefined
    mathCache ??= { entries: new Map(), length: 0 }
    const blocks =
      previousStreamingMarkdown === undefined || previousStreamingBlocks === undefined
        ? splitMarkdownBlocks(markdown)
        : (appendStreamingBlock(previousStreamingMarkdown, previousStreamingBlocks, markdown) ??
          splitMarkdownBlocks(markdown))
    previousStreamingMarkdown = markdown
    previousStreamingBlocks = blocks
    if (blocks.length <= 1) {
      previousProjection = undefined
      return { primaryHtml: render(markdown), tailHtml: null }
    }

    // The last non-blank block is the only block that can still change as a
    // delta arrives. Closed fenced blocks are stable even without a following
    // blank line, so they can be frozen immediately.
    const stableCount = stableBlockCount(markdown, blocks)
    const frozen = blocks.slice(0, stableCount).join('\n\n')
    const tail = blocks.slice(stableCount).join('\n\n')
    if (previousFrozenSource !== frozen) {
      const prefix = frozenParagraphsAreIndependent ? `${previousFrozenSource}\n\n` : undefined
      const appended =
        prefix !== undefined && frozen.startsWith(prefix) ? frozen.slice(prefix.length) : undefined
      if (appended !== undefined && INDEPENDENT_PARAGRAPHS.test(appended)) {
        previousFrozenHtml = (previousFrozenHtml ?? '') + render(appended)
      } else {
        previousFrozenHtml = render(frozen)
        frozenParagraphsAreIndependent = INDEPENDENT_PARAGRAPHS.test(frozen)
      }
      previousFrozenSource = frozen
    }
    previousProjection = {
      primaryHtml: previousFrozenHtml ?? '',
      tailHtml: tail === '' ? '' : render(tail),
    }
    return previousProjection
  }
}

/**
 * Most model deltas extend the current line. Reuse the already split block
 * prefix for that path; any newline can change paragraph/fence boundaries, so
 * those updates intentionally fall back to the complete splitter.
 */
function appendStreamingBlock(
  previousMarkdown: string,
  previousBlocks: readonly string[],
  nextMarkdown: string,
): readonly string[] | undefined {
  if (!nextMarkdown.startsWith(previousMarkdown)) return undefined
  if (nextMarkdown === previousMarkdown) return previousBlocks
  const appended = nextMarkdown.slice(previousMarkdown.length)
  if (appended.includes('\r') || appended.includes('\n') || /\n[ \t]*$/u.test(previousMarkdown))
    return undefined
  const last = previousBlocks[previousBlocks.length - 1]
  if (last === undefined) return undefined
  return [...previousBlocks.slice(0, -1), `${last}${appended}`]
}

function splitMarkdownBlocks(markdown: string): string[] {
  const lines = markdown.replaceAll('\r\n', '\n').split('\n')
  const blocks: string[] = []
  const current: string[] = []
  let fence: '`' | '~' | undefined

  const flush = (): void => {
    if (current.length === 0) return
    blocks.push(current.join('\n'))
    current.length = 0
  }

  for (const line of lines) {
    const marker = line.match(/^\s*(`{3,}|~{3,})/u)
    if (marker !== null) {
      const nextFence = marker[1]?.startsWith('~') === true ? '~' : '`'
      if (fence === undefined) fence = nextFence
      else if (nextFence === fence) fence = undefined
      current.push(line)
      continue
    }
    if (fence === undefined && line.trim() === '') flush()
    else current.push(line)
  }
  flush()
  return blocks
}

function stableBlockCount(markdown: string, blocks: readonly string[]): number {
  if (blocks.length === 0) return 0
  if (/\n\s*\n\s*$/u.test(markdown)) return blocks.length
  const last = blocks[blocks.length - 1] ?? ''
  if (/^\s*(`{3,}|~{3,})[\s\S]*\n\s*\1\s*$/u.test(last)) return blocks.length
  return Math.max(0, blocks.length - 1)
}

function createPrimaryRegionRenderer(): (
  html: string,
  streaming: boolean,
  memory: HighlightMemory,
  highlightVersion: number,
) => string {
  let previous: { html: string; rendered: string; streaming: boolean; highlightVersion: number } | undefined
  return (html, streaming, memory, highlightVersion) => {
    const rendered =
      previous !== undefined &&
      previous.streaming === streaming &&
      previous.highlightVersion === highlightVersion &&
      html.startsWith(previous.html)
        ? previous.rendered + renderRegionHtml(html.slice(previous.html.length), streaming, memory)
        : renderRegionHtml(html, streaming, memory)
    previous = { html, rendered, streaming, highlightVersion }
    return rendered
  }
}

/**
 * Replace every labeled code block in one rendered region with its Shiki HTML.
 * Missing highlights are requested and left as plaintext for this pass, which
 * keeps the pass synchronous: the next cache version re-renders the region with
 * whatever landed. A grammar the Webview does not bundle stays plaintext.
 */
function renderRegionHtml(html: string, streaming: boolean, memory: HighlightMemory): string {
  if ((!html.includes('<pre') && !html.includes('<table')) || typeof DOMParser === 'undefined') return html
  const parsed = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html')
  const codeBlocks = Array.from(parsed.body.querySelectorAll<HTMLElement>('pre > code[class*="language-"]'))
  for (const code of codeBlocks) {
    const languageClass = Array.from(code.classList).find((value) => value.startsWith('language-'))
    const language = languageClass === undefined ? undefined : resolveBundledLanguage(languageClass.slice(9))
    if (language === undefined) continue
    const highlighted = highlightedBlockHtml(language, code.textContent ?? '', streaming, memory)
    if (highlighted === undefined) continue
    const template = parsed.createElement('template')
    template.innerHTML = highlighted
    const replacement = template.content.firstElementChild
    if (replacement === null || code.parentElement === null) continue
    replacement.setAttribute('data-code-language', language)
    code.parentElement.replaceWith(replacement)
  }
  // Reserve the same block geometry before the copy toolbar is interactive.
  for (const target of parsed.body.querySelectorAll<HTMLPreElement | HTMLTableElement>('pre, table')) {
    const region = parsed.createElement('div')
    const mount = parsed.createElement('div')
    mount.className = 'dsh-markdown__copy-mount'
    region.append(mount)
    target.replaceWith(region)
    if (target instanceof HTMLTableElement) {
      const wide = (target.rows[0]?.cells.length ?? 0) >= 4 && region.closest('blockquote') === null
      region.className = `dsh-markdown__copy-region dsh-markdown__copy-region--table dsh-markdown__copy-region--table-${wide ? 'wide' : 'fill'}`
      const scrollPort = parsed.createElement('div')
      scrollPort.className = 'dsh-markdown__table-scroll'
      scrollPort.append(target)
      region.append(scrollPort)
    } else {
      region.className = 'dsh-markdown__copy-region dsh-markdown__copy-region--code'
      region.append(target)
    }
  }
  return parsed.body.innerHTML
}

function highlightedBlockHtml(
  language: WebviewLanguage,
  code: string,
  streaming: boolean,
  memory: HighlightMemory,
): string | undefined {
  // Shiki tokenizes from left to right, so a prefix of the block always yields
  // the same tokens as the finished block. Only the text behind the last
  // newline is still being written: it stays plaintext, and the next highlight
  // picks it up once its own line is complete.
  const boundary = streaming ? code.lastIndexOf('\n') : code.length - 1
  if (boundary < 0) return undefined
  const stable = code.slice(0, boundary + 1)
  const slot = blockSlot(language, code)
  const entry = memory.get(slot)
  // A retried attempt can replace the text with a shorter one, which makes the
  // remembered progress meaningless until a new highlight lands.
  const rewritten = entry?.shown !== undefined && !stable.startsWith(entry.shown.code)
  const exact = cachedCodeHighlight(language, stable)
  const onScreen: HighlightedBlock | undefined =
    typeof exact === 'string' ? { code: stable, html: exact } : rewritten ? undefined : entry?.shown
  let requested = rewritten ? 0 : Math.max(entry?.requested ?? 0, onScreen?.code.length ?? 0)

  // A streaming block re-renders on every delta but is only re-tokenized once
  // it has grown by its own step; the text in between keeps the colors already
  // on screen and stays plaintext past that prefix.
  if (
    typeof exact !== 'string' &&
    (!streaming || requested === 0 || stable.length - requested >= growthStep(stable.length))
  ) {
    requestCodeHighlight(language, stable)
    requested = Math.max(requested, stable.length)
  }
  memory.set(slot, { shown: onScreen, requested })

  if (onScreen === undefined) return undefined
  return withPlainRemainder(onScreen.html, code.slice(onScreen.code.length))
}

/**
 * Streaming blocks grow by a line at a time, so a fixed re-highlight interval
 * would re-tokenize a long block once per line. Growing the step with the block
 * keeps every block at a bounded number of runs while the in-progress text is
 * still shown immediately.
 */
function growthStep(length: number): number {
  return Math.max(STREAMING_HIGHLIGHT_MIN_GROWTH, Math.floor(length / STREAMING_HIGHLIGHT_GROWTH))
}

/** Identify a block by its first line: stable while a block grows, and the same
 * line in the frozen and the live region of the message. */
function blockSlot(language: WebviewLanguage, code: string): string {
  const lineBreak = code.indexOf('\n')
  return `${language}\u0000${lineBreak === -1 ? code : code.slice(0, lineBreak)}`
}

function withPlainRemainder(html: string, remainder: string): string | undefined {
  if (remainder === '') return html
  if (!html.endsWith(TRAILING_EMPTY_LINE)) return undefined
  const start = html.slice(0, -TRAILING_EMPTY_LINE.length)
  return `${start}<span class="line">${markdownRenderer.utils.escapeHtml(remainder)}</span></code></pre>`
}

interface MountedCopyRegion {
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
