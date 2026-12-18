import type { TimelineNode } from '@dsh-vscode/timeline'
import { isInjectedUserTimelineNode } from '../chat/timeline-user-text-facts.js'

/** Structured relative weights derived from visible timeline nodes after the latest compaction. */
export interface MessageCategoryWeights {
  readonly user: number
  readonly injected: number
  readonly assistant: number
  readonly reasoning: number
  readonly toolResults: number
}

/**
 * Estimate relative token weight per structured timeline category using the same
 * heuristic spirit as dsh-token-meter (ASCII ~4 chars/tok, non-ASCII ~1.5 chars/tok).
 * Values are used only to split DSH's authoritative `messageTokens` proportionally.
 */
export function computeMessageCategoryWeights(
  nodes: readonly TimelineNode[],
): MessageCategoryWeights | undefined {
  let startIndex = 0
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    if (nodes[index]?.kind === 'compaction') {
      startIndex = index
      break
    }
  }

  let user = 0
  let injected = 0
  let assistant = 0
  let reasoning = 0
  let toolResults = 0

  for (let index = startIndex; index < nodes.length; index += 1) {
    const node = nodes[index]
    if (node === undefined) continue
    switch (node.kind) {
      case 'user-message': {
        const weight = estimateTextWeight(node.markdown)
        const extra =
          (node.attachments?.length ?? 0) * 24 +
          (node.images?.length ?? 0) * 160 +
          (node.contextInjection === undefined ? 0 : 16)
        if (node.contextInjection !== undefined || isInjectedUserTimelineNode(node)) {
          injected += weight + extra
        } else {
          user += weight + extra
        }
        break
      }
      case 'assistant-message': {
        assistant += estimateTextWeight(node.markdown) + (node.images?.length ?? 0) * 160
        if (node.reasoning !== undefined) {
          reasoning += estimateTextWeight(node.reasoning.markdown)
        }
        break
      }
      case 'reasoning': {
        reasoning += estimateTextWeight(node.markdown)
        break
      }
      case 'tool': {
        const { tool } = node
        toolResults +=
          estimateTextWeight(tool.title) +
          estimateTextWeight(tool.inputSummary) +
          estimateTextWeight(tool.outputSummary) +
          estimateTextWeight(tool.error) +
          estimateTextWeight(tool.submittedPlan?.markdown) +
          (tool.images?.length ?? 0) * 160 +
          (tool.preparation?.contentCharacters !== undefined
            ? Math.ceil(tool.preparation.contentCharacters / 3.5)
            : 0)
        break
      }
      case 'compaction': {
        injected += estimateTextWeight(node.compaction.summary)
        break
      }
      default:
        break
    }
  }

  if (user + injected + assistant + reasoning + toolResults <= 0) return undefined
  return { user, injected, assistant, reasoning, toolResults }
}

function estimateTextWeight(text: string | undefined): number {
  if (text === undefined || text.length === 0) return 0
  let ascii = 0
  let nonAscii = 0
  for (let index = 0; index < text.length; index += 1) {
    if (text.charCodeAt(index) <= 0x7f) ascii += 1
    else nonAscii += 1
  }
  return Math.max(1, Math.round(ascii / 4 + nonAscii / 1.5))
}
