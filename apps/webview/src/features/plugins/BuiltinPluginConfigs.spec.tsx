// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DshSettingsSchema } from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
import { I18nProvider, LOCALE_STORAGE_KEY } from '../../i18n.js'
import { BuiltinPluginConfigs } from './BuiltinPluginConfigs.js'

function snapshot(): DshSettingsSnapshot {
  const namespaces: DshSettingsSchema['namespaces'] = [
    { ns: 'session-log-deepseek', applies: 'live', revision: 1, userFields: [], secrets: [] },
    { ns: 'llm-pi-ai', applies: 'live', revision: 1, userFields: [], secrets: [] },
    { ns: 'permission', applies: 'live', revision: 1, userFields: [], secrets: [] },
    { ns: 'subagent', applies: 'live', revision: 2, userFields: [], secrets: [] },
    { ns: 'web', applies: 'live', revision: 3, userFields: [], secrets: [] },
    { ns: 'agent-loop', applies: 'live', revision: 4, userFields: [], secrets: [] },
    { ns: 'pwsh-sandbox', applies: 'live', revision: 5, userFields: ['timeoutMs'], secrets: [] },
    { ns: 'ui-cua', applies: 'restart', revision: 6, userFields: [], secrets: [] },
  ]
  return {
    schema: {
      version: 'test',
      writable: true,
      hasDocument: true,
      fields: [
        {
          path: 'session-log-deepseek.level',
          label: 'level',
          type: 'string',
          required: false,
          restartRequired: false,
        },
        {
          path: 'llm-pi-ai.baseUrl',
          label: 'baseUrl',
          type: 'string',
          required: false,
          restartRequired: false,
        },
        {
          path: 'permission.mode',
          label: 'mode',
          type: 'string',
          required: false,
          restartRequired: false,
        },
        {
          path: 'subagent.maxDepth',
          label: 'maxDepth',
          type: 'number',
          required: false,
          restartRequired: false,
        },
        {
          path: 'web.searchProvider',
          label: 'searchProvider',
          type: 'string',
          required: false,
          restartRequired: false,
        },
        {
          path: 'agent-loop.maxParallelToolCalls',
          label: 'maxParallelToolCalls',
          type: 'number',
          required: false,
          restartRequired: false,
        },
        {
          path: 'pwsh-sandbox.timeoutMs',
          label: 'timeoutMs',
          type: 'number',
          required: false,
          restartRequired: false,
        },
        {
          path: 'ui-cua.enabled',
          label: 'enabled',
          type: 'boolean',
          required: false,
          restartRequired: true,
        },
      ],
      namespaces,
    },
    values: {
      'session-log-deepseek': { level: 'info' },
      'llm-pi-ai': { baseUrl: 'https://example.test' },
      permission: { mode: 'ask' },
      subagent: { maxDepth: 3 },
      web: { searchProvider: 'auto' },
      'agent-loop': { maxParallelToolCalls: 8 },
      'pwsh-sandbox': { timeoutMs: 120_000 },
      'ui-cua': { enabled: true },
    },
  }
}

describe('BuiltinPluginConfigs', () => {
  afterEach(() => {
    cleanup()
    localStorage.removeItem(LOCALE_STORAGE_KEY)
  })

  it('localizes the expanded fields and saves model choices using the host namespace', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh')
    const base = snapshot()
    const ns = 'subagent-model-selection-settings'
    const data: DshSettingsSnapshot = {
      ...base,
      schema: {
        ...base.schema,
        namespaces: [
          ...base.schema.namespaces,
          { ns, revision: 10, userFields: [], applies: 'live', secrets: [] },
        ],
        fields: [
          ...base.schema.fields,
          ...(
            [
              ['subagent.maxActiveSubagents', 'number'],
              [ns + '.enabled', 'boolean'],
              [ns + '.defaultModel.provider', 'string'],
              [ns + '.defaultModel.model', 'string'],
              [ns + '.allowedModels', 'array'],
            ] as const
          ).map(([path, type]) => ({ path, label: path, type, required: false, restartRequired: false })),
        ],
      },
      values: { ...base.values, [ns]: { enabled: false, allowedModels: [] } },
    }
    const mutate = vi.fn().mockResolvedValue(undefined)
    render(
      <I18nProvider>
        <BuiltinPluginConfigs
          snapshot={data}
          models={[{ providerId: 'p', id: 'm', label: 'Model A', supportsReasoning: false }]}
          onReload={vi.fn().mockResolvedValue(data)}
          onMutateSettings={mutate}
        />
      </I18nProvider>,
    )
    fireEvent.click(screen.getByText('子智能体'))
    expect(screen.getByLabelText('最大递归深度')).toBeTruthy()
    expect(screen.getByLabelText('子智能体并行数量上限')).toBeTruthy()
    expect(screen.queryByText('subagent.maxDepth')).toBeNull()
    expect(screen.getByText('运行限制')).toBeTruthy()
    expect(screen.getByText('模型选择')).toBeTruthy()
    expect(screen.getByRole('button', { name: /子智能体默认模型/u }).textContent).toContain('与父 Agent 相同')
    fireEvent.click(screen.getByRole('switch', { name: '允许 Agent 为子智能体选择模型' }))
    expect(
      screen.getAllByRole('button', { name: '保存' }).every((button) => button.hasAttribute('disabled')),
    ).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Model A · p' }))
    fireEvent.click(screen.getByRole('button', { name: /子智能体默认模型/u }))
    fireEvent.click(screen.getByRole('option', { name: 'Model A · p' }))
    const save = screen
      .getAllByRole('button', { name: '保存' })
      .find((button) => !button.hasAttribute('disabled'))
    if (!save) throw new Error('Missing model save action')
    fireEvent.click(save)
    await waitFor(() =>
      expect(mutate).toHaveBeenCalledWith(
        ns,
        [
          { op: 'set', path: ['defaultModel'], value: { provider: 'p', model: 'm' } },
          { op: 'set', path: ['enabled'], value: true },
          { op: 'set', path: ['allowedModels'], value: [{ provider: 'p', model: 'm' }] },
        ],
        10,
      ),
    )
    for (const title of ['网页搜索与获取', 'Agent 循环', '终端']) fireEvent.click(screen.getByText(title))
    for (const label of ['网页搜索提供方', '并行工具调用数', '命令超时（毫秒）'])
      expect(screen.getByLabelText(label)).toBeTruthy()
  })

  it('shows only the five curated built-in plugin configs and excludes low-level namespaces', () => {
    render(
      <BuiltinPluginConfigs
        snapshot={snapshot()}
        onReload={vi.fn().mockResolvedValue(snapshot())}
        onMutateSettings={vi.fn().mockResolvedValue(undefined)}
      />,
    )

    expect(screen.getByText('Subagents')).toBeTruthy()
    expect(screen.getByText('Web search & fetch')).toBeTruthy()
    expect(screen.getByText('Agent loop')).toBeTruthy()
    expect(screen.getByText('Terminal')).toBeTruthy()
    expect(screen.getByText('Computer use')).toBeTruthy()

    expect(screen.queryByText('session-log-deepseek')).toBeNull()
    expect(screen.queryByText('llm-pi-ai')).toBeNull()
    expect(screen.queryByText('permission')).toBeNull()
  })

  it('expands a built-in config row to edit and save its settings', async () => {
    const onMutateSettings = vi.fn().mockResolvedValue(undefined)
    const onReload = vi.fn().mockResolvedValue(snapshot())
    render(
      <BuiltinPluginConfigs snapshot={snapshot()} onReload={onReload} onMutateSettings={onMutateSettings} />,
    )

    fireEvent.click(screen.getByRole('button', { name: /Terminal/u }))
    fireEvent.change(screen.getByLabelText(/Command timeout/u), { target: { value: '60000' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(onMutateSettings).toHaveBeenCalledWith(
        'pwsh-sandbox',
        [{ op: 'set', path: ['timeoutMs'], value: 60_000 }],
        5,
      ),
    )
    expect(onReload).toHaveBeenCalled()
  })

  it('toggles computer use directly via its inline switch', async () => {
    const onMutateSettings = vi.fn().mockResolvedValue(undefined)
    const onReload = vi.fn().mockResolvedValue(snapshot())
    render(
      <BuiltinPluginConfigs snapshot={snapshot()} onReload={onReload} onMutateSettings={onMutateSettings} />,
    )

    const toggle = screen.getByRole('switch', { name: 'Disable Computer use' })
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)

    await waitFor(() =>
      expect(onMutateSettings).toHaveBeenCalledWith(
        'ui-cua',
        [{ op: 'set', path: ['enabled'], value: false }],
        6,
      ),
    )
    expect(onReload).toHaveBeenCalled()
  })

  it('localizes computer use preferences as positive switches and writes inverted ui-cua flags', async () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'zh')
    const base = snapshot()
    const data: DshSettingsSnapshot = {
      ...base,
      schema: {
        ...base.schema,
        fields: [
          ...base.schema.fields,
          {
            path: 'ui-cua.blockSystemInput',
            label: 'blockSystemInput',
            type: 'boolean',
            required: false,
            restartRequired: false,
          },
          {
            path: 'ui-cua.blockPreview',
            label: 'blockPreview',
            type: 'boolean',
            required: false,
            restartRequired: false,
          },
          {
            path: 'ui-cua.blockAnimations',
            label: 'blockAnimations',
            type: 'boolean',
            required: false,
            restartRequired: false,
          },
        ],
      },
      values: {
        ...base.values,
        'ui-cua': {
          enabled: true,
          blockSystemInput: true,
          blockPreview: false,
          blockAnimations: false,
        },
      },
    }
    const onMutateSettings = vi.fn().mockResolvedValue(undefined)
    render(
      <I18nProvider>
        <BuiltinPluginConfigs
          snapshot={data}
          onReload={vi.fn().mockResolvedValue(data)}
          onMutateSettings={onMutateSettings}
        />
      </I18nProvider>,
    )

    fireEvent.click(screen.getByRole('button', { name: /自动电脑操作/u }))

    expect(screen.getByText('偏好设置')).toBeTruthy()
    expect(screen.queryByText('blockSystemInput')).toBeNull()
    expect(screen.queryByText('ui-cua.blockPreview')).toBeNull()

    const previewSwitch = screen.getByRole('switch', { name: '显示实时预览' })
    const animationsSwitch = screen.getByRole('switch', { name: '显示操作动画' })
    const systemInputSwitch = screen.getByRole('switch', { name: '允许请求使用系统鼠标和键盘' })

    expect(previewSwitch.getAttribute('aria-checked')).toBe('true')
    expect(animationsSwitch.getAttribute('aria-checked')).toBe('true')
    expect(systemInputSwitch.getAttribute('aria-checked')).toBe('false')

    fireEvent.click(previewSwitch)
    fireEvent.click(systemInputSwitch)

    expect(previewSwitch.getAttribute('aria-checked')).toBe('false')
    expect(systemInputSwitch.getAttribute('aria-checked')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() =>
      expect(onMutateSettings).toHaveBeenCalledWith(
        'ui-cua',
        [
          { op: 'set', path: ['blockPreview'], value: true },
          { op: 'set', path: ['blockSystemInput'], value: false },
        ],
        6,
      ),
    )
  })
})
