import type { ModelDescriptor } from '@dsh-vscode/domain'
import type { ReactElement } from 'react'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { useI18n } from '../../i18n.js'
import type { PluginConfigEntry, PluginField } from './PluginConfiguration.js'

export function isModelSettings(namespace: string): boolean {
  return namespace === 'subagent-model-selection-settings' || namespace === 'subagent-model-selection'
}

// DSH describes the two leaves separately but sets and unsets the route as one value.
export function groupModelFields(entry: PluginConfigEntry): PluginConfigEntry {
  if (!isModelSettings(entry.namespace)) return entry
  const leaves = entry.fields.filter((f) => f.field.startsWith('defaultModel.'))
  const rest = entry.fields.filter((f) => !leaves.includes(f))
  if (
    leaves.length !== 2 ||
    !['provider', 'model'].every((key) =>
      leaves.some((f) => f.field === 'defaultModel.' + key && f.kind === 'text'),
    )
  )
    return entry
  const route: PluginField = {
    field: 'defaultModel',
    path: entry.namespace + '.defaultModel',
    kind: 'object',
    label: 'defaultModel',
    description: undefined,
    overridden: leaves.some((f) => f.overridden),
  }
  return { ...entry, fields: [route, ...rest] }
}

interface Route {
  readonly provider: string
  readonly model: string
}
function isRoute(value: unknown): value is Route {
  return (
    typeof value === 'object' &&
    value !== null &&
    'provider' in value &&
    typeof value.provider === 'string' &&
    'model' in value &&
    typeof value.model === 'string'
  )
}
function routeId(route: Route): string {
  return JSON.stringify([route.provider, route.model])
}

interface Props {
  readonly models: readonly ModelDescriptor[]
  readonly id: string
  readonly value: unknown
  readonly multiple: boolean
  readonly label: string
  readonly disabled: boolean
  readonly onChange: (text: string, clear: boolean) => void
}

export function SubagentModelFields({
  models,
  value,
  id,
  multiple,
  label,
  disabled,
  onChange,
}: Props): ReactElement {
  const { t } = useI18n()
  const selected: Route[] = Array.isArray(value) ? value.filter(isRoute) : isRoute(value) ? [value] : []
  const choices = new Map<string, { route: Route; label: string }>()
  for (const model of models) {
    const route = { provider: model.providerId, model: model.id }
    choices.set(routeId(route), { route, label: model.label + ' · ' + model.providerId })
  }
  for (const route of selected) {
    if (!choices.has(routeId(route)))
      choices.set(routeId(route), { route, label: route.model + ' · ' + route.provider })
  }
  const current = selected[0] === undefined ? '' : routeId(selected[0])
  const inherit = t('plugins.builtinConfig.inherit')
  if (!multiple)
    return (
      <SelectMenu
        id={id}
        className="dsh-plugin-configuration__choice"
        density="regular"
        label={choices.get(current)?.label ?? inherit}
        title={label}
        ariaLabel={label}
        value={current}
        disabled={disabled}
        options={[
          { value: '', label: inherit },
          ...Array.from(choices, ([id, choice]) => ({ value: id, label: choice.label })),
        ]}
        onChange={(id) => {
          const choice = choices.get(id)
          if (id === '') onChange('', true)
          else if (choice !== undefined) onChange(JSON.stringify(choice.route), false)
        }}
      />
    )
  return (
    <div role="group" aria-label={label} className="dsh-builtin-config__models">
      {choices.size === 0
        ? t('plugins.builtinConfig.noModels')
        : Array.from(choices, ([id, choice]) => {
            const checked = selected.some((route) => routeId(route) === id)
            return (
              <label key={id}>
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() =>
                    onChange(
                      JSON.stringify(
                        checked
                          ? selected.filter((route) => routeId(route) !== id)
                          : [...selected, choice.route],
                      ),
                      false,
                    )
                  }
                />
                {choice.label}
              </label>
            )
          })}
    </div>
  )
}
