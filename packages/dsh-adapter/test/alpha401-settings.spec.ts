import { describe, it, expect, vi } from 'vitest'
import type { DshTransport } from '../src/contracts.js'
import { Alpha401SettingsRepository, auxiliaryModels } from '../src/versions/alpha401/settings-repository.js'

const emptySchema = { uid: 1, refs: { '1': { type: 'object', dict: {} } } }
const ns = 'auxiliary-model-custom'
const schema = {
  version: '1',
  writable: true,
  hasDocument: true,
  fields: [],
  namespaces: [{ ns, applies: 'live' as const, revision: 1, secrets: [], userFields: [] }],
}

function makeTransport(handlers: { readonly describe: unknown; readonly models?: () => unknown }): {
  readonly transport: DshTransport
  readonly request: ReturnType<typeof vi.fn>
} {
  const request = vi.fn(async (method: string) => {
    if (method === 'settings.describe') return { result: { ok: true, value: handlers.describe } }
    if (method === 'llm.models')
      return { result: { ok: true, value: await Promise.resolve(handlers.models?.()) } }
    throw new Error(`unexpected rpc ${method}`)
  })
  return {
    transport: {
      request,
      remoteRequest: vi.fn(),
    } as unknown as DshTransport,
    request,
  }
}

describe('alpha401 settings repository', () => {
  it('only exposes described auxiliary slots and localized labels', () => {
    const slot = {
      settingsNs: ns,
      label: { en: 'Example', 'zh-CN': '示例' },
      defaultModel: 'primary',
      defaultEffort: 'inherit',
      notice: 'fullAccess',
      rowId: 'private',
    }
    const view = auxiliaryModels(
      {
        auxiliarySlots: [slot, slot, { ...slot, settingsNs: 'auxiliary-model-not-present' }],
        auxiliaryAutomatic: { provider: 'p', model: 'm' },
      },
      schema,
    )
    expect(view).toEqual({
      slots: [
        {
          namespace: ns,
          en: 'Example',
          zh: '示例',
          defaultModel: 'primary',
          defaultEffort: 'inherit',
          notice: 'fullAccess',
        },
      ],
      automatic: { providerId: 'p', modelId: 'm' },
    })
    expect(auxiliaryModels({ auxiliarySlots: [] }, schema)).toEqual({ slots: [] })
    expect(auxiliaryModels({}, schema)).toBeUndefined()
  })

  it('defaults ui-cua.blockSystemInput to false when absent and enriches auxiliary metadata', async () => {
    const { transport, request } = makeTransport({
      describe: {
        writable: true,
        hasDocument: true,
        namespaces: [
          { ns: 'ui-cua', schema: emptySchema, value: {}, applies: 'live', secrets: [], revision: 1 },
          { ns, schema: emptySchema, value: { model: 'primary' }, applies: 'live', secrets: [], revision: 2 },
        ],
      },
      models: () => ({
        auxiliaryAutomatic: 'primary',
        auxiliarySlots: [
          {
            settingsNs: ns,
            label: { en: 'Title', zh: '标题' },
            defaultModel: 'primary',
            defaultEffort: 'lowest',
            notice: 'history',
          },
        ],
      }),
    })
    const snapshot = await new Alpha401SettingsRepository(transport).readSnapshot()
    expect(snapshot.values['ui-cua']).toEqual({ blockSystemInput: false })
    expect(snapshot.schema.auxiliary).toEqual({
      automatic: 'primary',
      slots: [
        {
          namespace: ns,
          en: 'Title',
          zh: '标题',
          defaultModel: 'primary',
          defaultEffort: 'lowest',
          notice: 'history',
        },
      ],
    })
    expect(request).toHaveBeenCalledWith('llm.models', {}, undefined)
  })

  it('preserves explicit ui-cua.blockSystemInput and keeps settings readable when llm.models fails', async () => {
    const { transport } = makeTransport({
      describe: {
        writable: true,
        hasDocument: false,
        namespaces: [
          {
            ns: 'ui-cua',
            schema: emptySchema,
            value: { blockSystemInput: true },
            applies: 'live',
            secrets: [],
            revision: 1,
          },
          { ns, schema: emptySchema, value: {}, applies: 'live', secrets: [], revision: 2 },
        ],
      },
      models: () => {
        throw new Error('catalog unavailable')
      },
    })
    const snapshot = await new Alpha401SettingsRepository(transport).readSnapshot()
    expect(snapshot.values['ui-cua']).toEqual({ blockSystemInput: true })
    expect(snapshot.schema.auxiliary).toBeUndefined()
  })

  it('rethrows abort errors from llm.models and skips llm.models without auxiliary namespaces', async () => {
    const noAux = makeTransport({
      describe: {
        writable: true,
        hasDocument: false,
        namespaces: [
          { ns: 'permission', schema: emptySchema, value: {}, applies: 'live', secrets: [], revision: 1 },
        ],
      },
    })
    await new Alpha401SettingsRepository(noAux.transport).readSnapshot()
    expect(noAux.request).not.toHaveBeenCalledWith('llm.models', {}, undefined)

    const controller = new AbortController()
    const aborting = makeTransport({
      describe: {
        writable: true,
        hasDocument: false,
        namespaces: [{ ns, schema: emptySchema, value: {}, applies: 'live', secrets: [], revision: 1 }],
      },
      models: () => {
        controller.abort()
        throw new DOMException('Aborted', 'AbortError')
      },
    })
    await expect(
      new Alpha401SettingsRepository(aborting.transport).readSnapshot(controller.signal),
    ).rejects.toThrow('Aborted')
  })
})
