import {
  TRANSCRIPT_MAX_CHARS,
  TRANSCRIPT_MAX_NODES,
  transcriptWindowSchema,
  type TranscriptPatch,
  type TranscriptWindow,
} from '@dsh-vscode/webview-protocol'
import { hasConversationContent, type TimelineNode, type TimelineState } from '@dsh-vscode/timeline'
import { translate } from '../../i18n.js'
import type { AppState } from './types.js'
import { withCurrentTodos } from './todo-state.js'

// Parsed immutable nodes keep their serialized size until their owner window
// is released. Streaming must not stringify all historical message bodies.
const serializedNodeChars = new WeakMap<TimelineNode, number>()
function nodeChars(node: TimelineNode): number {
  let chars = serializedNodeChars.get(node)
  if (chars === undefined) {
    chars = JSON.stringify(node).length
    serializedNodeChars.set(node, chars)
  }
  return chars
}

// A streamed patch only changes one node, so the resident size is carried
// forward instead of re-serializing every historical body per token.
const serializedWindowChars = new WeakMap<TranscriptWindow, { nodes: number; metadata: number }>()
function windowChars(window: TranscriptWindow): { nodes: number; metadata: number } {
  const cached = serializedWindowChars.get(window)
  if (cached !== undefined) return cached
  const { nodes, ...metadata } = window
  const chars = {
    metadata: JSON.stringify({ ...metadata, nodes: [] }).length,
    nodes: nodes.reduce((total, node) => total + nodeChars(node), 0),
  }
  serializedWindowChars.set(window, chars)
  return chars
}

export function parseTranscript(value: unknown): TranscriptWindow {
  return transcriptWindowSchema.parse(value) as TranscriptWindow
}

export function requireCompleteTranscript(window: TranscriptWindow, previous?: TranscriptWindow): void {
  if (
    window.delivery !== 'prepend' &&
    !window.historical &&
    !hasConversationContent(window.nodes) &&
    (window.hasMore || (previous?.sessionId === window.sessionId && hasConversationContent(previous.nodes)))
  )
    throw Object.assign(new Error(translate('app.error.sessionHistoryUnavailable')), { retryable: true })
}

export function transcriptTimeline(window: TranscriptWindow, previous?: TimelineState): TimelineState {
  let changed = 0
  if (previous?.sessionId === window.sessionId)
    while (changed < window.nodes.length && window.nodes[changed] === previous.nodes[changed]) changed++
  return {
    sessionId: window.sessionId,
    nodes: window.nodes,
    lastSequence: window.lastSequence,
    nodeChangeStart: changed,
    ...(previous?.sessionId === window.sessionId ? { nodeChangeBase: previous.nodes } : {}),
    eventCount: window.nodes.filter((node) => node.kind === 'event').length,
    ...(window.tokenUsage === undefined ? {} : { tokenUsage: window.tokenUsage }),
    ...(window.activeTurn === undefined ? {} : { activeTurn: window.activeTurn }),
    ...(window.activeTurnStartedAt === undefined ? {} : { activeTurnStartedAt: window.activeTurnStartedAt }),
    ...(window.turnDurations === undefined ? {} : { turnDurations: window.turnDurations }),
  }
}

function mergeTurnDurations(
  base: TimelineState['turnDurations'],
  update: TimelineState['turnDurations'],
): NonNullable<TimelineState['turnDurations']> | undefined {
  if (base === undefined || update === undefined || base === update) return base ?? update
  return Object.entries(update).some(([turn, duration]) => base[turn] !== duration)
    ? { ...base, ...update }
    : base
}

/** Install ordered, newest-to-oldest history pages in one publication. */
export function installTranscriptPrepends(state: AppState, pages: readonly TranscriptWindow[]): AppState {
  const previous = state.transcript
  const oldest = pages.at(-1)
  if (previous === undefined || oldest === undefined || previous.sessionId !== state.activeSessionId)
    return state
  const existing = new Set(state.timeline.nodes.map((node) => node.id))
  const chunks: TimelineNode[][] = []
  let baseline = previous
  let olderDurations: TimelineState['turnDurations']
  for (const page of pages) {
    if (page.delivery !== 'prepend' || page.sessionId !== previous.sessionId) return state
    const chunk: TimelineNode[] = []
    for (const node of page.nodes) {
      if (existing.has(node.id)) continue
      existing.add(node.id)
      chunk.push(node)
    }
    chunks.push(chunk)
    olderDurations = mergeTurnDurations(page.turnDurations, olderDurations)
    // A live publication can arrive at any point while history is being read.
    if (page.revision > baseline.revision) baseline = { ...page, nodes: previous.nodes }
  }
  const nodes = [...chunks.reverse().flat(), ...state.timeline.nodes]
  const turnDurations = mergeTurnDurations(olderDurations, state.timeline.turnDurations)
  return withCurrentTodos({
    ...state,
    transcript: { ...baseline, delivery: 'live', historical: false },
    timeline: transcriptTimeline({ ...baseline, nodes, turnDurations }, state.timeline),
    historyHasMore: oldest.hasMore,
    historyBeforeSequence: oldest.beforeSequence,
    historyLoading: false,
  })
}

export function installTranscript(state: AppState, window: TranscriptWindow, live = false): AppState {
  const prepend = window.delivery === 'prepend'
  if (
    window.sessionId !== state.activeSessionId ||
    (!prepend && state.transcript !== undefined && window.revision <= state.transcript.revision)
  )
    return state
  if (prepend) return installTranscriptPrepends(state, [window])
  requireCompleteTranscript(window, state.transcript)
  const previous = state.transcript
  const sameSession = previous?.sessionId === window.sessionId
  let nodes = window.nodes
  let turnDurations = window.turnDurations
  if (sameSession && previous.delivery === 'live' && window.delivery === 'live') {
    turnDurations = mergeTurnDurations(state.timeline.turnDurations, turnDurations)
    const nextIds = new Set(window.nodes.map((node) => node.id))
    const oldIds = new Set(previous.nodes.map((node) => node.id))
    const durableStepSequence = (candidate: TimelineNode): readonly [string, number] | undefined =>
      candidate.kind === 'assistant-message' &&
      candidate.liveAttemptId === undefined &&
      !candidate.streaming &&
      candidate.reasoning?.streaming !== true &&
      candidate.turn !== undefined &&
      candidate.step !== undefined &&
      candidate.sequence !== undefined
        ? [`${candidate.turn}:${candidate.step}`, candidate.sequence]
        : undefined
    let durableSteps: Map<string, number> | undefined
    const prefix = state.timeline.nodes.filter((node) => {
      if (node.id.startsWith('optimistic:') || nextIds.has(node.id)) return false
      if (node.kind === 'assistant-message' || node.kind === 'reasoning') {
        // Step end can stop streaming before the durable message replaces the
        // attempt ID. That removed preview is not an evicted history row.
        if (node.liveAttemptId !== undefined) return false
        const step = durableStepSequence(node)
        if (step !== undefined && node.kind === 'assistant-message' && node.markdown.trim() === '') {
          // Older projections can omit the attempt ID. Use the durable step
          // coordinates to recognize a newer replacement for reasoning alone.
          durableSteps ??= new Map(
            window.nodes.flatMap((next) => {
              const entry = durableStepSequence(next)
              return entry === undefined ? [] : [entry]
            }),
          )
          const replacement = durableSteps.get(step[0])
          if (replacement !== undefined && replacement >= step[1]) return false
        }
      }
      return !oldIds.has(node.id) || retainDeliveredNode(node)
    })
    nodes = [...prefix, ...window.nodes]
  }
  const priorNodes = new Map(
    sameSession ? (previous?.nodes ?? []).map((node) => [node.id, node] as const) : [],
  )
  const isLive =
    live && sameSession && previous?.historical !== true && !window.historical && !state.historyLoading
  const arrived = isLive ? window.nodes.filter((node) => !priorNodes.has(node.id)) : []
  const progressed =
    isLive &&
    (arrived.some((node) => node.kind === 'user-message') ||
      window.nodes.some((node) => {
        if (node.kind !== 'assistant-message' || node.streaming || node.markdown.trim() === '') return false
        const before = priorNodes.get(node.id)
        return before?.kind !== 'assistant-message' || before.streaming || before.markdown !== node.markdown
      }))
  const retained = new Set(sameSession && !progressed ? (state.liveNotificationIds ?? []) : [])
  for (const node of arrived) {
    if (isSessionBellNotice(node)) retained.add(node.id)
  }
  const liveNotificationIds = window.nodes
    .filter((node) => {
      if (!retained.has(node.id) || !isSessionBellNotice(node)) return false
      return node.kind === 'notice' || window.activeTurn === undefined || window.activeTurn <= node.turn
    })
    .map((node) => node.id)
    .slice(-100)
  return withCurrentTodos({
    ...state,
    liveNotificationIds,
    transcript: window,
    timeline: transcriptTimeline({ ...window, nodes, turnDurations }, state.timeline),
    historyHasMore: window.delivery === 'live' && sameSession ? state.historyHasMore : window.hasMore,
    historyBeforeSequence:
      window.delivery === 'live' && sameSession ? state.historyBeforeSequence : window.beforeSequence,
    historyLoading: window.delivery === 'live' ? state.historyLoading : false,
  })
}

/** The bell carries live session problems without a dedicated surface. */
export function isSessionBellNotice(
  node: TimelineNode,
): node is Extract<TimelineNode, { readonly kind: 'notice' | 'turn-terminal' }> {
  if (node.kind === 'notice')
    return node.level !== 'info' && node.commandName !== 'compact' && !node.id.startsWith('connection:')
  return (
    node.kind === 'turn-terminal' &&
    (node.reason === 'blocked' || node.reason === 'interrupted' || node.reason === 'unknown')
  )
}

function retainDeliveredNode(node: TimelineNode): boolean {
  if (node.kind === 'notice') return node.commandName === 'compact'
  if (node.kind === 'turn-terminal' || node.kind === 'event') return false
  if (node.kind === 'tool') return node.tool.preparation === undefined
  if (node.kind === 'assistant-message') return !node.streaming && node.reasoning?.streaming !== true
  if (node.kind === 'reasoning') return !node.streaming
  return true
}

/**
 * Install a Host-authored view patch, without replaying or interpreting
 * upstream events. The Host owns node order and complete metadata replacements;
 * unchanged rows retain identity and public text suffixes require an exact base.
 */
export function installTranscriptPatch(state: AppState, patch: TranscriptPatch): AppState {
  const previous = state.transcript
  if (
    patch.sessionId !== state.activeSessionId ||
    (previous !== undefined && patch.revision <= previous.revision)
  )
    return state
  if (previous === undefined || previous.revision !== patch.baseRevision)
    throw new Error('Transcript patch has no matching window.')
  const positions = new Map(previous.nodes.map((node, position) => [node.id, position]))
  const nodes = previous.nodes.slice()
  const previousSize = windowChars(previous)
  let chars = previousSize.nodes
  for (const node of patch.changedNodes) {
    const position = positions.get(node.id)
    if (position === undefined) {
      positions.set(node.id, nodes.length)
      nodes.push(node)
      chars += nodeChars(node)
      continue
    }
    const replaced = nodes[position]
    if (replaced !== undefined) chars -= nodeChars(replaced)
    nodes[position] = node
    chars += nodeChars(node)
  }
  for (const update of patch.textUpdates ?? []) {
    const position = positions.get(update.node.id)
    const old = position === undefined ? undefined : nodes[position]
    if (
      position === undefined ||
      old?.kind !== update.node.kind ||
      !('markdown' in old) ||
      old.markdown.length !== update.markdownLength
    )
      throw new Error('Transcript text update has no matching node.')
    const node = update.node
    let next: TimelineNode = { ...node, markdown: old.markdown + node.markdown }
    if (node.kind === 'assistant-message' && node.reasoning !== undefined) {
      const reasoning = old.kind === 'assistant-message' ? (old.reasoning?.markdown ?? '') : ''
      if (reasoning.length !== update.reasoningLength)
        throw new Error('Transcript reasoning update has no matching node.')
      next = {
        ...node,
        markdown: old.markdown + node.markdown,
        reasoning: { ...node.reasoning, markdown: reasoning + node.reasoning.markdown },
      }
    } else if (update.reasoningLength !== undefined) throw new Error('Invalid transcript reasoning update.')
    chars += nodeChars(next) - nodeChars(old)
    nodes[position] = next
  }
  const delivery = patch.metadata?.delivery ?? previous.delivery
  const window: TranscriptWindow = {
    ...(patch.metadata === undefined
      ? previous
      : { sessionId: previous.sessionId, revision: patch.revision, ...patch.metadata }),
    sessionId: patch.sessionId,
    revision: patch.revision,
    ...(delivery === undefined ? {} : { delivery }),
    ...(patch.lastSequence === undefined ? {} : { lastSequence: patch.lastSequence }),
    ...(patch.hasMore === undefined ? {} : { hasMore: patch.hasMore }),
    ...(patch.activeTurn === undefined ? {} : { activeTurn: patch.activeTurn }),
    ...(patch.tokenUsage === undefined ? {} : { tokenUsage: patch.tokenUsage }),
    nodes,
  }
  const { nodes: _nodes, ...metadata } = window
  void _nodes
  const metadataChars =
    patch.metadata === undefined &&
    patch.lastSequence === undefined &&
    patch.hasMore === undefined &&
    patch.activeTurn === undefined &&
    patch.tokenUsage === undefined
      ? previousSize.metadata + String(patch.revision).length - String(previous.revision).length
      : JSON.stringify({ ...metadata, nodes: [] }).length
  if (
    nodes.length > TRANSCRIPT_MAX_NODES ||
    chars + metadataChars + Math.max(0, nodes.length - 1) > TRANSCRIPT_MAX_CHARS
  )
    throw new Error('Transcript patch exceeds the window budget.')
  serializedWindowChars.set(window, { nodes: chars, metadata: metadataChars })
  return installTranscript(state, window, true)
}
