import MarkdownIt from 'markdown-it'

const markdown = new MarkdownIt()
const quotePrefix = /^ {0,3}>[ \t]?/u

export function composeQuotedPrompt(quotes: readonly { readonly text: string }[], draft: string): string {
  if (quotes.length === 0) return draft
  const blocks = quotes.map(({ text }) =>
    text
      .split(/\r\n?|\n/u)
      .map((line) => `> ${line}`)
      .join('\n'),
  )
  if (draft.trim() !== '') blocks.push(draft)
  return blocks.join('\n\n')
}

interface MessagePart {
  readonly kind: 'text' | 'quote'
  readonly text: string
}

export function splitMessageQuotes(text: string): readonly MessagePart[] {
  if (!/^ {0,3}>/mu.test(text)) return [{ kind: 'text', text }]
  const lines = text.split(/\r\n?|\n/u)
  const parts: MessagePart[] = []
  let cursor = 0
  for (const token of markdown.parse(text, {})) {
    if (token.type !== 'blockquote_open' || token.level !== 0 || token.map === null) continue
    const [start, end] = token.map
    if (start === undefined || end === undefined) continue
    const quoted = lines.slice(start, end)
    while (quoted.at(-1)?.trim() === '') quoted.pop()
    if (!quoted.every((line) => quotePrefix.test(line))) continue
    const content = quoted.map((line) => line.replace(quotePrefix, '')).join('\n')
    if (content.trim() === '') continue
    if (start > cursor) parts.push({ kind: 'text', text: lines.slice(cursor, start).join('\n') })
    parts.push({ kind: 'quote', text: content })
    cursor = end
  }
  if (parts.length === 0) return [{ kind: 'text', text }]
  if (cursor < lines.length) parts.push({ kind: 'text', text: lines.slice(cursor).join('\n') })
  return parts
}
