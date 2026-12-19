import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactElement,
} from 'react'
import { createPortal } from 'react-dom'
import type { MeterCalendar, MeterUsage } from '@dsh-vscode/domain'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

interface Props {
  readonly calendar: MeterCalendar
  readonly compact: (count: number) => string
  readonly formatCost: (amount: number) => string
}

function tokens(row: MeterUsage): number {
  return row.input + row.output + row.cacheRead + row.cacheWrite
}

// Calendar arithmetic uses the plugin's date key. UTC avoids DST gaps in the viewer's zone.
interface CalendarCell {
  readonly style: CSSProperties & { '--cell-delay': number }
  readonly date: string
  readonly row: MeterCalendar['days'][number] | undefined
  readonly count: number
  readonly label: string
}
type Entrance = 'wave' | 'ripple'

function weeks(calendar: MeterCalendar, locale: string, entrance: Entrance): CalendarCell[] {
  const today = new Date(calendar.today)
  const todayRow = (today.getUTCDay() + 6) % 7
  const first = today.getTime() - (todayRow + 25 * 7) * 86400000
  const records = new Map(calendar.days.map((row) => [row.date, row]))
  const month = new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' })
  let previous = ''
  return Array.from({ length: 26 * 7 }, (_, i) => {
    const day = new Date(first + i * 86400000)
    const date = day.toISOString().slice(0, 10)
    const row = records.get(date)
    const name = month.format(day)
    const label = i % 7 === 0 && previous !== name ? name : ''
    if (label) previous = name
    const x = Math.floor(i / 7)
    const y = i % 7
    // Stagger in units of the shared slow duration, including reduced motion.
    const delay =
      entrance === 'wave'
        ? (x + 1.6 * (1 - Math.cos((y * Math.PI) / 3))) / 20
        : Math.hypot(25 - x, todayRow - y) / 18
    return { date, row, count: row ? tokens(row) : 0, label, style: { '--cell-delay': delay } }
  })
}

const arrows: Readonly<Record<string, number>> = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }

function CalendarView({ calendar, compact, formatCost }: Props): ReactElement {
  const { t, locale } = useI18n()
  const [entrance] = useState<Entrance>(() => (Math.random() < 0.5 ? 'wave' : 'ripple'))
  const cells = useMemo(() => weeks(calendar, locale, entrance), [calendar, locale, entrance])
  const max = Math.max(1, ...cells.map((cell) => cell.count))
  const [selected, select] = useState(calendar.today)
  const [hover, preview] = useState<string>()
  const current =
    cells.find((cell) => cell.date === selected) ?? cells.find((cell) => cell.date === calendar.today)
  const active = cells.find((cell) => cell.date === hover) ?? current
  const row = active?.row
  const exact = (n: number): string => n.toLocaleString(locale)
  const breakdown = (item: MeterUsage, format: (n: number) => string): string =>
    t('costMeter.breakdown', {
      input: format(item.input),
      cache: format(item.cacheRead + item.cacheWrite),
      output: format(item.output),
      calls: exact(item.calls),
    })
  return (
    <>
      <div className="dsh-usage__total">
        <strong>
          {t('costMeter.total')} {compact(tokens(calendar.total))} tokens
        </strong>{' '}
        {breakdown(calendar.total, compact)}
      </div>
      <div className="dsh-usage__grid" data-entrance={entrance} onMouseLeave={() => preview(undefined)}>
        {cells.map(({ date, count, row, style }, index) => {
          if (date > calendar.today) return <span key={date} />
          const ratio = count / max
          const level = count === 0 ? 0 : ratio < 0.25 ? 1 : ratio < 0.5 ? 2 : ratio < 0.75 ? 3 : 4
          return (
            <button
              type="button"
              key={date}
              style={style}
              data-level={level}
              data-date={date}
              aria-label={date + ' · ' + (row ? exact(count) + ' tokens' : t('costMeter.noRecord'))}
              aria-current={date === calendar.today ? 'date' : undefined}
              aria-pressed={current?.date === date}
              tabIndex={current?.date === date ? 0 : -1}
              onMouseEnter={() => preview(date)}
              onFocus={() => {
                preview(undefined)
                select(date)
              }}
              onClick={() => select(date)}
              onKeyDown={(event) => {
                const delta = arrows[event.key]
                if (delta === undefined) return
                event.preventDefault()
                const target = cells[index + delta]
                if (target)
                  event.currentTarget.parentElement
                    ?.querySelector<HTMLButtonElement>(`[data-date="${target.date}"]`)
                    ?.focus()
              }}
            />
          )
        })}
      </div>
      <div className="dsh-usage__months" aria-hidden="true">
        {cells
          .filter((_, i) => i % 7 === 0)
          .map(({ date, label }, i) => (
            <span key={date}>{i === 0 && cells[7]?.label ? '' : label}</span>
          ))}
      </div>
      <div className="dsh-usage__detail" aria-live="polite">
        <strong>
          {active?.date} · {row ? exact(tokens(row)) + ' tokens' : t('costMeter.noRecord')}
          {row?.cost != null ? ' · ' + formatCost(row.cost) : ''}
        </strong>
        {row && (
          <>
            <div>{breakdown(row, exact)}</div>
            <div>
              {t('costMeter.cacheDetail', { read: exact(row.cacheRead), write: exact(row.cacheWrite) })}
            </div>
          </>
        )}
      </div>
    </>
  )
}

export function MeterHeatmap(props: Props): ReactElement {
  const { t } = useI18n()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const [mode, setMode] = useState<'closed' | 'preview' | 'pinned'>('closed')
  const open = mode !== 'closed'
  const clear = (): void => clearTimeout(timer.current)
  const close = (): void => {
    clear()
    setMode('closed')
  }
  const restore = (): void => {
    close()
    trigger.current?.focus()
  }
  const leave = (): void => {
    clear()
    if (mode === 'preview')
      timer.current = setTimeout(
        () => setMode((current) => (current === 'preview' ? 'closed' : current)),
        250,
      )
  }
  useEffect(() => () => clearTimeout(timer.current), [])
  useDismissibleLayer({ open, refs: [trigger, panel], onDismiss: close, onEscape: restore })
  useLayoutEffect(() => {
    if (!open) return
    const position = (): void => {
      const anchor = trigger.current?.closest('.dsh-meter') ?? trigger.current
      const node = panel.current
      if (!anchor || !node) return
      const rect = anchor.getBoundingClientRect()
      node.style.left = Math.max(8, Math.min(rect.left, window.innerWidth - node.offsetWidth - 8)) + 'px'
      const bottom = Math.max(8, Math.min(window.innerHeight - rect.top, window.innerHeight - 220))
      node.style.bottom = bottom + 'px'
      node.style.maxHeight = Math.max(0, window.innerHeight - bottom - 8) + 'px'
    }
    position()
    window.addEventListener('resize', position)
    return () => window.removeEventListener('resize', position)
  }, [open])
  const title = t('costMeter.calendar')
  return (
    <>
      <button
        ref={trigger}
        className="dsh-meter__chart"
        type="button"
        aria-label={title}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        onMouseEnter={() => {
          clear()
          if (!open) timer.current = setTimeout(() => setMode('preview'), 2000)
        }}
        onMouseLeave={leave}
        onClick={(event) => {
          clear()
          if (mode === 'pinned') {
            close()
            return
          }
          setMode('pinned')
          if (event.detail === 0)
            requestAnimationFrame(() =>
              panel.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus(),
            )
        }}
      >
        <Icon name="chart" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            aria-label={title}
            className="dsh-usage"
            onMouseEnter={clear}
            onMouseLeave={leave}
            onPointerDown={() => setMode('pinned')}
            onFocus={() => setMode('pinned')}
          >
            <div className="dsh-usage__head">
              <strong>{title}</strong>
              <button
                type="button"
                className="dsh-icon-button"
                aria-label={t('common.close')}
                onClick={restore}
              >
                <Icon name="close" />
              </button>
            </div>
            <CalendarView {...props} />
          </div>,
          document.body,
        )}
    </>
  )
}
