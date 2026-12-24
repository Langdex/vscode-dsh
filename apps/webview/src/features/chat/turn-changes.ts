import { isArtifactReference } from '@dsh-vscode/domain'
import type { ChangeSetFile, ToolPresentationDiff } from '@dsh-vscode/domain'
import type { ToolTimelineNode } from './ToolCallCollection.js'
import { producedFileLabel } from './timeline-produced-files.js'

export interface TurnChangeFileEntry {
  readonly key: string
  /** Display path (canonical workspace-relative when known, else the tool's stated path). */
  readonly displayPath: string
  /** Path passed to `onOpenLink` when opening the current file on disk. */
  readonly openPath: string
  /** File basename shown prominently in the row. */
  readonly fileName: string
  /** Directory prefix dimmed next to the file name. */
  readonly directory: string
  readonly additions: number
  readonly deletions: number
  readonly hasStats: boolean
  /** Structured hunks captured directly on this turn's mutation tool calls (instant inline preview). */
  readonly toolDiffs: readonly ToolPresentationDiff[]
  /** Matching Host change id when present (enables live snapshot diff & authoritative unified diff). */
  readonly changeId?: string
  /** Whether a wide Diff can be opened in VS Code (either via `changeId` or `toolDiffs`). */
  readonly canOpenDiff: boolean
  /** Whether an inline diff preview can be displayed (locally or via `getChangeDetail`). */
  readonly canPreviewInline: boolean
  /** True when the matched change is a live unsettled change pending Accept/Reject. */
  readonly unsettledPending: boolean
}

export interface TurnChangesSummary {
  readonly turn?: number
  readonly files: readonly TurnChangeFileEntry[]
  readonly totalAdditions: number
  readonly totalDeletions: number
  readonly hasStats: boolean
  readonly hasUnsettledPending: boolean
}

const MAX_LCS_LINES = 400
const UPSTREAM_TURN_PATTERN = /^upstream:.*:(\d+):\d+$/u

/** Only a backend without workspace/changes may derive a turn summary from tool steps.
 * An empty, pending or failed authoritative read must never promote temporary files. */
export function projectTurnChanges(
  tools: readonly ToolTimelineNode[],
  sessionChanges: readonly ChangeSetFile[] | undefined,
  turn: number | undefined,
  legacyChangeFallback = false,
): TurnChangesSummary | undefined {
  const official = sessionChanges?.filter(
    (change) =>
      turn !== undefined &&
      changeTurnNumber(change) === turn &&
      change.evidence !== 'failed' &&
      UPSTREAM_TURN_PATTERN.test(change.changeId) &&
      change.sourceIds.some((id) => /^workspace\/changes:\d+$/u.test(id)),
  )
  const useTools = legacyChangeFallback && !official?.length
  if (!useTools && !official?.length) return undefined
  const toolFiles = new Map<
    string,
    {
      readonly openPath: string
      readonly diffs: ToolPresentationDiff[]
    }
  >()
  const toolIds = new Set<string>()

  for (const node of useTools ? tools : []) {
    const tool = node.tool
    if (tool.status !== 'completed') continue
    toolIds.add(tool.id)
    const presentation = tool.presentation
    if (presentation?.card !== 'diff' || !('diffs' in presentation)) continue
    for (const diff of presentation.diffs) {
      if (diff.path.trim() === '') continue
      const normalizedKey = normalizePathKey(diff.path)
      const existing = toolFiles.get(normalizedKey)
      if (existing === undefined) toolFiles.set(normalizedKey, { openPath: diff.path, diffs: [diff] })
      else existing.diffs.push(diff)
    }
  }

  const matchedChanges = useTools ? selectTurnChanges(sessionChanges, turn, toolIds) : (official ?? [])
  if (toolFiles.size === 0 && matchedChanges.length === 0) return undefined

  // Keep one entry per path, preferring filesystem observations in legacy tracker results.
  const changeByRelative = new Map<string, ChangeSetFile>()
  for (const change of matchedChanges) {
    const key = normalizePathKey(change.relativePath)
    const existing = changeByRelative.get(key)
    if (
      existing === undefined ||
      (existing.evidence !== 'filesystemObserved' && change.evidence === 'filesystemObserved') ||
      (existing.evidence === change.evidence && change.lastSeenAt > existing.lastSeenAt)
    ) {
      changeByRelative.set(key, change)
    }
  }

  const files: TurnChangeFileEntry[] = []
  const consumedChangeKeys = new Set<string>()

  for (const [toolPathKey, toolFile] of toolFiles) {
    const matched = findMatchingChange(toolPathKey, changeByRelative, consumedChangeKeys)
    if (matched !== undefined) consumedChangeKeys.add(normalizePathKey(matched.relativePath))
    const path = matched?.relativePath ?? toolFile.openPath
    const external = isArtifactReference(path)
    const displayPath = external ? producedFileLabel(path) : path
    const computed =
      matched?.evidence === 'filesystemObserved' &&
      matched.additions !== undefined &&
      matched.deletions !== undefined
        ? { additions: matched.additions, deletions: matched.deletions, hasStats: true }
        : computeNetDiffDelta(toolFile.diffs)
    const unsettledPending = matched !== undefined && isLiveUnsettled(matched)
    files.push({
      key: normalizePathKey(path),
      displayPath,
      openPath: toolFile.openPath,
      fileName: producedFileLabel(displayPath),
      directory: directoryPrefix(displayPath),
      additions: computed.additions,
      deletions: computed.deletions,
      hasStats: computed.hasStats,
      toolDiffs: external && matched?.diffAvailable ? [] : toolFile.diffs,
      ...(matched === undefined || (external && !matched.diffAvailable)
        ? {}
        : { changeId: matched.changeId }),
      canOpenDiff: true,
      canPreviewInline: true,
      unsettledPending,
    })
  }

  for (const [changeKey, change] of changeByRelative) {
    if (consumedChangeKeys.has(changeKey)) continue
    const hasStats = change.additions !== undefined || change.deletions !== undefined
    files.push({
      key: changeKey,
      displayPath: isArtifactReference(changeKey)
        ? producedFileLabel(change.relativePath)
        : change.relativePath,
      openPath: change.relativePath,
      fileName: producedFileLabel(change.relativePath),
      directory: isArtifactReference(changeKey) ? '' : directoryPrefix(change.relativePath),
      additions: change.additions ?? 0,
      deletions: change.deletions ?? 0,
      hasStats,
      toolDiffs: [],
      changeId: change.changeId,
      canOpenDiff: change.diffAvailable,
      canPreviewInline: change.diffAvailable,
      unsettledPending: isLiveUnsettled(change),
    })
  }

  if (files.length === 0) return undefined

  let totalAdditions = 0
  let totalDeletions = 0
  let hasStats = false
  let hasUnsettledPending = false
  for (const file of files) {
    if (file.hasStats) {
      totalAdditions += file.additions
      totalDeletions += file.deletions
      hasStats = true
    }
    if (file.unsettledPending) hasUnsettledPending = true
  }

  return {
    ...(turn === undefined ? {} : { turn }),
    files,
    totalAdditions,
    totalDeletions,
    hasStats,
    hasUnsettledPending,
  }
}

/**
 * Convert a unified diff (`@@ -a,b +c,d @@`) or `formatDiff` string returned by
 * `changes.detail` into `ToolPresentationDiff[]` so `ToolDiffPreview` can render it inline.
 */
export function parseUnifiedDiffToPresentationDiffs(
  path: string,
  unified: string,
): readonly ToolPresentationDiff[] {
  const normalized = unified.replace(/\r\n?/gu, '\n')
  if (normalized.trim() === '') return []
  const lines = (normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized).split('\n')
  const hasHunkHeader = lines.some((line) => /^@@\s+-\d+/u.test(line))
  const result: ToolPresentationDiff[] = []

  if (hasHunkHeader) {
    let oldLines: string[] = []
    let newLines: string[] = []
    let hasOld = false
    let inHunk = false
    const flush = (): void => {
      if (!inHunk || (oldLines.length === 0 && newLines.length === 0)) return
      result.push({
        path,
        oldText: hasOld ? oldLines.join('\n') : null,
        newText: newLines.join('\n'),
      })
      oldLines = []
      newLines = []
      hasOld = false
    }
    for (const line of lines) {
      if (/^@@\s+-\d+/u.test(line)) {
        flush()
        inHunk = true
        continue
      }
      if (!inHunk) continue
      if (line.startsWith('\\')) continue
      if (line.startsWith('-')) {
        hasOld = true
        oldLines.push(line.slice(1))
      } else if (line.startsWith('+')) {
        newLines.push(line.slice(1))
      } else if (line.startsWith(' ')) {
        const text = line.slice(1)
        hasOld = true
        oldLines.push(text)
        newLines.push(text)
      }
    }
    flush()
    return result
  }

  let oldLines: string[] = []
  let newLines: string[] = []
  let hasOld = false
  const flushPlain = (): void => {
    if (oldLines.length === 0 && newLines.length === 0) return
    result.push({
      path,
      oldText: hasOld ? oldLines.join('\n') : null,
      newText: newLines.join('\n'),
    })
    oldLines = []
    newLines = []
    hasOld = false
  }
  for (const line of lines) {
    if (line === '⋯') {
      flushPlain()
      continue
    }
    if (line.startsWith('- ')) {
      hasOld = true
      oldLines.push(line.slice(2))
    } else if (line.startsWith('+ ')) {
      newLines.push(line.slice(2))
    }
  }
  flushPlain()
  return result
}

/**
 * Compute net added and removed lines across hunks without double-counting
 * shared context lines that appear on both `oldText` and `newText`.
 */
export function computeNetDiffDelta(
  diffs: readonly { readonly oldText: string | null; readonly newText: string }[],
): { readonly additions: number; readonly deletions: number; readonly hasStats: boolean } {
  let additions = 0
  let deletions = 0
  for (const diff of diffs) {
    const oldLines = diff.oldText === null ? [] : splitContentLines(diff.oldText)
    const newLines = splitContentLines(diff.newText)
    if (oldLines.length === 0) {
      additions += newLines.length
      continue
    }
    if (newLines.length === 0) {
      deletions += oldLines.length
      continue
    }
    const delta = diffLineCounts(oldLines, newLines)
    additions += delta.additions
    deletions += delta.deletions
  }
  return { additions, deletions, hasStats: diffs.length > 0 }
}

function diffLineCounts(
  oldLines: readonly string[],
  newLines: readonly string[],
): { readonly additions: number; readonly deletions: number } {
  let start = 0
  const maxStart = Math.min(oldLines.length, newLines.length)
  while (start < maxStart && oldLines[start] === newLines[start]) start += 1

  let oldEnd = oldLines.length
  let newEnd = newLines.length
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1
    newEnd -= 1
  }

  const m = oldEnd - start
  const n = newEnd - start
  if (m === 0 || n === 0) return { additions: n, deletions: m }
  if (m > MAX_LCS_LINES || n > MAX_LCS_LINES) return { additions: n, deletions: m }

  // Standard 2-row DP for LCS length over the trimmed changed middle.
  let prev = new Uint32Array(n + 1)
  let curr = new Uint32Array(n + 1)
  for (let i = 1; i <= m; i += 1) {
    const oldLine = oldLines[start + i - 1]
    for (let j = 1; j <= n; j += 1) {
      if (oldLine === newLines[start + j - 1]) curr[j] = prev[j - 1]! + 1
      else curr[j] = prev[j]! >= curr[j - 1]! ? prev[j]! : curr[j - 1]!
    }
    const swap = prev
    prev = curr
    curr = swap
    curr.fill(0)
  }
  const common = prev[n]!
  return { additions: n - common, deletions: m - common }
}

function splitContentLines(text: string): readonly string[] {
  if (text.length === 0) return []
  const normalized = text.replace(/\r\n?/gu, '\n')
  const body = normalized.endsWith('\n') ? normalized.slice(0, -1) : normalized
  return body.split('\n')
}

function selectTurnChanges(
  sessionChanges: readonly ChangeSetFile[] | undefined,
  turn: number | undefined,
  toolIds: ReadonlySet<string>,
): readonly ChangeSetFile[] {
  if (sessionChanges === undefined || sessionChanges.length === 0) return []
  return sessionChanges.filter((change) => {
    if (change.evidence === 'failed') return false
    const changeTurn = changeTurnNumber(change)
    if (turn !== undefined && changeTurn !== undefined) return changeTurn === turn
    if (toolIds.size > 0 && change.sourceIds.some((id) => toolIds.has(id))) return true
    return false
  })
}

function changeTurnNumber(change: ChangeSetFile): number | undefined {
  if (change.turn !== undefined) return change.turn
  const match = UPSTREAM_TURN_PATTERN.exec(change.changeId)
  if (match === null) return undefined
  const parsed = Number(match[1])
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function findMatchingChange(
  toolPathKey: string,
  changeByRelative: ReadonlyMap<string, ChangeSetFile>,
  consumed: ReadonlySet<string>,
): ChangeSetFile | undefined {
  if (isArtifactReference(toolPathKey)) return changeByRelative.get(toolPathKey)
  const exact = changeByRelative.get(toolPathKey)
  if (exact !== undefined && !consumed.has(toolPathKey)) return exact
  // A tool diff path can be an absolute host path while `ChangeSetFile.relativePath` is workspace-relative.
  let best: ChangeSetFile | undefined
  for (const [relativeKey, change] of changeByRelative) {
    if (consumed.has(relativeKey)) continue
    if (toolPathKey === relativeKey || toolPathKey.endsWith(`/${relativeKey}`)) {
      if (best === undefined || relativeKey.length > normalizePathKey(best.relativePath).length) best = change
    }
  }
  return best
}

function isLiveUnsettled(change: ChangeSetFile): boolean {
  return (
    change.historyOnly !== true &&
    change.evidence !== 'failed' &&
    (change.reviewState === 'unreviewed' ||
      change.reviewState === 'viewed' ||
      change.reviewState === 'needs-attention')
  )
}

function normalizePathKey(value: string): string {
  return value.replace(/\\/gu, '/').replace(/^\.\//u, '').replace(/\/+$/u, '')
}

function directoryPrefix(value: string): string {
  const normalized = value.replace(/[\\/]+$/u, '')
  const slash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return slash > 0 ? normalized.slice(0, slash) : ''
}
