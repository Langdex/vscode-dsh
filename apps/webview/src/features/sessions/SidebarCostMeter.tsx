import { useEffect, useState, type ReactElement } from 'react'
import type { AccountWallet, CostMeterSummary } from '@dsh-vscode/domain'
import { featureResponsePayloadSchema, type FeatureRequest } from '@dsh-vscode/webview-protocol'
import { requestId } from '../../app/store/ids.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { MeterHeatmap } from './MeterHeatmap.js'

interface Props {
  readonly wallets?: readonly AccountWallet[]
  readonly request: (request: FeatureRequest) => Promise<unknown>
  readonly openLink: (href: string) => Promise<void>
}

function money(amount: number, currency: string, decimals: number, locale: string): string {
  const places = amount > 0 && amount < 10 ** -decimals ? decimals + 2 : decimals
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: 'narrowSymbol',
    minimumFractionDigits: 0,
    maximumFractionDigits: places,
  }).format(amount)
}

function compact(tokens: number): string {
  if (tokens < 1000) return String(tokens)
  const millions = tokens >= 999500
  const scaled = tokens / (millions ? 1000000 : 1000)
  return String(scaled >= 100 ? Math.round(scaled) : Math.round(scaled * 10) / 10) + (millions ? 'M' : 'K')
}

function PricePeriod({
  phase,
  now,
}: {
  readonly now: number
  readonly phase: NonNullable<CostMeterSummary['phase']>
}): ReactElement | null {
  const { t, locale } = useI18n()
  if (now < phase.start || now >= phase.end) return null
  const mins = Math.ceil((phase.end - now) / 60000)
  const days = Math.floor(mins / 1440)
  const hours = Math.floor((mins % 1440) / 60)
  const duration =
    (days ? t('costMeter.days', { count: days }) : '') +
    (hours || days ? t('costMeter.hours', { count: hours }) : '') +
    t('costMeter.minutes', { count: mins % 60 })
  const time = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: phase.timeZone ?? undefined,
  }).format(phase.end)
  const label = t(`costMeter.${phase.kind}`)
  const transition = t(phase.kind === 'peak' ? 'costMeter.toOffPeak' : 'costMeter.toPeak', { time })
  return (
    <div className="dsh-meter__period" data-peak={phase.kind === 'peak'} title={transition}>
      <div className="dsh-meter__row">
        <strong>{label}</strong>
        <span>{t('costMeter.remaining', { duration })}</span>
      </div>
      <progress
        aria-label={label}
        aria-description={transition}
        value={now - phase.start}
        max={phase.end - phase.start}
      />
    </div>
  )
}

export function SidebarCostMeter({ request, openLink, wallets }: Props): ReactElement | null {
  const { t, locale } = useI18n()
  const [snapshot, setSnapshot] = useState<{ summary: CostMeterSummary; now: number } | null>(null)
  const [revealed, setRevealed] = useState(false)
  useEffect(() => {
    let stopped = false
    let busy = false
    let timer: ReturnType<typeof setTimeout> | undefined
    async function refresh(): Promise<void> {
      if (stopped || busy || document.hidden) return
      clearTimeout(timer)
      busy = true
      let next: CostMeterSummary | null = null
      try {
        const result = featureResponsePayloadSchema.safeParse(
          await request({ type: 'plugin.costMeter.read', requestId: requestId(), payload: {} }),
        )
        if (result.success && result.data.kind === 'plugin.costMeter') next = result.data.summary
      } catch {
        // Optional plugin. A disconnected or incompatible host has no card.
      } finally {
        busy = false
      }
      if (stopped) return
      const now = Date.now()
      setSnapshot(next ? { summary: next, now } : null)
      if (!next?.balance?.quickHide) setRevealed(false)
      const boundary = next?.phase?.end
      const delay = boundary === undefined ? 60000 : Math.max(1000, Math.min(60000, boundary - now))
      timer = setTimeout(() => void refresh(), delay)
    }
    const visible = (): void => {
      if (!document.hidden) void refresh()
    }
    document.addEventListener('visibilitychange', visible)
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [request])
  if (!snapshot) return null
  const { cost, currency, decimals, tokens, balance, phase } = snapshot.summary
  const daily = cost !== null || tokens !== null
  const showBalance =
    balance &&
    !(
      daily &&
      wallets?.some(
        (wallet) => wallet.currency === balance.currency && Number(wallet.balance) === balance.amount,
      )
    )
  const usageLink = (label: string): ReactElement => (
    <button
      type="button"
      aria-label={t('costMeter.usage')}
      title={t('costMeter.usage')}
      onClick={() => void openLink('https://platform.deepseek.com/usage').catch(() => undefined)}
    >
      {label} <Icon name="external-link" />
    </button>
  )
  return (
    <section className="dsh-meter" aria-label="DSH Cost Meter">
      {daily ? (
        <div className="dsh-meter__row">
          {balance && !showBalance ? (
            usageLink(t('costMeter.today'))
          ) : (
            <strong>{t('costMeter.today')}</strong>
          )}
          <span>
            {cost !== null ? <strong>{money(cost, currency, decimals, locale)}</strong> : null}
            {tokens !== null ? (
              <span title={tokens.toLocaleString(locale) + ' tokens'}>{compact(tokens)} tokens</span>
            ) : null}
            {snapshot.summary.calendar && (
              <MeterHeatmap
                calendar={snapshot.summary.calendar}
                compact={compact}
                formatCost={(amount) => money(amount, currency, decimals, locale)}
              />
            )}
          </span>
        </div>
      ) : null}
      {balance && showBalance ? (
        <div className="dsh-meter__row">
          {usageLink(t('account.profile.balance'))}
          {balance.quickHide ? (
            <button
              type="button"
              aria-label={t('costMeter.toggle')}
              aria-pressed={revealed}
              onClick={() => setRevealed(!revealed)}
            >
              {revealed ? money(balance.amount, balance.currency, Math.max(2, decimals), locale) : '••••'}
            </button>
          ) : (
            <span>{money(balance.amount, balance.currency, Math.max(2, decimals), locale)}</span>
          )}
        </div>
      ) : null}
      {phase ? <PricePeriod phase={phase} now={snapshot.now} /> : null}
    </section>
  )
}
