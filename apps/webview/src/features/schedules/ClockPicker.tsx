import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'

import { useI18n } from '../../i18n.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { Icon } from '../../ui/Icon.js'

const HOURS: readonly number[] = Array.from({ length: 24 }, (_, value) => value)
const MINUTES: readonly number[] = Array.from({ length: 60 }, (_, value) => value)
const SECONDS: readonly number[] = MINUTES

interface ClockParts {
  readonly hour: number
  readonly minute: number
  readonly second: number
}

function twoDigits(value: number): string {
  return String(value).padStart(2, '0')
}

function readClock(value: string): ClockParts {
  const [hour, minute, second] = value.split(':')
  const part = (raw: string | undefined, limit: number): number => {
    if (raw === undefined || !/^[0-9]{1,2}$/u.test(raw)) return 0
    const numeric = Number(raw)
    return numeric <= limit ? numeric : 0
  }
  return { hour: part(hour, 23), minute: part(minute, 59), second: part(second, 59) }
}

function formatClock(parts: ClockParts): string {
  return `${twoDigits(parts.hour)}:${twoDigits(parts.minute)}:${twoDigits(parts.second)}`
}

function columnKeys(
  event: KeyboardEvent<HTMLDivElement>,
  values: readonly number[],
  current: number,
  onSelect: (value: number) => void,
): void {
  const active = Math.max(0, values.indexOf(current))
  let next: number
  switch (event.key) {
    case 'ArrowDown':
      next = (active + 1) % values.length
      break
    case 'ArrowUp':
      next = (active - 1 + values.length) % values.length
      break
    case 'Home':
      next = 0
      break
    case 'End':
      next = values.length - 1
      break
    default:
      return
  }
  const selected = values[next]
  if (selected === undefined) return
  event.preventDefault()
  onSelect(selected)
  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="option"]')[next]?.focus()
}

interface ClockColumnProps {
  readonly label: string
  readonly values: readonly number[]
  readonly value: number
  readonly onSelect: (value: number) => void
}

function ClockColumn({ label, values, value, onSelect }: ClockColumnProps): ReactElement {
  return (
    <div
      className="dsh-automation-clock__column"
      role="listbox"
      aria-label={label}
      aria-orientation="vertical"
      onKeyDown={(event) => columnKeys(event, values, value, onSelect)}
    >
      {values.map((part) => {
        const selected = part === value
        return (
          <button
            key={part}
            type="button"
            role="option"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className={`dsh-automation-clock__option${selected ? ' dsh-automation-clock__option--selected' : ''}`}
            onClick={() => onSelect(part)}
          >
            {twoDigits(part)}
          </button>
        )
      })}
    </div>
  )
}

export interface ClockPickerProps {
  readonly label: string
  /** Stored clock value; the trigger always presents `HH:MM:SS`. */
  readonly value: string
  /** Daily tasks keep seconds fixed at 00 and expose only the hour and minute columns. */
  readonly showSeconds?: boolean
  readonly disabled?: boolean
  readonly onChange: (value: string) => void
}

/** DSH-style clock popover with scrollable hour/minute/second columns. */
export function ClockPicker({
  label,
  value,
  showSeconds = true,
  disabled = false,
  onChange,
}: ClockPickerProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  if (disabled && open) setOpen(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const popupId = useId()
  const popupRef = useRef<HTMLDivElement>(null)
  const position = useViewportMenuPosition({
    open,
    anchorRef: triggerRef,
    menuRef: popupRef,
    fitHeight: true,
    refreshKey: showSeconds,
  })
  const parsed = readClock(value)
  const selected: ClockParts = { ...parsed, second: showSeconds ? parsed.second : 0 }
  const display = formatClock(selected)
  useDismissibleLayer({
    open,
    refs: [rootRef],
    onDismiss: () => setOpen(false),
    onEscape: () => {
      setOpen(false)
      triggerRef.current?.focus()
    },
  })
  useEffect(() => {
    if (!open) return
    const root = rootRef.current
    if (root === null) return
    for (const column of root.querySelectorAll<HTMLElement>('.dsh-automation-clock__column')) {
      const option = column.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]')
      if (option !== null) column.scrollTop = option.offsetTop
    }
    root
      .querySelector<HTMLButtonElement>('.dsh-automation-clock__column [role="option"][aria-selected="true"]')
      ?.focus()
  }, [open])
  const commit = (next: Partial<ClockParts>): void => {
    onChange(
      formatClock({ ...selected, ...next, second: showSeconds ? (next.second ?? selected.second) : 0 }),
    )
  }
  let popup
  if (open) {
    popup = (
      <div
        ref={popupRef}
        style={position}
        id={popupId}
        className="dsh-automation-clock__popup"
        role="dialog"
        aria-label={label}
      >
        <div className="dsh-automation-clock__columns">
          <ClockColumn
            label={t('automation.editor.hour')}
            values={HOURS}
            value={selected.hour}
            onSelect={(hour) => commit({ hour })}
          />
          <ClockColumn
            label={t('automation.editor.minute')}
            values={MINUTES}
            value={selected.minute}
            onSelect={(minute) => commit({ minute })}
          />
          {showSeconds && (
            <ClockColumn
              label={t('automation.editor.second')}
              values={SECONDS}
              value={selected.second}
              onSelect={(second) => commit({ second })}
            />
          )}
        </div>
      </div>
    )
  }
  return (
    <div className="dsh-automation-clock" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dsh-automation-clock__trigger"
        aria-label={`${label}: ${display}`}
        title={`${label}: ${display}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? popupId : undefined}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="dsh-automation-clock__value">{display}</span>
        <Icon name="clock" className="dsh-automation-clock__icon" />
      </button>
      {popup}
    </div>
  )
}
