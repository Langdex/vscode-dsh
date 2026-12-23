import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import { useI18n, type Locale } from '../../i18n.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { Icon } from '../../ui/Icon.js'

export interface TimeZoneChoice {
  readonly value: string
  readonly label: string
  readonly baseLabel: string
  readonly search: string
}

function localizedPart(
  locale: Locale,
  timeZone: string,
  name: 'longOffset' | 'longGeneric' | 'long',
): string {
  try {
    const formatter = new Intl.DateTimeFormat(locale === 'zh' ? 'zh-CN' : 'en-US', {
      timeZone,
      timeZoneName: name,
      year: name === 'longOffset' ? undefined : 'numeric',
    })
    return formatter.formatToParts(new Date()).find((part) => part.type === 'timeZoneName')?.value ?? ''
  } catch {
    return ''
  }
}

/** Render `UTC+08:00 · 中国标准时间` for one IANA zone in the active locale. */
export function timeZoneBaseLabel(timeZone: string, locale: Locale): string {
  const offset = localizedPart(locale, timeZone, 'longOffset').replace(/^GMT/u, 'UTC')
  const generic = localizedPart(locale, timeZone, 'longGeneric')
  const name =
    generic === '' || /^(?:GMT|UTC)[+-]?[0-9:]*$/u.test(generic)
      ? localizedPart(locale, timeZone, 'long')
      : generic
  if (offset === '') return timeZone
  return name === '' || name === offset || name.startsWith('GMT') ? offset : `${offset} · ${name}`
}

function supportedZones(): readonly string[] {
  try {
    const zones = Intl.supportedValuesOf('timeZone')
    return ['UTC', ...zones.filter((zone) => zone !== 'UTC')]
  } catch {
    return ['UTC', 'Asia/Shanghai', 'Asia/Tokyo', 'Europe/London', 'America/New_York', 'America/Los_Angeles']
  }
}

/** Localized zone choices with an index for offsets, IANA identifiers and city names. */
export function timeZoneChoices(locale: Locale, systemZone: string): readonly TimeZoneChoice[] {
  const suffix = locale === 'zh' ? '（系统）' : ' (system)'
  return supportedZones().map((value) => {
    const baseLabel = timeZoneBaseLabel(value, locale)
    const label = value === systemZone ? `${baseLabel}${suffix}` : baseLabel
    const city = value.slice(value.lastIndexOf('/') + 1).replaceAll('_', ' ')
    const search = `${label} ${value} ${value.replaceAll(/[_/]/gu, ' ')} ${city}`.toLowerCase()
    return { value, label, baseLabel, search }
  })
}

export interface TimeZonePickerProps {
  readonly value: string
  readonly systemZone: string
  readonly disabled?: boolean
  readonly onChange: (timeZone: string) => void
}

/** Searchable IANA zone dropdown; the selected zone stays first when the panel opens. */
export function TimeZonePicker({
  value,
  systemZone,
  disabled = false,
  onChange,
}: TimeZonePickerProps): ReactElement {
  const { t, locale } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listboxId = useId()
  const choices = useMemo(() => (open ? timeZoneChoices(locale, systemZone) : []), [locale, open, systemZone])
  const currentBase = timeZoneBaseLabel(value, locale)
  const currentLabel =
    value === systemZone ? `${currentBase}${locale === 'zh' ? '（系统）' : ' (system)'}` : currentBase
  const normalized = query.trim().toLowerCase()
  const filtered = useMemo(() => {
    const matched =
      normalized === '' ? choices : choices.filter((choice) => choice.search.includes(normalized))
    const selected = matched.filter((choice) => choice.value === value)
    return [...selected, ...matched.filter((choice) => choice.value !== value)]
  }, [choices, normalized, value])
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
    if (open) searchRef.current?.focus()
  }, [open])
  const close = (): void => {
    setOpen(false)
    setQuery('')
    triggerRef.current?.focus()
  }
  const select = (next: string): void => {
    onChange(next)
    close()
  }
  const title = t('automation.editor.timeZone')
  return (
    <div className="dsh-automation-zone" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dsh-automation-zone__trigger"
        role="combobox"
        aria-label={`${title}: ${currentLabel}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={`${title}: ${currentLabel}`}
        disabled={disabled}
        onClick={() => {
          if (open) close()
          else setOpen(true)
        }}
      >
        <span className="dsh-automation-zone__value">{currentLabel}</span>
        <Icon name="chevron-down" className="dsh-automation-zone__chevron" />
      </button>
      {open && (
        <div className="dsh-automation-zone__popup">
          <label className="dsh-automation-zone__search">
            <Icon name="search" />
            <input
              ref={searchRef}
              type="search"
              value={query}
              aria-label={t('automation.editor.timeZoneSearch')}
              placeholder={t('automation.editor.timeZoneSearch')}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  close()
                } else if (event.key === 'Enter') {
                  event.preventDefault()
                  if (filtered[0] !== undefined) select(filtered[0].value)
                }
              }}
            />
          </label>
          <div id={listboxId} className="dsh-automation-zone__list" role="listbox" aria-label={title}>
            {filtered.map((choice) => {
              const selected = choice.value === value
              return (
                <button
                  key={choice.value}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className="dsh-automation-zone__option"
                  onClick={() => select(choice.value)}
                >
                  <span>{choice.label}</span>
                  {selected && <Icon name="check" />}
                </button>
              )
            })}
            {filtered.length === 0 && (
              <p className="dsh-automation-zone__empty" role="status">
                {t('automation.editor.timeZoneEmpty')}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
