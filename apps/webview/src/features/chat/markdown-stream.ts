import MarkdownIt from 'markdown-it'
import * as katex from 'katex'
import texmath from 'markdown-it-texmath'
import {
  cachedCodeHighlight,
  codeHighlightKey,
  requestCodeHighlight,
  resolveBundledLanguage,
  type WebviewLanguage,
} from './shiki.js'

const MAX_STREAMING_MATH_CACHE_LENGTH = 512 * 1024
const MAX_AUTOCOMPLETED_TABLE_CELLS = 0x10000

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
export const TRAILING_EMPTY_LINE = '<span class="line"></span></code></pre>'

const REFERENCE_DEFINITION_RE = /^[ \t]{0,3}\[[^\]\r\n]+\]:/mu
const LIST_MARKER_RE = /^[ \t]{0,3}(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/u
const INDENTED_LINE_RE = /^(?: {4}|\t)/u
const ATX_HEADING_RE = /^[ \t]{0,3}#{1,6}(?:[ \t]+.*|[ \t]*)$/u
const MATH_FENCE_RE = /^[ \t]*\$\$[ \t]*$/u
const THEMATIC_BREAK_RE = /^[ \t]{0,3}(?:(?:-[ \t]*){3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})$/u
const FLAT_UNORDERED_ITEM_RE = /^([-+*]) (.*)$/u
const FLAT_ORDERED_ITEM_RE = /^(\d{1,9})([.)]) (.*)$/u
const PARTIAL_LIST_MARKER_RE = /^(?:[-+*]|\d{1,9}[.)]?)$/u
const TABLE_TERMINATOR_RE =
  /^[ \t]{0,3}(?:#{1,6}(?:[ \t]|$)|`{3,}|~{3,}|>|\$\$[ \t]*$|(?:[-+*]|\d{1,9}[.)])[ \t])/u
const EMPTY_TABLE_ROW_RE = /^[|\s]*$/u
const PLAIN_INLINE_TEXT_RE = /^[^\\`*_[\]$<&~>"\r\n]*$/u

export interface HighlightedBlock {
  readonly code: string
  readonly html: string
}

export interface HighlightSlot {
  /** Highlight currently on screen for this block, `undefined` before the first. */
  readonly shown: HighlightedBlock | undefined
  /** Length of the code text whose highlight was requested last. */
  readonly requested: number
}

/**
 * Per-block highlight state. It lets a delta extend the colors already on
 * screen and spaces out Shiki runs for a block that is still being written.
 */
export type HighlightMemory = Map<string, HighlightSlot>

interface MathCache {
  readonly entries: Map<string, string>
  length: number
}

interface MarkdownRenderEnvironment {
  readonly preserveLineBreaks?: boolean
  readonly mathCache?: MathCache
  readonly streaming?: boolean
  readonly highlightMemory?: HighlightMemory
  readonly pendingHighlightKeys?: Set<string>
  blockquoteDepth?: number
}

export const markdownRenderer = new MarkdownIt({
  // Model output often contains soft-wrapped source lines. Standard Markdown
  // whitespace keeps those wraps from becoming accidental visual line breaks;
  // explicit hard breaks and blank lines still retain their meaning.
  breaks: false,
  html: false,
  linkify: false,
  typographer: false,
})

// A typed newline is intentional in a prompt. Keep model soft wraps as whitespace.
markdownRenderer.renderer.rules.softbreak = (_tokens, _index, _options, env: MarkdownRenderEnvironment) =>
  env.preserveLineBreaks ? '<br>\n' : '\n'

// Markdown is model-authored content. Do not leave a native href in the
// Webview: a browser navigation must never happen before the extension host
// has received an explicit user gesture and applied its own policy.
markdownRenderer.renderer.rules.link_open = (tokens, index, options, _env, self): string => {
  const token = tokens[index]
  const href = token?.attrGet('href')
  if (token === undefined || href === null || href === undefined || href.startsWith('#')) {
    return self.renderToken(tokens, index, options)
  }

  token.attrs = (token.attrs ?? []).filter(([name]) => name !== 'href')
  token.attrSet('data-dsh-link', href)
  token.attrSet('role', 'link')
  token.attrSet('tabindex', '0')
  return self.renderToken(tokens, index, options)
}

// Model output is untrusted UI input. Keep raw HTML and remote images out of the
// webview while retaining the common Markdown used in conversations.
markdownRenderer.disable(['image'])
markdownRenderer.use(texmath, {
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

// Track blockquote nesting so tables inside blockquotes keep the fill layout
// without re-parsing HTML through DOMParser.
const defaultBlockquoteOpen = markdownRenderer.renderer.rules.blockquote_open
const defaultBlockquoteClose = markdownRenderer.renderer.rules.blockquote_close
markdownRenderer.renderer.rules.blockquote_open = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  env.blockquoteDepth = (env.blockquoteDepth ?? 0) + 1
  return defaultBlockquoteOpen !== undefined
    ? defaultBlockquoteOpen(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options)
}
markdownRenderer.renderer.rules.blockquote_close = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  env.blockquoteDepth = Math.max(0, (env.blockquoteDepth ?? 0) - 1)
  return defaultBlockquoteClose !== undefined
    ? defaultBlockquoteClose(tokens, index, options, env, self)
    : self.renderToken(tokens, index, options)
}

// Wrap tables and code blocks directly in the renderer rules so the hot path
// never constructs a DOMParser document or re-serializes HTML strings.
const defaultTableOpen = markdownRenderer.renderer.rules.table_open
const defaultTableClose = markdownRenderer.renderer.rules.table_close
markdownRenderer.renderer.rules.table_open = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  let columns = 0
  for (let i = index + 1; i < tokens.length; i += 1) {
    const token = tokens[i]
    if (token === undefined || token.type === 'tr_close' || token.type === 'table_close') break
    if (token.type === 'th_open' || token.type === 'td_open') columns += 1
  }
  const wide = columns >= 4 && (env.blockquoteDepth ?? 0) === 0
  const openTag =
    defaultTableOpen !== undefined
      ? defaultTableOpen(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options)
  return `<div class="dsh-markdown__copy-region dsh-markdown__copy-region--table dsh-markdown__copy-region--table-${wide ? 'wide' : 'fill'}"><div class="dsh-markdown__copy-mount"></div><div class="dsh-markdown__table-scroll">${openTag}`
}
markdownRenderer.renderer.rules.table_close = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  const closeTag =
    defaultTableClose !== undefined
      ? defaultTableClose(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options)
  return `${closeTag}</div></div>`
}

const defaultFence = markdownRenderer.renderer.rules.fence
markdownRenderer.renderer.rules.fence = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  const token = tokens[index]
  if (token !== undefined && env.highlightMemory !== undefined) {
    const info = token.info ? markdownRenderer.utils.unescapeAll(token.info).trim() : ''
    const rawLang = info === '' ? '' : (info.split(/\s+/u)[0] ?? '')
    const language = resolveBundledLanguage(rawLang)
    if (language !== undefined) {
      const highlighted = highlightedBlockHtml(
        language,
        token.content,
        env.streaming === true,
        env.highlightMemory,
        env.pendingHighlightKeys,
      )
      if (highlighted !== undefined) {
        const withLang = highlighted.replace(/^<pre\b/u, `<pre data-code-language="${language}"`)
        return `<div class="dsh-markdown__copy-region dsh-markdown__copy-region--code"><div class="dsh-markdown__copy-mount"></div>${withLang}</div>`
      }
    }
  }
  const rendered =
    defaultFence !== undefined
      ? defaultFence(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options)
  return `<div class="dsh-markdown__copy-region dsh-markdown__copy-region--code"><div class="dsh-markdown__copy-mount"></div>${rendered}</div>`
}

const defaultCodeBlock = markdownRenderer.renderer.rules.code_block
markdownRenderer.renderer.rules.code_block = (
  tokens,
  index,
  options,
  env: MarkdownRenderEnvironment,
  self,
): string => {
  const rendered =
    defaultCodeBlock !== undefined
      ? defaultCodeBlock(tokens, index, options, env, self)
      : self.renderToken(tokens, index, options)
  return `<div class="dsh-markdown__copy-region dsh-markdown__copy-region--code"><div class="dsh-markdown__copy-mount"></div>${rendered}</div>`
}

// A new paragraph can require re-rendering the prefix, and the last paragraph
// can contain math while its prose is still growing. Only the exact same math
// token can reuse its HTML, including whether it is inline or has a number.
for (const name of ['math_inline', 'math_inline_double', 'math_block', 'math_block_eqno']) {
  const renderMath = markdownRenderer.renderer.rules[name]
  if (renderMath === undefined) continue
  markdownRenderer.renderer.rules[name] = (tokens, index, options, env: MarkdownRenderEnvironment, self) => {
    const cache = env.mathCache
    const token = tokens[index]
    if (cache === undefined || token === undefined) return renderMath(tokens, index, options, env, self)

    const key = JSON.stringify([name, token.content, token.info])
    const previous = cache.entries.get(key)
    if (previous !== undefined) return previous

    const html = renderMath(tokens, index, options, env, self)
    const length = cache.length + key.length + html.length
    if (length <= MAX_STREAMING_MATH_CACHE_LENGTH) {
      cache.entries.set(key, html)
      cache.length = length
    }
    return html
  }
}

export interface FrozenBlock {
  readonly id: number
  readonly source: string
  readonly html: string
  readonly kind: BlockKind
  readonly pendingHighlightKeys: readonly string[]
}

export type TailProjection =
  | {
      readonly kind: 'empty'
      readonly revision: number
    }
  | {
      readonly kind: 'table'
      readonly tableKey: string
      readonly headerHtml: string
      readonly aligns: readonly TableAlignment[]
      readonly completedRows: readonly string[]
      /** Rendered cells of the most recently completed row for in-place <tr> promotion. */
      readonly lastCompletedRowCells: readonly string[] | undefined
      readonly activeRowCells: readonly string[] | undefined
      readonly revision: number
    }
  | {
      readonly kind: 'code'
      readonly codeKey: string
      readonly language: WebviewLanguage | undefined
      readonly rawLanguageClass: string | undefined
      readonly highlightedHtml: string | undefined
      readonly remainder: string
      readonly revision: number
    }
  | {
      readonly kind: 'list'
      readonly listKey: string
      readonly tag: 'ul' | 'ol'
      readonly start: number | undefined
      readonly completedItems: readonly string[]
      readonly activeItemHtml: string | undefined
      readonly revision: number
    }
  | {
      readonly kind: 'html'
      readonly html: string
      readonly revision: number
    }

export type MarkdownProjection =
  | {
      readonly mode: 'single'
      readonly html: string
      readonly pendingHighlightKeys: ReadonlySet<string>
      readonly domRevision: number
    }
  | {
      readonly mode: 'split'
      readonly frozenBlocks: readonly FrozenBlock[]
      readonly tail: TailProjection
      readonly pendingHighlightKeys: ReadonlySet<string>
      readonly domRevision: number
      readonly tailRevision: number
    }

type BlockKind = 'standard' | 'list' | 'indented-code' | 'reference'

interface FenceState {
  readonly char: '`' | '~'
  readonly length: number
  readonly info: string
}

interface CompletedRawBlock {
  readonly text: string
  readonly closedFence: boolean
  /** Optional pre-rendered HTML carried over from a streaming table tail. */
  readonly preRenderedHtml?: string
}

interface StreamingTableCache {
  readonly headerLine: string
  readonly separatorLine: string
  readonly tableKey: string
  readonly aligns: readonly TableAlignment[]
  readonly headerHtml: string
  readonly completedRows: string[]
  completedRowsSnapshot: readonly string[]
  lastCompletedRowCells: readonly string[] | undefined
  activeRawCells: readonly string[]
  activeRenderedCells: string[]
  autocompletedCells: number
  processedCompletedLines: number
  terminated: boolean
}

interface StreamingListCache {
  readonly listKey: string
  readonly tag: 'ul' | 'ol'
  readonly bullet: string
  readonly start: number | undefined
  readonly completedItems: string[]
  completedItemsSnapshot: readonly string[]
  processedCompletedLines: number
  aborted: boolean
}

interface CodeTailCache {
  codeKey: string
  info: string
  buffer: string
  lineCount: number
  stableLength: number
  highlightRevision: number
  streaming: boolean
  highlightedHtml: string | undefined
  highlightedCodeLength: number
  pendingKeys: readonly string[]
}

type TableAlignment = '' | 'left' | 'center' | 'right'

/**
 * Incrementally splits streaming Markdown into completed top-level blocks and
 * the currently growing active block lines in O(delta) per chunk.
 */
class StreamingBlockSplitter {
  rawSource = ''
  /** Character index in rawSource right after the last completed block's terminator. */
  completedRawEnd = 0
  pendingCR = false
  completed: CompletedRawBlock[] = []
  activeLines: string[] = []
  activeLastLineComplete = true
  openFence: FenceState | undefined
  openMath = false
  /** Monotonic id bumped whenever activeLines resets to a brand-new block. */
  activeBlockId = 0

  reset(): void {
    this.rawSource = ''
    this.completedRawEnd = 0
    this.pendingCR = false
    this.completed = []
    this.activeLines = []
    this.activeLastLineComplete = true
    this.openFence = undefined
    this.openMath = false
    this.activeBlockId += 1
  }

  update(markdown: string): void {
    if (markdown === this.rawSource) return
    if (markdown.startsWith(this.rawSource)) {
      const baseOffset = this.rawSource.length
      const delta = markdown.slice(baseOffset)
      this.feed(delta, baseOffset)
      this.rawSource = markdown
      return
    }
    // Preserve completed frozen blocks if only the trailing active block was
    // rewritten (for example when final delivery settles the last paragraph).
    if (
      this.completedRawEnd > 0 &&
      markdown.length >= this.completedRawEnd &&
      markdown.slice(0, this.completedRawEnd) === this.rawSource.slice(0, this.completedRawEnd)
    ) {
      this.pendingCR = false
      this.activeLines = []
      this.activeLastLineComplete = true
      this.openFence = undefined
      this.openMath = false
      this.activeBlockId += 1
      this.feed(markdown.slice(this.completedRawEnd), this.completedRawEnd)
      this.rawSource = markdown
      return
    }
    this.reset()
    this.feed(markdown, 0)
    this.rawSource = markdown
  }

  private feed(delta: string, baseOffset: number): void {
    if (delta.length === 0) return

    // Fast path: intra-line append (the common streaming token case).
    if (!this.pendingCR && !delta.includes('\n') && !delta.includes('\r')) {
      this.appendToCurrentLine(delta)
      return
    }

    let cursor = 0
    if (this.pendingCR) {
      this.pendingCR = false
      if (delta.charCodeAt(0) === 0x0a /* \n */) {
        this.finishCurrentLine(baseOffset + 1)
        cursor = 1
      } else {
        this.appendToCurrentLine('\r')
      }
    }

    while (cursor < delta.length) {
      let nextBreak = -1
      for (let i = cursor; i < delta.length; i += 1) {
        const ch = delta.charCodeAt(i)
        if (ch === 0x0a /* \n */ || ch === 0x0d /* \r */) {
          nextBreak = i
          break
        }
      }
      if (nextBreak === -1) {
        this.appendToCurrentLine(delta.slice(cursor))
        return
      }
      if (nextBreak > cursor) {
        this.appendToCurrentLine(delta.slice(cursor, nextBreak))
      }
      const ch = delta.charCodeAt(nextBreak)
      if (ch === 0x0a /* \n */) {
        this.finishCurrentLine(baseOffset + nextBreak + 1)
        cursor = nextBreak + 1
      } else if (nextBreak + 1 < delta.length) {
        if (delta.charCodeAt(nextBreak + 1) === 0x0a /* \n */) {
          this.finishCurrentLine(baseOffset + nextBreak + 2)
          cursor = nextBreak + 2
        } else {
          this.appendToCurrentLine('\r')
          cursor = nextBreak + 1
        }
      } else {
        this.pendingCR = true
        cursor = nextBreak + 1
      }
    }
  }

  private appendToCurrentLine(text: string): void {
    if (this.activeLastLineComplete) {
      this.activeLines.push(text)
      this.activeLastLineComplete = false
    } else {
      const last = this.activeLines.length - 1
      this.activeLines[last] = `${this.activeLines[last] ?? ''}${text}`
    }
  }

  private finishCurrentLine(endOffset: number): void {
    if (this.activeLastLineComplete) {
      this.activeLines.push('')
    }
    this.activeLastLineComplete = true
    const lineIndex = this.activeLines.length - 1
    const line = this.activeLines[lineIndex] ?? ''

    if (this.openFence !== undefined) {
      if (isClosingFence(line, this.openFence)) {
        this.openFence = undefined
        this.flushActive(true, endOffset)
      }
      return
    }

    if (this.openMath) {
      if (MATH_FENCE_RE.test(line)) {
        this.openMath = false
        this.flushActive(false, endOffset)
      }
      return
    }

    if (line.trim() === '') {
      this.activeLines.pop()
      this.flushActive(false, endOffset)
      if (this.activeLines.length === 0) this.completedRawEnd = endOffset
      return
    }

    const fence = parseOpeningFence(line)
    if (fence !== undefined) {
      if (lineIndex > 0 && canFlushPlainParagraphBeforeInterrupt(this.activeLines, lineIndex)) {
        this.activeLines.pop()
        // Rewind completedRawEnd to right before this fence line so partial
        // tail rewrites preserve the flushed paragraph.
        this.flushActive(false, endOffset - line.length - 1)
        this.activeLines.push(line)
      }
      this.openFence = fence
      return
    }

    if (MATH_FENCE_RE.test(line)) {
      if (lineIndex > 0 && canFlushPlainParagraphBeforeInterrupt(this.activeLines, lineIndex)) {
        this.activeLines.pop()
        this.flushActive(false, endOffset - line.length - 1)
        this.activeLines.push(line)
      }
      this.openMath = true
      return
    }

    if (ATX_HEADING_RE.test(line)) {
      if (lineIndex > 0 && canFlushPlainParagraphBeforeInterrupt(this.activeLines, lineIndex)) {
        this.activeLines.pop()
        this.flushActive(false, endOffset - line.length - 1)
        this.activeLines.push(line)
        this.flushActive(false, endOffset)
      } else if (lineIndex === 0) {
        this.flushActive(false, endOffset)
      }
      return
    }

    // GFM tables can interrupt a plain paragraph without a blank line
    // (e.g. "Summary:\n| A | B |\n| --- | --- |"). Flush the preceding
    // paragraph so the table starts a clean block and hits the incremental
    // table fast path immediately.
    if (lineIndex >= 2) {
      const aligns = parseTableSeparator(line)
      if (aligns !== undefined) {
        const headerCandidate = this.activeLines[lineIndex - 1] ?? ''
        const trimmedHeader = headerCandidate.trim()
        if (
          !INDENTED_LINE_RE.test(headerCandidate) &&
          trimmedHeader.includes('|') &&
          splitTableCells(trimmedHeader).length === aligns.length &&
          canFlushPlainParagraphBeforeInterrupt(this.activeLines, lineIndex - 1)
        ) {
          const separatorLine = this.activeLines.pop()!
          const headerLine = this.activeLines.pop()!
          const beforeTableOffset = endOffset - separatorLine.length - 1 - headerLine.length - 1
          this.flushActive(false, beforeTableOffset)
          this.activeLines.push(headerLine, separatorLine)
        }
      }
    }
  }

  private flushActive(closedFence: boolean, endOffset: number): void {
    if (this.activeLines.length === 0) return
    this.completed.push({ text: this.activeLines.join('\n'), closedFence })
    this.completedRawEnd = Math.max(0, endOffset)
    this.activeLines = []
    this.activeLastLineComplete = true
    this.activeBlockId += 1
  }
}

function parseOpeningFence(line: string): FenceState | undefined {
  const match = line.match(/^[ \t]{0,3}(`{3,}|~{3,})(.*)$/u)
  if (match === null) return undefined
  const marker = match[1] ?? ''
  const info = match[2] ?? ''
  const char: '`' | '~' = marker.startsWith('~') ? '~' : '`'
  // CommonMark: backtick fence info strings cannot contain backtick characters.
  if (char === '`' && info.includes('`')) return undefined
  return { char, length: marker.length, info }
}

function isClosingFence(line: string, fence: FenceState): boolean {
  const trimmed = line.trimEnd()
  let indent = 0
  while (indent < trimmed.length && (trimmed[indent] === ' ' || trimmed[indent] === '\t') && indent < 3) {
    indent += 1
  }
  const rest = trimmed.slice(indent)
  if (rest.length < fence.length) return false
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i] !== fence.char) return false
  }
  return true
}

function canFlushPlainParagraphBeforeInterrupt(lines: readonly string[], beforeIndex: number): boolean {
  const first = lines[0] ?? ''
  if (LIST_MARKER_RE.test(first) || INDENTED_LINE_RE.test(first) || /^[ \t]{0,3}>/u.test(first)) return false
  for (let i = 0; i < beforeIndex; i += 1) {
    if (INDENTED_LINE_RE.test(lines[i] ?? '')) return false
  }
  return true
}

function classifyBlockKind(source: string): BlockKind {
  if (REFERENCE_DEFINITION_RE.test(source)) return 'reference'
  if (LIST_MARKER_RE.test(source)) return 'list'
  if (INDENTED_LINE_RE.test(source)) return 'indented-code'
  return 'standard'
}

export function createMarkdownProjector(
  preserveLineBreaks = false,
): (
  markdown: string,
  streaming: boolean,
  highlightMemory: HighlightMemory,
  completedHighlightKey: string | undefined,
  highlightRevision: number,
) => MarkdownProjection {
  let mathCache: MathCache | undefined
  const splitter = new StreamingBlockSplitter()
  let nextFrozenBlockId = 1
  let frozenBlocks: FrozenBlock[] = []
  let processedCompletedCount = 0
  let needsFullTerminalParse = false
  let lastActiveBlockId = -1
  let tableCache: StreamingTableCache | undefined
  let listCache: StreamingListCache | undefined
  let codeCache: CodeTailCache | undefined
  let tailRevision = 0
  let domRevision = 0
  let lastHighlightRevision = -1
  let lastSplitProjection: Extract<MarkdownProjection, { readonly mode: 'split' }> | undefined
  let lastStreamingMarkdown: string | undefined
  let terminalCache:
    | {
        readonly markdown: string
        readonly highlightRevision: number
        readonly projection: MarkdownProjection
      }
    | undefined

  const renderMarkdownBlock = (
    source: string,
    streaming: boolean,
    highlightMemory: HighlightMemory,
  ): { readonly html: string; readonly pendingHighlightKeys: readonly string[] } => {
    const pending = new Set<string>()
    const env: MarkdownRenderEnvironment = {
      preserveLineBreaks,
      ...(mathCache === undefined ? {} : { mathCache }),
      streaming,
      highlightMemory,
      pendingHighlightKeys: pending,
      blockquoteDepth: 0,
    }
    const html = markdownRenderer.render(source, env)
    return { html, pendingHighlightKeys: Array.from(pending) }
  }

  const renderInline = (text: string, streaming: boolean, highlightMemory: HighlightMemory): string => {
    if (text === '' || PLAIN_INLINE_TEXT_RE.test(text)) return text
    const env: MarkdownRenderEnvironment = {
      preserveLineBreaks,
      ...(mathCache === undefined ? {} : { mathCache }),
      streaming,
      highlightMemory,
      blockquoteDepth: 0,
    }
    return markdownRenderer.renderInline(text, env)
  }

  const resetStreamingCaches = (): void => {
    splitter.reset()
    frozenBlocks = []
    processedCompletedCount = 0
    needsFullTerminalParse = false
    lastActiveBlockId = -1
    tableCache = undefined
    listCache = undefined
    codeCache = undefined
  }

  const clearTailCaches = (): void => {
    tableCache = undefined
    listCache = undefined
    codeCache = undefined
  }

  const buildTableHtmlFromCache = (cache: StreamingTableCache, extraRowHtml?: string): string => {
    const rows =
      extraRowHtml === undefined
        ? cache.completedRows.join('')
        : `${cache.completedRows.join('')}${extraRowHtml}`
    return `${cache.headerHtml}${rows}</tbody></table>\n</div></div>`
  }

  const buildListHtmlFromCache = (cache: StreamingListCache, extraItemHtml?: string): string => {
    const open =
      cache.tag === 'ol' && cache.start !== undefined && cache.start !== 1
        ? `<ol start="${cache.start}">\n`
        : `<${cache.tag}>\n`
    const items =
      extraItemHtml === undefined
        ? cache.completedItems.join('')
        : `${cache.completedItems.join('')}${extraItemHtml}`
    return `${open}${items}</${cache.tag}>\n`
  }

  const freezeCompletedBlocks = (streaming: boolean, highlightMemory: HighlightMemory): boolean => {
    let changed = false
    while (processedCompletedCount < splitter.completed.length) {
      const raw = splitter.completed[processedCompletedCount]!
      processedCompletedCount += 1
      const kind = classifyBlockKind(raw.text)
      if (kind === 'reference') {
        needsFullTerminalParse = true
      }

      const previousFrozen = frozenBlocks[frozenBlocks.length - 1]
      if (
        previousFrozen !== undefined &&
        ((previousFrozen.kind === 'list' && (kind === 'list' || INDENTED_LINE_RE.test(raw.text))) ||
          (previousFrozen.kind === 'indented-code' && kind === 'indented-code'))
      ) {
        // Loose list or indented code continuation across a blank line:
        // merge directly into the immediately preceding frozen block so earlier
        // blocks stay mounted and terminal handoff does not tear down the DOM.
        const mergedSource = `${previousFrozen.source}\n\n${raw.text}`
        const rendered = renderMarkdownBlock(mergedSource, streaming, highlightMemory)
        frozenBlocks = [
          ...frozenBlocks.slice(0, -1),
          {
            id: previousFrozen.id,
            source: mergedSource,
            html: rendered.html,
            kind: previousFrozen.kind,
            pendingHighlightKeys: rendered.pendingHighlightKeys,
          },
        ]
        changed = true
        continue
      }

      // If this newly completed block was just being streamed by our
      // incremental table or list cache, assemble its HTML directly without
      // re-parsing every row/item through markdown-it.
      let html: string | undefined
      let pendingHighlightKeys: readonly string[] = []
      if (
        tableCache !== undefined &&
        !tableCache.terminated &&
        raw.text.startsWith(`${tableCache.headerLine}\n${tableCache.separatorLine}`)
      ) {
        const lines = raw.text.split('\n')
        const synced = syncStreamingTableRows(tableCache, lines, lines.length, (cell) =>
          renderInline(cell, streaming, highlightMemory),
        )
        if (synced && tableCache.completedRows.length > 0) {
          html = buildTableHtmlFromCache(tableCache)
        }
        tableCache = undefined
      } else if (listCache !== undefined && !listCache.aborted) {
        const lines = raw.text.split('\n')
        const synced = syncStreamingListItems(listCache, lines, lines.length, (item) =>
          renderInline(item, streaming, highlightMemory),
        )
        if (synced && listCache.completedItems.length > 0) {
          html = buildListHtmlFromCache(listCache)
        }
        listCache = undefined
      }

      if (html === undefined) {
        const rendered = renderMarkdownBlock(raw.text, streaming, highlightMemory)
        html = rendered.html
        pendingHighlightKeys = rendered.pendingHighlightKeys
      }

      frozenBlocks = [
        ...frozenBlocks,
        {
          id: nextFrozenBlockId++,
          source: raw.text,
          html,
          kind,
          pendingHighlightKeys,
        },
      ]
      changed = true
    }
    return changed
  }

  const refreshPendingFrozenHighlights = (
    completedHighlightKey: string | undefined,
    streaming: boolean,
    highlightMemory: HighlightMemory,
  ): boolean => {
    let anyUpdated = false
    let nextBlocks: FrozenBlock[] | undefined
    for (let i = 0; i < frozenBlocks.length; i += 1) {
      const block = frozenBlocks[i]!
      if (block.pendingHighlightKeys.length === 0) continue
      if (completedHighlightKey !== undefined && !block.pendingHighlightKeys.includes(completedHighlightKey))
        continue
      const rendered = renderMarkdownBlock(block.source, streaming, highlightMemory)
      if (
        rendered.html !== block.html ||
        rendered.pendingHighlightKeys.length !== block.pendingHighlightKeys.length
      ) {
        nextBlocks ??= frozenBlocks.slice()
        nextBlocks[i] = {
          ...block,
          html: rendered.html,
          pendingHighlightKeys: rendered.pendingHighlightKeys,
        }
        anyUpdated = true
      }
    }
    if (nextBlocks !== undefined) frozenBlocks = nextBlocks
    return anyUpdated
  }

  const buildActiveTail = (
    streaming: boolean,
    highlightMemory: HighlightMemory,
    highlightRevision: number,
    tailPendingKeys: Set<string>,
  ): TailProjection => {
    const lines = splitter.activeLines
    if (lines.length === 0) {
      tailRevision += 1
      return { kind: 'empty', revision: tailRevision }
    }

    if (lastActiveBlockId !== splitter.activeBlockId) {
      lastActiveBlockId = splitter.activeBlockId
      clearTailCaches()
    }

    const completedLineCount = splitter.activeLastLineComplete ? lines.length : lines.length - 1

    // 1. Open fenced code block fast path: O(1) per intra-line delta, zero
    //    markdown-it parsing and zero DOM teardown.
    if (splitter.openFence !== undefined && lines.length >= 1) {
      const firstLine = lines[0] ?? ''
      const fence = splitter.openFence
      const info = markdownRenderer.utils.unescapeAll(fence.info).trim()
      const rawLang = info === '' ? '' : (info.split(/\s+/u)[0] ?? '')
      const language = resolveBundledLanguage(rawLang)
      const trailingLine = splitter.activeLastLineComplete ? '' : (lines[lines.length - 1] ?? '')
      const trailingCloses =
        !splitter.activeLastLineComplete && lines.length > 1 && isClosingFence(trailingLine, fence)

      const codeKey = `${splitter.activeBlockId}:${firstLine}`
      if (
        codeCache === undefined ||
        codeCache.codeKey !== codeKey ||
        codeCache.info !== info ||
        codeCache.lineCount > completedLineCount
      ) {
        codeCache = {
          codeKey,
          info,
          buffer: '',
          lineCount: 1,
          stableLength: -1,
          highlightRevision: -1,
          streaming: true,
          highlightedHtml: undefined,
          highlightedCodeLength: 0,
          pendingKeys: [],
        }
      }
      const targetCompleted = Math.max(1, completedLineCount)
      if (targetCompleted > codeCache.lineCount) {
        let added = ''
        for (let i = codeCache.lineCount; i < targetCompleted; i += 1) {
          added += `${lines[i] ?? ''}\n`
        }
        codeCache.buffer += added
        codeCache.lineCount = targetCompleted
      }

      const fullCode = trailingCloses ? codeCache.buffer : `${codeCache.buffer}${trailingLine}`
      const effectiveStreaming = streaming && !trailingCloses
      const stableLength = effectiveStreaming ? codeCache.buffer.length : fullCode.length
      let highlightedHtml = codeCache.highlightedHtml
      let highlightedCodeLength = codeCache.highlightedCodeLength
      if (language !== undefined) {
        const needsHighlightCheck =
          stableLength !== codeCache.stableLength ||
          highlightRevision !== codeCache.highlightRevision ||
          effectiveStreaming !== codeCache.streaming
        if (needsHighlightCheck) {
          const pending = new Set<string>()
          const result = highlightedCodeParts(
            language,
            fullCode,
            effectiveStreaming,
            highlightMemory,
            pending,
          )
          codeCache.stableLength = stableLength
          codeCache.highlightRevision = highlightRevision
          codeCache.streaming = effectiveStreaming
          codeCache.highlightedHtml = result?.highlightedHtml
          codeCache.highlightedCodeLength = result?.highlightedCodeLength ?? 0
          codeCache.pendingKeys = Array.from(pending)
          highlightedHtml = codeCache.highlightedHtml
          highlightedCodeLength = codeCache.highlightedCodeLength
        }
        for (const key of codeCache.pendingKeys) tailPendingKeys.add(key)
      }
      const remainder = highlightedHtml !== undefined ? fullCode.slice(highlightedCodeLength) : fullCode
      tailRevision += 1
      return {
        kind: 'code',
        codeKey,
        language,
        rawLanguageClass: rawLang === '' ? undefined : rawLang,
        highlightedHtml,
        remainder,
        revision: tailRevision,
      }
    }

    // 2. Streaming GFM table fast path: parse header once, each completed row
    //    once, and only the changed cell(s) of the single active trailing row.
    if (splitter.openMath === false && lines.length >= 2 && completedLineCount >= 2) {
      const headerLine = lines[0] ?? ''
      const separatorLine = lines[1] ?? ''
      if (
        tableCache === undefined ||
        tableCache.headerLine !== headerLine ||
        tableCache.separatorLine !== separatorLine
      ) {
        tableCache = tryInitStreamingTable(splitter.activeBlockId, headerLine, separatorLine, (cell) =>
          renderInline(cell, streaming, highlightMemory),
        )
      }
      if (tableCache !== undefined && !tableCache.terminated) {
        const prevRowCount = tableCache.completedRows.length
        const ok = syncStreamingTableRows(tableCache, lines, completedLineCount, (cell) =>
          renderInline(cell, streaming, highlightMemory),
        )
        if (ok) {
          if (tableCache.completedRows.length !== prevRowCount) {
            tableCache.completedRowsSnapshot = tableCache.completedRows.slice()
            tableCache.activeRawCells = []
            tableCache.activeRenderedCells = []
          }
          let activeRowCells: readonly string[] | undefined
          let activeTerminated = false
          if (!splitter.activeLastLineComplete) {
            const activeLine = lines[lines.length - 1] ?? ''
            if (isTableTerminatorLine(activeLine) || INDENTED_LINE_RE.test(activeLine)) {
              activeTerminated = true
            } else if (!EMPTY_TABLE_ROW_RE.test(activeLine)) {
              activeRowCells = renderActiveTableRowCells(tableCache, activeLine, (cell) =>
                renderInline(cell, streaming, highlightMemory),
              )
            }
          }
          if (!activeTerminated) {
            tailRevision += 1
            return {
              kind: 'table',
              tableKey: tableCache.tableKey,
              headerHtml: tableCache.headerHtml,
              aligns: tableCache.aligns,
              completedRows: tableCache.completedRowsSnapshot,
              lastCompletedRowCells: tableCache.lastCompletedRowCells,
              activeRowCells,
              revision: tailRevision,
            }
          }
        }
      }
    }

    // 3. Streaming flat list fast path: parse each completed <li> once and
    //    only the single active trailing <li> on each frame.
    if (splitter.openMath === false && lines.length >= 2 && completedLineCount >= 1) {
      if (listCache === undefined) {
        listCache = tryInitStreamingList(splitter.activeBlockId, lines[0] ?? '')
      }
      if (listCache !== undefined && !listCache.aborted) {
        const prevItemCount = listCache.completedItems.length
        const ok = syncStreamingListItems(listCache, lines, completedLineCount, (item) =>
          renderInline(item, streaming, highlightMemory),
        )
        if (ok) {
          if (listCache.completedItems.length !== prevItemCount) {
            listCache.completedItemsSnapshot = listCache.completedItems.slice()
          }
          let activeItemHtml: string | undefined
          let activeAborted = false
          if (!splitter.activeLastLineComplete) {
            const activeLine = lines[lines.length - 1] ?? ''
            const parsedActive = parseFlatListLine(activeLine, listCache.tag, listCache.bullet)
            if (parsedActive !== undefined) {
              activeItemHtml = `<li>${renderInline(parsedActive.content, streaming, highlightMemory)}</li>\n`
            } else if (PARTIAL_LIST_MARKER_RE.test(activeLine)) {
              // Incomplete list marker (e.g. "-" or "12." before its space):
              // hold the list fast path without aborting the cache.
              activeItemHtml = undefined
            } else {
              activeAborted = true
            }
          }
          if (!activeAborted) {
            tailRevision += 1
            return {
              kind: 'list',
              listKey: listCache.listKey,
              tag: listCache.tag,
              start: listCache.start,
              completedItems: listCache.completedItemsSnapshot,
              activeItemHtml,
              revision: tailRevision,
            }
          }
        }
      }
    }

    // 4. Generic single-block Markdown tail fallback (paragraphs, blockquotes,
    //    nested lists, display math, etc.).
    const tailText = lines.join('\n')
    const rendered = renderMarkdownBlock(tailText, streaming, highlightMemory)
    for (const key of rendered.pendingHighlightKeys) tailPendingKeys.add(key)
    tailRevision += 1
    return { kind: 'html', html: rendered.html, revision: tailRevision }
  }

  return (markdown, streaming, highlightMemory, completedHighlightKey, highlightRevision) => {
    if (!streaming) {
      if (
        terminalCache !== undefined &&
        terminalCache.markdown === markdown &&
        terminalCache.highlightRevision === highlightRevision
      ) {
        return terminalCache.projection
      }

      // Fast terminal handoff: if we were streaming this message and the frozen
      // prefix still matches (even if the final paragraph was edited/completed)
      // and nothing crosses block boundaries, preserve the already-mounted DOM
      // without re-parsing the whole document.
      const hadSplit = lastSplitProjection !== undefined && lastStreamingMarkdown !== undefined
      const canReuseFrozenPrefix =
        hadSplit &&
        (markdown.startsWith(lastStreamingMarkdown!) ||
          (splitter.completedRawEnd > 0 &&
            markdown.length >= splitter.completedRawEnd &&
            markdown.slice(0, splitter.completedRawEnd) ===
              splitter.rawSource.slice(0, splitter.completedRawEnd)))
      if (canReuseFrozenPrefix) {
        splitter.update(markdown)
        let frozenChanged = freezeCompletedBlocks(false, highlightMemory)
        const tailText = splitter.activeLines.join('\n')
        const tailIsReference = tailText !== '' && REFERENCE_DEFINITION_RE.test(tailText)
        if (!needsFullTerminalParse && !tailIsReference) {
          const previousFrozen = frozenBlocks[frozenBlocks.length - 1]
          const tailContinuesFrozen =
            tailText !== '' &&
            previousFrozen !== undefined &&
            ((previousFrozen.kind === 'list' &&
              (LIST_MARKER_RE.test(tailText) || INDENTED_LINE_RE.test(tailText))) ||
              (previousFrozen.kind === 'indented-code' && INDENTED_LINE_RE.test(tailText)))
          const highlightsChanged =
            highlightRevision !== lastHighlightRevision
              ? refreshPendingFrozenHighlights(completedHighlightKey, false, highlightMemory)
              : false
          const tailPendingKeys = new Set<string>()
          let tail: TailProjection
          if (tailContinuesFrozen) {
            // Merge a trailing loose-list or indented-code continuation into
            // the last frozen block instead of tearing down the entire message.
            const mergedSource = `${previousFrozen.source}\n\n${tailText}`
            const rendered = renderMarkdownBlock(mergedSource, false, highlightMemory)
            frozenBlocks = [
              ...frozenBlocks.slice(0, -1),
              {
                id: previousFrozen.id,
                source: mergedSource,
                html: rendered.html,
                kind: previousFrozen.kind,
                pendingHighlightKeys: rendered.pendingHighlightKeys,
              },
            ]
            frozenChanged = true
            tailRevision += 1
            tail = { kind: 'empty', revision: tailRevision }
          } else {
            tail = buildActiveTail(false, highlightMemory, highlightRevision, tailPendingKeys)
          }
          const pendingHighlightKeys = collectPendingKeys(frozenBlocks, tailPendingKeys)
          if (frozenChanged || highlightsChanged || tail.revision !== lastSplitProjection?.tailRevision) {
            domRevision += 1
          }
          lastHighlightRevision = highlightRevision
          lastStreamingMarkdown = markdown
          const projection: MarkdownProjection = {
            mode: 'split',
            frozenBlocks,
            tail,
            pendingHighlightKeys,
            domRevision,
            tailRevision: tail.revision,
          }
          lastSplitProjection = projection
          mathCache = undefined
          terminalCache = { markdown, highlightRevision, projection }
          return projection
        }
      }

      // Historical message or cross-boundary Markdown (link ref defs, loose
      // lists across blank lines): perform a single complete parse.
      const rendered = renderMarkdownBlock(markdown, false, highlightMemory)
      resetStreamingCaches()
      lastSplitProjection = undefined
      lastStreamingMarkdown = undefined
      mathCache = undefined
      domRevision += 1
      lastHighlightRevision = highlightRevision
      const projection: MarkdownProjection = {
        mode: 'single',
        html: rendered.html,
        pendingHighlightKeys: new Set(rendered.pendingHighlightKeys),
        domRevision,
      }
      terminalCache = { markdown, highlightRevision, projection }
      return projection
    }

    terminalCache = undefined
    mathCache ??= { entries: new Map(), length: 0 }

    const markdownChanged = markdown !== lastStreamingMarkdown
    if (markdownChanged) {
      if (
        lastStreamingMarkdown !== undefined &&
        !markdown.startsWith(lastStreamingMarkdown) &&
        !(
          splitter.completedRawEnd > 0 &&
          markdown.length >= splitter.completedRawEnd &&
          markdown.slice(0, splitter.completedRawEnd) ===
            splitter.rawSource.slice(0, splitter.completedRawEnd)
        )
      ) {
        resetStreamingCaches()
      }
      splitter.update(markdown)
      lastStreamingMarkdown = markdown
    }

    const frozenChanged = freezeCompletedBlocks(true, highlightMemory)
    const highlightChanged = highlightRevision !== lastHighlightRevision
    const frozenHighlightChanged = highlightChanged
      ? refreshPendingFrozenHighlights(completedHighlightKey, true, highlightMemory)
      : false
    lastHighlightRevision = highlightRevision

    const tailPendingKeys = new Set<string>()
    let tail: TailProjection
    if (
      !markdownChanged &&
      !frozenChanged &&
      lastSplitProjection !== undefined &&
      completedHighlightKey !== undefined &&
      !lastSplitProjection.pendingHighlightKeys.has(completedHighlightKey)
    ) {
      tail = lastSplitProjection.tail
    } else {
      tail = buildActiveTail(true, highlightMemory, highlightRevision, tailPendingKeys)
    }

    const pendingHighlightKeys = collectPendingKeys(frozenBlocks, tailPendingKeys)
    if (
      frozenChanged ||
      frozenHighlightChanged ||
      tail.revision !== lastSplitProjection?.tailRevision ||
      lastSplitProjection === undefined
    ) {
      domRevision += 1
    }

    const projection: Extract<MarkdownProjection, { readonly mode: 'split' }> = {
      mode: 'split',
      frozenBlocks,
      tail,
      pendingHighlightKeys,
      domRevision,
      tailRevision: tail.revision,
    }
    lastSplitProjection = projection
    return projection
  }
}

function collectPendingKeys(
  frozenBlocks: readonly FrozenBlock[],
  tailPendingKeys: ReadonlySet<string>,
): ReadonlySet<string> {
  let hasFrozenPending = false
  for (let i = 0; i < frozenBlocks.length; i += 1) {
    if (frozenBlocks[i]!.pendingHighlightKeys.length > 0) {
      hasFrozenPending = true
      break
    }
  }
  if (!hasFrozenPending) return tailPendingKeys
  const combined = new Set<string>(tailPendingKeys)
  for (const block of frozenBlocks) {
    for (const key of block.pendingHighlightKeys) combined.add(key)
  }
  return combined
}

// GFM table helpers (exact parity with markdown-it/lib/rules_block/table.mjs) --

function escapedSplit(str: string): string[] {
  const result: string[] = []
  const max = str.length
  let pos = 0
  let isEscaped = false
  let lastPos = 0
  let current = ''

  while (pos < max) {
    const ch = str.charCodeAt(pos)
    if (ch === 0x7c /* | */) {
      if (!isEscaped) {
        result.push(current + str.substring(lastPos, pos))
        current = ''
        lastPos = pos + 1
      } else {
        current += str.substring(lastPos, pos - 1)
        lastPos = pos
      }
    }
    isEscaped = ch === 0x5c /* \ */
    pos += 1
  }

  result.push(current + str.substring(lastPos))
  return result
}

function parseTableSeparator(line: string): readonly TableAlignment[] | undefined {
  if (INDENTED_LINE_RE.test(line)) return undefined
  const trimmed = line.trim()
  if (trimmed.length < 2) return undefined
  const first = trimmed.charCodeAt(0)
  if (first !== 0x7c && first !== 0x2d && first !== 0x3a) return undefined
  const second = trimmed.charCodeAt(1)
  if (first === 0x2d && (second === 0x20 || second === 0x09)) return undefined
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed.charCodeAt(i)
    if (ch !== 0x7c && ch !== 0x2d && ch !== 0x3a && ch !== 0x20 && ch !== 0x09) return undefined
  }
  const columns = trimmed.split('|')
  const aligns: TableAlignment[] = []
  for (let i = 0; i < columns.length; i += 1) {
    const cell = (columns[i] ?? '').trim()
    if (cell === '') {
      if (i === 0 || i === columns.length - 1) continue
      return undefined
    }
    if (!/^:?-+:?$/u.test(cell)) return undefined
    const startsColon = cell.charCodeAt(0) === 0x3a
    const endsColon = cell.charCodeAt(cell.length - 1) === 0x3a
    aligns.push(endsColon ? (startsColon ? 'center' : 'right') : startsColon ? 'left' : '')
  }
  return aligns.length > 0 ? aligns : undefined
}

function splitTableCells(line: string): string[] {
  const columns = escapedSplit(line.trim())
  if (columns.length > 0 && columns[0] === '') columns.shift()
  if (columns.length > 0 && columns[columns.length - 1] === '') columns.pop()
  return columns
}

function isTableTerminatorLine(line: string): boolean {
  return TABLE_TERMINATOR_RE.test(line) || THEMATIC_BREAK_RE.test(line)
}

function tryInitStreamingTable(
  blockId: number,
  headerLine: string,
  separatorLine: string,
  renderCell: (text: string) => string,
): StreamingTableCache | undefined {
  if (INDENTED_LINE_RE.test(headerLine)) return undefined
  const trimmedHeader = headerLine.trim()
  if (!trimmedHeader.includes('|')) return undefined
  const aligns = parseTableSeparator(separatorLine)
  if (aligns === undefined) return undefined
  const headerCells = splitTableCells(trimmedHeader)
  if (headerCells.length === 0 || headerCells.length !== aligns.length) return undefined

  let headerRow = '<tr>\n'
  for (let i = 0; i < aligns.length; i += 1) {
    const align = aligns[i] ?? ''
    const style = align === '' ? '' : ` style="text-align:${align}"`
    headerRow += `<th${style}>${renderCell((headerCells[i] ?? '').trim())}</th>\n`
  }
  headerRow += '</tr>\n'
  const wide = aligns.length >= 4
  const headerHtml = `<div class="dsh-markdown__copy-region dsh-markdown__copy-region--table dsh-markdown__copy-region--table-${wide ? 'wide' : 'fill'}"><div class="dsh-markdown__copy-mount"></div><div class="dsh-markdown__table-scroll"><table>\n<thead>\n${headerRow}</thead>\n<tbody>\n`

  return {
    headerLine,
    separatorLine,
    tableKey: `${blockId}:${headerLine}:${separatorLine}`,
    aligns,
    headerHtml,
    completedRows: [],
    completedRowsSnapshot: [],
    lastCompletedRowCells: undefined,
    activeRawCells: [],
    activeRenderedCells: [],
    autocompletedCells: 0,
    processedCompletedLines: 2,
    terminated: false,
  }
}

function renderActiveTableRowCells(
  cache: StreamingTableCache,
  line: string,
  renderCell: (text: string) => string,
): readonly string[] {
  const columns = splitTableCells(line)
  const count = cache.aligns.length
  const nextRaw: string[] = new Array<string>(count)
  const nextRendered: string[] = new Array<string>(count)
  for (let i = 0; i < count; i += 1) {
    const raw = columns[i] !== undefined ? columns[i]!.trim() : ''
    nextRaw[i] = raw
    if (i < cache.activeRawCells.length && cache.activeRawCells[i] === raw) {
      nextRendered[i] = cache.activeRenderedCells[i] ?? ''
    } else {
      nextRendered[i] = raw === '' ? '' : renderCell(raw)
    }
  }
  cache.activeRawCells = nextRaw
  cache.activeRenderedCells = nextRendered
  return nextRendered
}

function syncStreamingTableRows(
  cache: StreamingTableCache,
  lines: readonly string[],
  completedLineCount: number,
  renderCell: (text: string) => string,
): boolean {
  if (cache.terminated) return false
  for (let i = cache.processedCompletedLines; i < completedLineCount; i += 1) {
    const line = lines[i] ?? ''
    if (line.trim() === '' || INDENTED_LINE_RE.test(line) || isTableTerminatorLine(line)) {
      cache.terminated = true
      return false
    }
    const columns = splitTableCells(line)
    cache.autocompletedCells += cache.aligns.length - columns.length
    if (cache.autocompletedCells > MAX_AUTOCOMPLETED_TABLE_CELLS) {
      cache.terminated = true
      return false
    }
    const reuseActive = i === cache.processedCompletedLines && cache.activeRawCells.length > 0
    const rowCells: string[] = new Array<string>(cache.aligns.length)
    let html = '<tr>\n'
    for (let col = 0; col < cache.aligns.length; col += 1) {
      const align = cache.aligns[col] ?? ''
      const style = align === '' ? '' : ` style="text-align:${align}"`
      const raw = columns[col] !== undefined ? columns[col]!.trim() : ''
      const content =
        reuseActive && col < cache.activeRawCells.length && cache.activeRawCells[col] === raw
          ? (cache.activeRenderedCells[col] ?? '')
          : raw === ''
            ? ''
            : renderCell(raw)
      rowCells[col] = content
      html += `<td${style}>${content}</td>\n`
    }
    html += '</tr>\n'
    cache.completedRows.push(html)
    cache.lastCompletedRowCells = rowCells
    cache.processedCompletedLines = i + 1
  }
  return true
}

// Flat streaming list helpers -------------------------------------------------

function parseFlatListLine(
  line: string,
  expectedTag?: 'ul' | 'ol',
  expectedBullet?: string,
):
  | {
      readonly tag: 'ul' | 'ol'
      readonly bullet: string
      readonly start: number | undefined
      readonly content: string
    }
  | undefined {
  if (line === '' || THEMATIC_BREAK_RE.test(line)) return undefined
  if (expectedTag === undefined || expectedTag === 'ul') {
    const match = line.match(FLAT_UNORDERED_ITEM_RE)
    if (match !== null) {
      const bullet = match[1] ?? ''
      const content = match[2] ?? ''
      if (expectedBullet !== undefined && bullet !== expectedBullet) return undefined
      // Reject lines whose content begins with a block marker (nested list/quote/fence).
      if (/^[ \t]*(?:`{3,}|~{3,}|>|#{1,6}[ \t]|[-+*] |\d+[.)] )/u.test(content)) return undefined
      return { tag: 'ul', bullet, start: undefined, content }
    }
  }
  if (expectedTag === undefined || expectedTag === 'ol') {
    const match = line.match(FLAT_ORDERED_ITEM_RE)
    if (match !== null) {
      const num = Number(match[1])
      const bullet = match[2] ?? ''
      const content = match[3] ?? ''
      if (expectedBullet !== undefined && bullet !== expectedBullet) return undefined
      if (/^[ \t]*(?:`{3,}|~{3,}|>|#{1,6}[ \t]|[-+*] |\d+[.)] )/u.test(content)) return undefined
      return { tag: 'ol', bullet, start: num, content }
    }
  }
  return undefined
}

function tryInitStreamingList(blockId: number, firstLine: string): StreamingListCache | undefined {
  const parsed = parseFlatListLine(firstLine)
  if (parsed === undefined) return undefined
  return {
    listKey: `${blockId}:${parsed.tag}:${parsed.bullet}:${parsed.start ?? ''}`,
    tag: parsed.tag,
    bullet: parsed.bullet,
    start: parsed.start,
    completedItems: [],
    completedItemsSnapshot: [],
    processedCompletedLines: 0,
    aborted: false,
  }
}

function syncStreamingListItems(
  cache: StreamingListCache,
  lines: readonly string[],
  completedLineCount: number,
  renderItem: (text: string) => string,
): boolean {
  if (cache.aborted) return false
  for (let i = cache.processedCompletedLines; i < completedLineCount; i += 1) {
    const line = lines[i] ?? ''
    const parsed = parseFlatListLine(line, cache.tag, cache.bullet)
    if (parsed === undefined) {
      cache.aborted = true
      return false
    }
    cache.completedItems.push(`<li>${renderItem(parsed.content)}</li>\n`)
    cache.processedCompletedLines = i + 1
  }
  return true
}

// Highlighting helpers --------------------------------------------------------

function highlightedCodeParts(
  language: WebviewLanguage,
  code: string,
  streaming: boolean,
  memory: HighlightMemory,
  pendingKeys: Set<string>,
): { readonly highlightedHtml: string; readonly highlightedCodeLength: number } | undefined {
  const boundary = streaming ? code.lastIndexOf('\n') : code.length - 1
  if (boundary < 0) return undefined
  const stable = code.slice(0, boundary + 1)
  const slot = blockSlot(language, code)
  const entry = memory.get(slot)
  const rewritten = entry?.shown !== undefined && !stable.startsWith(entry.shown.code)
  const exact = cachedCodeHighlight(language, stable)
  const onScreen: HighlightedBlock | undefined =
    typeof exact === 'string' ? { code: stable, html: exact } : rewritten ? undefined : entry?.shown
  let requested = rewritten ? 0 : Math.max(entry?.requested ?? 0, onScreen?.code.length ?? 0)

  if (typeof exact !== 'string') {
    if (!streaming || requested === 0 || stable.length - requested >= growthStep(stable.length)) {
      requestCodeHighlight(language, stable)
      requested = Math.max(requested, stable.length)
      pendingKeys.add(codeHighlightKey(language, stable))
    } else if (requested > 0 && requested <= stable.length) {
      pendingKeys.add(codeHighlightKey(language, stable.slice(0, requested)))
    }
  }
  memory.set(slot, { shown: onScreen, requested })

  if (onScreen === undefined) return undefined
  const remainder = code.slice(onScreen.code.length)
  if (remainder !== '' && !onScreen.html.endsWith(TRAILING_EMPTY_LINE)) return undefined
  return { highlightedHtml: onScreen.html, highlightedCodeLength: onScreen.code.length }
}

function highlightedBlockHtml(
  language: WebviewLanguage,
  code: string,
  streaming: boolean,
  memory: HighlightMemory,
  pendingKeys: Set<string> | undefined,
): string | undefined {
  const boundary = streaming ? code.lastIndexOf('\n') : code.length - 1
  if (boundary < 0) return undefined
  const stable = code.slice(0, boundary + 1)
  const slot = blockSlot(language, code)
  const entry = memory.get(slot)
  const rewritten = entry?.shown !== undefined && !stable.startsWith(entry.shown.code)
  const exact = cachedCodeHighlight(language, stable)
  const onScreen: HighlightedBlock | undefined =
    typeof exact === 'string' ? { code: stable, html: exact } : rewritten ? undefined : entry?.shown
  let requested = rewritten ? 0 : Math.max(entry?.requested ?? 0, onScreen?.code.length ?? 0)

  if (typeof exact !== 'string') {
    if (!streaming || requested === 0 || stable.length - requested >= growthStep(stable.length)) {
      requestCodeHighlight(language, stable)
      requested = Math.max(requested, stable.length)
      pendingKeys?.add(codeHighlightKey(language, stable))
    } else if (requested > 0 && requested <= stable.length) {
      pendingKeys?.add(codeHighlightKey(language, stable.slice(0, requested)))
    }
  }
  memory.set(slot, { shown: onScreen, requested })

  if (onScreen === undefined) return undefined
  return withPlainRemainder(onScreen.html, code.slice(onScreen.code.length))
}

function growthStep(length: number): number {
  return Math.max(STREAMING_HIGHLIGHT_MIN_GROWTH, Math.floor(length / STREAMING_HIGHLIGHT_GROWTH))
}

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
