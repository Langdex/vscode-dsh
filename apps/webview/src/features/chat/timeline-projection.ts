import type { TimelineNode } from '@dsh-vscode/timeline'
import {
  DEFAULT_VIRTUALIZATION_PAYLOAD_THRESHOLD,
  DEFAULT_VIRTUALIZATION_THRESHOLD,
} from '../../components/common/index.js'
import type { ToolTimelineNode } from './ToolCallCollection.js'
import type { Translate } from '../../i18n.js'
import {
  type AssistantContentBlock,
  type DisplayTimelineNode,
  type ContextInjectionGroupNode,
  type DshEventGroupNode,
  type DshEventNode,
} from './timeline-shared.js'
import {
  isAutomationTriggerNode,
  isInjectedUserTimelineNode,
  isTaskNotice,
} from './timeline-user-text-facts.js'
export { createUserTextFactsProjector } from './timeline-user-text-facts.js'

interface VirtualizationCache {
  readonly sourceNodes: readonly DisplayTimelineNode[]
  readonly prefixSizes: readonly number[]
  readonly totalSize: number
}

function shouldVirtualizeTimeline(rowCount: number, totalSize: number): boolean {
  // Rich Markdown can produce thousands of elements well before the generic
  // payload limit. Keep short threads and compact messages in normal flow.
  return (
    rowCount >= DEFAULT_VIRTUALIZATION_THRESHOLD ||
    totalSize >= DEFAULT_VIRTUALIZATION_PAYLOAD_THRESHOLD ||
    (rowCount >= 16 && totalSize >= 16_000)
  )
}

export function createVirtualizationProjector(): (
  nodes: readonly DisplayTimelineNode[],
  textSize?: (node: DisplayTimelineNode) => number,
  rowCount?: number,
) => boolean {
  let previous: VirtualizationCache | undefined
  return (nodes, textSize = displayNodeTextSize, rowCount = nodes.length) => {
    const previousCache = previous
    if (previousCache?.sourceNodes === nodes) {
      return shouldVirtualizeTimeline(rowCount, previousCache.totalSize)
    }

    const commonPrefix =
      previousCache === undefined ? 0 : commonDisplayNodePrefixLength(previousCache.sourceNodes, nodes)
    const prefixSizes =
      previousCache !== undefined && commonPrefix > 0 ? previousCache.prefixSizes.slice(0, commonPrefix) : []
    let totalSize = commonPrefix > 0 ? (prefixSizes[commonPrefix - 1] ?? 0) : 0

    for (let index = commonPrefix; index < nodes.length; index += 1) {
      const node = nodes[index]
      if (node !== undefined) totalSize += textSize(node)
      prefixSizes.push(totalSize)
    }

    previous = { sourceNodes: nodes, prefixSizes, totalSize }
    return shouldVirtualizeTimeline(rowCount, totalSize)
  }
}

function commonDisplayNodePrefixLength(
  previous: readonly DisplayTimelineNode[],
  next: readonly DisplayTimelineNode[],
): number {
  const length = Math.min(previous.length, next.length)
  let index = 0
  while (index < length && previous[index] === next[index]) index += 1
  return index
}

interface TimelineFacts {
  readonly hasActiveTool: boolean
}

interface TimelineFactsCache extends TimelineFacts {
  readonly sourceNodes: readonly TimelineNode[]
  readonly firstActiveToolIndex: number
}

export function createTimelineFactsProjector(): (
  nodes: readonly TimelineNode[],
  nodeChangeStart?: number,
  nodeChangeBase?: readonly TimelineNode[],
) => TimelineFacts {
  let previous: TimelineFactsCache | undefined
  return (nodes, nodeChangeStart, nodeChangeBase) => {
    const previousCache = previous
    if (previousCache?.sourceNodes === nodes) return previousCache

    const commonPrefix =
      previousCache === undefined
        ? 0
        : nodeChangeStart === undefined || nodeChangeBase !== previousCache.sourceNodes
          ? commonNodePrefixLength(previousCache.sourceNodes, nodes)
          : Math.max(0, Math.min(nodeChangeStart, previousCache.sourceNodes.length, nodes.length))
    const stableActiveTool =
      previousCache !== undefined &&
      previousCache.firstActiveToolIndex >= 0 &&
      previousCache.firstActiveToolIndex < commonPrefix
    let firstActiveToolIndex = stableActiveTool ? (previousCache?.firstActiveToolIndex ?? -1) : -1

    for (let index = commonPrefix; index < nodes.length; index += 1) {
      const node = nodes[index]
      if (
        firstActiveToolIndex < 0 &&
        node?.kind === 'tool' &&
        node.tool.preparation === undefined &&
        (node.tool.status === 'queued' || node.tool.status === 'running')
      )
        firstActiveToolIndex = index
      if (firstActiveToolIndex >= 0) break
    }

    previous = {
      sourceNodes: nodes,
      firstActiveToolIndex,
      hasActiveTool: firstActiveToolIndex >= 0,
    }
    return previous
  }
}

export function isStoppedTurnTerminal(
  node: DisplayTimelineNode | { readonly kind: 'focused-turn' },
): node is Extract<DisplayTimelineNode, { readonly kind: 'turn-terminal' }> & {
  readonly reason: 'aborted' | 'interrupted'
} {
  return node.kind === 'turn-terminal' && (node.reason === 'aborted' || node.reason === 'interrupted')
}

/**
 * Keep retries, compaction results and stopped or failed turns in the transcript.
 * Other session notices reach the reader through the toolbar.
 */
export function isHiddenTranscriptNode(
  node: DisplayTimelineNode | { readonly kind: 'focused-turn' },
): boolean {
  switch (node.kind) {
    case 'notice':
      return !node.inheritedBoundary && node.commandName !== 'compact'
    case 'compaction':
      return (
        node.compaction.phase === 'end' &&
        !node.compaction.summary &&
        node.compaction.replacedCount === undefined &&
        node.compaction.estimatedTokens === undefined
      )
    case 'turn-terminal':
      return node.reason !== 'error' && node.reason !== 'max-tokens' && !isStoppedTurnTerminal(node)
    default:
      return false
  }
}

function displayNodeTextSize(node: DisplayTimelineNode): number {
  switch (node.kind) {
    case 'assistant-turn':
      return (
        node.markdown.length +
        (node.reasoning?.markdown.length ?? 0) +
        node.blocks.reduce((total, block) => total + (block.kind === 'tool' ? 0 : block.markdown.length), 0)
      )
    case 'assistant-message':
    case 'reasoning':
      return node.markdown.length
    case 'user-message':
      return (
        node.markdown.length +
        (node.questionReply?.questions.reduce(
          (total, question) => total + question.prompt.length + (question.header?.length ?? 0),
          0,
        ) ?? 0)
      )
    case 'compaction':
      return node.compaction.summary?.length ?? 0
    case 'turn-terminal':
      return node.reason === 'error' ? (node.failure?.message.length ?? 0) : 0
    case 'event-group':
      return node.textSize
    case 'context-injection-group':
      return node.entries.reduce((total, entry) => total + entry.preview.length, 0)
    default:
      return 0
  }
}

export function createDisplayNodeTextSizeProjector(): (node: DisplayTimelineNode) => number {
  const cache = new WeakMap<object, number>()
  return (node) => {
    const cached = cache.get(node)
    if (cached !== undefined) return cached
    const size = displayNodeTextSize(node)
    cache.set(node, size)
    return size
  }
}

export function createNodeSignatureProjector(): (node: DisplayTimelineNode | undefined) => string {
  const cache = new WeakMap<object, string>()
  return (node) => {
    if (node === undefined) return ''
    const cached = cache.get(node)
    if (cached !== undefined) return cached
    const signature = nodeSignature(node)
    cache.set(node, signature)
    return signature
  }
}

function nodeSignature(node: DisplayTimelineNode): string {
  if (node === undefined) return ''
  if (node.kind === 'assistant-turn') {
    const latest = node.tools[node.tools.length - 1]
    return `${node.id}:${node.markdown.length}:${node.streaming}:${node.interrupted === true}:${node.reasoning?.markdown.length ?? 0}:${node.reasoning?.streaming ?? false}:${node.images?.map((image) => image.attachmentId).join('|') ?? ''}:${node.tools.length}:${latest === undefined ? '' : toolNodeSignature(latest)}:${assistantBlockSignature(node.blocks)}`
  }
  if (node.kind === 'assistant-message')
    return `${node.id}:${node.markdown.length}:${node.streaming}:${node.interrupted === true}:${node.reasoning?.markdown.length ?? 0}:${node.reasoning?.streaming ?? false}:${node.images?.map((image) => image.attachmentId).join('|') ?? ''}`
  if (node.kind === 'reasoning') return `${node.id}:${node.markdown.length}:${node.streaming}`
  if (node.kind === 'tool') return toolNodeSignature(node)
  if (node.kind === 'event-group') return `${node.id}:${node.events.length}`
  if (node.kind === 'context-injection-group') return node.id + ':' + node.entries.length
  if (node.kind === 'retry') return `${node.id}:${node.state}:${node.attempt}`
  if (node.kind === 'user-message')
    return `${node.id}:${node.questionReply?.callId ?? ''}:${node.questionReply?.questions.length ?? 0}:${node.markdown.length}`
  return node.id
}

function assistantBlockSignature(blocks: readonly AssistantContentBlock[]): string {
  return blocks
    .map((block) =>
      block.kind === 'tool'
        ? `tool:${toolNodeSignature(block.node)}`
        : `${block.kind}:${block.id}:${block.markdown.length}:${block.streaming}`,
    )
    .join('|')
}

function toolNodeSignature(node: ToolTimelineNode): string {
  const tool = node.tool
  const presentation = tool.presentation
  return `${node.id}:${tool.preparation?.attemptId ?? ''}:${tool.preparation?.updateIndex ?? ''}:${tool.images?.map((image) => image.attachmentId).join('|') ?? ''}:${tool.status}:${tool.inputSummary?.length ?? 0}:${tool.outputSummary?.length ?? 0}:${tool.error?.length ?? 0}:${tool.failureKind ?? ''}:${tool.locations?.map((location) => `${location.path}:${location.line ?? ''}`).join('|') ?? ''}:${presentation?.phase ?? ''}:${presentation?.card ?? ''}`
}

const formattedEventPayloadCache = new WeakMap<object, string>()

export function formatEventPayload(value: unknown, t: Translate = (key) => key): string {
  if (typeof value === 'object' && value !== null) {
    const cached = formattedEventPayloadCache.get(value)
    if (cached !== undefined) return cached
    try {
      const json = JSON.stringify(value, null, 2)
      const formatted = (json ?? '').slice(0, 8_192)
      formattedEventPayloadCache.set(value, formatted)
      return formatted
    } catch {
      return t('timeline.payloadUnavailable')
    }
  }
  try {
    const json = JSON.stringify(value, null, 2)
    return (json ?? '').slice(0, 8_192)
  } catch {
    return t('timeline.payloadUnavailable')
  }
}

interface DisplayNodeProjectionCache {
  readonly sourceNodes: readonly TimelineNode[]
  readonly showDshEvents: boolean
  /** Raw-node prefix that ends at a collapse/event boundary. */
  readonly stableRawLength: number
  /** Display nodes corresponding to the stable raw prefix. */
  readonly stableDisplayNodes: readonly DisplayTimelineNode[]
}

interface DisplayNodeProjection {
  readonly nodes: readonly DisplayTimelineNode[]
  /** A shared array proves those exact display nodes were reused at the start. */
  readonly reusedPrefix: readonly DisplayTimelineNode[]
  readonly cache: DisplayNodeProjectionCache
}

// Keep the raw event order intact. Only move delivery rows in the conversation,
// before grouping tools, so a presentation cannot split a turn or enter its fold.
function afterReplies(nodes: readonly TimelineNode[]): readonly TimelineNode[] {
  if (!nodes.some((node) => node.kind === 'deliverables')) return nodes
  const replies = new Map<number, number>()
  nodes.forEach((node, index) => {
    if (node.kind === 'assistant-message' && node.turn !== undefined && node.markdown.trim() !== '')
      replies.set(node.turn, index)
  })
  const pending = new Map<number, TimelineNode[]>()
  const result: TimelineNode[] = []
  nodes.forEach((node, index) => {
    if (node.kind === 'deliverables') {
      const target = replies.get(node.turn)
      if (target !== undefined && target > index) {
        const group = pending.get(target) ?? []
        group.push(node)
        pending.set(target, group)
        return
      }
    }
    result.push(node)
    const group = pending.get(index)
    if (group !== undefined) result.push(...group)
  })
  return result
}

export function createDisplayNodeProjector(): (
  nodes: readonly TimelineNode[],
  showDshEvents: boolean,
  nodeChangeStart?: number,
  nodeChangeBase?: readonly TimelineNode[],
) => DisplayNodeProjection {
  let previous: DisplayNodeProjectionCache | undefined
  return (nodes, showDshEvents, nodeChangeStart, nodeChangeBase) => {
    const projection = projectDisplayNodes(
      afterReplies(nodes),
      showDshEvents,
      previous,
      nodeChangeStart,
      nodeChangeBase,
    )
    previous = projection.cache
    return projection
  }
}

function projectDisplayNodes(
  nodes: readonly TimelineNode[],
  showDshEvents: boolean,
  previous: DisplayNodeProjectionCache | undefined,
  nodeChangeStart?: number,
  nodeChangeBase?: readonly TimelineNode[],
): DisplayNodeProjection {
  let start = 0
  let prefix: readonly DisplayTimelineNode[] = []
  if (previous?.showDshEvents === showDshEvents) {
    const commonPrefix =
      nodeChangeStart === undefined || nodeChangeBase !== previous.sourceNodes
        ? commonNodePrefixLength(previous.sourceNodes, nodes)
        : Math.max(0, Math.min(nodeChangeStart, previous.sourceNodes.length, nodes.length))
    if (commonPrefix >= previous.stableRawLength && nodes.length >= previous.stableRawLength) {
      start = previous.stableRawLength
      prefix = previous.stableDisplayNodes
    }
  }

  const suffix = nodes.slice(start)
  const display = prepareVisibleNodes(suffix, showDshEvents)
  const project = (
    visible: readonly DisplayTimelineNode[],
    stable: readonly DisplayTimelineNode[],
  ): readonly DisplayTimelineNode[] => [...stable, ...visible]
  const projected = project(display, prefix)
  const stableRawLength = latestDisplayBoundary(nodes, start)
  let stableDisplayNodes = prefix
  if (stableRawLength === nodes.length) stableDisplayNodes = projected
  else if (stableRawLength > start) {
    stableDisplayNodes = project(
      prepareVisibleNodes(nodes.slice(start, stableRawLength), showDshEvents),
      prefix,
    )
  }

  return {
    nodes: projected,
    reusedPrefix: prefix,
    cache: {
      sourceNodes: nodes,
      showDshEvents,
      stableRawLength,
      stableDisplayNodes,
    },
  }
}

function commonNodePrefixLength(previous: readonly TimelineNode[], next: readonly TimelineNode[]): number {
  const length = Math.min(previous.length, next.length)
  let index = 0
  while (index < length && previous[index] === next[index]) index += 1
  return index
}

function latestDisplayBoundary(nodes: readonly TimelineNode[], start: number): number {
  let assistantWorkAfterBoundary = false
  for (let index = nodes.length; index > start; index -= 1) {
    const node = nodes[index - 1]
    if (node === undefined) continue
    if (node.kind === 'event') {
      // An event run immediately before assistant work cannot be changed by
      // a later streaming update. Keep it in the stable display prefix so
      // event grouping does not rebuild the whole run on every delta.
      if (assistantWorkAfterBoundary) return index
      continue
    }
    if (isAssistantWorkNode(node)) {
      assistantWorkAfterBoundary = true
      continue
    }
    if (isDisplayBoundary(node)) return index
  }
  return start
}

function isDisplayBoundary(node: TimelineNode): boolean {
  if (node.kind === 'event' || isAssistantWorkNode(node)) return false
  if (node.kind !== 'user-message') return true
  return (
    node.contextInjection === undefined &&
    (isAutomationTriggerNode(node) || isTaskNotice(node.source) || !isInjectedUserTimelineNode(node))
  )
}

function prepareVisibleNodes(
  nodes: readonly TimelineNode[],
  showDshEvents: boolean,
): readonly DisplayTimelineNode[] {
  const display: DisplayTimelineNode[] = []
  let activeEventGroup: (DshEventGroupNode & { events: DshEventNode[]; textSize: number }) | undefined

  let activeContextGroup:
    (ContextInjectionGroupNode & { entries: ContextInjectionGroupNode['entries'][number][] }) | undefined
  for (const node of nodes) {
    if (node.kind === 'user-message') {
      const context = node.contextInjection
      if (context !== undefined) {
        activeEventGroup = undefined
        if (activeContextGroup === undefined || activeContextGroup.turn !== context.turn) {
          activeContextGroup = {
            kind: 'context-injection-group',
            id: 'context-injection-group:' + node.id,
            ...(context.turn === undefined ? {} : { turn: context.turn }),
            entries: [],
          }
          display.push(activeContextGroup)
        }
        activeContextGroup.entries.push({ id: node.id, labels: context.labels, preview: node.markdown })
        continue
      }
      if (!isDisplayBoundary(node)) continue
    }
    activeContextGroup = undefined
    if (node.kind !== 'event') {
      activeEventGroup = undefined
      display.push(node)
      continue
    }
    if (!showDshEvents) {
      activeEventGroup = undefined
      continue
    }
    const eventTextSize = formatEventPayload(node.payload).length
    if (activeEventGroup !== undefined) {
      activeEventGroup.events.push(node)
      activeEventGroup.textSize += eventTextSize
      continue
    }
    activeEventGroup = {
      kind: 'event-group',
      id: `event-group:${node.id}`,
      events: [node],
      textSize: eventTextSize,
    }
    display.push(activeEventGroup)
  }

  return display
}

function isAssistantWorkNode(node: DisplayTimelineNode): node is AssistantWorkNode {
  return (
    node.kind === 'assistant-message' ||
    node.kind === 'assistant-turn' ||
    node.kind === 'reasoning' ||
    node.kind === 'tool'
  )
}

type AssistantWorkNode =
  | Extract<DisplayTimelineNode, { readonly kind: 'assistant-message' }>
  | Extract<DisplayTimelineNode, { readonly kind: 'assistant-turn' }>
  | Extract<DisplayTimelineNode, { readonly kind: 'reasoning' }>
  | ToolTimelineNode
