import type { CostMeterSummary, MeterCalendar, MeterUsage } from '@dsh-vscode/domain'
import { recordOrUndefined as record } from '../../repositories/shared/guards.js'

type Fields = Record<string, unknown>
const hour = 3600000
const day = 24 * hour

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}
function currency(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Z]{3}$/.test(value)
}

// dsh-cost-meter 1.9.120 stores USD totals and optional historical CNY/EUR totals.
function dailyCost(today: Fields, config: Fields): number | null {
  if (!finite(today.cost) || today.cost < 0) return null
  const full = config.showTotalWithPlan === true
  const usd =
    !full && finite(today.apiCost) && today.apiCost >= 0 ? Math.min(today.cost, today.apiCost) : today.cost
  const suffix = config.currency === 'CNY' ? 'Cny' : config.currency === 'EUR' ? 'Eur' : undefined
  const local = suffix && today[(full ? 'cost' : 'apiCost') + suffix]
  if (finite(local) && local > 0) return local
  if (config.currency === 'USD') return usd
  return finite(config.exchangeRate) && config.exchangeRate > 0 ? usd * config.exchangeRate : null
}

function usageCounts(row: Fields | undefined): MeterUsage | undefined {
  if (!row) return undefined
  const { input, output, cacheRead, cacheWrite, calls } = row
  const count = (n: unknown): n is number => finite(n) && Number.isSafeInteger(n) && n >= 0
  if (!count(input) || !count(output) || !count(cacheRead) || !count(cacheWrite) || !count(calls))
    return undefined
  return { input, output, cacheRead, cacheWrite, calls }
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const stamp = Date.parse(value)
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value
}

// The plugin returns up to 90 recorded dates, not necessarily consecutive days.
function usageCalendar(state: Fields, config: Fields): MeterCalendar | undefined {
  const today = record(state.meta)?.dayKey
  const total = usageCounts(record(state.total))
  if (!validDate(today) || !total || !Array.isArray(state.history)) return undefined
  const days = new Map<string, MeterCalendar['days'][number]>()
  const history: readonly unknown[] = state.history
  for (const raw of [...history.slice(0, 90), state.today]) {
    const row = record(raw)
    if (!row || !validDate(row.date) || row.date > today) continue
    const counts = usageCounts(row)
    if (counts) days.set(row.date, { ...counts, date: row.date, cost: dailyCost(row, config) })
  }
  return { today, total, days: [...days.values()] }
}

function officialBalance(value: unknown, config: Fields): CostMeterSummary['balance'] {
  const settings = record(config.balance)
  const balance = record(value)
  if (
    !settings ||
    (settings.display !== 'both' && settings.display !== 'sidebar') ||
    balance?.status !== 'ok' ||
    !finite(balance.totalBalance) ||
    !currency(balance.currency)
  )
    return null
  const target = settings.currency === 'display' ? config.currency : settings.currency
  const rates = record(config.fxRates)
  const from = rates?.[balance.currency]
  const to = currency(target) ? rates?.[target] : undefined
  const quickHide = settings.quickHide === true
  if (currency(target) && target !== balance.currency && finite(from) && from > 0 && finite(to) && to > 0)
    return { amount: (balance.totalBalance / from) * to, currency: target, quickHide }
  return { amount: balance.totalBalance, currency: balance.currency, quickHide }
}

// Peak windows are UTC hours. Weekends and holidays use the Beijing calendar.
function phase(config: Fields, now: number): CostMeterSummary['phase'] {
  if (
    config.peakEnabled !== true ||
    config.peakNotice === false ||
    !Array.isArray(config.peakWindows) ||
    !config.peakWindows.length ||
    config.peakWindows.length > 24
  )
    return null
  if (typeof config.peakEffectiveAt === 'string' && Date.parse(config.peakEffectiveAt) > now) return null
  const hours = new Set<number>()
  for (const item of config.peakWindows) {
    const { start, end } = record(item) ?? {}
    if (!finite(start) || !finite(end) || start < 0 || start >= 24 || end < 0 || end > 24) return null
    for (let h = 0; h < 24; h++) if (start < end ? h >= start && h < end : h >= start || h < end) hours.add(h)
  }
  if (!hours.size) return null
  const holidays = new Set<unknown>(
    Array.isArray(config.peakHolidays) ? config.peakHolidays.slice(0, 366) : [],
  )
  function calendar(at: number): 'holiday' | 'weekend' | null {
    const date = new Date(at + 8 * hour)
    if (holidays.has(date.toISOString().slice(0, 10))) return 'holiday'
    return date.getUTCDay() === 0 || date.getUTCDay() === 6 ? 'weekend' : null
  }
  const isPeak = (at: number): boolean => hours.has(new Date(at).getUTCHours()) && calendar(at) === null
  const peak = isPeak(now)
  const special = calendar(now)
  let start = Math.floor(now / hour) * hour
  let end = start + hour
  const limit = 380 * day
  if (special) {
    start = Math.floor((now + 8 * hour) / day) * day - 8 * hour
    while (now - start < limit && calendar(start - 1) === special) start -= day
  } else {
    while (now - start < limit && isPeak(start - 1) === peak) start -= hour
  }
  while (end - now < limit && isPeak(end) === peak) end += hour
  if (end - now >= limit || now - start >= limit) return null
  const timeZone =
    typeof config.peakTimeZone === 'string' && config.peakTimeZone !== 'auto'
      ? new Intl.DateTimeFormat('en', { timeZone: config.peakTimeZone }).resolvedOptions().timeZone
      : null
  return { kind: special ?? (peak ? 'peak' : 'offPeak'), start, end, timeZone }
}

export function projectCostMeter(value: unknown, now: number): CostMeterSummary | null {
  const state = record(value)
  const config = record(state?.config)
  const today = record(state?.today)
  if (!today || !config || !currency(config.currency) || !finite(config.decimals)) return null
  const show = config.sidebar !== false && config.hideTodayCost !== true
  const cost = show && config.sidebarTodayMetric !== 'tokens' ? dailyCost(today, config) : null
  let tokens: number | null = null
  if (show && (config.sidebarTodayMetric === 'both' || config.sidebarTodayMetric === 'tokens')) {
    const counts = [today.input, today.output, today.cacheRead, today.cacheWrite]
    if (counts.every(finite) && counts.every((n) => Number.isSafeInteger(n) && n >= 0))
      tokens = counts.reduce((a, b) => a + b, 0)
  }
  const balance = officialBalance(state?.balance, config)
  const period = phase(config, now)
  const calendar = state && show ? usageCalendar(state, config) : undefined
  if (cost === null && tokens === null && !balance && !period) return null
  return {
    ...(calendar ? { calendar } : {}),
    cost,
    tokens,
    currency: config.currency,
    decimals: Math.min(10, Math.max(0, Math.floor(config.decimals))),
    balance,
    phase: period,
  }
}
