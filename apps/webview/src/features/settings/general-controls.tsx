import { useState, type ReactElement } from 'react'
import type { DshSettingsSchema } from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
import {
  DSH_UI_SETTING_PATHS,
  MAX_CONVERSATION_FONT_SIZE_PX,
  MIN_CONVERSATION_FONT_SIZE_PX,
  findDshSettingsField,
  isConversationFontSizePx,
  legacyConversationFontSizePx,
  isPerformanceUsageMode,
  isTranscriptViewMode,
  type ConversationFontSize,
} from '../../app/ui-preferences.js'
import { SettingRow } from '../../components/common/SettingCard.js'
import { SegmentThumb } from '../../components/common/SegmentThumb.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { useI18n, type Translate } from '../../i18n.js'
import { formatSettingValue, settingValueAt } from './settings-values.js'

export type DshSettingsState =
  | { readonly status: 'loading' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'ready'; readonly snapshot: DshSettingsSnapshot }

/** A full-access confirmation waiting for the user, keyed by row path. */
export interface RiskPending {
  readonly path: string
  readonly value: string
}

const PERMISSION_DEFAULT_PATH = 'permission.defaultPreset'

/** Official General-section rows in upstream feature-slot order. A row renders
 * only when the DSH host schema advertises its field — the client never
 * fabricates a control for a namespace the host did not expose. */
export const GENERAL_SETTING_ROWS: readonly {
  readonly path: string
  readonly labelKey: string
  readonly hintKey: string
  readonly defaultValue?: string
}[] = [
  {
    path: PERMISSION_DEFAULT_PATH,
    labelKey: 'settings.permission.label',
    hintKey: 'settings.permission.hint',
  },
  {
    path: 'ui-chat.transcriptView',
    labelKey: 'settings.transcriptView.label',
    hintKey: 'settings.transcriptView.hint',
    defaultValue: 'standard',
  },
  {
    path: 'ui-chat.performanceUsage',
    labelKey: 'settings.performanceUsage.label',
    hintKey: 'settings.performanceUsage.hint',
    defaultValue: 'detailed',
  },
  {
    path: 'ui-conversation.busyEnter',
    labelKey: 'settings.enter.label',
    hintKey: 'settings.enter.hint',
    defaultValue: 'queue',
  },
]

export function renderCodingToolsSetting(
  snapshot: DshSettingsSnapshot,
  value: boolean | undefined,
  savingPath: string | undefined,
  snapshotFresh: boolean,
  onChange: (value: boolean) => void,
  t: Translate,
): ReactElement | null {
  const field = findDshSettingsField(snapshot, DSH_UI_SETTING_PATHS.codingTools)
  if (field?.type !== 'boolean' || !snapshot.schema.writable) return null
  const label = t('settings.codingTools.label')
  const saving = savingPath === DSH_UI_SETTING_PATHS.codingTools
  const enabled = value === true
  return (
    <SettingRow
      title={label}
      description={t('settings.codingTools.hint')}
      status={
        <>
          {field.restartRequired ? (
            <span className="dsh-setting-row__status-note" title={t('settings.restartTitle')}>
              {t('settings.restart')}
            </span>
          ) : null}
          {saving ? (
            <span className="dsh-setting-row__status-saving" role="status">
              {t('settings.saving')}
            </span>
          ) : null}
        </>
      }
      control={
        <button
          className="dsh-settings__switch"
          type="button"
          role="switch"
          aria-label={label}
          aria-checked={enabled}
          disabled={!snapshot.schema.writable || savingPath !== undefined || !snapshotFresh}
          onClick={() => onChange(!enabled)}
        >
          <span aria-hidden="true" />
        </button>
      }
    />
  )
}

export function renderFontSizeControl(
  localFontSize: ConversationFontSize,
  onLocalChange: (value: ConversationFontSize) => void,
  t: Translate,
): ReactElement {
  const pixels = legacyConversationFontSizePx(localFontSize)
  return <FontSizeSettingControl value={pixels} onCommit={onLocalChange} translate={t} />
}

interface FontSizeSettingControlProps {
  readonly value: number
  readonly onCommit: (value: number) => void
  readonly translate: Translate
}

function FontSizeSettingControl(props: FontSizeSettingControlProps): ReactElement {
  const [draft, setDraft] = useState<string>()

  const change = (raw: string): void => {
    const value = Number(raw)
    if (!isConversationFontSizePx(value)) {
      setDraft(raw)
      return
    }
    setDraft(undefined)
    if (value !== props.value) props.onCommit(value)
  }

  return (
    <div className="dsh-settings__number-control">
      <input
        className="dsh-settings__number-input"
        type="number"
        min={MIN_CONVERSATION_FONT_SIZE_PX}
        max={MAX_CONVERSATION_FONT_SIZE_PX}
        step={1}
        aria-label={props.translate('settings.conversationFontSize')}
        value={draft ?? String(props.value)}
        onChange={(event) => change(event.currentTarget.value)}
        onBlur={() => setDraft(undefined)}
      />
      <span>{props.translate('settings.pixels')}</span>
    </div>
  )
}

/** Id of the error line, so the input can name the reason it is rejected. */
export const SESSION_FILTER_ERROR_ID = 'dsh-session-filter-error'

/** The protocol payload cap, so an over-long list fails while typing. */
const SESSION_FILTER_MAX_LENGTH = 2000

export interface SessionFilterControlOptions {
  readonly value: string
  readonly disabled: boolean
  readonly saving: boolean
  readonly invalid: boolean
  readonly onCommit: (filter: string) => void
  readonly translate: Translate
}

export function renderSessionFilterControl(options: SessionFilterControlOptions): ReactElement {
  return <SessionFilterControl key={options.value} {...options} />
}

/**
 * Comma-separated fragments in the spelling the Host stores. Returns undefined
 * when the draft holds only separators or spaces: that is a typo, and committing
 * it would silently drop every fragment the user had.
 */
function normalizeFilterDraft(raw: string): string | undefined {
  const fragments = raw
    .split(',')
    .map((fragment) => fragment.trim().toLowerCase())
    .filter((fragment) => fragment !== '')
  // An empty box is the reader asking to list every Session. A box left holding
  // only spaces or separators is a typo: committing it would silently drop every
  // fragment that was there.
  if (fragments.length === 0) return raw === '' ? '' : undefined
  return fragments.join(',')
}

function SessionFilterControl(props: SessionFilterControlOptions): ReactElement {
  const [draft, setDraft] = useState(props.value)

  const commit = (): void => {
    const next = normalizeFilterDraft(draft)
    if (next === undefined) {
      setDraft(props.value)
      return
    }
    if (next === props.value) return
    props.onCommit(next)
  }

  return (
    <div className="dsh-settings__filter-control">
      <input
        className="dsh-settings__text-input"
        type="text"
        aria-label={props.translate('settings.sessionFilter.label')}
        aria-invalid={props.invalid || undefined}
        aria-describedby={props.invalid ? SESSION_FILTER_ERROR_ID : undefined}
        data-commit-on-close=""
        maxLength={SESSION_FILTER_MAX_LENGTH}
        value={draft}
        disabled={props.disabled}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
      {props.saving ? (
        <span className="dsh-setting-row__status-saving" role="status">
          {props.translate('settings.saving')}
        </span>
      ) : null}
    </div>
  )
}

interface GeneralSettingRowProps {
  readonly row: {
    readonly path: string
    readonly label: string
    readonly hint: string
    readonly defaultValue?: string
  }
  readonly fields: readonly DshSettingsSchema['fields'][number][]
  readonly values: Readonly<Record<string, unknown>>
  readonly writable: boolean
  readonly selectedValue?: string | undefined
  readonly saving: boolean
  readonly disabled: boolean
  readonly onPick: (value: string) => void
}

type GeneralSettingRowDefinition = (typeof GENERAL_SETTING_ROWS)[number]

/** Mirror of `GeneralSettingRow`'s own render guard: a row is visible when the
 * host schema advertises its field as a non-empty enum, minus the read-only
 * transcript rows the component suppresses. Keeping the predicate beside the
 * component lets the section state when it has nothing to show at all. */
function isGeneralRowVisible(snapshot: DshSettingsSnapshot, row: GeneralSettingRowDefinition): boolean {
  const field = snapshot.schema.fields.find((entry) => entry.path === row.path)
  if (field?.type !== 'enum' || (field.enumValues?.length ?? 0) === 0) return false
  return !(
    !snapshot.schema.writable &&
    (row.path === DSH_UI_SETTING_PATHS.transcriptView || row.path === DSH_UI_SETTING_PATHS.performanceUsage)
  )
}

export function visibleGeneralRows(snapshot: DshSettingsSnapshot): readonly GeneralSettingRowDefinition[] {
  return GENERAL_SETTING_ROWS.filter((row) => isGeneralRowVisible(snapshot, row))
}

/** Whether this card has any content beyond its title for this host schema. */
export function hasPreferencesContent(snapshot: DshSettingsSnapshot): boolean {
  return GENERAL_SETTING_ROWS.some((row) => isGeneralRowVisible(snapshot, row))
}

export function GeneralSettingRow(props: GeneralSettingRowProps): ReactElement | null {
  const { t } = useI18n()
  const field = props.fields.find((entry) => entry.path === props.row.path)
  if (
    !props.writable &&
    (props.row.path === DSH_UI_SETTING_PATHS.transcriptView ||
      props.row.path === DSH_UI_SETTING_PATHS.performanceUsage)
  )
    return null
  const options = field?.enumValues?.filter((option) => {
    if (props.row.path === DSH_UI_SETTING_PATHS.transcriptView) return isTranscriptViewMode(option)
    if (props.row.path === DSH_UI_SETTING_PATHS.performanceUsage) return isPerformanceUsageMode(option)
    return true
  })
  if (field?.type !== 'enum' || options === undefined || options.length === 0) return null
  const savedValue = settingValueAt(props.values, props.row.path)
  const normalizedSavedValue =
    props.row.path === DSH_UI_SETTING_PATHS.transcriptView
      ? savedValue === 'normal'
        ? 'standard'
        : savedValue === 'expanded'
          ? 'detailed'
          : savedValue
      : savedValue
  const candidate = props.selectedValue ?? normalizedSavedValue ?? props.row.defaultValue
  const currentLabel =
    typeof candidate === 'string' && options.includes(candidate)
      ? candidate
      : props.row.defaultValue !== undefined && options.includes(props.row.defaultValue)
        ? props.row.defaultValue
        : options[0]
  return (
    <SettingRow
      as="li"
      title={props.row.label}
      description={props.row.hint}
      status={
        <>
          {field.restartRequired ? (
            <span className="dsh-setting-row__status-note" title={t('settings.restartTitle')}>
              {t('settings.restart')}
            </span>
          ) : null}
          {props.saving ? (
            <span className="dsh-setting-row__status-saving" role="status">
              {t('settings.saving')}
            </span>
          ) : null}
        </>
      }
      control={
        props.row.path === PERMISSION_DEFAULT_PATH && currentLabel !== undefined ? (
          <div role="group" aria-label={props.row.label}>
            <SelectMenu
              label={formatSettingValue(currentLabel, t)}
              ariaLabel={props.row.label}
              title={props.row.label}
              value={currentLabel}
              options={options.map((value) => ({ value, label: formatSettingValue(value, t) }))}
              disabled={props.disabled}
              placement="below"
              onChange={(value) => {
                if (value !== currentLabel) props.onPick(value)
              }}
            />
          </div>
        ) : (
          <div className="dsh-settings__segment" role="group" aria-label={props.row.label}>
            <SegmentThumb activeKey={currentLabel} />
            {options.map((option) => (
              <button
                key={option}
                className={`dsh-settings__segment-item${
                  option === currentLabel ? ' dsh-settings__segment-item--active' : ''
                }`}
                type="button"
                aria-pressed={option === currentLabel}
                disabled={props.disabled}
                // The pressed segment already names the stored value: keep it in
                // the tab order and readable as "selected", with a no-op click.
                onClick={() => {
                  if (option !== currentLabel) props.onPick(option)
                }}
              >
                {formatSettingValue(option, t)}
              </button>
            ))}
          </div>
        )
      }
    />
  )
}
