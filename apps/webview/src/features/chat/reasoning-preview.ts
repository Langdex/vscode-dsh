/**
 * Collapsed reasoning previews. A disclosure that stays closed for a live run
 * shows the sentence it is producing now; the settled previews keep the last
 * few lines instead.
 */
export function focusedReasoningSummary(text: string, streaming: boolean): string {
  if (!streaming) return (text.split(/\r?\n/u, 1)[0] ?? '').replaceAll('**', '').trim()
  const paragraphs = text.split(/\r?\n(?:[\t ]*\r?\n)+/u)
  let summary = ''
  paragraphs.forEach((paragraph) => {
    const newline = paragraph.indexOf('\n')
    const candidate = (newline < 0 ? paragraph : paragraph.slice(0, newline)).trim()
    if (candidate !== '') summary = candidate
  })
  return summary.replaceAll('**', '')
}

export function latestReasoningLines(markdown: string): string {
  let end = markdown.length
  while (end > 0) {
    const breakStart = previousLineBreakStart(markdown, end)
    const lineStart = breakStart < 0 ? 0 : lineStartAfterBreak(markdown, breakStart)
    if (markdown.slice(lineStart, end).trim() !== '') break
    end = breakStart < 0 ? 0 : breakStart
  }
  if (end === 0) return ''

  let start = 0
  let cursor = end
  for (let line = 0; line < 3; line += 1) {
    const breakStart = previousLineBreakStart(markdown, cursor)
    if (breakStart < 0) {
      start = 0
      break
    }
    start = lineStartAfterBreak(markdown, breakStart)
    cursor = breakStart
  }

  const preview = markdown.slice(start, end).replace(/\r\n?/gu, '\n')
  return preview.trim() === '' ? '' : preview
}

function previousLineBreakStart(value: string, before: number): number {
  const lineFeed = value.lastIndexOf('\n', before - 1)
  const carriageReturn = value.lastIndexOf('\r', before - 1)
  const index = Math.max(lineFeed, carriageReturn)
  if (index < 0) return -1
  return value[index] === '\n' && value[index - 1] === '\r' ? index - 1 : index
}

function lineStartAfterBreak(value: string, breakStart: number): number {
  return value[breakStart] === '\r' && value[breakStart + 1] === '\n' ? breakStart + 2 : breakStart + 1
}
