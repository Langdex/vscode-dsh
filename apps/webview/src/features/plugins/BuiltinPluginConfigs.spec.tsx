// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DshSettingsSchema } from '@dsh-vscode/domain'
import type { DshSettingsSnapshot } from '../../app/store.js'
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
  afterEach(cleanup)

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
    fireEvent.change(screen.getByLabelText(/timeoutMs/u), { target: { value: '60000' } })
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
})
