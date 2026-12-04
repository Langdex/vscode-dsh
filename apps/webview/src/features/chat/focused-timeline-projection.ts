import type { DisplayTimelineNode } from './timeline-shared.js'
import { isStoppedTurnTerminal } from './timeline-projection.js'
import { timelineSourceNodeIds } from './timeline-inspector-target.js'
import { terminalPresentationFailed } from '@dsh-vscode/domain'
import type { TimelineState } from '@dsh-vscode/timeline'

export type FocusedWorkNode = Extract<
  DisplayTimelineNode,
  { readonly kind: 'assistant-message' | 'assistant-turn' | 'tool' }
>
export type FocusedAnswerNode = Exclude<FocusedWorkNode, { readonly kind: 'tool' }>
export interface FocusedTurnNode {
  readonly kind: 'focused-turn'
  readonly id: string
  readonly turn: number
  readonly nodes: readonly FocusedWorkNode[]
  readonly sourceIds: readonly string[]
  readonly foldable: boolean
  readonly answer: FocusedAnswerNode | undefined
  readonly processId?: string
  readonly processSummary?: FocusedProcessSummary
  readonly live?: boolean
}
export type PresentedTimelineNode = DisplayTimelineNode | FocusedTurnNode

export function turnLabelsForRows(
  nodes: readonly PresentedTimelineNode[],
  turnDurations: TimelineState['turnDurations'],
): {
  readonly durations: ReadonlyMap<string, number>
  readonly interrupted: ReadonlySet<string>
  readonly inlineStopTerminals: ReadonlySet<string>
} {
  const firstWorkRows = new Map<number, string>()
  const durations = new Map<string, number>()
  const stopTerminals = new Map<number, string>()
  const firstInterruptedRows = new Map<number | string, string>()
  for (const node of nodes) {
    if (isStoppedTurnTerminal(node)) {
      stopTerminals.set(node.turn, node.id)
      continue
    }
    let turn =
      node.kind === 'focused-turn' || node.kind === 'context-injection-group' ? node.turn : workTurn(node)
    // Classic layout can group tools before a reply gives the group a turn number.
    if (turn === undefined && node.kind === 'assistant-turn')
      turn = node.tools.find((tool) => tool.tool.turn !== undefined)?.tool.turn
    if (turn !== undefined && !firstWorkRows.has(turn)) {
      const members = node.kind === 'focused-turn' ? node.nodes : [node]
      if (members.some(hasTimedWork)) {
        firstWorkRows.set(turn, node.id)
        const duration = turnDurations?.[turn]
        if (typeof duration === 'number') durations.set(node.id, duration)
      }
    }
    const interrupted =
      node.kind === 'focused-turn'
        ? node.nodes.some((member) => assistantSurface(member) && member.interrupted === true)
        : assistantSurface(node) && node.interrupted === true
    const turnKey = turn ?? node.id
    if (interrupted && !firstInterruptedRows.has(turnKey)) firstInterruptedRows.set(turnKey, node.id)
  }
  const interrupted = new Set<string>()
  const inlineStopTerminals = new Set<string>()
  for (const [turn, terminalId] of stopTerminals) {
    const rowId = firstWorkRows.get(turn) ?? firstInterruptedRows.get(turn)
    if (rowId === undefined) continue
    interrupted.add(rowId)
    inlineStopTerminals.add(terminalId)
  }
  for (const [turnKey, rowId] of firstInterruptedRows)
    interrupted.add(typeof turnKey === 'number' ? (firstWorkRows.get(turnKey) ?? rowId) : rowId)
  return { durations, interrupted, inlineStopTerminals }
}

function hasTimedWork(node: DisplayTimelineNode): boolean {
  if (node.kind === 'context-injection-group') return true
  if (node.kind === 'tool') return node.tool.preparation === undefined
  if (!assistantSurface(node)) return false
  return (
    hasReadableReasoning(node.reasoning) ||
    (node.kind === 'assistant-turn' && node.tools.some((tool) => tool.tool.preparation === undefined)) ||
    hasFocusedBody(node)
  )
}

export interface FocusedProcessSummary {
  readonly toolCount: number
  readonly commandCount: number
  /** Failed calls stay folded, but the summary must still surface them. */
  readonly failedCount: number
  readonly settled: boolean
}

/** Count structured calls across the whole run, before the reply leaves the fold. */
export function summarizeFocusedWork(nodes: readonly FocusedWorkNode[]): FocusedProcessSummary {
  const tools = new Map(
    nodes.flatMap((node) =>
      (node.kind === 'tool' ? [node] : node.kind === 'assistant-turn' ? node.tools : [])
        .filter((tool) => tool.tool.preparation === undefined)
        .map((tool) => [tool.tool.id, tool.tool] as const),
    ),
  )
  const calls = [...tools.values()]
  return {
    toolCount: tools.size,
    commandCount: calls.filter((tool) => tool.category === 'execution').length,
    failedCount: calls.filter((tool) => !healthyTool(tool)).length,
    settled: nodes.every(healthy),
  }
}

/** Empty timing/reasoning placeholders are not a readable process. */
export function hasFocusedWork(node: FocusedWorkNode): boolean {
  if (node.kind === 'tool') return true
  return (
    hasReadableReasoning(node.reasoning) ||
    (node.kind === 'assistant-turn' &&
      (node.tools.length > 0 ||
        node.blocks.some(
          (block) => block.kind === 'tool' || (block.kind === 'reasoning' && hasReadableReasoning(block)),
        ))) ||
    hasFocusedBody(node)
  )
}

export function hasReadableReasoning(reasoning: { readonly markdown: string } | undefined): boolean {
  return reasoning !== undefined && reasoning.markdown.trim() !== ''
}

function workTurn(node: DisplayTimelineNode | undefined): number | undefined {
  if (node?.kind === 'assistant-message' || node?.kind === 'assistant-turn') return node.turn
  return node?.kind === 'tool' ? node.tool.turn : undefined
}
function groupable(node: DisplayTimelineNode): node is FocusedWorkNode {
  if (workTurn(node) === undefined) return false
  // A submitted plan remains an independent, decision-relevant surface.
  return node.kind === 'tool'
    ? node.tool.submittedPlan === undefined
    : node.kind === 'assistant-message' ||
        (node.kind === 'assistant-turn' && node.tools.every((tool) => tool.tool.submittedPlan === undefined))
}

/**
 * A reply surface stays its own row even when it cannot be folded. `groupable`
 * is a narrowing predicate, so its negative branch loses the assistant kinds
 * that this check still has to distinguish.
 */
function assistantSurface(node: DisplayTimelineNode): node is FocusedAnswerNode {
  return node.kind === 'assistant-message' || node.kind === 'assistant-turn'
}
export function hasFocusedBody(node: FocusedWorkNode): node is FocusedAnswerNode {
  return (
    node.kind !== 'tool' &&
    (node.markdown.trim() !== '' ||
      (node.images?.length ?? 0) > 0 ||
      (node.kind === 'assistant-turn' &&
        node.blocks.some(
          (block) =>
            block.kind === 'message' && (block.markdown.trim() !== '' || (block.images?.length ?? 0) > 0),
        )))
  )
}

type FocusedToolView = Extract<FocusedWorkNode, { readonly kind: 'tool' }>['tool']

/** Step coordinate a Turn's reply must beat to prove it closes the Turn. */
function answeredStep(node: FocusedWorkNode): number | undefined {
  return node.kind === 'tool' ? node.tool.step : (node.sequence ?? node.step)
}

function healthyTool(tool: FocusedToolView): boolean {
  return (
    tool.preparation === undefined &&
    tool.status === 'completed' &&
    tool.error === undefined &&
    tool.autoReviewDenial === undefined &&
    !terminalPresentationFailed(tool.presentation)
  )
}

function healthy(node: FocusedWorkNode): boolean {
  if (node.kind === 'tool') return healthyTool(node.tool)
  return (
    // Only the closing reply carries turnCompleted. Earlier settled steps
    // remain healthy; completion is checked against the final transcript tail.
    !node.streaming &&
    node.reasoning?.streaming !== true &&
    node.interrupted !== true &&
    (node.kind !== 'assistant-turn' || node.tools.every((tool) => healthyTool(tool.tool)))
  )
}

interface TurnState {
  readonly first: number
  last: number
  healthy: boolean
  /**
   * A Turn that was aborted is never auto-folded, even when a later step marked
   * it complete: the reader needs the failure or the interrupt in place.
   */
  aborted: boolean
  closed: boolean
}

function turnStates(nodes: readonly DisplayTimelineNode[]): Map<number, TurnState> {
  const turns = new Map<number, TurnState>()
  nodes.forEach((node, index) => {
    const turn = node.kind === 'turn-terminal' ? node.turn : workTurn(node)
    if (turn === undefined) return
    const state = turns.get(turn) ?? {
      first: index,
      last: index,
      healthy: true,
      aborted: false,
      closed: false,
    }
    state.last = index
    if (node.kind === 'turn-terminal') {
      state.healthy = false
      state.aborted = true
    } else if (groupable(node)) {
      state.healthy &&= healthy(node)
      state.closed ||= node.kind !== 'tool' && node.turnCompleted === true
      if (node.kind !== 'tool' && (node.interrupted === true || node.streaming === true)) state.aborted = true
    } else state.healthy = false
    turns.set(turn, state)
  })
  return turns
}

function replaceStreamingReply(
  row: PresentedTimelineNode | undefined,
  before: DisplayTimelineNode | undefined,
  after: DisplayTimelineNode | undefined,
): PresentedTimelineNode | undefined {
  if (
    before?.kind !== 'assistant-message' ||
    after?.kind !== 'assistant-message' ||
    !before.streaming ||
    before.streaming !== after.streaming ||
    before.id !== after.id ||
    before.turn !== after.turn ||
    before.step !== after.step ||
    before.sequence !== after.sequence ||
    before.turnCompleted !== after.turnCompleted ||
    before.interrupted !== after.interrupted ||
    before.reasoning?.streaming !== after.reasoning?.streaming ||
    before.markdown.trim() === '' ||
    !after.markdown.startsWith(before.markdown)
  )
    return undefined
  // The row receives the entire new message. The checks above cover what
  // affects its identity, position and turn summary.
  if (row === before) return after
  if (row?.kind !== 'focused-turn' || row.nodes.at(-1) !== before) return undefined
  const nodes = row.nodes.slice()
  nodes[nodes.length - 1] = after
  return {
    ...row,
    nodes,
    answer: row.answer === before ? after : row.answer,
  }
}

/**
 * One Turn projects to one row. The row keeps a bounded, compact process log
 * on screen, so a very long Turn neither multiplies rows nor floods the page.
 */
export function createFocusedTimelineProjector(): (
  nodes: readonly DisplayTimelineNode[],
  reusedPrefix?: readonly DisplayTimelineNode[],
) => readonly PresentedTimelineNode[] {
  let previous:
    | {
        readonly source: readonly DisplayTimelineNode[]
        readonly reusedPrefix: readonly DisplayTimelineNode[] | undefined
        readonly rows: readonly PresentedTimelineNode[]
        readonly starts: readonly number[]
        readonly turns: ReadonlyMap<number, TurnState>
      }
    | undefined
  return (nodes, reusedPrefix) => {
    if (previous?.source === nodes) return previous.rows
    let common = 0
    if (previous !== undefined) {
      if (reusedPrefix !== undefined && previous.reusedPrefix === reusedPrefix) common = reusedPrefix.length
      while (
        common < nodes.length &&
        common < previous.source.length &&
        nodes[common] === previous.source[common]
      )
        common++
      // The display projector has already reused history. A visible reply's
      // text alone changes no turn boundaries, tool facts or folding decisions.
      if (common === nodes.length - 1 && nodes.length === previous.source.length) {
        const updated = replaceStreamingReply(previous.rows.at(-1), previous.source[common], nodes[common])
        if (updated !== undefined) {
          const rows = previous.rows.slice()
          rows[rows.length - 1] = updated
          previous = { ...previous, source: nodes, reusedPrefix, rows }
          return rows
        }
      }
    }
    const turns = turnStates(nodes)
    // A changed call can alter the first summary even if its virtual row is
    // much later and its health/turn coordinates have not changed.
    const changedTurn = workTurn(nodes[common]) ?? workTurn(previous?.source[common])
    while (
      common > 0 &&
      changedTurn !== undefined &&
      groupable(nodes[common - 1]!) &&
      !hasFocusedBody(nodes[common - 1] as FocusedWorkNode) &&
      workTurn(nodes[common - 1]) === changedTurn
    )
      common--
    // A later live/error node can change its Turn's row.
    // Revisit that Turn without invalidating older, unrelated history.
    for (const [turn, state] of turns) {
      const before = previous?.turns.get(turn)
      if (
        before !== undefined &&
        (before.last !== state.last ||
          before.healthy !== state.healthy ||
          before.closed !== state.closed ||
          before.aborted !== state.aborted)
      )
        common = Math.min(common, state.first)
    }
    // Revisit the last unchanged row too: its closing answer may have finalized.
    let stableRows = 0
    if (previous !== undefined)
      while (stableRows + 1 < previous.starts.length && previous.starts[stableRows + 1]! < common)
        stableRows++
    // Hidden steps have no row start. An updated step can become visible
    // before the first row that would otherwise be rebuilt.
    const start = Math.min(previous?.starts[stableRows] ?? 0, common)
    const rows: PresentedTimelineNode[] = previous?.rows.slice(0, stableRows) ?? []
    const starts: number[] = previous?.starts.slice(0, stableRows) ?? []
    for (let index = start; index < nodes.length;) {
      const node = nodes[index]!
      if (!groupable(node)) {
        if (!assistantSurface(node) || hasFocusedWork(node)) {
          starts.push(index)
          rows.push(node)
        }
        index++
        continue
      }
      const turn = workTurn(node)!
      const state = turns.get(turn)!
      let runStart = index
      // Keep the replies and their process in one row until a separate event
      // or another Turn breaks the run.
      while (runStart > 0 && groupable(nodes[runStart - 1]!) && workTurn(nodes[runStart - 1]) === turn)
        runStart--
      let runEnd = index + 1
      while (runEnd < nodes.length && groupable(nodes[runEnd]!) && workTurn(nodes[runEnd]) === turn) runEnd++
      const uninterrupted = state.first >= runStart && state.last < runEnd
      const runLast = nodes[runEnd - 1]!
      const runMembers = nodes.slice(runStart, runEnd).filter(groupable)
      if (!runMembers.some(hasFocusedWork)) {
        index = runEnd
        continue
      }
      // Replies interleaved with tool steps need ordering metadata before the
      // process can be reported as complete.
      const interleaved =
        runMembers.filter(hasFocusedBody).length > 1 && runMembers.some((member) => member.kind === 'tool')
      const replyStep = groupable(runLast) ? answeredStep(runLast) : undefined
      const proven =
        !interleaved ||
        (replyStep !== undefined &&
          runMembers.every((member) => {
            if (member === runLast) return true
            const step = answeredStep(member)
            return step !== undefined && step < replyStep
          }))
      // The last reply supplies the footer even when fork history omits its
      // sequence or turn end, or follows it with an empty assistant step.
      let tailReply: FocusedAnswerNode | undefined
      for (let memberIndex = runMembers.length - 1; memberIndex >= 0; memberIndex--) {
        const member = runMembers[memberIndex]!
        if (member.kind === 'tool') break
        if (hasFocusedBody(member)) {
          tailReply = member
          break
        }
      }
      const foldable =
        state.closed &&
        !state.aborted &&
        uninterrupted &&
        ((tailReply?.turnCompleted === true && tailReply === runLast && proven) || runLast.kind === 'tool')
      const live = !state.closed && runEnd === nodes.length
      const processSummary = summarizeFocusedWork(runMembers)
      const first = runMembers[0]!
      const firstBlock = first.kind === 'assistant-turn' ? first.blocks[0] : undefined
      // New reasoning can turn a previously standalone reply into an aggregate.
      // Keep the row anchored to its first source block through that transition.
      const firstSourceId =
        firstBlock === undefined ? first.id : firstBlock.kind === 'tool' ? firstBlock.node.id : firstBlock.id
      const processId = `focused-turn:${firstSourceId}`
      starts.push(index)
      rows.push({
        kind: 'focused-turn',
        id: processId,
        turn,
        nodes: runMembers,
        sourceIds: runMembers.flatMap(timelineSourceNodeIds),
        foldable,
        answer: tailReply,
        processId,
        processSummary,
        live,
      })
      index = runEnd
    }
    previous = { source: nodes, reusedPrefix, rows, starts, turns }
    return rows
  }
}

export function presentedSourceNodeIds(node: PresentedTimelineNode): readonly string[] {
  return node.kind === 'focused-turn' ? node.sourceIds : timelineSourceNodeIds(node)
}
