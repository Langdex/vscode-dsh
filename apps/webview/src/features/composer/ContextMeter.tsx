import { createPortal } from 'react-dom'
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ContextBreakdown, TokenUsage } from '@dsh-vscode/domain'
import { useI18n, type Translate } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { SegmentThumb } from '../../components/common/SegmentThumb.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import type { MessageCategoryWeights } from './context-breakdown.js'

export interface ContextTelemetry {
  readonly turns?: number
  readonly steps?: number
  readonly cacheHitPercent?: string
  readonly usage?: TokenUsage
  readonly pressureTokens?: number
  readonly decodeTokensPerSecond?: number
  readonly trendPoints?: readonly number[]
  /** Structured timeline weights used to subdivide DSH's authoritative messageTokens. */
  readonly messageWeights?: MessageCategoryWeights
}

export interface ContextMeterProps {
  readonly tokens: number
  readonly maximum?: number
  /** rc.8 token-meter categories; absent on older DSH projections. */
  readonly breakdown?: ContextBreakdown
  readonly modelLabel?: string
  readonly onCompact?: () => void
  readonly telemetry?: ContextTelemetry
  /** Lazy reader invoked only while the details dialog is open. */
  readonly readTelemetry?: () => ContextTelemetry | undefined
}

type ContextSegmentKey =
  'system' | 'tools' | 'messages' | 'user' | 'injected' | 'assistant' | 'reasoning' | 'toolResults'

interface ContextSegment {
  readonly key: ContextSegmentKey
  readonly tokens: number
  readonly className: string
}

type ChartView = 'ring' | 'bar'

const TRIGGER_RING_RADIUS = 7.5
const TRIGGER_RING_CIRCUMFERENCE = 2 * Math.PI * TRIGGER_RING_RADIUS
const DONUT_RADIUS = 36
const DONUT_CIRCUMFERENCE = 2 * Math.PI * DONUT_RADIUS
const SPARKLINE_WIDTH = 240
const SPARKLINE_HEIGHT = 32

/** Compact context occupancy meter with an on-demand donut/bar breakdown & session telemetry dialog. */
export function ContextMeter(props: ContextMeterProps): ReactElement {
  const { t } = useI18n()
  const gradientId = useId()
  const [open, setOpen] = useState(false)
  const [chartView, setChartView] = useState<ChartView>('ring')
  const rootRef = useRef<HTMLSpanElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const detailsRef = useRef<HTMLDivElement>(null)
  const current = Math.max(0, Math.floor(props.tokens))
  const maximum = positive(props.maximum)
  // The estimate can name more tokens than the window holds. The ring
  // saturates at a full circle, but the stated percentage stays real so
  // "over the window" reads as a number, never as a silent 100%.
  const overflowing = maximum !== undefined && current > maximum
  const ratio = maximum === undefined ? 0 : Math.min(1, current / maximum)
  const triggerRatio = current > 0 && ratio > 0 ? Math.max(ratio, 0.04) : ratio
  const percent = maximum === undefined ? undefined : Math.round((current / maximum) * 100)
  const occupancyLevel = contextOccupancyLevel(percent, overflowing)
  const exactPercent = maximum === undefined ? undefined : formatExactPercent(current, maximum)
  const remaining = maximum === undefined || overflowing ? undefined : Math.max(0, maximum - current)
  const exceeded = maximum !== undefined && overflowing ? current - maximum : undefined

  // Read detailed telemetry lazily while open so streaming tokens never force
  // transcript scans when the dialog is closed.
  const telemetry = useMemo(() => {
    if (!open) return undefined
    return props.telemetry ?? props.readTelemetry?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, current, maximum, props.telemetry, props.readTelemetry])

  const segments = useMemo(
    () => contextSegments(props.breakdown, telemetry?.messageWeights),
    [props.breakdown, telemetry?.messageWeights],
  )
  const donutSegments = useMemo(() => orderForDonut(segments), [segments])
  const breakdownTotal = segments.reduce((sum, entry) => sum + entry.tokens, 0)
  const donutSlices = buildDonutSlices(donutSegments, current, maximum)
  const fullLabel = contextLabel(current, maximum)
  const triggerLabel = percent === undefined ? `~${formatCount(current)}` : `${percent}%`

  const trendPoints = telemetry?.trendPoints
  const sparkline = useMemo(
    () => (trendPoints !== undefined && trendPoints.length >= 2 ? buildSparkline(trendPoints) : undefined),
    [trendPoints],
  )

  const detailsPosition = useViewportMenuPosition({
    open,
    anchorRef: triggerRef,
    menuRef: detailsRef,
    placement: 'above',
    fitHeight: true,
    observeMenuResize: false,
    align: 'end',
    refreshKey: `${current}:${maximum ?? ''}:${percent ?? ''}:${segments.length}:${sparkline === undefined ? 0 : 1}`,
  })
  const detailsPositionReady = detailsPosition?.visibility === 'visible'

  useDismissibleLayer({
    open,
    refs: [rootRef, detailsRef],
    onDismiss: () => setOpen(false),
  })

  // Move keyboard/screen-reader focus into the dialog when opened and return
  // it to the trigger on close so announcing and dismissing stay predictable.
  const detailsWasOpen = useRef(false)
  useLayoutEffect(() => {
    if (open && !detailsPositionReady) return
    if (open && !detailsWasOpen.current) detailsRef.current?.focus()
    if (detailsWasOpen.current && !open) triggerRef.current?.focus()
    detailsWasOpen.current = open
  }, [detailsPositionReady, open])

  const hasHeaderMeta = props.modelLabel !== undefined && props.modelLabel.trim() !== ''
  const singleDonutRatio =
    current === 0 ? 0 : maximum === undefined ? 1 : Math.min(1, Math.max(current / maximum, 0.03))
  const hasTurnBadge =
    telemetry !== undefined &&
    ((telemetry.turns !== undefined && telemetry.turns > 0) ||
      (telemetry.steps !== undefined && telemetry.steps > 0))
  const usageRows = buildUsageRows(telemetry, t)
  const hasTelemetrySummary =
    telemetry?.cacheHitPercent !== undefined || usageRows.length > 0 || sparkline !== undefined
  const view = segments.length === 0 ? 'ring' : chartView
  const showToolbar = hasTurnBadge || props.onCompact !== undefined || segments.length > 0

  return (
    <span
      ref={rootRef}
      className="dsh-context-meter"
      data-level={occupancyLevel}
      {...(overflowing ? { 'data-overflow': 'true' } : {})}
    >
      <button
        ref={triggerRef}
        type="button"
        className="dsh-context-meter__trigger"
        aria-label={t(overflowing ? 'controls.contextOverflowAria' : 'controls.contextAria', {
          value: fullLabel,
        })}
        aria-expanded={open}
        title={`${t('controls.contextDetails')} · ${fullLabel}`}
        onClick={() => {
          setOpen((value) => !value)
        }}
      >
        <svg className="dsh-context-meter__ring" viewBox="0 0 20 20" aria-hidden="true">
          <circle className="dsh-context-meter__track" cx="10" cy="10" r={TRIGGER_RING_RADIUS} />
          <circle
            className="dsh-context-meter__value"
            cx="10"
            cy="10"
            r={TRIGGER_RING_RADIUS}
            strokeDasharray={TRIGGER_RING_CIRCUMFERENCE}
            strokeDashoffset={TRIGGER_RING_CIRCUMFERENCE * (1 - triggerRatio)}
          />
        </svg>
        <span className="dsh-context-meter__label" aria-hidden="true">
          {triggerLabel}
        </span>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={detailsRef}
              className="dsh-context-meter__details"
              style={detailsPosition}
              role="dialog"
              aria-label={t('controls.contextDetails')}
              tabIndex={-1}
            >
              <div className="dsh-context-meter__eyebrow">
                <span className="dsh-context-meter__eyebrow-title">
                  <Icon name="clock" className="dsh-context-meter__eyebrow-icon" />
                  <span>{t('controls.contextWindowTitle')}</span>
                </span>
                {hasHeaderMeta ? (
                  <span className="dsh-context-meter__model" title={props.modelLabel}>
                    {props.modelLabel}
                  </span>
                ) : null}
              </div>

              <div className="dsh-context-meter__hero">
                <strong className="dsh-context-meter__headline">
                  {t('controls.contextUsedHeadline', { percent: percent === undefined ? '—' : percent })}
                </strong>
                <span className="dsh-context-meter__totals" title={`${current} / ${maximum ?? '—'}`}>
                  <span>
                    ~{formatDetailCount(current)} / {maximum === undefined ? '—' : formatDetailCount(maximum)}
                  </span>
                  {remaining === undefined ? null : (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{t('controls.contextRemaining', { value: formatDetailCount(remaining) })}</span>
                    </>
                  )}
                </span>
              </div>

              {overflowing ? (
                <p className="dsh-context-meter__overflow" role="status">
                  {t('controls.contextOverflowDetail')}
                </p>
              ) : null}

              <div className="dsh-context-meter__chart" data-view={view}>
                {view === 'ring' ? (
                  <div className="dsh-context-meter__donut-stage">
                    <div className="dsh-context-meter__donut-wrap">
                      <svg
                        className="dsh-context-meter__donut"
                        viewBox="0 0 96 96"
                        role="img"
                        aria-label={t('controls.contextBreakdownAria')}
                      >
                        <circle className="dsh-context-meter__donut-track" cx="48" cy="48" r={DONUT_RADIUS} />
                        <g transform="rotate(-90 48 48)">
                          {donutSlices.length > 0 ? (
                            donutSlices.map((slice) => (
                              <circle
                                key={slice.segment.key}
                                className={`dsh-context-meter__donut-arc dsh-context-meter__segment ${slice.segment.className}`}
                                cx="48"
                                cy="48"
                                r={DONUT_RADIUS}
                                strokeDasharray={`${slice.length} ${DONUT_CIRCUMFERENCE - slice.length}`}
                                strokeDashoffset={-slice.offset}
                              />
                            ))
                          ) : (
                            <circle
                              className="dsh-context-meter__donut-arc dsh-context-meter__donut-arc--single"
                              cx="48"
                              cy="48"
                              r={DONUT_RADIUS}
                              strokeDasharray={`${DONUT_CIRCUMFERENCE * singleDonutRatio} ${DONUT_CIRCUMFERENCE * (1 - singleDonutRatio)}`}
                            />
                          )}
                        </g>
                      </svg>
                      <div className="dsh-context-meter__donut-center">
                        <strong className="dsh-context-meter__donut-percent">
                          {exactPercent ?? `~${formatDetailCount(current)}`}
                        </strong>
                        {remaining !== undefined ? (
                          <span className="dsh-context-meter__donut-sub">
                            {t('controls.contextRemaining', { value: formatDetailCount(remaining) })}
                          </span>
                        ) : exceeded !== undefined ? (
                          <span className="dsh-context-meter__donut-sub dsh-context-meter__donut-sub--overflow">
                            {t('controls.contextExceeded', { value: formatDetailCount(exceeded) })}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div
                    className="dsh-context-meter__bar"
                    role="img"
                    aria-label={t('controls.contextBreakdownAria')}
                  >
                    {donutSegments.map((segment) => (
                      <span
                        key={segment.key}
                        className={`dsh-context-meter__segment ${segment.className}`}
                        style={{ width: `${segmentWidth(segment, donutSegments)}%` }}
                      />
                    ))}
                  </div>
                )}
              </div>

              {showToolbar ? (
                <div className="dsh-context-meter__toolbar">
                  <div className="dsh-context-meter__pills">
                    {hasTurnBadge ? (
                      <span className="dsh-context-meter__pill">
                        {t('controls.contextTurnsSteps', {
                          turns: telemetry?.turns ?? 0,
                          steps: telemetry?.steps ?? 0,
                        })}
                      </span>
                    ) : null}
                    {props.onCompact !== undefined ? (
                      <button
                        type="button"
                        className="dsh-context-meter__action"
                        onClick={() => {
                          setOpen(false)
                          props.onCompact?.()
                        }}
                      >
                        <Icon name="compress" className="dsh-context-meter__action-icon" />
                        <span>{t('controls.contextCompact')}</span>
                      </button>
                    ) : null}
                  </div>
                  {segments.length > 0 ? (
                    <div
                      className="dsh-settings__segment"
                      role="group"
                      aria-label={t('controls.contextViewAria')}
                    >
                      <SegmentThumb activeKey={view} />
                      {(['ring', 'bar'] as const).map((option) => (
                        <button
                          key={option}
                          type="button"
                          className="dsh-settings__segment-item"
                          aria-pressed={view === option}
                          onClick={() => setChartView(option)}
                        >
                          {t(option === 'ring' ? 'controls.contextViewRing' : 'controls.contextViewBar')}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {segments.length === 0 ? (
                <dl className="dsh-context-meter__breakdown dsh-context-meter__breakdown--facts">
                  <div>
                    <dt>{t('controls.contextUsed')}</dt>
                    <dd>{formatCount(current)}</dd>
                  </div>
                  {maximum === undefined ? null : (
                    <div>
                      <dt>{t('controls.contextWindow')}</dt>
                      <dd>{formatCount(maximum)}</dd>
                    </div>
                  )}
                  {remaining === undefined ? null : (
                    <div>
                      <dt>{t('controls.contextRemainingLabel')}</dt>
                      <dd>{formatCount(remaining)}</dd>
                    </div>
                  )}
                </dl>
              ) : (
                <dl
                  className={`dsh-context-meter__breakdown${donutSegments.length > 3 ? ' dsh-context-meter__breakdown--grid' : ''}`}
                >
                  {donutSegments.map((segment) => {
                    const share = formatSharePercent(segment.tokens, breakdownTotal)
                    return (
                      <div key={segment.key}>
                        <dt>
                          <span
                            className={`dsh-context-meter__swatch ${segment.className}`}
                            aria-hidden="true"
                          />
                          <span>{contextSegmentLabel(segment.key, t)}</span>
                        </dt>
                        <dd>
                          <span>~{formatDetailCount(segment.tokens)}</span>
                          {share === undefined ? null : (
                            <span className="dsh-context-meter__share">· {share}</span>
                          )}
                        </dd>
                      </div>
                    )
                  })}
                </dl>
              )}

              {hasTelemetrySummary ? (
                <div className="dsh-context-meter__telemetry">
                  {telemetry?.cacheHitPercent !== undefined ? (
                    <div className="dsh-context-meter__metric-row">
                      <span>{t('controls.contextCacheHit')}</span>
                      <strong className="dsh-context-meter__metric-accent">
                        {telemetry.cacheHitPercent}%
                      </strong>
                    </div>
                  ) : null}

                  {sparkline !== undefined && trendPoints !== undefined ? (
                    <div className="dsh-context-meter__trend">
                      <div className="dsh-context-meter__metric-row">
                        <span>{t('controls.contextTrend')}</span>
                        <span className="dsh-context-meter__metric-muted">
                          {t('controls.contextRequests', { count: trendPoints.length })}
                        </span>
                      </div>
                      <svg
                        className="dsh-context-meter__sparkline"
                        viewBox={`0 0 ${SPARKLINE_WIDTH} ${SPARKLINE_HEIGHT}`}
                        preserveAspectRatio="none"
                        role="img"
                        aria-label={t('controls.contextTrend')}
                      >
                        <defs>
                          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" className="dsh-context-meter__sparkline-stop-top" />
                            <stop offset="100%" className="dsh-context-meter__sparkline-stop-bottom" />
                          </linearGradient>
                        </defs>
                        <path d={sparkline.areaPath} fill={`url(#${gradientId})`} />
                        <path className="dsh-context-meter__sparkline-line" d={sparkline.linePath} />
                        <circle
                          className="dsh-context-meter__sparkline-dot"
                          cx={sparkline.lastX}
                          cy={sparkline.lastY}
                          r="2.2"
                        />
                      </svg>
                    </div>
                  ) : null}

                  {usageRows.length > 0 ? (
                    <dl className="dsh-context-meter__usage-grid">
                      {usageRows.map((row) => (
                        <div key={row.label}>
                          <dt>{row.label}</dt>
                          <dd>{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </div>
              ) : null}
            </div>,
            document.body,
          )
        : null}
    </span>
  )
}

function buildUsageRows(
  telemetry: ContextTelemetry | undefined,
  t: Translate,
): readonly { readonly label: string; readonly value: string }[] {
  if (telemetry === undefined) return []
  const rows: { readonly label: string; readonly value: string }[] = []
  const usage = telemetry.usage
  if (telemetry.pressureTokens !== undefined && telemetry.pressureTokens > 0) {
    rows.push({
      label: t('controls.contextLastPrompt'),
      value: formatDetailCount(telemetry.pressureTokens),
    })
  }
  if (usage !== undefined) {
    if (usage.totalTokens !== undefined && usage.totalTokens > 0) {
      rows.push({ label: t('controls.contextTotalUsage'), value: formatDetailCount(usage.totalTokens) })
    }
    if (usage.cacheReadTokens !== undefined && usage.cacheReadTokens > 0) {
      rows.push({ label: t('stats.cacheRead'), value: formatDetailCount(usage.cacheReadTokens) })
    }
    if (usage.inputTokens > 0) {
      rows.push({ label: t('stats.uncachedInput'), value: formatDetailCount(usage.inputTokens) })
    }
    if (usage.outputTokens > 0) {
      rows.push({ label: t('stats.output'), value: formatDetailCount(usage.outputTokens) })
    }
    if (usage.cacheWriteTokens !== undefined && usage.cacheWriteTokens > 0) {
      rows.push({ label: t('stats.cacheWrite'), value: formatDetailCount(usage.cacheWriteTokens) })
    }
  }
  if (telemetry.decodeTokensPerSecond !== undefined && telemetry.decodeTokensPerSecond > 0) {
    rows.push({
      label: t('stats.speed'),
      value: `${Math.round(telemetry.decodeTokensPerSecond)} tok/s`,
    })
  }
  return rows
}

function buildSparkline(points: readonly number[]): {
  readonly linePath: string
  readonly areaPath: string
  readonly lastX: number
  readonly lastY: number
} {
  const padX = 3
  const padTop = 4
  const padBottom = 3
  const usableWidth = SPARKLINE_WIDTH - padX * 2
  const usableHeight = SPARKLINE_HEIGHT - padTop - padBottom
  const min = Math.min(...points)
  const max = Math.max(...points)
  const span = max - min
  const coords = points.map((value, index) => {
    const x = padX + (index / Math.max(1, points.length - 1)) * usableWidth
    const normalized = span === 0 ? 0.5 : (value - min) / span
    const y = padTop + usableHeight * (1 - normalized)
    return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) }
  })
  const linePath = coords.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' ')
  const first = coords[0]!
  const last = coords[coords.length - 1]!
  const bottom = SPARKLINE_HEIGHT - 1
  const areaPath = `${linePath} L${last.x} ${bottom} L${first.x} ${bottom} Z`
  return { linePath, areaPath, lastX: last.x, lastY: last.y }
}

function contextSegments(
  breakdown: ContextBreakdown | undefined,
  messageWeights: MessageCategoryWeights | undefined,
): readonly ContextSegment[] {
  if (breakdown === undefined) return []
  const systemTokens = positiveOrZero(breakdown.systemTokens)
  const toolsTokens = positiveOrZero(breakdown.toolsTokens)
  const messageTokens = positiveOrZero(breakdown.messageTokens)
  const result: ContextSegment[] = []
  if (systemTokens > 0) {
    result.push({ key: 'system', tokens: systemTokens, className: 'dsh-context-meter__tone--system' })
  }
  if (toolsTokens > 0) {
    result.push({ key: 'tools', tokens: toolsTokens, className: 'dsh-context-meter__tone--tools' })
  }
  if (messageTokens > 0) {
    const split = splitMessageTokens(messageTokens, messageWeights)
    if (split.length > 0) {
      result.push(...split)
    } else {
      result.push({ key: 'messages', tokens: messageTokens, className: 'dsh-context-meter__tone--messages' })
    }
  }
  return result
}

function splitMessageTokens(
  total: number,
  weights: MessageCategoryWeights | undefined,
): readonly ContextSegment[] {
  if (weights === undefined || total <= 0) return []
  const entries = (
    [
      { key: 'user' as const, weight: weights.user, className: 'dsh-context-meter__tone--user' },
      { key: 'injected' as const, weight: weights.injected, className: 'dsh-context-meter__tone--injected' },
      {
        key: 'assistant' as const,
        weight: weights.assistant,
        className: 'dsh-context-meter__tone--assistant',
      },
      {
        key: 'reasoning' as const,
        weight: weights.reasoning,
        className: 'dsh-context-meter__tone--reasoning',
      },
      {
        key: 'toolResults' as const,
        weight: weights.toolResults,
        className: 'dsh-context-meter__tone--tool-results',
      },
    ] as const
  ).filter((entry) => entry.weight > 0)
  const weightSum = entries.reduce((sum, entry) => sum + entry.weight, 0)
  if (weightSum <= 0) return []

  // Largest-remainder allocation so subdivided tokens sum strictly to DSH's authoritative messageTokens.
  const exact = entries.map((entry) => {
    const raw = (entry.weight / weightSum) * total
    const floor = Math.floor(raw)
    return { entry, floor, remainder: raw - floor }
  })
  let leftover = total - exact.reduce((sum, item) => sum + item.floor, 0)
  const byRemainder = [...exact].sort((left, right) => right.remainder - left.remainder)
  const allocated = new Map<ContextSegmentKey, number>(exact.map((item) => [item.entry.key, item.floor]))
  for (let index = 0; index < byRemainder.length && leftover > 0; index += 1) {
    const key = byRemainder[index]!.entry.key
    allocated.set(key, (allocated.get(key) ?? 0) + 1)
    leftover -= 1
  }

  return entries
    .map((entry) => ({
      key: entry.key,
      tokens: allocated.get(entry.key) ?? 0,
      className: entry.className,
    }))
    .filter((segment) => segment.tokens > 0)
}

function orderForDonut(segments: readonly ContextSegment[]): readonly ContextSegment[] {
  return [...segments].sort((left, right) => right.tokens - left.tokens)
}

interface DonutSlice {
  readonly segment: ContextSegment
  readonly offset: number
  readonly length: number
}

function buildDonutSlices(
  segments: readonly ContextSegment[],
  current: number,
  maximum: number | undefined,
): readonly DonutSlice[] {
  if (segments.length === 0) return []
  const segmentsTotal = segments.reduce((sum, entry) => sum + entry.tokens, 0)
  if (segmentsTotal <= 0) return []
  const usedRatio =
    current === 0 ? 0 : maximum === undefined ? 1 : Math.min(1, Math.max(current / maximum, 0.03))
  const totalArc = DONUT_CIRCUMFERENCE * usedRatio
  if (totalArc <= 0) return []
  const minSlice = segments.length > 1 ? Math.min(3.5, totalArc / (segments.length * 2)) : 0
  const distributable = Math.max(0, totalArc - minSlice * segments.length)
  const rawLengths = segments.map((segment) => minSlice + (segment.tokens / segmentsTotal) * distributable)
  const gap = segments.length > 1 ? 1.2 : 0
  const slices: DonutSlice[] = []
  let cursor = 0
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index]!
    const raw = rawLengths[index]!
    const visibleLength = raw > gap + 1 ? raw - gap : raw
    slices.push({ segment, offset: cursor, length: visibleLength })
    cursor += raw
  }
  return slices
}

function contextSegmentLabel(key: ContextSegmentKey, t: Translate): string {
  switch (key) {
    case 'system':
      return t('controls.contextSystem')
    case 'tools':
      return t('controls.contextTools')
    case 'messages':
      return t('controls.contextMessages')
    case 'user':
      return t('controls.contextUserMessages')
    case 'injected':
      return t('controls.contextInjected')
    case 'assistant':
      return t('controls.contextAssistantMessages')
    case 'reasoning':
      return t('controls.contextReasoning')
    case 'toolResults':
      return t('controls.contextToolResults')
  }
}

function segmentWidth(segment: ContextSegment, segments: readonly ContextSegment[]): number {
  const total = segments.reduce((sum, entry) => sum + entry.tokens, 0)
  return total === 0 ? 0 : (segment.tokens / total) * 100
}

function formatExactPercent(current: number, maximum: number): string {
  const raw = (current / maximum) * 100
  if (raw <= 0) return '0%'
  if (raw >= 100) return `${Math.round(raw)}%`
  return `${raw.toFixed(1).replace(/\.0$/u, '')}%`
}

function formatSharePercent(tokens: number, denominator: number): string | undefined {
  if (denominator <= 0 || tokens <= 0) return undefined
  const raw = (tokens / denominator) * 100
  if (raw < 0.5) return '<1%'
  return `${Math.round(raw)}%`
}

function contextOccupancyLevel(
  percent: number | undefined,
  overflowing: boolean,
): 'low' | 'medium' | 'high' | 'critical' {
  if (overflowing || (percent !== undefined && percent >= 90)) return 'critical'
  if (percent !== undefined && percent >= 70) return 'high'
  if (percent !== undefined && percent >= 50) return 'medium'
  return 'low'
}

function contextLabel(current: number, maximum: number | undefined): string {
  return maximum === undefined
    ? `~${formatCount(current)}`
    : `~${formatCount(current)} / ${formatCount(maximum)}`
}

function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}m`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

function formatDetailCount(value: number): string {
  if (value >= 1_000_000) return `${trimDecimal(value / 1_000_000)}M`
  if (value >= 1_000) return `${trimDecimal(value / 1_000)}K`
  return String(value)
}

function trimDecimal(value: number): string {
  return value.toFixed(1).replace(/\.0$/u, '')
}

function positive(value: number | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : undefined
}

function positiveOrZero(value: number): number {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0
}
