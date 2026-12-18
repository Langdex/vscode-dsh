import type { Translate } from '../../i18n.js'
import type { PluginField } from './PluginConfiguration.js'

const fieldKeys: Readonly<Record<string, readonly [string, string]>> = {
  'subagent.maxDepth': ['plugins.builtinConfig.maxDepth', 'plugins.builtinConfig.maxDepthHint'],
  'subagent.maxActiveSubagents': [
    'plugins.builtinConfig.maxActiveSubagents',
    'plugins.builtinConfig.maxActiveSubagentsHint',
  ],
  'subagent-model-selection-settings.defaultModel': [
    'plugins.builtinConfig.defaultModel',
    'plugins.builtinConfig.defaultModelHint',
  ],
  'subagent-model-selection-settings.enabled': [
    'plugins.builtinConfig.enabled',
    'plugins.builtinConfig.enabledHint',
  ],
  'subagent-model-selection-settings.allowedModels': [
    'plugins.builtinConfig.allowedModels',
    'plugins.builtinConfig.allowedModelsHint',
  ],
  'web.searchProvider': ['plugins.builtinConfig.searchProvider', 'plugins.builtinConfig.searchProviderHint'],
  'web.fetchProvider': ['plugins.builtinConfig.fetchProvider', 'plugins.builtinConfig.fetchProviderHint'],
  'web-search-deepseek.baseURL': ['plugins.builtinConfig.baseURL', 'plugins.builtinConfig.baseURLHint'],
  'web-search-deepseek.maxUses': ['plugins.builtinConfig.maxUses', 'plugins.builtinConfig.maxUsesHint'],
  'web-search-deepseek.apiKeyEnv': ['plugins.builtinConfig.apiKeyEnv', 'plugins.builtinConfig.apiKeyEnvHint'],
  'web-deepseek-api.count': ['plugins.builtinConfig.count', 'plugins.builtinConfig.countHint'],
  'web-deepseek-api.searchBilling': [
    'plugins.builtinConfig.searchBilling',
    'plugins.builtinConfig.billingHint',
  ],
  'web-deepseek-api.fetchBilling': [
    'plugins.builtinConfig.fetchBilling',
    'plugins.builtinConfig.billingHint',
  ],
  'web-deepseek-api.searchBaseURL': [
    'plugins.builtinConfig.searchBaseURL',
    'plugins.builtinConfig.baseURLHint',
  ],
  'web-deepseek-api.fetchBaseURL': [
    'plugins.builtinConfig.fetchBaseURL',
    'plugins.builtinConfig.baseURLHint',
  ],
  'web-deepseek-api.searchApiKeyEnv': [
    'plugins.builtinConfig.searchApiKeyEnv',
    'plugins.builtinConfig.apiKeyEnvHint',
  ],
  'web-deepseek-api.fetchApiKeyEnv': [
    'plugins.builtinConfig.fetchApiKeyEnv',
    'plugins.builtinConfig.apiKeyEnvHint',
  ],
  'agent-loop.maxParallelToolCalls': [
    'plugins.builtinConfig.maxParallelToolCalls',
    'plugins.builtinConfig.maxParallelToolCallsHint',
  ],
  'shell.timeoutMs': ['plugins.builtinConfig.timeoutMs', 'plugins.builtinConfig.timeoutMsHint'],
  'shell.maxOutputBytes': [
    'plugins.builtinConfig.maxOutputBytes',
    'plugins.builtinConfig.maxOutputBytesHint',
  ],
  'ui-cua.blockPreview': ['plugins.builtinConfig.showPreview', 'plugins.builtinConfig.showPreviewHint'],
  'ui-cua.blockAnimations': [
    'plugins.builtinConfig.showAnimations',
    'plugins.builtinConfig.showAnimationsHint',
  ],
  'ui-cua.blockSystemInput': [
    'plugins.builtinConfig.allowSystemInput',
    'plugins.builtinConfig.allowSystemInputHint',
  ],
}

const invertedBooleanDefaults: Readonly<Record<string, boolean>> = {
  'ui-cua.blockPreview': false,
  'ui-cua.blockAnimations': false,
  'ui-cua.blockSystemInput': true,
}

const fieldOrderByNamespace: Readonly<Record<string, readonly string[]>> = {
  'ui-cua': ['blockPreview', 'blockAnimations', 'blockSystemInput'],
}

export function invertedBooleanDefault(namespace: string, field: string): boolean | undefined {
  return invertedBooleanDefaults[`${namespace}.${field}`]
}

export function orderedBuiltinFields(
  namespace: string,
  fields: readonly PluginField[],
): readonly PluginField[] {
  const order = fieldOrderByNamespace[namespace]
  if (order === undefined) return fields
  return [...fields].sort((left, right) => {
    const leftIndex = order.indexOf(left.field)
    const rightIndex = order.indexOf(right.field)
    if (leftIndex === -1 && rightIndex === -1) return 0
    if (leftIndex === -1) return 1
    if (rightIndex === -1) return -1
    return leftIndex - rightIndex
  })
}

export function builtinSection(t: Translate, namespace: string): string | undefined {
  switch (namespace) {
    case 'subagent':
      return t('plugins.builtinConfig.limits')
    case 'subagent-model-selection':
    case 'subagent-model-selection-settings':
      return t('plugins.builtinConfig.models')
    case 'web':
      return t('plugins.builtinConfig.providers')
    case 'web-search-deepseek':
      return t('plugins.builtinConfig.legacy')
    case 'web-deepseek-api':
      return t('plugins.builtinConfig.api')
    case 'pwsh-sandbox':
      return 'PowerShell'
    case 'bash-sandbox':
      return 'Bash'
    case 'shell':
      return t('plugins.builtinConfig.shell.title')
    case 'ui-cua':
      return t('plugins.builtinConfig.preferences')
    default:
      return undefined
  }
}

export function builtinFieldCopy(
  t: Translate,
  namespace: string,
  field: PluginField,
): { label: string; hint: string } {
  const scope =
    namespace === 'pwsh-sandbox' || namespace === 'bash-sandbox'
      ? 'shell'
      : namespace === 'subagent-model-selection'
        ? 'subagent-model-selection-settings'
        : namespace
  const keys = fieldKeys[scope + '.' + field.field]
  return keys === undefined
    ? { label: field.label, hint: field.description ?? field.path }
    : { label: t(keys[0]), hint: t(keys[1]) }
}

export function builtinOption(t: Translate, field: PluginField, value: string): string {
  if (field.kind === 'boolean')
    return t(value === 'true' ? 'plugins.bundles.enable' : 'plugins.bundles.disable')
  if (field.path === 'web.searchProvider' || field.path === 'web.fetchProvider') {
    if (value === 'auto') return t('plugins.builtinConfig.auto')
    if (value === 'http') return t('plugins.builtinConfig.local')
    if (value === 'deepseek-official') return t('plugins.builtinConfig.legacy')
  }
  if (field.path === 'web-deepseek-api.searchBilling' || field.path === 'web-deepseek-api.fetchBilling') {
    if (value === 'auto') return t('plugins.builtinConfig.auto')
    if (value === 'account') return t('plugins.builtinConfig.account')
    if (value === 'api-key') return t('plugins.builtinConfig.apiKey')
  }
  return value
}
