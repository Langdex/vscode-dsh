import { useMemo, useState, type ReactElement } from 'react'
import { groupModelFields, isModelSettings, SubagentModelFields } from './SubagentModelFields.js'
import {
  builtinFieldCopy,
  builtinSection,
  builtinOption,
  invertedBooleanDefault,
  orderedBuiltinFields,
} from './builtin-config-copy.js'
import type { ModelDescriptor, SettingsPathOperation } from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
import { ContentFlow } from '../../components/common/ContentFlow.js'
import { SelectMenu, type SelectMenuOption } from '../../components/common/SelectMenu.js'
import { useI18n } from '../../i18n.js'
import { formatDshError } from '../../app/friendly-error.js'
import { Icon } from '../../ui/Icon.js'
import { SettingsDisclosure } from '../settings/SettingsDisclosure.js'
import { PluginIconTile, type BuiltinPluginIconId } from './PluginIconTile.js'
import {
  availablePlugins,
  fieldValue,
  fieldValueFor,
  invalidDraft,
  isKnownRejectedSettingsWrite,
  isSettingsConflict,
  settingValueAt,
  type PluginConfigEntry,
  type PluginCredential,
} from './PluginConfiguration.js'

export interface BuiltinPluginConfigsProps {
  readonly models?: readonly ModelDescriptor[]
  readonly snapshot: DshSettingsSnapshot | undefined
  readonly onReload: () => Promise<DshSettingsSnapshot | undefined>
  readonly onMutateSettings: (
    namespace: string,
    operations: readonly SettingsPathOperation[],
    expectedRevision: number,
  ) => Promise<void>
  readonly onConfigureCredential?: ((ref: string) => Promise<boolean>) | undefined
  readonly onRemoveCredential?: ((ref: string) => Promise<void>) | undefined
  readonly onRestartDsh?: (() => void) | undefined
  readonly restartDshBusy?: boolean | undefined
  readonly restartSuccessRevision?: number | undefined
}

interface BuiltinConfigDefinition {
  readonly id: BuiltinPluginIconId
  readonly titleKey: string
  readonly descriptionKey: string
  readonly namespaces: readonly string[]
  readonly toggleField?: { readonly namespace: string; readonly field: string }
}

const BUILTIN_CONFIG_DEFINITIONS: readonly BuiltinConfigDefinition[] = [
  {
    id: 'subagent',
    titleKey: 'plugins.builtinConfig.subagent.title',
    descriptionKey: 'plugins.builtinConfig.subagent.description',
    namespaces: ['subagent', 'subagent-model-selection-settings', 'subagent-model-selection'],
  },
  {
    id: 'web-search',
    titleKey: 'plugins.builtinConfig.webSearch.title',
    descriptionKey: 'plugins.builtinConfig.webSearch.description',
    namespaces: ['web', 'web-deepseek-api', 'web-search-deepseek'],
  },
  {
    id: 'agent-loop',
    titleKey: 'plugins.builtinConfig.agentLoop.title',
    descriptionKey: 'plugins.builtinConfig.agentLoop.description',
    namespaces: ['agent-loop'],
  },
  {
    id: 'shell',
    titleKey: 'plugins.builtinConfig.shell.title',
    descriptionKey: 'plugins.builtinConfig.shell.description',
    namespaces: ['pwsh-sandbox', 'bash-sandbox', 'shell'],
  },
  {
    id: 'computer-use',
    titleKey: 'plugins.builtinConfig.computerUse.title',
    descriptionKey: 'plugins.builtinConfig.computerUse.description',
    namespaces: ['ui-cua'],
    toggleField: { namespace: 'ui-cua', field: 'enabled' },
  },
]

interface Draft {
  readonly text: string
  readonly clear: boolean
}

interface ResolvedBuiltinItem {
  readonly definition: BuiltinConfigDefinition
  readonly entries: readonly PluginConfigEntry[]
  readonly toggleEntry?: { readonly namespace: string; readonly field: string; readonly revision: number }
}

/**
 * Curated built-in plugin configuration rows matching DSH Desktop's top
 * "内置插件配置" section. Each row appears only when the live DSH host serves
 * at least one of its settings namespaces; all remaining low-level namespaces
 * remain inside Advanced settings -> Plugin configuration.
 */
export function BuiltinPluginConfigs(props: BuiltinPluginConfigsProps): ReactElement | null {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [drafts, setDrafts] = useState<Readonly<Record<string, Draft>>>({})
  const [saving, setSaving] = useState<string | undefined>()
  const [togglingId, setTogglingId] = useState<string | undefined>()
  const [credentialBusy, setCredentialBusy] = useState<string | undefined>()
  const [errorByItem, setErrorByItem] = useState<Readonly<Record<string, string | undefined>>>({})
  const [restartNeededAtRevision, setRestartNeededAtRevision] = useState<number | undefined>(undefined)
  const snapshot = props.snapshot
  const currentRestartRevision = props.restartSuccessRevision ?? 0
  const restartNeeded = restartNeededAtRevision === currentRestartRevision

  const items = useMemo<readonly ResolvedBuiltinItem[]>(() => {
    if (snapshot === undefined) return []
    const byNamespace = new Map(availablePlugins(snapshot).map((entry) => [entry.namespace, entry] as const))
    return BUILTIN_CONFIG_DEFINITIONS.flatMap((definition): readonly ResolvedBuiltinItem[] => {
      const matched = definition.namespaces.flatMap((ns) => {
        const found = byNamespace.get(ns)
        return found === undefined ? [] : [groupModelFields(found)]
      })
      if (matched.length === 0) return []
      const toggleSpec = definition.toggleField
      const toggleNamespace =
        toggleSpec === undefined
          ? undefined
          : matched.find(
              (entry) =>
                entry.namespace === toggleSpec.namespace &&
                entry.fields.some((field) => field.field === toggleSpec.field && field.kind === 'boolean'),
            )
      const entries = (
        toggleSpec !== undefined && toggleNamespace !== undefined
          ? matched
              .map((entry) =>
                entry.namespace !== toggleSpec.namespace
                  ? entry
                  : {
                      ...entry,
                      fields: entry.fields.filter((field) => field.field !== toggleSpec.field),
                    },
              )
              .filter((entry) => entry.fields.length > 0 || entry.credentials.length > 0)
          : matched
      ).map((entry) => ({
        ...entry,
        fields: orderedBuiltinFields(entry.namespace, entry.fields),
      }))
      return [
        {
          definition,
          entries,
          ...(toggleSpec !== undefined && toggleNamespace !== undefined
            ? {
                toggleEntry: {
                  namespace: toggleSpec.namespace,
                  field: toggleSpec.field,
                  revision: toggleNamespace.revision,
                },
              }
            : {}),
        },
      ]
    })
  }, [snapshot])

  if (snapshot === undefined || items.length === 0) return null

  const draftKey = (namespace: string, field: string): string => `${namespace}.${field}`

  const toggleExpanded = (id: string): void => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const stage = (itemId: string, namespace: string, field: string, text: string, clear = false): void => {
    setDrafts((current) => ({ ...current, [draftKey(namespace, field)]: { text, clear } }))
    setErrorByItem((current) => ({ ...current, [itemId]: undefined }))
  }

  const discard = (itemId: string, namespace: string): void => {
    setDrafts((current) =>
      Object.fromEntries(Object.entries(current).filter(([key]) => !key.startsWith(`${namespace}.`))),
    )
    setErrorByItem((current) => ({ ...current, [itemId]: undefined }))
  }

  const save = async (itemId: string, plugin: PluginConfigEntry): Promise<void> => {
    if (saving !== undefined) return
    const pending = plugin.fields.flatMap((field) => {
      const draft = drafts[draftKey(plugin.namespace, field.field)]
      return draft === undefined ? [] : [{ field, draft }]
    })
    if (pending.length === 0) return
    const invalid = pending.find(({ field, draft }) => invalidDraft(field.kind, draft))
    if (invalid !== undefined) {
      setErrorByItem((current) => ({
        ...current,
        [itemId]: t(
          invalid.field.kind === 'number' ? 'plugins.config.invalidNumber' : 'plugins.config.invalidJson',
        ),
      }))
      return
    }
    const namespace = snapshot.schema.namespaces.find((entry) => entry.ns === plugin.namespace)
    const prefix = `${plugin.namespace}.`
    const operations = pending.flatMap(({ field, draft }): SettingsPathOperation[] => {
      if (!field.path.startsWith(prefix)) return []
      const path = field.path.slice(prefix.length).split('.')
      if (path.length === 0 || path.some((part) => part.trim() === '')) return []
      return [
        draft.clear || (field.kind !== 'text' && field.kind !== 'enum' && draft.text.trim() === '')
          ? { op: 'unset', path }
          : { op: 'set', path, value: fieldValueFor(field.kind, draft.text) },
      ]
    })
    if (namespace === undefined || operations.length !== pending.length) {
      setErrorByItem((current) => ({ ...current, [itemId]: t('plugins.config.saveFailed') }))
      return
    }
    setSaving(plugin.namespace)
    setErrorByItem((current) => ({ ...current, [itemId]: undefined }))
    try {
      try {
        await props.onMutateSettings(plugin.namespace, operations, namespace.revision)
      } catch (reason: unknown) {
        const latest = await props.onReload().catch(() => undefined)
        const latestRevision = latest?.schema.namespaces.find(
          (entry) => entry.ns === plugin.namespace,
        )?.revision
        if (
          isSettingsConflict(reason) ||
          latest === undefined ||
          latestRevision !== namespace.revision ||
          !isKnownRejectedSettingsWrite(reason)
        ) {
          discard(itemId, plugin.namespace)
        }
        setErrorByItem((current) => ({
          ...current,
          [itemId]: formatDshError(reason, t, t('plugins.config.saveFailed')),
        }))
        return
      }
      discard(itemId, plugin.namespace)
      if (
        namespace.applies === 'restart' ||
        pending.some(({ field }) =>
          snapshot.schema.fields.some(
            (schemaField) => schemaField.path === field.path && schemaField.restartRequired === true,
          ),
        )
      ) {
        setRestartNeededAtRevision(currentRestartRevision)
      }
      try {
        await props.onReload()
      } catch (reason: unknown) {
        setErrorByItem((current) => ({
          ...current,
          [itemId]: formatDshError(reason, t, t('plugins.config.saveFailed')),
        }))
      }
    } finally {
      setSaving(undefined)
    }
  }

  const toggleSwitch = async (item: ResolvedBuiltinItem, nextValue: boolean): Promise<void> => {
    const toggleEntry = item.toggleEntry
    if (toggleEntry === undefined || togglingId !== undefined || !snapshot.schema.writable) return
    const namespace = snapshot.schema.namespaces.find((entry) => entry.ns === toggleEntry.namespace)
    if (namespace === undefined) return
    setTogglingId(item.definition.id)
    setErrorByItem((current) => ({ ...current, [item.definition.id]: undefined }))
    try {
      await props.onMutateSettings(
        toggleEntry.namespace,
        [{ op: 'set', path: [toggleEntry.field], value: nextValue }],
        namespace.revision,
      )
      if (namespace.applies === 'restart') setRestartNeededAtRevision(currentRestartRevision)
      await props.onReload()
    } catch (reason: unknown) {
      setErrorByItem((current) => ({
        ...current,
        [item.definition.id]: formatDshError(reason, t, t('plugins.config.saveFailed')),
      }))
    } finally {
      setTogglingId(undefined)
    }
  }

  const configureCredential = async (
    itemId: string,
    plugin: PluginConfigEntry,
    credential: PluginCredential,
  ): Promise<void> => {
    if (props.onConfigureCredential === undefined || credentialBusy !== undefined) return
    setCredentialBusy(`${plugin.namespace}.${credential.field}`)
    setErrorByItem((current) => ({ ...current, [itemId]: undefined }))
    try {
      const configured = await props.onConfigureCredential(credential.reference)
      if (configured) await props.onReload()
    } catch (reason: unknown) {
      setErrorByItem((current) => ({
        ...current,
        [itemId]: formatDshError(reason, t, t('plugins.config.credentialFailed')),
      }))
    } finally {
      setCredentialBusy(undefined)
    }
  }

  const removeCredential = async (
    itemId: string,
    plugin: PluginConfigEntry,
    credential: PluginCredential,
  ): Promise<void> => {
    if (props.onRemoveCredential === undefined || credentialBusy !== undefined) return
    setCredentialBusy(`${plugin.namespace}.${credential.field}`)
    setErrorByItem((current) => ({ ...current, [itemId]: undefined }))
    try {
      await props.onRemoveCredential(credential.reference)
      await props.onReload()
    } catch (reason: unknown) {
      setErrorByItem((current) => ({
        ...current,
        [itemId]: formatDshError(reason, t, t('plugins.config.credentialFailed')),
      }))
    } finally {
      setCredentialBusy(undefined)
    }
  }

  return (
    <section className="dsh-plugin-manager__group" aria-label={t('plugins.config.builtinTitle')}>
      <div className="dsh-plugin-manager__group-head">
        <h3>{t('plugins.config.builtinTitle')}</h3>
        <span className="dsh-plugin-manager__group-count" data-plugin-count={items.length}>
          {items.length}
        </span>
      </div>
      {restartNeeded ? (
        <div className="dsh-optional-bundles__notice" role="status">
          <span>{t('settings.restartDsh.builtinConfigNotice')}</span>
          {props.onRestartDsh === undefined ? null : (
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              disabled={props.restartDshBusy === true}
              onClick={props.onRestartDsh}
            >
              <Icon name="refresh" />
              <span>
                {props.restartDshBusy === true
                  ? t('settings.restartDsh.restartingShort')
                  : t('settings.restartDsh.action')}
              </span>
            </button>
          )}
        </div>
      ) : null}
      <ul className="dsh-optional-bundles__list" aria-label={t('plugins.config.builtinTitle')}>
        {items.map((item) => {
          const { definition, entries, toggleEntry } = item
          const expandable = entries.length > 0
          const open = expandable && expanded.has(definition.id)
          const title = t(definition.titleKey)
          const description = t(definition.descriptionKey)
          const detailsId = `dsh-builtin-config-${definition.id}`
          const toggleChecked =
            toggleEntry === undefined
              ? false
              : settingValueAt(snapshot.values, `${toggleEntry.namespace}.${toggleEntry.field}`) === true
          const itemError = errorByItem[definition.id]

          return (
            <li
              key={definition.id}
              data-builtin-config={definition.id}
              data-open={open ? 'true' : undefined}
              className="dsh-optional-bundles__item"
            >
              <div className="dsh-optional-bundles__head">
                {expandable ? (
                  <button
                    className="dsh-optional-bundles__toggle"
                    type="button"
                    aria-expanded={open}
                    aria-controls={open ? detailsId : undefined}
                    onClick={() => toggleExpanded(definition.id)}
                  >
                    <PluginIconTile builtinId={definition.id} />
                    <span className="dsh-plugin-row__main">
                      <span className="dsh-optional-bundles__title-row">
                        <strong>{title}</strong>
                        <Icon name="chevron-right" className="dsh-plugin-disclosure-chevron" />
                      </span>
                      <span className="dsh-plugin-row__summary">{description}</span>
                    </span>
                  </button>
                ) : (
                  <div className="dsh-optional-bundles__toggle dsh-builtin-config__static-row">
                    <PluginIconTile builtinId={definition.id} />
                    <span className="dsh-plugin-row__main">
                      <span className="dsh-optional-bundles__title-row">
                        <strong>{title}</strong>
                      </span>
                      <span className="dsh-plugin-row__summary">{description}</span>
                    </span>
                  </div>
                )}
                {toggleEntry !== undefined ? (
                  <div className="dsh-optional-bundles__actions">
                    <button
                      type="button"
                      role="switch"
                      data-checked={toggleChecked ? 'true' : 'false'}
                      aria-checked={toggleChecked}
                      aria-label={t(
                        toggleChecked ? 'plugins.bundles.disableNamed' : 'plugins.bundles.enableNamed',
                        { name: title },
                      )}
                      disabled={!snapshot.schema.writable || togglingId !== undefined}
                      className="dsh-plugin-switch"
                      onClick={() => void toggleSwitch(item, !toggleChecked)}
                    >
                      <span className="dsh-plugin-switch__thumb" aria-hidden="true" />
                    </button>
                  </div>
                ) : null}
              </div>

              {itemError !== undefined && !open ? (
                <p className="dsh-plugin-configuration__error dsh-builtin-config__inline-error" role="alert">
                  {itemError}
                </p>
              ) : null}

              {expandable ? (
                <SettingsDisclosure id={detailsId} open={open}>
                  <div className="dsh-optional-bundles__body dsh-builtin-config__body">
                    {!snapshot.schema.writable ? (
                      <p className="dsh-plugin-configuration__readonly" role="status">
                        {t('plugins.config.readOnly')}
                      </p>
                    ) : null}
                    {entries.map((plugin) => {
                      const namespace = plugin.namespace
                      const section = builtinSection(t, namespace)
                      const dirty = plugin.fields.some(
                        (field) => drafts[draftKey(namespace, field.field)] !== undefined,
                      )
                      const invalid = plugin.fields.some((field) => {
                        const draft = drafts[draftKey(namespace, field.field)]
                        return draft !== undefined && invalidDraft(field.kind, draft)
                      })
                      const modelSettings = isModelSettings(namespace)
                      const currentValue = (field: string): string =>
                        drafts[draftKey(namespace, field)]?.text ??
                        fieldValue(snapshot, namespace + '.' + field)
                      const selectionEnabled = modelSettings && currentValue('enabled') === 'true'
                      const selectionMissing =
                        selectionEnabled &&
                        plugin.fields.some((f) => f.field === 'allowedModels' && f.kind === 'array') &&
                        ['', '[]'].includes(currentValue('allowedModels'))
                      const busy =
                        saving === namespace || credentialBusy?.startsWith(`${namespace}.`) === true
                      return (
                        <div className="dsh-builtin-config__section" key={namespace}>
                          {section !== undefined || plugin.applies === 'restart' ? (
                            <div className="dsh-builtin-config__ns-head">
                              <strong>{section}</strong>
                              {plugin.applies === 'restart' ? (
                                <span className="dsh-plugin-configuration__applies">
                                  {t('plugins.config.applies.restart')}
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                          {plugin.fields.map((field) => {
                            const modelList =
                              modelSettings && field.field === 'allowedModels' && field.kind === 'array'
                            if (modelList && !selectionEnabled) return null
                            const { label, hint } = builtinFieldCopy(t, namespace, field)
                            const key = draftKey(namespace, field.field)
                            const draft = drafts[key]
                            const text = draft === undefined ? fieldValue(snapshot, field.path) : draft.text
                            const fieldInvalid = draft !== undefined && invalidDraft(field.kind, draft)
                            const inputId = `dsh-builtin-config-field-${namespace.replace(/[^a-z0-9]+/giu, '-')}-${field.field}`
                            const invertedDefault =
                              field.kind === 'boolean'
                                ? invertedBooleanDefault(namespace, field.field)
                                : undefined
                            const inlineSwitch =
                              (modelSettings && field.field === 'enabled' && field.kind === 'boolean') ||
                              invertedDefault !== undefined
                            const switchChecked =
                              invertedDefault === undefined
                                ? text === 'true'
                                : text === 'true'
                                  ? false
                                  : text === 'false'
                                    ? true
                                    : !invertedDefault
                            const nextSwitchValue =
                              invertedDefault === undefined ? String(!switchChecked) : String(switchChecked)
                            const choiceKnown =
                              field.options !== undefined &&
                              draft?.clear !== true &&
                              field.options.includes(text)
                            const choiceOptions: readonly SelectMenuOption[] = [
                              { value: '', label: t('plugins.config.chooseValue') },
                              ...(field.options ?? []).map((option) => ({
                                value: JSON.stringify(option),
                                label: builtinOption(t, field, option),
                              })),
                            ]
                            if (inlineSwitch) {
                              return (
                                <div
                                  className="dsh-plugin-configuration__field dsh-builtin-config__switch-field"
                                  key={field.field}
                                >
                                  <div className="dsh-builtin-config__switch-copy">
                                    <span className="dsh-plugin-configuration__field-head">
                                      <label htmlFor={inputId}>{label}</label>
                                      {field.overridden ? (
                                        <button
                                          type="button"
                                          className="dsh-plugin-configuration__reset"
                                          disabled={!snapshot.schema.writable || busy}
                                          onClick={() =>
                                            stage(definition.id, namespace, field.field, '', true)
                                          }
                                        >
                                          {t('plugins.config.reset')}
                                        </button>
                                      ) : null}
                                    </span>
                                    <ContentFlow as="span" className="dsh-plugin-configuration__hint">
                                      {hint}
                                    </ContentFlow>
                                  </div>
                                  <button
                                    type="button"
                                    role="switch"
                                    id={inputId}
                                    aria-label={label}
                                    aria-checked={switchChecked}
                                    data-checked={switchChecked ? 'true' : 'false'}
                                    className="dsh-plugin-switch"
                                    disabled={!snapshot.schema.writable || busy}
                                    onClick={() =>
                                      stage(definition.id, namespace, field.field, nextSwitchValue)
                                    }
                                  >
                                    <span className="dsh-plugin-switch__thumb" aria-hidden="true" />
                                  </button>
                                </div>
                              )
                            }
                            return (
                              <div className="dsh-plugin-configuration__field" key={field.field}>
                                <span className="dsh-plugin-configuration__field-head">
                                  {modelList ? (
                                    <span>{label}</span>
                                  ) : (
                                    <label htmlFor={inputId}>{label}</label>
                                  )}
                                  {field.overridden ? (
                                    <button
                                      type="button"
                                      className="dsh-plugin-configuration__reset"
                                      disabled={!snapshot.schema.writable || busy}
                                      onClick={() => stage(definition.id, namespace, field.field, '', true)}
                                    >
                                      {t('plugins.config.reset')}
                                    </button>
                                  ) : null}
                                </span>
                                {modelSettings &&
                                ((field.field === 'defaultModel' && field.kind === 'object') || modelList) ? (
                                  <SubagentModelFields
                                    models={props.models ?? []}
                                    id={inputId}
                                    value={
                                      draft === undefined
                                        ? settingValueAt(snapshot.values, field.path)
                                        : draft.clear
                                          ? undefined
                                          : (JSON.parse(draft.text) as unknown)
                                    }
                                    multiple={field.kind === 'array'}
                                    label={label}
                                    disabled={!snapshot.schema.writable || busy}
                                    onChange={(value, clear) =>
                                      stage(definition.id, namespace, field.field, value, clear)
                                    }
                                  />
                                ) : field.kind === 'object' || field.kind === 'array' ? (
                                  <textarea
                                    id={inputId}
                                    rows={5}
                                    value={text}
                                    disabled={!snapshot.schema.writable || busy}
                                    aria-invalid={fieldInvalid}
                                    onChange={(event) =>
                                      stage(definition.id, namespace, field.field, event.currentTarget.value)
                                    }
                                  />
                                ) : field.options === undefined ? (
                                  <input
                                    id={inputId}
                                    type="text"
                                    inputMode={field.kind === 'number' ? 'numeric' : undefined}
                                    value={text}
                                    disabled={!snapshot.schema.writable || busy}
                                    aria-invalid={fieldInvalid}
                                    onChange={(event) =>
                                      stage(definition.id, namespace, field.field, event.currentTarget.value)
                                    }
                                  />
                                ) : (
                                  <SelectMenu
                                    id={inputId}
                                    className="dsh-plugin-configuration__choice"
                                    icon="list"
                                    density="regular"
                                    label={
                                      choiceKnown
                                        ? builtinOption(t, field, text)
                                        : t('plugins.config.chooseValue')
                                    }
                                    ariaLabel={label}
                                    title={label}
                                    value={choiceKnown ? JSON.stringify(text) : ''}
                                    options={choiceOptions}
                                    disabled={!snapshot.schema.writable || busy}
                                    onChange={(value) => {
                                      if (value === '') stage(definition.id, namespace, field.field, '', true)
                                      else
                                        stage(
                                          definition.id,
                                          namespace,
                                          field.field,
                                          JSON.parse(value) as string,
                                        )
                                    }}
                                  />
                                )}
                                <ContentFlow
                                  as="span"
                                  className={
                                    fieldInvalid || (selectionMissing && field.field === 'allowedModels')
                                      ? 'dsh-plugin-configuration__hint dsh-plugin-configuration__hint--error'
                                      : 'dsh-plugin-configuration__hint'
                                  }
                                >
                                  {fieldInvalid
                                    ? t(
                                        field.kind === 'number'
                                          ? 'plugins.config.invalidNumber'
                                          : 'plugins.config.invalidJson',
                                      )
                                    : hint}
                                </ContentFlow>
                              </div>
                            )
                          })}
                          {plugin.credentials.map((credential) => (
                            <div className="dsh-plugin-configuration__credential" key={credential.field}>
                              <div className="dsh-plugin-configuration__field-head">
                                <span>
                                  {namespace.startsWith('web') &&
                                  /^(search|fetch)?apiKey$/iu.test(credential.field)
                                    ? t('plugins.builtinConfig.apiKey')
                                    : credential.label}
                                </span>
                                <small>
                                  {credential.configured
                                    ? t('plugins.config.credentialConfigured')
                                    : t('plugins.config.credentialMissing')}
                                </small>
                              </div>
                              <code className="dsh-plugin-configuration__hint">{credential.reference}</code>
                              {props.onConfigureCredential === undefined ? null : (
                                <div className="dsh-plugin-configuration__credential-actions">
                                  <button
                                    type="button"
                                    className="dsh-button dsh-button--secondary dsh-button--compact"
                                    disabled={busy}
                                    onClick={() =>
                                      void configureCredential(definition.id, plugin, credential)
                                    }
                                  >
                                    {credential.configured
                                      ? t('plugins.config.credentialReplace')
                                      : t('plugins.config.credentialConfigure')}
                                  </button>
                                  {credential.configured && props.onRemoveCredential !== undefined ? (
                                    <button
                                      type="button"
                                      className="dsh-button dsh-button--danger dsh-button--compact"
                                      disabled={busy}
                                      onClick={() => void removeCredential(definition.id, plugin, credential)}
                                    >
                                      {t('plugins.config.credentialRemove')}
                                    </button>
                                  ) : null}
                                </div>
                              )}
                            </div>
                          ))}
                          {plugin.fields.length > 0 ? (
                            <div className="dsh-plugin-configuration__footer">
                              {itemError !== undefined ? (
                                <p className="dsh-plugin-configuration__error" role="alert">
                                  {itemError}
                                </p>
                              ) : null}
                              <button
                                type="button"
                                className="dsh-button dsh-button--secondary dsh-button--compact"
                                disabled={!dirty || busy}
                                onClick={() => discard(definition.id, namespace)}
                              >
                                {t('plugins.config.discard')}
                              </button>
                              <button
                                type="button"
                                className="dsh-button dsh-button--primary dsh-button--compact"
                                disabled={
                                  !dirty || invalid || selectionMissing || busy || !snapshot.schema.writable
                                }
                                onClick={() => void save(definition.id, plugin)}
                              >
                                {saving === namespace ? t('plugins.config.saving') : t('plugins.config.save')}
                              </button>
                            </div>
                          ) : null}
                        </div>
                      )
                    })}
                  </div>
                </SettingsDisclosure>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
