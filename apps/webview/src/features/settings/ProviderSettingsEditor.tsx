import { useRef, useState, type ReactElement } from 'react'
import type {
  DiscoveredModel,
  ModelDescriptor,
  ModelDiscoveryInput,
  ModelInputModality,
  ModelProvider,
} from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
import { useI18n, type Translate } from '../../i18n.js'
import { formatDshError } from '../../app/friendly-error.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { ModelListEditor, type EditableModel } from './ModelListEditor.js'
import { validateReasoningEfforts } from './ModelReasoningEfforts.js'
import { protocolReasoningLevels } from './provider-helpers.js'

export type ProviderSettingChange =
  | { readonly kind: 'set'; readonly path: readonly string[]; readonly value: unknown }
  | { readonly kind: 'unset'; readonly path: readonly string[] }

export interface ProviderCredentialDraft {
  readonly field: string
  readonly apiKey: string
}

export interface ProviderSettingsEditorProps {
  readonly provider: ModelProvider
  readonly catalogModels?: readonly ModelDescriptor[]
  readonly settings: DshSettingsSnapshot
  /** Levels the provider namespace's model schema accepts, when the host describes them. */
  readonly reasoningLevels?: readonly string[] | undefined
  readonly writable: boolean
  readonly saving: boolean
  /** Materialize a dormant catalog provider even when no field changed yet. */
  readonly forceSave?: boolean
  /** Use the catalog add action and accept a key for a writable API credential field. */
  readonly addingFromCatalog?: boolean
  readonly onSave: (
    changes: readonly ProviderSettingChange[],
    expectedRevision: number,
    credential?: ProviderCredentialDraft,
  ) => Promise<void>
  readonly onDiscover: (input: Omit<ModelDiscoveryInput, 'apiKey'>) => Promise<readonly DiscoveredModel[]>
  readonly onClose: (changed: boolean) => void
}

interface ProviderFieldRef {
  readonly key: string
  readonly value: string
  readonly enumValues?: readonly string[]
}

/**
 * The small, schema-aware provider editor used by the VS Code carrier.
 *
 * It intentionally exposes only the fields the upstream page exposes for the
 * two shipped LLM families. Unknown namespaces remain usable as rows and are
 * directed to the host-owned document instead of receiving guessed controls.
 */
export function ProviderSettingsEditor(props: ProviderSettingsEditorProps): ReactElement {
  const { t } = useI18n()
  const settingsNs = props.provider.settingsNs?.trim() ?? ''
  const displayedRevision = props.settings.schema.namespaces.find(
    (entry) => entry.ns === settingsNs,
  )?.revision
  const [openedAtRevision] = useState(() => displayedRevision)
  const settingsPath = props.provider.settingsPath ?? []
  const prefix = settingsNs === '' ? [] : [settingsNs, ...settingsPath]
  const profile = settingValueAt(props.settings.values, prefix)
  const baseField = stringField(props.provider, /base.?url/iu)
  const apiField = stringField(props.provider, /^api$/iu)
  const baseUrlPath = baseField === undefined ? undefined : [...prefix, ...baseField.key.split('.')]
  const apiPath = apiField === undefined ? undefined : [...prefix, ...apiField.key.split('.')]
  const modelsPath = [...prefix, 'models']
  const modelsFieldPath = modelsPath.join('.')
  const modelsSchema = props.settings.schema.fields.find((field) => field.path === modelsFieldPath)
  const configuredModels = settingValueAt(props.settings.values, modelsPath)
  const hasModelList = modelsSchema?.type === 'array' || Array.isArray(configuredModels)
  const isPiAi = settingsNs === 'llm-pi-ai'
  const inputField = isPiAi ? 'input' : 'inputModalities'
  const providerDefaultInput: readonly ModelInputModality[] = isPiAi
    ? inputTypesAt(profile, 'defaultInput')
    : ['text']
  const supported =
    settingsNs === 'llm-deepseek' || settingsNs === 'llm-deepseek-account' || settingsNs === 'llm-pi-ai'
  const initialBaseUrl = baseField?.value ?? stringAt(profile, 'baseURL') ?? ''
  const initialApi = apiField?.value ?? stringAt(profile, 'api') ?? ''
  const initialModels = hasModelList ? modelListAt(configuredModels) : []
  const [baseUrl, setBaseUrl] = useState(initialBaseUrl)
  const [api, setApi] = useState(initialApi)
  const [models, setModels] = useState<EditableModel[]>(() => initialModels.map(copyModel))
  const [error, setError] = useState<string | undefined>(undefined)
  const apiKeyInput = useRef<HTMLInputElement>(null)
  const apiKeyField =
    props.addingFromCatalog === true
      ? props.provider.fields.find(
          (field) => field.secret && field.writable !== false && /(?:^|\.)apiKey(?:Env)?$/iu.test(field.key),
        )
      : undefined

  const routeReasoning = protocolReasoningLevels(api, props.reasoningLevels)
  const disabled = !props.writable || props.saving
  const submitLabel =
    props.addingFromCatalog === true
      ? t(props.saving ? 'settings.providerAdding' : 'settings.providerAddSubmit')
      : t(props.saving ? 'settings.applying' : 'settings.apply')
  const apiOptions =
    apiField?.enumValues === undefined || apiField.enumValues.length === 0
      ? []
      : [
          ...(api === '' ? [{ value: '', label: t('settings.providerApiDefault') }] : []),
          ...(api !== '' && !apiField.enumValues.includes(api) ? [{ value: api, label: api }] : []),
          ...apiField.enumValues.map((value) => ({ value, label: value })),
        ]
  const discoveryInput: Omit<ModelDiscoveryInput, 'apiKey'> = {
    settingsNamespace: settingsNs,
    providerId: props.provider.id,
    ...(baseUrl.trim() === '' ? {} : { baseUrl: baseUrl.trim() }),
    ...(api.trim() === '' ? {} : { api: api.trim() }),
  }

  const save = async (): Promise<void> => {
    if (disabled) return
    setError(undefined)
    const normalizedModels = models.map((model) => normalizeSettingsModel(model, inputField))
    const modelFailure = validateModels(normalizedModels, inputField)
    if (modelFailure !== undefined) {
      setError(modelFailureMessage(modelFailure, t))
      return
    }
    const reasoningFailure =
      props.reasoningLevels === undefined
        ? undefined
        : validateReasoningEfforts(normalizedModels, routeReasoning.levels, routeReasoning.levelsOnly)
    if (reasoningFailure !== undefined) {
      setError(t(`settings.${reasoningFailure.key}`))
      return
    }
    const changes: ProviderSettingChange[] = []
    addOptionalChange(changes, baseUrlPath, baseUrl, initialBaseUrl)
    addOptionalChange(changes, apiPath, api, initialApi)
    if (hasModelList) {
      // Compare both lists after normalization so an address-only edit leaves the stored models alone.
      const normalizedInitialModels = initialModels.map((model) => normalizeSettingsModel(model, inputField))
      if (JSON.stringify(normalizedModels) !== JSON.stringify(normalizedInitialModels)) {
        changes.push({ kind: 'set', path: modelsPath, value: normalizedModels })
      }
    }
    const apiKey = apiKeyInput.current?.value.trim() ?? ''
    if (changes.length === 0 && props.forceSave !== true && apiKey === '') {
      props.onClose(false)
      return
    }
    if (openedAtRevision === undefined) {
      setError(t('settings.updateFailed'))
      return
    }
    try {
      if (apiKeyField === undefined || apiKey === '') {
        await props.onSave(changes, openedAtRevision)
      } else {
        if (apiKeyInput.current !== null) apiKeyInput.current.value = ''
        await props.onSave(changes, openedAtRevision, { field: apiKeyField.key, apiKey })
      }
      props.onClose(true)
    } catch (reason: unknown) {
      setError(formatDshError(reason, t, t('settings.updateFailed')))
    }
  }

  return (
    <div className="dsh-settings__provider-editor">
      {!supported ? (
        <p className="dsh-settings__advanced-hint">
          {t('settings.providerAdvancedHint', { namespace: settingsNs })}
        </p>
      ) : (
        <>
          {props.addingFromCatalog === true ? (
            <p className="dsh-settings__advanced-hint">{t('settings.providerAddDefaultsHint')}</p>
          ) : null}
          {apiKeyField === undefined ? null : (
            <label className="dsh-settings__provider-editor-field">
              <span>{t('settings.customProviderApiKey')}</span>
              <input
                ref={apiKeyInput}
                data-provider-api-key
                type="password"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={8192}
                disabled={disabled}
              />
            </label>
          )}
          {baseUrlPath === undefined && apiPath === undefined && !hasModelList ? (
            <p className="dsh-settings__advanced-hint">{t('settings.providerNoEditableFields')}</p>
          ) : null}
          {baseUrlPath === undefined && apiPath === undefined && !hasModelList ? null : (
            <div className="dsh-settings__provider-editor-fields">
              {baseUrlPath === undefined ? null : (
                <label className="dsh-settings__provider-editor-field">
                  <span>{t('settings.providerBaseUrl')}</span>
                  <input
                    type="url"
                    value={baseUrl}
                    disabled={disabled}
                    placeholder={
                      settingsNs === 'llm-deepseek'
                        ? 'https://api.deepseek.com'
                        : t('settings.providerBaseUrlPlaceholder')
                    }
                    onChange={(event) => setBaseUrl(event.target.value)}
                  />
                  <span className="dsh-settings__provider-editor-hint">
                    {t('settings.providerBaseUrlHint')}
                  </span>
                </label>
              )}
              {apiPath === undefined ? null : (
                <label className="dsh-settings__provider-editor-field">
                  <span>{t('settings.providerApi')}</span>
                  {apiField?.enumValues === undefined || apiField.enumValues.length === 0 ? (
                    <input
                      type="text"
                      value={api}
                      disabled={disabled}
                      onChange={(event) => setApi(event.target.value)}
                    />
                  ) : (
                    <SelectMenu
                      className="dsh-settings__provider-api-select"
                      icon="settings"
                      placement="below"
                      align="start"
                      label={api === '' ? t('settings.providerApiDefault') : api}
                      ariaLabel={t('settings.providerApi')}
                      title={t('settings.providerApi')}
                      value={api}
                      options={apiOptions}
                      disabled={disabled}
                      onChange={setApi}
                    />
                  )}
                  <span className="dsh-settings__provider-editor-hint">{t('settings.providerApiHint')}</span>
                </label>
              )}
              {hasModelList ? (
                <ModelListEditor
                  models={models}
                  newModelInput={
                    settingsNs === 'llm-deepseek' || settingsNs === 'llm-deepseek-account'
                      ? ['text', 'image']
                      : undefined
                  }
                  inputField={inputField}
                  reasoningLevels={routeReasoning.levels}
                  reasoningLevelsOnly={routeReasoning.levelsOnly}
                  {...(props.catalogModels === undefined ? {} : { catalogModels: props.catalogModels })}
                  providerDefaultInput={providerDefaultInput}
                  writable={props.writable}
                  saving={props.saving}
                  showSave={false}
                  discoveryInput={discoveryInput}
                  onDiscover={props.onDiscover}
                  onChange={(next) => setModels(next.map(copyModel))}
                  onSave={() => Promise.resolve()}
                />
              ) : null}
            </div>
          )}
        </>
      )}
      {error === undefined ? null : (
        <p className="dsh-settings__error" role="alert">
          {error}
        </p>
      )}
      <footer className="dsh-settings__provider-editor-actions">
        <button
          className="dsh-button dsh-button--secondary dsh-button--compact"
          type="button"
          disabled={props.saving}
          onClick={() => props.onClose(false)}
        >
          {t('settings.cancel')}
        </button>
        <button
          className={`dsh-button dsh-button--primary dsh-button--compact${
            props.addingFromCatalog === true ? '' : ' dsh-settings__provider-apply'
          }`}
          type="button"
          disabled={disabled || !supported}
          onClick={() => void save()}
        >
          {submitLabel}
        </button>
      </footer>
    </div>
  )
}

type CapacityField = 'contextWindow' | 'maxTokens'
type ModelFailure =
  | { readonly kind: 'id' }
  | { readonly kind: 'duplicate' }
  | { readonly kind: 'capacity'; readonly field: CapacityField }
  | { readonly kind: 'input' }

/**
 * The model list editor keeps unparsable capacity text in a per-row display
 * buffer next to the model state, so this form only sees an invalid number as
 * `NaN`. Rejecting it here keeps the value from crossing the transport, where
 * JSON serialization would turn it into `null` and store a corrupt capacity.
 */
function validateModels(
  models: readonly EditableModel[],
  inputField: 'input' | 'inputModalities',
): ModelFailure | undefined {
  const ids = new Set<string>()
  for (const model of models) {
    const id = model.id.trim()
    if (id === '') return { kind: 'id' }
    if (ids.has(id)) return { kind: 'duplicate' }
    ids.add(id)
    const input = model[inputField]
    if (
      input !== undefined &&
      (!Array.isArray(input) ||
        (input.length === 0 && inputField === 'inputModalities') ||
        input.some((value) => value !== 'text' && value !== 'image'))
    )
      return { kind: 'input' }
    for (const field of ['contextWindow', 'maxTokens'] as const) {
      const value = model[field]
      if (value !== undefined && (!Number.isSafeInteger(value) || value <= 0))
        return { kind: 'capacity', field }
    }
  }
  return undefined
}

function modelFailureMessage(failure: ModelFailure, t: Translate): string {
  if (failure.kind === 'id') return t('settings.modelIdRequired')
  if (failure.kind === 'duplicate') return t('settings.modelIdDuplicate')
  if (failure.kind === 'input') return t('settings.modelInputRequired')
  return t('settings.invalidCapacity', { field: t(`settings.${failure.field}`) })
}

function inputTypesAt(value: unknown, key: string): readonly ModelInputModality[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return ['text']
  const next = (value as Record<string, unknown>)[key]
  return Array.isArray(next) && next.length > 0 && next.every(isInputModality) ? [...new Set(next)] : ['text']
}

function isInputModality(value: unknown): value is ModelInputModality {
  return value === 'text' || value === 'image'
}

function normalizeSettingsModel(
  model: EditableModel,
  inputField: 'input' | 'inputModalities',
): EditableModel {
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

function addOptionalChange(
  changes: ProviderSettingChange[],
  path: readonly string[] | undefined,
  value: string,
  initial: string,
): void {
  if (path === undefined) return
  const next = value.trim()
  const previous = initial.trim()
  if (next === previous) return
  if (next === '') changes.push({ kind: 'unset', path })
  else changes.push({ kind: 'set', path, value: next })
}

function stringField(provider: ModelProvider, match: RegExp): ProviderFieldRef | undefined {
  const field = provider.fields.find((candidate) => !candidate.secret && match.test(candidate.key))
  if (field === undefined) return undefined
  return {
    key: field.key,
    value: field.value ?? '',
    ...(field.enumValues === undefined ? {} : { enumValues: field.enumValues }),
  }
}

function stringAt(value: unknown, key: string): string | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const next = (value as Record<string, unknown>)[key]
  return typeof next === 'string' ? next : undefined
}

function settingValueAt(values: Readonly<Record<string, unknown>>, path: readonly string[]): unknown {
  let current: unknown = values
  for (const part of path) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) return undefined
    current = (current as Record<string, unknown>)[part]
  }
  return current
}

function modelListAt(value: unknown): EditableModel[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return []
    const record = entry as Record<string, unknown>
    if (typeof record.id !== 'string' || record.id.trim() === '') return []
    const name = typeof record.name === 'string' && record.name.trim() !== '' ? record.name : undefined
    const contextWindow = positiveNumber(record.contextWindow)
    const maxTokens = positiveNumber(record.maxTokens)
    const extra = Object.fromEntries(
      Object.entries(record).filter(([key]) => !['name', 'contextWindow', 'maxTokens'].includes(key)),
    )
    const model: EditableModel = {
      ...extra,
      id: record.id,
      ...(name === undefined ? {} : { name }),
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(maxTokens === undefined ? {} : { maxTokens }),
    }
    return [model]
  })
}

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

function copyModel(model: EditableModel): EditableModel {
  // Keep fields introduced by a newer DSH schema (for example
  // `inputModalities: ['text', 'image']`) intact while this editor only
  // exposes the common id/name/capacity controls. Dropping them on a no-op
  // edit would make opening and applying the provider form destructive.
  return { ...model }
}
