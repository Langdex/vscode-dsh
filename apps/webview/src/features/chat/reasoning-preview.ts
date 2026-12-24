/** Show the first line of the current paragraph while streaming and the opening line once settled. */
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
