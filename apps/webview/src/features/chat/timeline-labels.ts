import type { AssistantTiming, TimelineNode } from '@dsh-vscode/timeline'
import type { TokenUsage } from '@dsh-vscode/domain'

import type { Translate } from '../../i18n.js'
import {
  type AssistantTurnNode,
  type DisplayTimelineNode,
  type ExpandedDetailsSetter,
} from './timeline-shared.js'

export function formatExactTokens(value: number): string {
  return value.toLocaleString()
}
export function assistantNodeInProgress(
  node:
    | Pick<AssistantTurnNode, 'streaming' | 'reasoning' | 'tools' | 'turn'>
    | Extract<DisplayTimelineNode, { readonly kind: 'assistant-message' }>,
): boolean {
  return (
    node.streaming ||
    node.reasoning?.streaming === true ||
    ('tools' in node &&
      node.tools.some((tool) => tool.tool.status === 'queued' || tool.tool.status === 'running'))
  )
}

const reasoningExpandedChangeCache = new WeakMap<
  ExpandedDetailsSetter,
  Map<string, (expanded: boolean) => void>
>()

export function reasoningExpandedChange(
  setExpanded: ExpandedDetailsSetter,
  id: string,
): (expanded: boolean) => void {
  let callbacks = reasoningExpandedChangeCache.get(setExpanded)
  if (callbacks === undefined) {
    callbacks = new Map()
    reasoningExpandedChangeCache.set(setExpanded, callbacks)
  }
  const cached = callbacks.get(id)
  if (cached !== undefined) return cached
  const callback = (nextExpanded: boolean): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (id.startsWith('reasoning:')) {
        if (nextExpanded) next.delete('closed:' + id)
        else next.add('closed:' + id)
      }
      if (nextExpanded) next.add(id)
      else next.delete(id)
      return next
    })
  }
  callbacks.set(id, callback)
  return callback
}

export function compactionMeta(
  compaction: Extract<TimelineNode, { readonly kind: 'compaction' }>['compaction'],
  t: Translate = (key) => key,
): string {
  const parts: string[] = []
  if (compaction.replacedCount !== undefined)
    parts.push(t('timeline.compactionEntries', { count: compaction.replacedCount }))
  if (compaction.estimatedTokens !== undefined)
    parts.push(t('timeline.compactionTokens', { count: formatTokenCount(compaction.estimatedTokens) }))
  return parts.join(' · ')
}

export function turnTerminalLabel(
  reason: Extract<TimelineNode, { readonly kind: 'turn-terminal' }>['reason'],
  t: Translate,
  failureLabel?: string,
): string {
  switch (reason) {
    case 'max-tokens':
      return t('timeline.turnMaxTokens')
    case 'error':
      return failureLabel === undefined
        ? t('timeline.turnError')
        : t('timeline.turnErrorWithReason', { reason: failureLabel })
    case 'blocked':
      return t('timeline.turnBlocked')
    case 'aborted':
    case 'interrupted':
      return t('timeline.interrupted')
    default:
      return t('timeline.turnEndedUnexpectedly')
  }
}

export function turnFailureLabel(code: string | undefined, t: Translate): string | undefined {
  if (code === undefined || !/^[A-Z0-9_]+$/u.test(code)) return undefined
  const key = `timeline.turnFailure.${code}`
  const label = t(key)
  if (label !== key) return label
  const status = /^HTTP_([1-5]\d{2})$/u.exec(code)?.[1]
  return status === undefined ? undefined : t('timeline.turnFailureHttp', { status })
}

export function formatTokenCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return `${value}`
}

/**
 * Per-message hover telemetry. Every value is derived only from DSH durable
 * timing/usage fields; the Webview never starts its own stopwatch for a
 * completed message.
 */
export function assistantMetricsLabel(
  timing: AssistantTiming | undefined,
  usage: TokenUsage | undefined,
  t: Translate = (key) => key,
): string | undefined {
  if (timing === undefined) return undefined
  const parts: string[] = []
  if (timing.stepStartTime !== null && timing.firstTokenTime !== null) {
    parts.push(
      t('timeline.metrics.ttft', {
        duration: formatMetricDuration(Math.max(0, timing.firstTokenTime - timing.stepStartTime)),
      }),
    )
  }
  if (usage !== undefined && timing.firstTokenTime !== null && timing.completedTime !== null) {
    const seconds = Math.max(0, timing.completedTime - timing.firstTokenTime) / 1_000
    if (seconds > 0 && usage.outputTokens > 0)
      parts.push(
        t('timeline.metrics.rate', {
          rate: formatMetricRate(usage.outputTokens / seconds),
        }),
      )
  }
  return parts.length === 0 ? undefined : parts.join(' · ')
}

export function formatElapsedDuration(milliseconds: number, t: Translate): string {
  const seconds = Math.floor(Math.max(0, milliseconds) / 1_000)
  if (seconds >= 3_600)
    return t('duration.hoursMinutes', {
      hours: Math.floor(seconds / 3_600),
      minutes: Math.floor(seconds / 60) % 60,
    })
  if (seconds >= 60)
    return t('duration.minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
  return t('duration.seconds', { seconds })
}

export function turnDurationLabel(milliseconds: number, t: Translate): string {
  return t('timeline.turnDuration', { duration: formatElapsedDuration(milliseconds, t) })
}

/**
 * The clock on an automation trigger follows the desktop transcript:
 * time today, calendar date earlier this year, and the full date in previous years.
 */
export function formatTriggerClock(
  time: number | undefined,
  t: Translate,
  nowMs: number = Date.now(),
): string | undefined {
  if (time === undefined || !Number.isFinite(time)) return undefined
  const date = new Date(time)
  if (Number.isNaN(date.getTime())) return undefined
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  const current = new Date(nowMs)
  if (Number.isNaN(current.getTime())) return clock
  const month = date.getMonth() + 1
  const day = date.getDate()
  if (date.getFullYear() !== current.getFullYear()) {
    return `${t('timeline.triggerClockYmd', { year: date.getFullYear(), month, day })} ${clock}`
  }
  if (date.getMonth() !== current.getMonth() || date.getDate() !== current.getDate()) {
    return `${t('timeline.triggerClockMd', { month, day })} ${clock}`
  }
  return clock
}

export function formatMetricDuration(milliseconds: number): string {
  if (milliseconds < 1_000) return `${Math.round(milliseconds)}ms`
  return `${Math.round((milliseconds / 1_000) * 10) / 10}s`
}

export function formatMetricRate(value: number): string {
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K tok/s`
  return `${Math.round(value * 10) / 10} tok/s`
}

export function branchUnavailableForNode(node: DisplayTimelineNode, branching: boolean): boolean {
  if (node.kind !== 'assistant-message' && node.kind !== 'assistant-turn') return true
  return (
    branching ||
    assistantNodeInProgress(node) ||
    (node.turn !== undefined && node.turnCompleted !== true) ||
    (node.turnEndSequence ?? node.sequence) === undefined
  )
}
