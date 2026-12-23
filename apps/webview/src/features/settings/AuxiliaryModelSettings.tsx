import type { ReactElement } from 'react'
import type { AuxiliaryModels, ModelDescriptor, SettingsPathOperation } from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
import { object } from '../../app/store/unknown-record.js'
import { useI18n } from '../../i18n.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { formatDshError } from '../../app/friendly-error.js'

interface Props {
  readonly snapshot: DshSettingsSnapshot
  readonly models: readonly ModelDescriptor[]
  readonly disabled: boolean
  readonly stale?: boolean
  readonly onRetry?: () => void
  readonly save: (namespace: string, operations: readonly SettingsPathOperation[]) => Promise<void>
  readonly setBusy: (key: string | undefined) => void
  readonly setError: (message: string | undefined) => void
}
function modelKey(provider: string, model: string): string {
  return JSON.stringify([provider, model])
}

export function AuxiliaryModelSettings({
  snapshot,
  models,
  disabled,
  stale = false,
  onRetry,
  save,
  setBusy,
  setError,
}: Props): ReactElement | null {
  const { locale, t } = useI18n()
  const info = snapshot.schema.auxiliary
  if (!info) return null
  const automatic = info.automatic
  const autoName =
    automatic === 'primary'
      ? t('settings.aux.primary')
      : automatic
        ? automatic.providerId + ' / ' + automatic.modelId
        : undefined
  const modelOptions = models.map((model) => ({
    value: modelKey(model.providerId, model.id),
    label: model.providerId + ' / ' + model.label,
  }))
  const write = (namespace: string, operations: readonly SettingsPathOperation[]): void => {
    if (disabled || stale || !snapshot.schema.writable || operations.length === 0) return
    setBusy(namespace)
    setError(undefined)
    void save(namespace, operations)
      .catch((error: unknown) => setError(formatDshError(error, t, t('settings.updateFailed'))))
      .finally(() => setBusy(undefined))
  }
  const render = (
    namespace: string,
    title: string,
    slot?: AuxiliaryModels['slots'][number],
  ): ReactElement | null => {
    if (!snapshot.schema.namespaces.some((ns) => ns.ns === namespace)) return null
    const prefs = object(snapshot.values[namespace])
    const current = prefs?.model ?? slot?.defaultModel ?? 'automatic'
    const fixed = object(current)
    const key =
      typeof current === 'string'
        ? current
        : typeof fixed?.provider === 'string' && typeof fixed.model === 'string'
          ? modelKey(fixed.provider, fixed.model)
          : ''
    const routes = slot
      ? [
          { value: 'primary', label: t('settings.aux.primary') },
          { value: 'auxiliary', label: t('settings.aux.shared') },
        ]
      : [{ value: 'automatic', label: t('settings.aux.auto') + (autoName ? ' · ' + autoName : '') }]
    const choices = [...routes, ...modelOptions]
    const selected = models.find((model) => modelKey(model.providerId, model.id) === key)
    const levels = selected?.reasoningLevels ?? []
    const effort = typeof prefs?.reasoningEffort === 'string' ? prefs.reasoningEffort : ''
    const defaultLabel =
      slot?.defaultEffort === 'lowest' ? t('settings.aux.lowest') : t('settings.aux.defaultEffort')
    const locked = disabled || stale || !snapshot.schema.writable
    return (
      <div key={namespace} className="dsh-auxiliary__row">
        <div>
          <strong>{title}</strong>
          {selected && effort && !levels.some((level) => level.id === effort) && (
            <small role="alert">{t('settings.aux.unsupported')}</small>
          )}
          {slot?.notice && <small>{t(`settings.aux.${slot.notice}`)}</small>}
        </div>
        <div className="dsh-auxiliary__choices">
          <SelectMenu
            density="regular"
            menuMode="overlay"
            label={choices.find((entry) => entry.value === key)?.label ?? t('settings.aux.unavailable')}
            ariaLabel={title}
            title={title}
            value={key}
            options={choices}
            disabled={locked}
            onChange={(value) => {
              if (value === key) return
              const model = models.find((entry) => modelKey(entry.providerId, entry.id) === value)
              if (!model && !routes.some((entry) => entry.value === value)) return
              const nextModel = model ? { provider: model.providerId, model: model.id } : value
              const nextLevels = model?.reasoningLevels ?? []
              const clearEffort = effort !== '' && !nextLevels.some((level) => level.id === effort)
              write(namespace, [
                { op: 'set', path: ['model'], value: nextModel },
                ...(clearEffort ? [{ op: 'unset' as const, path: ['reasoningEffort'] }] : []),
              ])
            }}
          />
          {(levels.length > 0 || effort !== '') && (
            <SelectMenu
              density="regular"
              menuMode="overlay"
              label={levels.find((level) => level.id === effort)?.label ?? (effort || defaultLabel)}
              ariaLabel={title + ' · ' + t('settings.aux.effort')}
              title={t('settings.aux.effort')}
              value={effort}
              options={[
                { value: '', label: defaultLabel },
                ...levels.map((level) => ({ value: level.id, label: level.label })),
              ]}
              disabled={locked}
              onChange={(value) => {
                if (value === effort) return
                write(namespace, [
                  value === ''
                    ? { op: 'unset', path: ['reasoningEffort'] }
                    : { op: 'set', path: ['reasoningEffort'], value },
                ])
              }}
            />
          )}
        </div>
      </div>
    )
  }
  return (
    <section className="dsh-auxiliary" aria-label={t('settings.aux.title')}>
      <strong>{t('settings.aux.title')}</strong>
      <p>{t('settings.aux.privacy')}</p>
      {stale && (
        <div className="dsh-settings__empty" role="status">
          <p>{t('settings.revisionRefreshRequired')}</p>
          {onRetry && (
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact"
              type="button"
              onClick={onRetry}
            >
              {t('runtime.retry')}
            </button>
          )}
        </div>
      )}
      {render('auxiliary-model', t('settings.aux.shared'))}
      {info.slots.map((slot) => render(slot.namespace, locale === 'zh' ? slot.zh : slot.en, slot))}
    </section>
  )
}
