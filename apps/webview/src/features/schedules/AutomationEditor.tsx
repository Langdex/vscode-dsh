import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import type { Automation } from '@dsh-vscode/domain'

import { useI18n } from '../../i18n.js'
import { SelectMenu, type SelectMenuOption } from '../../components/common/SelectMenu.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { Icon } from '../../ui/Icon.js'
import { formatAutomationNextRun } from './automation-format.js'
import {
  REPEAT_CHOICES,
  type EditorDraft,
  type EditorTarget,
  type RepeatChoice,
} from './automation-editor-model.js'
import { linkedSessionMessageKey, systemTimeZone } from './schedule-model.js'
import type { ScheduleSessionLink } from './session-link.js'
import { ClockPicker } from './ClockPicker.js'
import { TimeZonePicker } from './TimeZonePicker.js'

type IntervalUnit = 'second' | 'minute' | 'hour'

const UNIT_SECONDS: Record<IntervalUnit, number> = { second: 1, minute: 60, hour: 3600 }

/** The raw `every` timing is stored in seconds; the drawer edits it in a readable unit. */
function everyDisplay(value: string): { readonly unit: IntervalUnit; readonly amount: string } {
  const trimmed = value.trim()
  const seconds = Number(trimmed)
  if (!/^[1-9][0-9]*$/u.test(trimmed) || !Number.isSafeInteger(seconds))
    return { unit: 'minute', amount: value }
  if (seconds % 3600 === 0) return { unit: 'hour', amount: String(seconds / 3600) }
  if (seconds % 60 === 0) return { unit: 'minute', amount: String(seconds / 60) }
  return { unit: 'second', amount: String(seconds) }
}

function everyFromAmount(amount: string, unit: IntervalUnit): string {
  const trimmed = amount.trim()
  if (trimmed === '') return ''
  if (!/^[0-9]+$/u.test(trimmed)) return ''
  const seconds = Number(trimmed) * UNIT_SECONDS[unit]
  return Number.isSafeInteger(seconds) ? String(seconds) : ''
}

interface RepeatSelectProps {
  readonly value: RepeatChoice
  readonly everySeconds: string
  readonly disabled: boolean
  readonly onSelect: (choice: RepeatChoice) => void
  readonly onUnitChange: (unit: IntervalUnit) => void
}

function RepeatSelect({
  value,
  everySeconds,
  disabled,
  onSelect,
  onUnitChange,
}: RepeatSelectProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const listboxId = useId()
  const unit = everyDisplay(everySeconds).unit
  useDismissibleLayer({
    open,
    refs: [rootRef],
    onDismiss: () => setOpen(false),
    onEscape: () => {
      setOpen(false)
      triggerRef.current?.focus()
    },
  })
  const title = t('automation.editor.repeat')
  const triggerLabel =
    value === 'every' ? t(`automation.editor.everyUnit.${unit}`) : t(`automation.editor.repeat.${value}`)
  const closeToTrigger = (): void => {
    setOpen(false)
    triggerRef.current?.focus()
  }
  return (
    <div className="dsh-automation-repeat" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="dsh-automation-repeat__trigger"
        role="combobox"
        aria-label={`${title}: ${triggerLabel}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        title={`${title}: ${triggerLabel}`}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="dsh-automation-repeat__value">{triggerLabel}</span>
        <Icon name="chevron-down" className="dsh-automation-repeat__chevron" />
      </button>
      {open && (
        <div className="dsh-automation-repeat__menu">
          <div id={listboxId} className="dsh-automation-repeat__list" role="listbox" aria-label={title}>
            {REPEAT_CHOICES.map((choice) => {
              const selected = choice === value
              return (
                <button
                  key={choice}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  className={`dsh-automation-repeat__option${selected ? ' dsh-automation-repeat__option--selected' : ''}`}
                  onClick={() => {
                    onSelect(choice)
                    closeToTrigger()
                  }}
                >
                  <span>{t(`automation.editor.repeat.${choice}`)}</span>
                  {selected && <Icon name="check" />}
                </button>
              )
            })}
          </div>
          {value === 'every' && (
            <div
              className="dsh-automation-repeat__units"
              role="group"
              aria-label={t('automation.editor.unitLabel')}
            >
              {(['minute', 'hour'] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`dsh-automation-repeat__unit${unit === option ? ' dsh-automation-repeat__unit--active' : ''}`}
                  aria-pressed={unit === option}
                  onClick={() => {
                    onUnitChange(option)
                    closeToTrigger()
                  }}
                >
                  {t(`automation.editor.everyUnit.${option}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

interface StepperProps {
  readonly label: string
  readonly value: string
  readonly min: number
  readonly max?: number
  readonly suffix?: string
  readonly disabled: boolean
  readonly onChange: (value: string) => void
}

function Stepper({ label, value, min, max, suffix, disabled, onChange }: StepperProps): ReactElement {
  const { t } = useI18n()
  const numeric = Number(value.trim())
  const valid = /^[1-9][0-9]*$/u.test(value.trim()) && Number.isSafeInteger(numeric)
  const limit = max ?? Number.MAX_SAFE_INTEGER
  const move = (direction: -1 | 1): void => {
    const base = valid ? numeric : min
    const next = Math.min(limit, Math.max(min, base + direction))
    onChange(String(next))
  }
  return (
    <div className="dsh-automation-stepper" role="group" aria-label={label}>
      <button
        type="button"
        className="dsh-automation-stepper__button"
        aria-label={t('automation.editor.decrease', { label })}
        disabled={disabled || (valid && numeric <= min)}
        onClick={() => move(-1)}
      >
        <span aria-hidden="true">−</span>
      </button>
      <input
        className="dsh-automation-stepper__input"
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={limit}
        aria-valuenow={valid ? numeric : undefined}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
      {suffix !== undefined && <span className="dsh-automation-stepper__suffix">{suffix}</span>}
      <button
        type="button"
        className="dsh-automation-stepper__button"
        aria-label={t('automation.editor.increase', { label })}
        disabled={disabled || (valid && numeric >= limit)}
        onClick={() => move(1)}
      >
        <Icon name="add" />
      </button>
    </div>
  )
}

export interface AutomationEditorProps {
  readonly editing: Automation | 'new'
  readonly draft: EditorDraft
  readonly workspaces: readonly { readonly id: string; readonly name: string }[]
  readonly workspaceId: string
  readonly busy: boolean
  readonly dirty: boolean
  readonly getLinkedSession: (sessionId: string) => ScheduleSessionLink
  readonly prepareLinkedSession?: ((sessionId: string) => void) | undefined
  readonly onOpenLinkedSession: (sessionId: string) => void
  readonly onChange: (draft: EditorDraft) => void
  readonly onWorkspaceChange: (workspaceId: string) => void
  readonly onSubmit: () => void
  readonly onDiscard: () => void
}

/** The create/edit task drawer, mirroring the DSH task fields and scheduling controls. */
export function AutomationEditor({
  editing,
  draft,
  workspaces,
  workspaceId,
  busy,
  dirty,
  getLinkedSession,
  prepareLinkedSession,
  onOpenLinkedSession,
  onChange,
  onWorkspaceChange,
  onSubmit,
  onDiscard,
}: AutomationEditorProps): ReactElement {
  const { t, locale } = useI18n()
  const systemZone = useMemo(() => systemTimeZone(), [])
  const scheduleHeadingId = useId()
  const update = (patch: Partial<EditorDraft>): void => onChange({ ...draft, ...patch })
  const targetOptions: readonly EditorTarget[] =
    editing !== 'new' && editing.target === 'session' && editing.sessionId !== undefined
      ? ['session', 'new_once', 'new']
      : ['new_once', 'new']
  const targetLabel = (target: EditorTarget): string =>
    target === 'session'
      ? t('automation.editor.targetSession')
      : target === 'new'
        ? t('automation.targetNew')
        : t('automation.targetNewOnce')
  const targetOption = (target: EditorTarget): SelectMenuOption =>
    target === 'session'
      ? { value: target, label: targetLabel(target) }
      : {
          value: target,
          label: targetLabel(target),
          description: t(target === 'new' ? 'automation.targetNewHelp' : 'automation.targetNewOnceHelp'),
        }
  const nextRun =
    editing !== 'new' && editing.status === 'active'
      ? formatAutomationNextRun(editing.record.scheduledAt, locale, t)
      : undefined
  const heading = editing === 'new' ? t('automation.create') : draft.title.trim() || editing.record.title
  const incomplete = editing === 'new' && (draft.title.trim() === '' || draft.prompt.trim() === '')
  const needsWorkspace = draft.target !== 'session' && workspaceId === ''
  const canSave = dirty && !incomplete && !needsWorkspace
  const boundSessionId = editing !== 'new' ? editing.sessionId : undefined
  const linkedSession = boundSessionId !== undefined ? getLinkedSession(boundSessionId) : undefined
  useEffect(() => {
    if (boundSessionId !== undefined && linkedSession?.status === 'missing')
      prepareLinkedSession?.(boundSessionId)
  }, [boundSessionId, linkedSession?.status, prepareLinkedSession])
  const display = everyDisplay(draft.everySeconds)
  const changeRepeat = (repeat: RepeatChoice): void => update({ repeat })
  const changeEveryUnit = (unit: IntervalUnit): void => {
    const current = display.amount
    const count = /^[1-9][0-9]*$/u.test(current.trim()) ? Number(current) : 1
    update({ repeat: 'every', everySeconds: String(count * UNIT_SECONDS[unit]) })
  }
  const changeTime = (value: string): void => {
    update({ time: value })
  }
  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (!busy && canSave) onSubmit()
  }
  return (
    <form className="dsh-automation-editor" onSubmit={submit} noValidate>
      <header className="dsh-automation-editor__heading">
        <h2>{heading}</h2>
        {nextRun !== undefined && (
          <p className="dsh-automation-editor__subtitle">
            {t('automation.editor.nextRun', { time: nextRun.absolute, relative: nextRun.relative })}
          </p>
        )}
      </header>
      <label className="dsh-automation-editor__field">
        <span className="dsh-automation-editor__field-label">{t('automation.editor.name')}</span>
        <input
          className="dsh-automation-editor__input"
          type="text"
          value={draft.title}
          maxLength={120}
          aria-required={true}
          disabled={busy}
          onChange={(event) => update({ title: event.target.value })}
        />
      </label>
      <label className="dsh-automation-editor__field">
        <span className="dsh-automation-editor__field-label">{t('automation.editor.prompt')}</span>
        <textarea
          className="dsh-automation-editor__textarea"
          rows={4}
          value={draft.prompt}
          aria-required={true}
          disabled={busy}
          onChange={(event) => update({ prompt: event.target.value })}
        />
      </label>
      <div className="dsh-automation-editor__rows">
        <div className="dsh-automation-editor__row">
          <span className="dsh-automation-editor__label">{t('automation.target')}</span>
          <SelectMenu
            className="dsh-automation-editor__select"
            density="regular"
            menuMode="overlay"
            placement="below"
            label={targetLabel(draft.target)}
            ariaLabel={t('automation.target')}
            title={t('automation.target')}
            value={draft.target}
            options={targetOptions.map(targetOption)}
            disabled={busy}
            onChange={(value) => update({ target: value as EditorTarget })}
          />
        </div>
        {draft.target !== 'session' && (
          <div className="dsh-automation-editor__row">
            <span className="dsh-automation-editor__label">{t('automation.editor.workspace')}</span>
            <SelectMenu
              className="dsh-automation-editor__select"
              density="regular"
              menuMode="overlay"
              placement="below"
              label={
                workspaces.find((workspace) => workspace.id === workspaceId)?.name ??
                (workspaceId ? t('automation.deletedWorkspace') : t('automation.editor.workspacePlaceholder'))
              }
              ariaLabel={t('automation.editor.workspace')}
              title={t('automation.editor.workspace')}
              value={workspaceId}
              options={workspaces.map((workspace) => ({ value: workspace.id, label: workspace.name }))}
              disabled={busy || workspaces.length === 0}
              onChange={onWorkspaceChange}
            />
          </div>
        )}
        {editing !== 'new' && (
          <div className="dsh-automation-editor__row dsh-automation-editor__linked">
            <span className="dsh-automation-editor__label">{t('automation.editor.linkedSession')}</span>
            {boundSessionId === undefined || linkedSession === undefined ? (
              <span className="dsh-automation-editor__linked-state">
                {t('automation.editor.pendingSession')}
              </span>
            ) : linkedSession.status === 'available' ? (
              <button
                type="button"
                className="dsh-automation-editor__session"
                title={t('schedules.linkedSession.label', { title: linkedSession.title })}
                disabled={busy}
                onClick={() => onOpenLinkedSession(boundSessionId)}
              >
                <Icon name="session" />
                <span>{linkedSession.title}</span>
              </button>
            ) : (
              <span className="dsh-automation-editor__linked-state">
                {t(linkedSessionMessageKey(linkedSession))}
                {linkedSession.status === 'error' && linkedSession.retryable && prepareLinkedSession && (
                  <button type="button" disabled={busy} onClick={() => prepareLinkedSession(boundSessionId)}>
                    {t('schedules.retry')}
                  </button>
                )}
              </span>
            )}
          </div>
        )}
      </div>
      <section className="dsh-automation-editor__schedule" aria-labelledby={scheduleHeadingId}>
        <h3 id={scheduleHeadingId}>{t('automation.editor.runTime')}</h3>
        <div className="dsh-automation-editor__rows dsh-automation-editor__timing">
          <div className="dsh-automation-editor__row">
            <span className="dsh-automation-editor__label">{t('automation.editor.repeat')}</span>
            <RepeatSelect
              value={draft.repeat}
              everySeconds={draft.everySeconds}
              disabled={busy}
              onSelect={changeRepeat}
              onUnitChange={changeEveryUnit}
            />
          </div>
          {draft.repeat === 'after' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.afterDelay')}</span>
              <Stepper
                label={t('automation.editor.afterDelay')}
                value={draft.afterSeconds}
                min={1}
                suffix={t('automation.editor.seconds')}
                disabled={busy}
                onChange={(afterSeconds) => update({ afterSeconds })}
              />
            </div>
          )}
          {draft.repeat === 'every' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.interval')}</span>
              <Stepper
                label={t('automation.editor.interval')}
                value={display.amount}
                min={1}
                disabled={busy}
                onChange={(amount) => update({ everySeconds: everyFromAmount(amount, display.unit) })}
              />
            </div>
          )}
          {(draft.repeat === 'minutely' ||
            draft.repeat === 'hourly' ||
            draft.repeat === 'daily' ||
            draft.repeat === 'weekly' ||
            draft.repeat === 'monthly') && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.interval')}</span>
              <Stepper
                label={t('automation.editor.interval')}
                value={draft.interval}
                min={1}
                disabled={busy}
                onChange={(interval) => update({ interval })}
              />
            </div>
          )}
          {draft.repeat === 'once' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.date')}</span>
              <input
                className="dsh-automation-editor__native dsh-automation-editor__native--date"
                type="date"
                aria-label={t('automation.editor.date')}
                value={draft.date}
                disabled={busy}
                onChange={(event) => update({ date: event.target.value })}
              />
            </div>
          )}
          {draft.repeat === 'weekly' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.weekdays')}</span>
              <div
                className="dsh-automation-weekdays"
                role="group"
                aria-label={t('automation.editor.weekdays')}
              >
                {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                  const selected = draft.weekdays.includes(day)
                  return (
                    <button
                      key={day}
                      type="button"
                      className={`dsh-automation-weekdays__day${selected ? ' dsh-automation-weekdays__day--selected' : ''}`}
                      aria-label={t(`schedules.weekday.${day}`)}
                      aria-pressed={selected}
                      disabled={busy}
                      onClick={() =>
                        update({
                          weekdays: selected
                            ? draft.weekdays.filter((candidate) => candidate !== day)
                            : [...draft.weekdays, day].sort((left, right) => left - right),
                        })
                      }
                    >
                      {t(`automation.editor.weekdayShort.${day}`)}
                    </button>
                  )
                })}
              </div>
            </div>
          )}
          {draft.repeat === 'monthly' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.monthDay')}</span>
              <Stepper
                label={t('automation.editor.monthDay')}
                value={draft.monthDay}
                min={1}
                max={31}
                disabled={busy}
                onChange={(monthDay) => update({ monthDay })}
              />
            </div>
          )}
          {draft.repeat === 'cron' && (
            <div className="dsh-automation-editor__row">
              <label className="dsh-automation-editor__label" htmlFor={`${scheduleHeadingId}-cron`}>
                {t('automation.editor.cronExpression')}
              </label>
              <input
                id={`${scheduleHeadingId}-cron`}
                className="dsh-automation-editor__cron"
                type="text"
                value={draft.cronExpression}
                spellCheck={false}
                autoComplete="off"
                aria-label={t('automation.editor.cronExpression')}
                disabled={busy}
                onChange={(event) => update({ cronExpression: event.target.value })}
              />
            </div>
          )}
          {(draft.repeat === 'once' ||
            draft.repeat === 'daily' ||
            draft.repeat === 'weekly' ||
            draft.repeat === 'monthly') && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.time')}</span>
              <ClockPicker
                label={t('automation.editor.time')}
                value={draft.time}
                showSeconds={draft.repeat !== 'daily'}
                disabled={busy}
                onChange={changeTime}
              />
            </div>
          )}
          {draft.repeat !== 'after' && draft.repeat !== 'every' && (
            <div className="dsh-automation-editor__row">
              <span className="dsh-automation-editor__label">{t('automation.editor.timeZone')}</span>
              <TimeZonePicker
                value={draft.timeZone}
                systemZone={systemZone}
                disabled={busy}
                onChange={(timeZone) => update({ timeZone })}
              />
            </div>
          )}
        </div>
      </section>
      <footer className="dsh-automation-editor__footer">
        {dirty && (
          <span className="dsh-automation-editor__unsaved" role="status">
            {t('automation.editor.unsaved')}
          </span>
        )}
        <div className="dsh-automation-editor__footer-actions">
          <button type="button" className="dsh-automation-editor__discard" onClick={onDiscard}>
            {t('automation.editor.discard')}
          </button>
          <button
            type="submit"
            className="dsh-schedule-panel__primary dsh-automation-editor__save"
            disabled={busy || !canSave}
          >
            {t(editing === 'new' ? 'automation.editor.create' : 'automation.editor.save')}
          </button>
        </div>
      </footer>
    </form>
  )
}
