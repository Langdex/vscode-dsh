import { z } from 'zod'
import { malformedResponse } from '../alpha/remote-mux.js'

const id = z.string().trim().min(1)
export const directory = z.object({ kind: z.literal('dir'), path: z.string().min(1) })
export const environment = z.object({
  environmentId: id,
  resources: z.array(directory).min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export const baseline = z.object({
  items: z.array(z.object({ workspaceId: id, defaultEnvironmentId: id, path: z.string() })),
  environments: z.array(environment),
})
export function validateEnvironmentBaseline(value: unknown): void {
  const parsed = baseline.safeParse(value)
  if (!parsed.success) throw malformedResponse('workspace/follow environments')
  const { items, environments } = parsed.data
  if (
    items.length !== environments.length ||
    items.some(
      (item, index) =>
        item.defaultEnvironmentId !== environments[index]?.environmentId ||
        item.path !== environments[index]?.resources[0]?.path,
    )
  )
    throw malformedResponse('workspace/follow environment binding')
}
export function validateEnvironmentDelta(frame: Record<string, unknown>): boolean {
  if (frame.type === 'environment') {
    if (!environment.safeParse(frame.environment).success)
      throw malformedResponse('workspace/follow environment')
  } else if (frame.type === 'environmentRemoved') {
    if (!id.safeParse(frame.environmentId).success)
      throw malformedResponse('workspace/follow environmentRemoved')
  } else return false
  return true
}
