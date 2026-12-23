import type { DisplayTimelineNode } from './timeline-shared.js'
import { isStoppedTurnTerminal } from './timeline-projection.js'
import { timelineSourceNodeIds } from './timeline-inspector-target.js'
import { terminalPresentationFailed } from '@dsh-vscode/domain'
import type { TimelineState } from '@dsh-vscode/timeline'

/** A Turn's work plus the context it injected while it ran, in transcript order. */
export type FocusedWorkNode = Extract<
  DisplayTimelineNode,
  {
    readonly kind: 'assistant-message' | 'assistant-turn' | 'tool' | 'context-injection-group' | 'compaction'
  }
>
export type FocusedInjectedNode = Extract<FocusedWorkNode, { readonly kind: 'context-injection-group' }>
export type FocusedAnswerNode = Exclude<
  FocusedWorkNode,
  { readonly kind: 'tool' } | { readonly kind: 'context-injection-group' } | { readonly kind: 'compaction' }
>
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

export type TurnLabelsResult = ReturnType<typeof turnLabelsForRows>

/**
 * Reuse turn labels across streaming text deltas when only the final streaming
 * reply's markdown grew and no turn coordinates or interrupt flags changed.
 */
export function createTurnLabelsProjector(): (
  nodes: readonly PresentedTimelineNode[],
  turnDurations: TimelineState['turnDurations'],
) => TurnLabelsResult {
  let previous:
    | {
        readonly nodes: readonly PresentedTimelineNode[]
        readonly turnDurations: TimelineState['turnDurations']
        readonly result: TurnLabelsResult
      }
    | undefined
  return (nodes, turnDurations) => {
    if (previous !== undefined && previous.turnDurations === turnDurations) {
      if (previous.nodes === nodes) return previous.result
      if (nodes.length > 0 && previous.nodes.length === nodes.length) {
        const last = nodes.length - 1
        let prefixSame = true
        for (let i = 0; i < last; i += 1) {
          if (previous.nodes[i] !== nodes[i]) {
            prefixSame = false
            break
          }
        }
        if (prefixSame && isTurnLabelPreservingStreamingDelta(previous.nodes[last], nodes[last])) {
          previous = { nodes, turnDurations, result: previous.result }
          return previous.result
        }
      }
    }
    const result = turnLabelsForRows(nodes, turnDurations)
    previous = { nodes, turnDurations, result }
    return result
  }
}

function isTurnLabelPreservingStreamingDelta(
  before: PresentedTimelineNode | undefined,
  after: PresentedTimelineNode | undefined,
): boolean {
  if (before === undefined || after === undefined || before.kind !== after.kind || before.id !== after.id) {
    return false
  }
  if (before.kind === 'assistant-message' && after.kind === 'assistant-message') {
    return (
      before.streaming &&
      after.streaming &&
      before.turn === after.turn &&
      before.interrupted === after.interrupted &&
      before.markdown.trim() !== '' &&
      after.markdown.startsWith(before.markdown)
    )
  }
  if (before.kind === 'focused-turn' && after.kind === 'focused-turn') {
    if (
      before.turn !== after.turn ||
      before.nodes.length === 0 ||
      before.nodes.length !== after.nodes.length
    ) {
      return false
    }
    const last = after.nodes.length - 1
    for (let i = 0; i < last; i += 1) {
      if (before.nodes[i] !== after.nodes[i]) return false
    }
    const bLast = before.nodes[last]
    const aLast = after.nodes[last]
    return (
      bLast?.kind === 'assistant-message' &&
      aLast?.kind === 'assistant-message' &&
      bLast.id === aLast.id &&
      bLast.streaming &&
      aLast.streaming &&
      bLast.interrupted === aLast.interrupted &&
      bLast.markdown.trim() !== '' &&
      aLast.markdown.startsWith(bLast.markdown)
    )
  }
  return false
}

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
  // A Turn can open with injected context, so that row carries its timing.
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
  if (node.kind === 'context-injection-group' || node.kind === 'compaction') return false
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
  if (node?.kind === 'context-injection-group') return node.turn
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
 * A Turn section: the work of one Turn plus the context injected between its
 * steps. Context that carries no entry cannot anchor a section, so it stays a
 * standalone row instead of opening an empty fold.
 */
function turnSection(node: DisplayTimelineNode | undefined): number | undefined {
  if (node?.kind === 'context-injection-group') return node.entries.length === 0 ? undefined : node.turn
  return node === undefined || !groupable(node) ? undefined : workTurn(node)
}

/**
 * A node the Turn recorded but that carries no Turn coordinate of its own: Compactions
 * or tools whose wire event omitted it.
 * Those belong to the Turn's span instead of a row of their own.
 */
function absorbable(node: DisplayTimelineNode | undefined, turn: number): boolean {
  if (node === undefined) return false
  // Injected context stays with the Turn that received it — it is part of that
  // Turn's process, not a row of its own between the steps.
  if (node.kind === 'context-injection-group') return node.turn === undefined || node.turn === turn
  // A compaction record carries no Turn coordinate, so the finished Turn that
  // provoked it owns it: one long session never leaves a column of one-record
  // summaries between its turns.
  if (node.kind === 'compaction') return true
  // Only per-step transcript noise joins the fold. Decision surfaces, files and
  // other Turn-level cards keep their own row.
  if (node.kind !== 'tool' && !assistantSurface(node)) return false
  return workTurn(node) === undefined
}

/**
 * A node beside a finished Turn's own span that the Turn still owns: the
 * compaction record it provoked, or a step whose wire event omitted its
 * coordinates. Both fold into the Turn's process instead of standing above
 * running steps or beside finished headers. Anything else — a reply surface
 * included — keeps its own row.
 */
function boundaryAbsorbable(node: DisplayTimelineNode, turn: number): boolean {
  // Compaction notices belong to the Turn process, so the thinking header and
  // the finished fold both keep them out of the top-level transcript flow.
  if (node.kind === 'compaction') return true
  // Context injected beside a Turn belongs to that Turn's process: once the
  // Turn has a row, the injection folds into it instead of standing above the
  // running step as a one-line summary.
  if (node.kind === 'context-injection-group') return absorbable(node, turn)
  return node.kind === 'tool' && workTurn(node) === undefined && absorbable(node, turn)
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
    node.kind !== 'context-injection-group' &&
    node.kind !== 'compaction' &&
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
  if (node.kind === 'context-injection-group' || node.kind === 'compaction') return undefined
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
  if (node.kind === 'context-injection-group' || node.kind === 'compaction') return true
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
    } else if (node.kind === 'context-injection-group') {
      // Injected context is not work: it neither fails nor closes the Turn.
    } else if (node.kind === 'compaction') {
      // A compaction record is Turn-level bookkeeping, never work of its own.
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
    // Context joins a row only when that Turn closed cleanly and can fold it.
    // An aborted or still-running Turn keeps the context as its own visible row.
    const sectionOf = (candidate: DisplayTimelineNode | undefined): number | undefined => {
      if (candidate?.kind !== 'context-injection-group') return turnSection(candidate)
      const state = candidate.turn === undefined ? undefined : turns.get(candidate.turn)
      return state?.closed === true && !state.aborted ? turnSection(candidate) : undefined
    }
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
    // Nodes an earlier Turn already absorbed stay with it, so a record is never
    // rendered inside two folds.
    const claimed = new Set<number>()
    for (let index = start; index < nodes.length;) {
      const node = nodes[index]!
      const turn = sectionOf(node)
      const state = turn === undefined ? undefined : turns.get(turn)
      if (turn === undefined || state === undefined) {
        if (node.kind === 'context-injection-group' || !assistantSurface(node) || hasFocusedWork(node)) {
          starts.push(index)
          rows.push(node)
        }
        index++
        continue
      }
      const closes = state.closed && !state.aborted
      // A running Turn owns its edges for its whole life, not only while a step
      // happens to be writing: the tools and compaction records that arrive
      // between steps belong behind its header instead of standing as one-row
      // summaries above the running step.
      const ownsEdges = closes || !state.closed
      // A finished Turn keeps everything recorded between its steps in one row.
      // An aborted Turn leaves unowned nodes visible, so the failure or the
      // interrupt stays in place.
      let runStart = index
      let runEnd = index + 1
      // A node beside the Turn's own span still belongs to this row when the
      // Turn provoked it: a compaction record, or a tool whose wire event
      // omitted its coordinates. A reply surface with unknown ownership keeps
      // the row it already has.
      for (let probe = index - 1; probe >= 0; probe--) {
        const member = nodes[probe]!
        if (sectionOf(member) === turn) runStart = probe
        else if (!ownsEdges || claimed.has(probe) || !absorbable(member, turn)) break
        else if (boundaryAbsorbable(member, turn)) runStart = probe
      }
      for (let probe = index + 1; probe < nodes.length; probe++) {
        const member = nodes[probe]!
        if (sectionOf(member) === turn) runEnd = probe + 1
        else if (!ownsEdges || claimed.has(probe) || !absorbable(member, turn)) break
        else if (boundaryAbsorbable(member, turn)) runEnd = probe + 1
      }

      const uninterrupted = state.first >= runStart && state.last < runEnd
      const keep = (member: DisplayTimelineNode): boolean => {
        if (member.kind === 'context-injection-group') return true
        // A compaction record joins only a Turn that can hide it: finished, or
        // still running behind the live header.
        if (member.kind === 'compaction') return ownsEdges
        if (!assistantSurface(member) && member.kind !== 'tool') return false
        // Work keeps its own row membership; an absorbed step joins only a
        // finished Turn, where its place is inside the fold.
        return workTurn(member) === undefined ? ownsEdges : groupable(member)
      }
      const runMembers = nodes
        .slice(runStart, runEnd)
        .filter((member): member is FocusedWorkNode => keep(member))
      const runWork = runMembers.filter(
        (member): member is Exclude<FocusedWorkNode, FocusedInjectedNode> =>
          member.kind !== 'context-injection-group',
      )
      // Absorbed surfaces render with the Turn, but they cannot claim its
      // closing reply or break the proof that the reply came last.
      const scored = runWork.filter((member) => workTurn(member) !== undefined)
      if (!scored.some(hasFocusedWork)) {
        // An empty assistant placeholder cannot own its neighbouring records.
        for (let probe = index; probe < runEnd; probe++) {
          const member = nodes[probe]!
          if (assistantSurface(member) && !hasFocusedWork(member)) continue
          starts.push(probe)
          rows.push(member)
          claimed.add(probe)
        }
        index = runEnd
        continue
      }
      for (let probe = runStart; probe < runEnd; probe++) claimed.add(probe)
      const runLast = scored.at(-1)!
      // Replies interleaved with tool steps need ordering metadata before the
      // process can be reported as complete.
      const interleaved =
        scored.filter(hasFocusedBody).length > 1 && scored.some((member) => member.kind === 'tool')
      const replyStep = answeredStep(runLast)
      const proven =
        !interleaved ||
        (replyStep !== undefined &&
          scored.every((member) => {
            if (member === runLast) return true
            const step = answeredStep(member)
            return step !== undefined && step < replyStep
          }))
      // The last reply supplies the footer even when fork history omits its
      // sequence or turn end, or follows it with an empty assistant step.
      let tailReply: FocusedAnswerNode | undefined
      for (let memberIndex = scored.length - 1; memberIndex >= 0; memberIndex--) {
        const member = scored[memberIndex]!
        if (member.kind === 'tool') break
        if (hasFocusedBody(member)) {
          tailReply = member
          break
        }
      }
      const foldable =
        closes &&
        uninterrupted &&
        ((tailReply?.turnCompleted === true && tailReply === runLast && proven) || runLast.kind === 'tool')
      const live = !state.closed && runEnd === nodes.length
      const processSummary = summarizeFocusedWork(runWork)
      const first = scored[0]!
      const firstBlock = first.kind === 'assistant-turn' ? first.blocks[0] : undefined
      // New reasoning can turn a previously standalone reply into an aggregate.
      // Keep the row anchored to its first source block through that transition.
      const firstSourceId =
        firstBlock === undefined ? first.id : firstBlock.kind === 'tool' ? firstBlock.node.id : firstBlock.id
      const processId = `focused-turn:${firstSourceId}`
      // Rows already emitted for nodes this Turn now absorbs give way to the
      // Turn's own row instead of standing beside it.
      while (starts.length > 0 && starts[starts.length - 1]! >= runStart) {
        starts.pop()
        rows.pop()
      }
      starts.push(runStart)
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
