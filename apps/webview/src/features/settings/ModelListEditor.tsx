import { useId, useRef, useState, type ReactElement } from 'react'
import {
  AppError,
  type AppErrorCode,
  type DiscoveredModel,
  type ModelDescriptor,
  type ModelDiscoveryInput,
  type ModelInputModality,
} from '@dsh-vscode/domain'
import { publicProtocolErrorCode } from '../../app/protocol-client.js'
import { formatDshError } from '../../app/friendly-error.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { ModalWrapper } from '../../components/common/PopoverCard.js'
import { Icon } from '../../ui/Icon.js'
import { useI18n } from '../../i18n.js'
import { ModelReasoningEfforts } from './ModelReasoningEfforts.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'

/** A model draft keeps fields the host may add even when this UI does not edit them. */
export interface EditableModel {
  readonly id: string
  readonly name?: string
  readonly contextWindow?: number
  readonly maxTokens?: number
  readonly input?: readonly ModelInputModality[]
  readonly inputModalities?: readonly ModelInputModality[]
  readonly [key: string]: unknown
}

type ModelPatch = {
  readonly id?: string | undefined
  readonly name?: string | undefined
  readonly contextWindow?: number | undefined
  readonly maxTokens?: number | undefined
  readonly [key: string]: unknown
}
type CapacityField = 'contextWindow' | 'maxTokens'
type InputField = 'input' | 'inputModalities'

interface ModelDraftRow {
  readonly key: number
  readonly model: EditableModel
}

export interface ModelListEditorProps {
  readonly models: readonly EditableModel[]
  readonly newModelInput?: readonly ModelInputModality[] | undefined
  readonly inputField?: InputField
  readonly catalogModels?: readonly ModelDescriptor[]
  readonly providerDefaultInput?: readonly ModelInputModality[]
  /** Levels the schema accepts as `reasoningEfforts` keys; absent hides the control. */
  readonly reasoningLevels?: readonly string[] | undefined
  /** Whether the route's protocol accepts only {@link reasoningLevels}, each sent under its own name. */
  readonly reasoningLevelsOnly?: boolean | undefined
  readonly writable: boolean
  readonly saving: boolean
  readonly showSave?: boolean
  readonly discoveryInput: Omit<ModelDiscoveryInput, 'apiKey'>
  readonly onChange?: (models: readonly EditableModel[]) => void
  readonly onSave: (models: readonly EditableModel[]) => Promise<void>
  readonly onDiscover: (input: Omit<ModelDiscoveryInput, 'apiKey'>) => Promise<readonly DiscoveredModel[]>
  readonly discoveryDisabled?: boolean
  readonly validationError?: string | undefined
}

const CAPACITY_PATTERN = /^(\d+(?:\.\d+)?)([km])?$/iu

const DISCOVERY_ERROR_MESSAGES: Readonly<Record<string, string | undefined>> = {
  MODEL_DISCOVERY_MISSING_KEY: 'settings.discoveryMissingKey',
  MODEL_DISCOVERY_AUTH_FAILED: 'settings.discoveryAuthFailed',
  MODEL_DISCOVERY_ENDPOINT_NOT_FOUND: 'settings.discoveryEndpointNotFound',
  MODEL_DISCOVERY_RATE_LIMITED: 'settings.discoveryRateLimited',
  MODEL_DISCOVERY_UNREACHABLE: 'settings.discoveryUnreachable',
  MODEL_DISCOVERY_TIMEOUT: 'settings.discoveryTimeout',
  MODEL_DISCOVERY_SERVICE_ERROR: 'settings.discoveryServiceError',
  BACKEND_UNREACHABLE: 'settings.discoveryDisconnected',
  NO_RUNNING_INSTANCE: 'settings.discoveryDisconnected',
  AUTH_REQUIRED: 'settings.discoveryDisconnected',
  BACKEND_BUSY: 'settings.discoveryBusy',
  CAPABILITY_UNAVAILABLE: 'settings.discoveryUnsupported',
  FEATURE_DISABLED: 'settings.discoveryUnsupported',
  INVALID_CONFIGURATION: 'settings.discoveryInvalidConfiguration',
  PERMISSION_DENIED: 'settings.discoveryPermissionDenied',
  PROTOCOL_ERROR: 'settings.discoveryInvalidResponse',
  REQUEST_CANCELLED: 'settings.discoveryCancelled',
} satisfies Partial<Record<AppErrorCode, string>>

export function ModelListEditor(props: ModelListEditorProps): ReactElement {
  const { t } = useI18n()
  const advancedId = useId()
  const inputField = props.inputField ?? 'inputModalities'
  // A draft row keeps its identity even while its model ID is blank or being edited.
  const [draft, setDraft] = useState<ModelDraftRow[]>(() =>
    props.models.map((model, key) => ({ key, model: copyModel(model) })),
  )
  const nextRowKey = useRef(props.models.length)
  const [expanded, setExpanded] = useState<ReadonlySet<number>>(new Set())
  const [editingCapacity, setEditingCapacity] = useState<ReadonlyMap<string, string>>(new Map())
  const [discovering, setDiscovering] = useState(false)
  const [candidates, setCandidates] = useState<readonly DiscoveredModel[] | undefined>(undefined)
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set())
  const [error, setError] = useState<string | undefined>(undefined)
  const [saved, setSaved] = useState(false)

  const replaceDraft = (next: ModelDraftRow[]): void => {
    setSaved(false)
    setDraft(next)
    props.onChange?.(next.map(({ model }) => copyModel(model)))
  }

  /** Replace one row whole, so deleting an optional field actually removes it. */
  const replace = (index: number, model: EditableModel): void => {
    replaceDraft(draft.map((row, at) => (at === index ? { ...row, model } : row)))
  }

  const update = (index: number, patch: ModelPatch): void => {
    const row = draft[index]
    if (row !== undefined) replace(index, applyPatch(row.model, patch))
  }

  const remove = (index: number): void => {
    replaceDraft(draft.filter((_row, at) => at !== index))
    setExpanded((current) => shiftIndexes(current, index))
    setEditingCapacity((current) => shiftCapacityBuffers(current, index))
  }

  const appendModels = (models: readonly EditableModel[]): void => {
    const rows = models.map((model) => ({ key: nextRowKey.current++, model }))
    replaceDraft([...draft, ...rows])
  }

  const discover = async (): Promise<void> => {
    setDiscovering(true)
    setError(undefined)
    try {
      const found = await props.onDiscover(props.discoveryInput)
      if (found.length === 0) {
        setCandidates(undefined)
        setError(t('settings.noDiscoveredModels'))
        return
      }
      const known = new Set(draft.map(({ model }) => model.id.trim()).filter((id) => id !== ''))
      setCandidates(found)
      setPicked(new Set(found.filter((model) => !known.has(model.id)).map((model) => model.id)))
    } catch (reason: unknown) {
      const code = reason instanceof AppError ? reason.code : publicProtocolErrorCode(reason)
      const messageKey = code === undefined ? undefined : DISCOVERY_ERROR_MESSAGES[code]
      setError(t(messageKey ?? 'settings.discoveryFailed'))
    } finally {
      setDiscovering(false)
    }
  }

  const closeCandidates = (): void => {
    setCandidates(undefined)
    setPicked(new Set())
    // The dialog is `aria-modal`, so hand the keyboard back to the button that
    // opened it instead of dropping focus on the body.
    discoverTriggerRef.current?.focus()
  }

  const pickerRef = useRef<HTMLElement>(null)
  const discoverTriggerRef = useRef<HTMLButtonElement>(null)
  useDismissibleLayer({
    open: candidates !== undefined,
    refs: [pickerRef],
    onDismiss: closeCandidates,
  })

  const adopt = (): void => {
    if (candidates === undefined) return
    const existing = new Set(draft.map(({ model }) => model.id.trim()))
    const additions = candidates
      .filter((model) => picked.has(model.id) && !existing.has(model.id))
      .map((model) => ({
        id: model.id,
        ...(model.label === model.id ? {} : { name: model.label }),
        ...(model.contextWindow === undefined ? {} : { contextWindow: model.contextWindow }),
        ...(model.maxTokens === undefined ? {} : { maxTokens: model.maxTokens }),
        ...(model.inputModalities === undefined ? {} : { [inputField]: [...model.inputModalities] }),
      }))
    appendModels(additions)
    closeCandidates()
  }

  const save = async (): Promise<void> => {
    setError(undefined)
    const models = draft.map(({ model }) => model)
    const failure = validateDraft(models, editingCapacity, inputField)
    if (failure !== undefined) {
      setError(
        failure.kind === 'id'
          ? t('settings.modelIdRequired')
          : failure.kind === 'capacity'
            ? t('settings.invalidCapacity', { field: t(`settings.${failure.field}`) })
            : t('settings.modelInputRequired'),
      )
      return
    }
    setSaved(false)
    try {
      await props.onSave(models.map((model) => normalizeModel(model, inputField)))
      setEditingCapacity(new Map())
      setSaved(true)
    } catch (reason: unknown) {
      setError(formatDshError(reason, t, t('settings.updateFailed')))
    }
  }

  return (
    <section className="dsh-settings__model-editor" aria-label={t('settings.modelsEditor')}>
      <div className="dsh-settings__model-editor-head">
        <strong>{t('settings.modelsEditor')}</strong>
        <div className="dsh-settings__model-editor-actions">
          <button
            ref={discoverTriggerRef}
            className="dsh-button dsh-button--ghost dsh-button--compact"
            type="button"
            disabled={!props.writable || props.saving || discovering || props.discoveryDisabled === true}
            onClick={() => void discover()}
          >
            <Icon name="refresh" />
            {discovering ? t('settings.fetchingModels') : t('settings.fetchModels')}
          </button>
        </div>
      </div>
      {draft.length === 0 ? <p className="dsh-settings__empty">{t('settings.noConfiguredModels')}</p> : null}
      <ul className="dsh-settings__editable-models">
        {draft.map(({ key, model }, index) => {
          const open = expanded.has(index)
          const panelId = `${advancedId}-${String(key)}`
          const selectedInput = explicitInputTypes(model, inputField) ?? inheritedInputTypes(model, props)
          return (
            <li key={key} className="dsh-settings__editable-model">
              <div className="dsh-settings__editable-model-row">
                <label>
                  <span>{t('settings.modelId')}</span>
                  <input
                    type="text"
                    value={model.id}
                    placeholder={t('settings.modelId')}
                    maxLength={256}
                    disabled={!props.writable || props.saving}
                    onChange={(event) => update(index, { id: event.target.value })}
                  />
                </label>
                <label>
                  <span>{t('settings.modelName')}</span>
                  <input
                    type="text"
                    value={model.name ?? ''}
                    placeholder={t('settings.modelName')}
                    maxLength={512}
                    disabled={!props.writable || props.saving}
                    onChange={(event) => update(index, { name: emptyToUndefined(event.target.value) })}
                  />
                </label>
                <div className="dsh-settings__editable-model-actions">
                  <button
                    className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__model-disclosure"
                    type="button"
                    aria-label={t('settings.modelAdvanced')}
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => toggleIndex(setExpanded, index)}
                  >
                    {t('settings.modelAdvancedShort')}
                    <Icon name="chevron-down" />
                  </button>
                  <button
                    className="dsh-icon-button"
                    type="button"
                    aria-label={t('settings.removeModel', { id: model.id || String(index + 1) })}
                    title={t('settings.removeModelTitle')}
                    disabled={!props.writable || props.saving}
                    onClick={() => remove(index)}
                  >
                    <Icon name="trash" />
                  </button>
                </div>
              </div>
              <SettingsDisclosure id={panelId} open={open}>
                {open ? (
                  <div className="dsh-settings__model-advanced">
                    <CapacityInput
                      field="contextWindow"
                      value={capacityText(model, index, 'contextWindow', editingCapacity)}
                      disabled={!props.writable || props.saving}
                      onChange={(value) => {
                        setEditingCapacity((current) =>
                          new Map(current).set(bufferKey(index, 'contextWindow'), value),
                        )
                        update(index, { contextWindow: parseCapacity(value) })
                      }}
                    />
                    <CapacityInput
                      field="maxTokens"
                      value={capacityText(model, index, 'maxTokens', editingCapacity)}
                      disabled={!props.writable || props.saving}
                      onChange={(value) => {
                        setEditingCapacity((current) =>
                          new Map(current).set(bufferKey(index, 'maxTokens'), value),
                        )
                        update(index, { maxTokens: parseCapacity(value) })
                      }}
                    />
                    <fieldset className="dsh-settings__model-input-types">
                      <legend>{t('settings.inputTypes')}</legend>
                      <div className="dsh-settings__model-input-options">
                        {(['text', 'image'] as const).map((modality) => (
                          <label key={modality}>
                            <input
                              type="checkbox"
                              checked={selectedInput.includes(modality)}
                              disabled={
                                !props.writable ||
                                props.saving ||
                                (selectedInput.length === 1 && selectedInput.includes(modality))
                              }
                              onChange={(event) => {
                                const next = new Set(selectedInput)
                                if (event.currentTarget.checked) next.add(modality)
                                else next.delete(modality)
                                if (next.size === 0) {
                                  setError(t('settings.modelInputRequired'))
                                  return
                                }
                                const values = (['text', 'image'] as const).filter((value) => next.has(value))
                                const patch: Record<string, unknown> = { [inputField]: values }
                                if (inputField === 'inputModalities' && !next.has('image')) {
                                  patch.imagePixelBudget = undefined
                                  patch.imageMaxBytes = undefined
                                }
                                setError(undefined)
                                update(index, patch)
                              }}
                            />
                            {t(modality === 'text' ? 'settings.inputText' : 'settings.inputImage')}
                          </label>
                        ))}
                      </div>
                    </fieldset>
                    {props.reasoningLevels === undefined || props.reasoningLevels.length === 0 ? null : (
                      <ModelReasoningEfforts
                        model={model}
                        levels={props.reasoningLevels}
                        levelsOnly={props.reasoningLevelsOnly === true}
                        position={index + 1}
                        disabled={!props.writable || props.saving}
                        t={t}
                        onChange={(next) => replace(index, next)}
                      />
                    )}
                  </div>
                ) : null}
              </SettingsDisclosure>
            </li>
          )
        })}
      </ul>
      <button
        className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__model-add-action"
        type="button"
        disabled={!props.writable || props.saving}
        onClick={() =>
          appendModels([
            { id: '', ...(props.newModelInput ? { [inputField]: [...props.newModelInput] } : {}) },
          ])
        }
      >
        <Icon name="add" />
        {t('settings.addModel')}
      </button>
      {error === undefined && props.validationError === undefined ? null : (
        <p className="dsh-settings__error" role="alert">
          {error ?? props.validationError}
        </p>
      )}
      {saved ? (
        <p className="dsh-settings__saved" role="status">
          {t('settings.modelsSaved')}
        </p>
      ) : null}
      {props.showSave === false ? null : (
        <button
          className="dsh-button dsh-button--primary dsh-button--compact"
          type="button"
          disabled={!props.writable || props.saving}
          onClick={() => void save()}
        >
          {props.saving ? t('settings.saving') : t('settings.saveModels')}
        </button>
      )}
      {candidates === undefined ? null : (
        <ModalWrapper className="dsh-settings__model-dialog-backdrop" role="presentation">
          <section
            ref={pickerRef}
            className="dsh-modal-dialog dsh-settings__model-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={t('settings.discoveredModels')}
          >
            <header className="dsh-settings__model-dialog-head">
              <h3>{t('settings.discoveredModels')}</h3>
              <button
                className="dsh-icon-button"
                type="button"
                autoFocus
                aria-label={t('settings.closeDiscoveredModels')}
                onClick={closeCandidates}
              >
                <Icon name="close" />
              </button>
            </header>
            <div className="dsh-settings__model-dialog-body">
              <button
                className="dsh-button dsh-button--secondary dsh-button--compact"
                type="button"
                onClick={() => {
                  const all = candidates.every((model) => picked.has(model.id))
                  setPicked(all ? new Set() : new Set(candidates.map((model) => model.id)))
                }}
              >
                {candidates.length > 0 && candidates.every((model) => picked.has(model.id))
                  ? t('settings.deselectAllModels')
                  : t('settings.selectAllModels')}
              </button>
              <ul className="dsh-settings__model-choices">
                {candidates.map((model) => (
                  <li key={model.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.has(model.id)}
                        onChange={() =>
                          setPicked((current) => {
                            const next = new Set(current)
                            if (next.has(model.id)) next.delete(model.id)
                            else next.add(model.id)
                            return next
                          })
                        }
                      />
                      <span className="dsh-settings__model-choice-name">
                        {model.label}
                        {model.id === model.label ? null : <code>{model.id}</code>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </div>
            <footer className="dsh-settings__model-dialog-actions">
              <button
                className="dsh-button dsh-button--secondary dsh-button--compact"
                type="button"
                onClick={closeCandidates}
              >
                {t('settings.cancel')}
              </button>
              <button
                className="dsh-button dsh-button--primary dsh-button--compact"
                type="button"
                onClick={adopt}
              >
                {t('settings.addSelectedModels')}
              </button>
            </footer>
          </section>
        </ModalWrapper>
      )}
    </section>
  )
}

function CapacityInput(props: {
  readonly field: CapacityField
  readonly value: string
  readonly disabled: boolean
  readonly onChange: (value: string) => void
}): ReactElement {
  const { t } = useI18n()
  return (
    <label className="dsh-settings__model-field">
      <span>{t(`settings.${props.field}`)}</span>
      <input
        type="text"
        inputMode="numeric"
        value={props.value}
        placeholder={props.field === 'contextWindow' ? '256K' : '32K'}
        disabled={props.disabled}
        onChange={(event) => props.onChange(event.target.value)}
      />
    </label>
  )
}

function parseCapacity(text: string): number | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const match = CAPACITY_PATTERN.exec(trimmed)
  if (match === null) return Number.NaN
  const suffix = match[2]?.toLowerCase()
  const scale = suffix === 'm' ? 1_000_000 : suffix === 'k' ? 1_000 : 1
  const value = Number(match[1]) * scale
  return Number.isSafeInteger(value) && value > 0 ? value : Number.NaN
}

function formatCapacity(value: number | undefined): string {
  if (value === undefined) return ''
  if (Number.isInteger(value) && value % 1_000_000 === 0) return `${value / 1_000_000}M`
  if (Number.isInteger(value) && value % 1_000 === 0) return `${value / 1_000}K`
  return String(value)
}

function validateDraft(
  models: readonly EditableModel[],
  buffers: ReadonlyMap<string, string>,
  inputField: InputField,
):
  | { readonly kind: 'id' }
  | { readonly kind: 'capacity'; readonly field: CapacityField }
  | { readonly kind: 'input' }
  | undefined {
  const ids = new Set<string>()
  for (const [index, model] of models.entries()) {
    const id = model.id.trim()
    if (id === '' || ids.has(id)) return { kind: 'id' }
    ids.add(id)
    const input = model[inputField]
    if (
      input !== undefined &&
      (!Array.isArray(input) ||
        (input.length === 0 && inputField === 'inputModalities') ||
        input.some((value) => !isInputModality(value)))
    )
      return { kind: 'input' }
    for (const field of ['contextWindow', 'maxTokens'] as const) {
      const buffer = buffers.get(bufferKey(index, field))
      if (buffer !== undefined && buffer.trim() !== '' && Number.isNaN(parseCapacity(buffer))) {
        return { kind: 'capacity', field }
      }
      const value = model[field]
      if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0))
        return { kind: 'capacity', field }
    }
  }
  return undefined
}

function normalizeModel(model: EditableModel, inputField: InputField): EditableModel {
  const { name, ...rest } = model
  const normalized: Record<string, unknown> = {
    ...rest,
    id: model.id.trim(),
    ...(name === undefined || name.trim() === '' ? {} : { name: name.trim() }),
  }
  const input = normalized[inputField]
  if (inputField === 'inputModalities' && Array.isArray(input) && !input.includes('image')) {
    delete normalized.imagePixelBudget
    delete normalized.imageMaxBytes
  }
  return normalized as EditableModel
}

function explicitInputTypes(
  model: EditableModel,
  inputField: InputField,
): readonly ModelInputModality[] | undefined {
  const input = model[inputField]
  if (input === undefined || (inputField === 'input' && Array.isArray(input) && input.length === 0))
    return undefined
  if (!Array.isArray(input) || !input.every(isInputModality)) return []
  return [...new Set(input)] as ModelInputModality[]
}

function inheritedInputTypes(
  model: EditableModel,
  props: Pick<ModelListEditorProps, 'catalogModels' | 'providerDefaultInput'>,
): readonly ModelInputModality[] {
  const installed = props.catalogModels?.find((candidate) => candidate.id === model.id)?.inputModalities
  return validInputTypes(installed) ?? validInputTypes(props.providerDefaultInput) ?? ['text']
}

function validInputTypes(value: unknown): readonly ModelInputModality[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || !value.every(isInputModality)) return undefined
  return [...new Set(value)] as ModelInputModality[]
}

function isInputModality(value: unknown): value is ModelInputModality {
  return value === 'text' || value === 'image'
}

function copyModel(model: EditableModel): EditableModel {
  return { ...model }
}

function applyPatch(model: EditableModel, patch: ModelPatch): EditableModel {
  const next: Record<string, unknown> = { ...model }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  if (typeof next.id !== 'string') next.id = ''
  return next as EditableModel
}

function emptyToUndefined(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed === '' ? undefined : value
}

function bufferKey(index: number, field: CapacityField): string {
  return `${index}:${field}`
}

function capacityText(
  model: EditableModel,
  index: number,
  field: CapacityField,
  buffers: ReadonlyMap<string, string>,
): string {
  return buffers.get(bufferKey(index, field)) ?? formatCapacity(model[field])
}

function toggleIndex(
  setter: (value: (current: ReadonlySet<number>) => Set<number>) => void,
  index: number,
): void {
  setter((current) => {
    const next = new Set(current)
    if (next.has(index)) next.delete(index)
    else next.add(index)
    return next
  })
}

function shiftIndexes(current: ReadonlySet<number>, removed: number): Set<number> {
  const next = new Set<number>()
  for (const index of current) {
    if (index < removed) next.add(index)
    else if (index > removed) next.add(index - 1)
  }
  return next
}

function shiftCapacityBuffers(current: ReadonlyMap<string, string>, removed: number): Map<string, string> {
  const next = new Map<string, string>()
  for (const [key, value] of current) {
    const separator = key.indexOf(':')
    const index = Number(key.slice(0, separator))
    if (index === removed) continue
    next.set(index > removed ? `${index - 1}${key.slice(separator)}` : key, value)
  }
  return next
}
