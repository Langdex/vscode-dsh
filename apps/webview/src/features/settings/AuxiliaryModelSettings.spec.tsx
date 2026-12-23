// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react'
import { parseDshSettingsSnapshot } from '../../app/store/host-settings.js'
import { AuxiliaryModelSettings } from './AuxiliaryModelSettings.js'
afterEach(cleanup)
const namespace = 'auxiliary-model-example'
const raw = {
  schema: {
    version: '1',
    writable: true,
    hasDocument: true,
    fields: [],
    namespaces: ['auxiliary-model', namespace].map((ns) => ({
      ns,
      revision: 3,
      applies: 'live',
      secrets: [],
      userFields: [],
    })),
    auxiliary: {
      automatic: 'primary',
      slots: [
        {
          namespace,
          en: 'Example',
          zh: '示例',
          defaultModel: 'primary',
          defaultEffort: 'lowest',
          notice: 'history',
        },
      ],
    },
  },
  values: { [namespace]: { model: 'primary' } },
}
it('uses host-provided task options and writes the exact provider and model', async () => {
  const snapshot = parseDshSettingsSnapshot(raw)
  if (!snapshot) throw new Error('missing snapshot')
  const save = vi.fn().mockResolvedValue(undefined)
  const props = {
    snapshot,
    models: [{ providerId: 'p', id: 'm', label: 'Model', supportsReasoning: false }],
    save,
    setBusy: vi.fn(),
    setError: vi.fn(),
    disabled: false,
  }
  const view = render(<AuxiliaryModelSettings {...props} />)
  expect(screen.getByText('This task can read conversation history.')).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: /^Example:/u }))
  fireEvent.click(screen.getByRole('option', { name: 'p / Model' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith(namespace, [
      { op: 'set', path: ['model'], value: { provider: 'p', model: 'm' } },
    ]),
  )
  view.rerender(<AuxiliaryModelSettings {...props} disabled />)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Example:/u }).disabled).toBe(true)
})
it('clears unsupported reasoning effort atomically when switching to a model or route without that level', async () => {
  const snapshot = parseDshSettingsSnapshot({
    ...raw,
    values: { [namespace]: { model: { provider: 'p', model: 'r1' }, reasoningEffort: 'high' } },
  })
  if (!snapshot) throw new Error('missing snapshot')
  const save = vi.fn().mockResolvedValue(undefined)
  const models = [
    {
      providerId: 'p',
      id: 'r1',
      label: 'Reasoner 1',
      supportsReasoning: true,
      reasoningLevels: [
        { id: 'low', label: 'Low' },
        { id: 'high', label: 'High' },
      ],
    },
    {
      providerId: 'p',
      id: 'r2',
      label: 'Reasoner 2',
      supportsReasoning: true,
      reasoningLevels: [{ id: 'high', label: 'High' }],
    },
    {
      providerId: 'p',
      id: 'basic',
      label: 'Basic',
      supportsReasoning: false,
    },
  ]
  render(
    <AuxiliaryModelSettings
      snapshot={snapshot}
      models={models}
      save={save}
      setBusy={vi.fn()}
      setError={vi.fn()}
      disabled={false}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /^Example:/u }))
  fireEvent.click(screen.getByRole('option', { name: 'p / Reasoner 2' }))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(namespace, [
      { op: 'set', path: ['model'], value: { provider: 'p', model: 'r2' } },
    ]),
  )
  fireEvent.click(screen.getByRole('button', { name: /^Example:/u }))
  fireEvent.click(screen.getByRole('option', { name: 'p / Basic' }))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(namespace, [
      { op: 'set', path: ['model'], value: { provider: 'p', model: 'basic' } },
      { op: 'unset', path: ['reasoningEffort'] },
    ]),
  )
  fireEvent.click(screen.getByRole('button', { name: /^Example:/u }))
  fireEvent.click(screen.getByRole('option', { name: 'Conversation model' }))
  await waitFor(() =>
    expect(save).toHaveBeenLastCalledWith(namespace, [
      { op: 'set', path: ['model'], value: 'primary' },
      { op: 'unset', path: ['reasoningEffort'] },
    ]),
  )
})
it('warns on externally persisted unsupported reasoning effort and allows resetting to default', async () => {
  const snapshot = parseDshSettingsSnapshot({
    ...raw,
    values: { [namespace]: { model: { provider: 'p', model: 'basic' }, reasoningEffort: 'high' } },
  })
  if (!snapshot) throw new Error('missing snapshot')
  const save = vi.fn().mockResolvedValue(undefined)
  render(
    <AuxiliaryModelSettings
      snapshot={snapshot}
      models={[{ providerId: 'p', id: 'basic', label: 'Basic', supportsReasoning: false }]}
      save={save}
      setBusy={vi.fn()}
      setError={vi.fn()}
      disabled={false}
    />,
  )
  expect(screen.getByRole('alert').textContent).toContain('does not list the selected effort')
  fireEvent.click(screen.getByRole('button', { name: /^Example · Reasoning effort:/u }))
  fireEvent.click(screen.getByRole('option', { name: 'Default (lowest supported)' }))
  await waitFor(() =>
    expect(save).toHaveBeenCalledExactlyOnceWith(namespace, [{ op: 'unset', path: ['reasoningEffort'] }]),
  )
})
it('offers retry and locks writes when auxiliary settings are stale', () => {
  const snapshot = parseDshSettingsSnapshot(raw)
  if (!snapshot) throw new Error('missing snapshot')
  const onRetry = vi.fn()
  render(
    <AuxiliaryModelSettings
      snapshot={snapshot}
      models={[]}
      save={vi.fn()}
      setBusy={vi.fn()}
      setError={vi.fn()}
      disabled={false}
      stale
      onRetry={onRetry}
    />,
  )
  expect(screen.getByRole<HTMLButtonElement>('button', { name: /^Example:/u }).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(onRetry).toHaveBeenCalledTimes(1)
})
it('ignores untrusted task namespaces without breaking the settings drawer', () => {
  const parsed = parseDshSettingsSnapshot({
    ...raw,
    schema: {
      ...raw.schema,
      auxiliary: { slots: [{ ...raw.schema.auxiliary.slots[0], namespace: 'permission' }] },
    },
  })
  expect(parsed).toBeDefined()
  expect(parsed?.schema.auxiliary).toBeUndefined()
})
