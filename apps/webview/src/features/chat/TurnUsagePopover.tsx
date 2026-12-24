import { useState, type ReactElement } from 'react'
import type { TurnTokenUsage } from '@dsh-vscode/timeline'
import { billedInputTokens } from '@dsh-vscode/timeline'
import type { Translate } from '../../i18n.js'
import { StatsPopover } from './StatsPopover.js'
import type { StatisticsRow } from './StatsDetails.js'
import { formatExactTokens } from './timeline-labels.js'
import './stats-details.css'

/** Compact token reading matching DSH's footer pills (517 / 12.2K / 517K / 1.2M). */
export function formatCompactTokens(value: number): string {
  const scaled = (candidate: number): string =>
    String(candidate >= 100 ? Math.round(candidate) : Math.round(candidate * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

/**
 * Format a turn's cache hit as a percentage with at most one decimal place.
 * Uses integer tenths so halfway values round consistently; a zero tenth is omitted.
 */
export function formatUsageCacheHitPercent(usage: TurnTokenUsage): string | null {
  const cacheRead = usage.cacheReadTokens
  if (cacheRead === undefined) return null
  const denominator = billedInputTokens(usage)
  if (denominator === 0) return null
  const divisor = BigInt(denominator)
  const tenths = (BigInt(cacheRead) * 2000n + divisor) / (divisor * 2n)
  const whole = tenths / 10n
  const fraction = tenths % 10n
  return fraction === 0n ? whole.toString() : `${whole}.${fraction}`
}

/** A turn's settled token spend, with exact and attributed details behind one quiet pill. */
export function TurnUsagePopover(props: {
  readonly usage: TurnTokenUsage
  readonly translate: Translate
}): ReactElement {
  const [open, setOpen] = useState(false)
  const { usage, translate } = props
  const route = usage.routes?.map((item) => `${item.provider}/${item.model}`).join(', ')
  const hit = formatUsageCacheHitPercent(usage)
  const reasoning =
    usage.reasoningTokens === undefined
      ? ''
      : ` (${translate('timeline.turnUsage.reasoning')} ${formatExactTokens(usage.reasoningTokens)})`
  const rows: StatisticsRow[] = [
    ...(route === undefined || route === ''
      ? []
      : [{ label: translate('timeline.turnUsage.model'), value: route }]),
    ...(hit === null ? [] : [{ label: translate('timeline.turnUsage.cacheHit'), value: `${hit}%` }]),
    { label: translate('timeline.turnUsage.input'), value: `${formatExactTokens(usage.inputTokens)} tok` },
    ...(usage.cacheReadTokens === undefined
      ? []
      : [
          {
            label: translate('timeline.turnUsage.cacheRead'),
            value: `${formatExactTokens(usage.cacheReadTokens)} tok`,
          },
        ]),
    ...(usage.cacheWriteTokens === undefined
      ? []
      : [
          {
            label: translate('timeline.turnUsage.cacheWrite'),
            value: formatExactTokens(usage.cacheWriteTokens),
          },
        ]),
    {
      label: translate('timeline.turnUsage.output'),
      value: `${formatExactTokens(usage.outputTokens)} tok${reasoning}`,
    },
  ]
  return (
    <span className="dsh-timeline__turn-usage">
      <StatsPopover
        label={translate('timeline.turnUsage.consumed', { total: formatCompactTokens(usage.totalTokens) })}
        title={translate('timeline.turnUsage.title')}
        summary={`${formatExactTokens(usage.totalTokens)} tok`}
        icon="box"
        rows={rows}
        open={open}
        onOpenChange={setOpen}
      />
    </span>
  )
}
