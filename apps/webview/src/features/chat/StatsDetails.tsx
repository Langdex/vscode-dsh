import type { ReactElement } from 'react'
import type { SessionStatsProjection, TokenUsage } from '@dsh-vscode/domain'
import { useI18n } from '../../i18n.js'
import './stats-details.css'

export interface StatisticsRow {
  readonly label: string
  readonly value: string
}

export function StatsDetails(props: {
  readonly stats: SessionStatsProjection
  readonly usage: TokenUsage | undefined
}): ReactElement | null {
  const { t, locale } = useI18n()
  const rows = statisticsRows(props.stats, props.usage, t, locale)
  if (rows.length === 0) return null
  return (
    <details className="dsh-stats-details dsh-native-disclosure">
      <summary>{t('stats.details')}</summary>
      <dl>
        {rows.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

export function statisticsRows(
  stats: SessionStatsProjection,
  usage: TokenUsage | undefined,
  t: ReturnType<typeof useI18n>['t'],
  locale: string,
  category: 'all' | 'time' | 'tokens' = 'all',
): readonly StatisticsRow[] {
  const numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 })
  const exact = (value: number): string => numberFormat.format(value)
  const secondsFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const duration = (milliseconds: number): string => {
    if (category !== 'time' || milliseconds < 1000) return `${exact(milliseconds)} ms`
    const seconds = Math.round(milliseconds / 1000)
    if (seconds >= 60) {
      return t('duration.minutesSeconds', { minutes: Math.floor(seconds / 60), seconds: seconds % 60 })
    }
    return t('duration.seconds', { seconds: secondsFormat.format(milliseconds / 1000) })
  }
  const rows: StatisticsRow[] = []
  if (category !== 'tokens' && stats.llmMs > 0)
    rows.push({ label: t('stats.llmTime'), value: duration(stats.llmMs) })
  if (category !== 'tokens' && stats.toolMs > 0)
    rows.push({ label: t('stats.toolTime'), value: duration(stats.toolMs) })
  if (category !== 'tokens' && stats.ttftSteps > 0)
    rows.push({
      label: category === 'time' ? t('stats.firstTokenTime') : 'TTFT',
      value: duration(stats.ttftMs / stats.ttftSteps),
    })
  if (category !== 'tokens' && stats.decodeMs > 0 && stats.decodeTokens > 0)
    rows.push({
      label: category === 'time' ? t('stats.decodeSpeed') : t('stats.speed'),
      value:
        category === 'time'
          ? t('stats.tokenRate', { count: exact(Math.round(stats.decodeTokens / (stats.decodeMs / 1000))) })
          : `${exact(stats.decodeTokens / (stats.decodeMs / 1000))} tk/s`,
    })
  if (category !== 'time' && usage !== undefined) {
    const tokenValue = (count: number): string =>
      category === 'tokens' ? t('stats.tokenAmount', { count: exact(count) }) : exact(count)
    rows.push({ label: t('stats.uncachedInput'), value: tokenValue(usage.inputTokens) })
    if (category === 'all') rows.push({ label: t('stats.output'), value: tokenValue(usage.outputTokens) })
    if (usage.cacheReadTokens !== undefined)
      rows.push({ label: t('stats.cacheRead'), value: tokenValue(usage.cacheReadTokens) })
    if (usage.cacheWriteTokens !== undefined && (category === 'all' || usage.cacheWriteTokens > 0))
      rows.push({ label: t('stats.cacheWrite'), value: tokenValue(usage.cacheWriteTokens) })
    if (category === 'tokens') rows.push({ label: t('stats.output'), value: tokenValue(usage.outputTokens) })
    if (category === 'all' && usage.totalTokens !== undefined)
      rows.push({ label: t('stats.totalTokens'), value: exact(usage.totalTokens) })
  }
  return rows
}
