export interface SideBySideDiffTexts {
  readonly left: string
  readonly right: string
}

const HUNK_SEPARATOR = '⋯'

/**
 * Synthesize read-only Before / After texts for `vscode.diff` from structured
 * tool diff hunks (`{ oldText, newText }`). Multiple hunks are separated by an
 * identical neutral marker on both sides so VS Code aligns them cleanly.
 */
export function buildSideBySideFromHunks(
  diffs: readonly { readonly oldText: string | null; readonly newText: string }[],
): SideBySideDiffTexts | undefined {
  if (diffs.length === 0) return undefined
  const leftParts: string[] = []
  const rightParts: string[] = []
  for (const diff of diffs) {
    leftParts.push(stripSingleTrailingNewline(normalizeNewlines(diff.oldText ?? '')))
    rightParts.push(stripSingleTrailingNewline(normalizeNewlines(diff.newText)))
  }
  return {
    left: leftParts.join(`\n${HUNK_SEPARATOR}\n`),
    right: rightParts.join(`\n${HUNK_SEPARATOR}\n`),
  }
}

/**
 * Parse a unified diff (`@@ -a,b +c,d @@` hunks) or formatted `formatDiff` text
 * into read-only Before / After texts suitable for native `vscode.diff`.
 */
export function buildSideBySideFromUnifiedDiff(unified: string): SideBySideDiffTexts | undefined {
  const normalized = normalizeNewlines(unified)
  if (normalized.trim() === '') return undefined
  const rawLines = stripSingleTrailingNewline(normalized).split('\n')
  const hasHunkHeader = rawLines.some((line) => /^@@\s+-\d+/u.test(line))
  const leftLines: string[] = []
  const rightLines: string[] = []
  if (hasHunkHeader) {
    let seenHunk = false
    for (const line of rawLines) {
      if (/^@@\s+-\d+/u.test(line)) {
        if (seenHunk) {
          leftLines.push(HUNK_SEPARATOR)
          rightLines.push(HUNK_SEPARATOR)
        }
        seenHunk = true
        continue
      }
      if (!seenHunk) continue
      if (line.startsWith('\\')) continue
      if (line.startsWith('-')) {
        leftLines.push(line.slice(1))
      } else if (line.startsWith('+')) {
        rightLines.push(line.slice(1))
      } else if (line.startsWith(' ')) {
        const content = line.slice(1)
        leftLines.push(content)
        rightLines.push(content)
      }
    }
    if (!seenHunk) return undefined
    return { left: leftLines.join('\n'), right: rightLines.join('\n') }
  }
  for (const line of rawLines) {
    if (line === HUNK_SEPARATOR) {
      leftLines.push(HUNK_SEPARATOR)
      rightLines.push(HUNK_SEPARATOR)
    } else if (line.startsWith('- ')) {
      leftLines.push(line.slice(2))
    } else if (line.startsWith('+ ')) {
      rightLines.push(line.slice(2))
    } else {
      leftLines.push(line)
      rightLines.push(line)
    }
  }
  return { left: leftLines.join('\n'), right: rightLines.join('\n') }
}

export function safeVirtualFileName(value: string): string {
  const normalized = value.replace(/[\\/]+$/u, '')
  const base = normalized.split(/[\\/]/u).at(-1) ?? ''
  const cleaned = base.replace(/[^\w.\-() ]+/gu, '_').trim()
  return cleaned === '' || cleaned === '.' || cleaned === '..' ? 'snapshot.txt' : cleaned
}

function normalizeNewlines(value: string): string {
  return value.replace(/\r\n?/gu, '\n')
}

function stripSingleTrailingNewline(value: string): string {
  return value.endsWith('\n') ? value.slice(0, -1) : value
}
