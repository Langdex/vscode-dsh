import type { SessionStatsProjection, TokenUsage } from '@dsh-vscode/domain'
import type { useI18n } from '../../i18n.js'
import './stats-details.css'

export interface StatisticsRow {
  readonly label: string
  readonly value: string
}

export function statisticsRows(
  stats: SessionStatsProjection,
  usage: TokenUsage | undefined,
  t: ReturnType<typeof useI18n>['t'],
  locale: string,
  category: 'time' | 'tokens',
): readonly StatisticsRow[] {
  const numberFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 })
  const exact = (value: number): string => numberFormat.format(value)
  const secondsFormat = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const duration = (milliseconds: number): string => {
    if (milliseconds < 1000) return `${exact(milliseconds)} ms`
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
      label: t('stats.firstTokenTime'),
      value: duration(stats.ttftMs / stats.ttftSteps),
    })
  if (category !== 'tokens' && stats.decodeMs > 0 && stats.decodeTokens > 0)
    rows.push({
      label: t('stats.decodeSpeed'),
      value: t('stats.tokenRate', { count: exact(Math.round(stats.decodeTokens / (stats.decodeMs / 1000))) }),
    })
  if (category !== 'time' && usage !== undefined) {
    const tokenValue = (count: number): string => t('stats.tokenAmount', { count: exact(count) })
    rows.push({ label: t('stats.uncachedInput'), value: tokenValue(usage.inputTokens) })
    if (usage.cacheReadTokens !== undefined)
      rows.push({ label: t('stats.cacheRead'), value: tokenValue(usage.cacheReadTokens) })
    if (usage.cacheWriteTokens !== undefined && usage.cacheWriteTokens > 0)
      rows.push({ label: t('stats.cacheWrite'), value: tokenValue(usage.cacheWriteTokens) })
    rows.push({ label: t('stats.output'), value: tokenValue(usage.outputTokens) })
  }
  return rows
}
