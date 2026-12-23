import { z } from 'zod'
import type { DshSettingsSchema, AuxiliaryModels } from '@dsh-vscode/domain'
import type { DshTransport } from '../../contracts.js'
import { Rc6SettingsRepository } from '../../repositories/settings-repository.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { callRpc } from '../rc6/rpc.js'

const text = z.string().trim().min(1).max(256)
const label = z.union([text, z.object({ en: text, zh: text.optional(), 'zh-CN': text.optional() })])
const metadata = z.object({
  auxiliaryAutomatic: z.union([z.literal('primary'), z.object({ provider: text, model: text })]).nullish(),
  auxiliarySlots: z.array(
    z.object({
      settingsNs: z
        .string()
        .regex(/^auxiliary-model-[a-z0-9_-]+$/iu)
        .max(240),
      label,
      notice: z.enum(['fullAccess', 'sessionLog', 'history']).optional(),
      defaultModel: z.enum(['primary', 'auxiliary']),
      defaultEffort: z.enum(['inherit', 'lowest']),
    }),
  ),
})

export function auxiliaryModels(value: unknown, schema: DshSettingsSchema): AuxiliaryModels | undefined {
  const parsed = metadata.safeParse(value)
  if (!parsed.success) return undefined
  const allowed = new Set(schema.namespaces.map((ns) => ns.ns))
  const slots = parsed.data.auxiliarySlots.flatMap((slot) => {
    if (!allowed.delete(slot.settingsNs)) return []
    const en = typeof slot.label === 'string' ? slot.label : slot.label.en
    const zh = typeof slot.label === 'string' ? slot.label : (slot.label.zh ?? slot.label['zh-CN'] ?? en)
    return [
      {
        namespace: slot.settingsNs,
        en,
        zh,
        defaultModel: slot.defaultModel,
        defaultEffort: slot.defaultEffort,
        ...(slot.notice ? { notice: slot.notice } : {}),
      },
    ]
  })
  const automatic = parsed.data.auxiliaryAutomatic
  return {
    slots,
    ...(automatic
      ? {
          automatic:
            automatic === 'primary'
              ? ('primary' as const)
              : { providerId: automatic.provider, modelId: automatic.model },
        }
      : {}),
  }
}

export class Alpha401SettingsRepository extends Rc6SettingsRepository {
  constructor(private readonly catalogClient: DshTransport) {
    super(catalogClient)
  }
  public override async readSnapshot(
    signal?: AbortSignal,
  ): ReturnType<Rc6SettingsRepository['readSnapshot']> {
    const original = await super.readSnapshot(signal)
    const cua = recordOrUndefined(original.values['ui-cua'])
    // The upstream preference now permits requesting system input. This is not an approval.
    const snapshot =
      cua && cua.blockSystemInput === undefined
        ? { ...original, values: { ...original.values, 'ui-cua': { ...cua, blockSystemInput: false } } }
        : original
    if (
      !snapshot.schema.namespaces.some(
        (row) => row.ns === 'auxiliary-model' || row.ns.startsWith('auxiliary-model-'),
      )
    )
      return snapshot
    try {
      const catalog = await callRpc<unknown>(this.catalogClient, 'llm.models', {}, signal)
      const auxiliary = auxiliaryModels(catalog, snapshot.schema)
      if (auxiliary) return { ...snapshot, schema: { ...snapshot.schema, auxiliary } }
    } catch (error) {
      // The optional model directory must not block unrelated settings.
      if (signal?.aborted) throw error
    }
    return snapshot
  }
}
