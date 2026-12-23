import { z } from 'zod'
import { id, requestBase, session, promptSchema, agentConfigurationSchema } from './request-common.js'

export const sessionRequestSchemas = [
  z.object({ type: z.literal('permissions.presets.list'), ...requestBase }).strict(),
  z
    .object({
      type: z.literal('session.transcript.resync'),
      ...requestBase,
      payload: z.object({ sessionId: id }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.transcript.ack'),
      ...requestBase,
      payload: z.object({ sessionId: id, revision: z.number().int().nonnegative() }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.transcript.navigate'),
      ...requestBase,
      payload: z
        .object({
          sessionId: id,
          revision: z.number().int().nonnegative(),
          direction: z.enum(['older', 'newer', 'latest']),
          beforeSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
          targetSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.transcript.index'),
      ...requestBase,
      payload: z
        .object({
          sessionId: id,
          beforeSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.transcript.openContent'),
      ...requestBase,
      payload: z.object({ sessionId: id, revision: z.number().int().nonnegative(), nodeId: id }).strict(),
    })
    .strict(),
  z.object({ type: z.literal('workspace.list'), ...requestBase }).strict(),
  z.object({ type: z.literal('workspace.addFolder'), ...requestBase }).strict(),
  z
    .object({
      type: z.literal('workspace.rename'),
      ...requestBase,
      payload: z.object({ workspaceId: id, name: z.string().min(1).max(256) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('workspace.archiveAllSessions'),
      ...requestBase,
      payload: z.object({ workspaceId: id }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('workspace.reveal'),
      ...requestBase,
      payload: z.object({ workspaceId: id }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('workspace.remove'),
      ...requestBase,
      payload: z.object({ workspaceId: id }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('workspace.move'),
      ...requestBase,
      payload: z.object({ workspaceId: id, beforeWorkspaceId: id.optional() }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.move'),
      ...requestBase,
      payload: z.object({ workspaceId: id, sessionId: id, beforeSessionId: id.optional() }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.list'),
      ...requestBase,
      payload: z
        .object({
          workspaceId: id.optional(),
          search: z.string().max(512).optional(),
          archived: z.boolean().optional(),
          cursor: z.string().max(2048).optional(),
          limit: z.number().int().min(1).max(200).optional(),
        })
        .strict(),
    })
    .strict(),
  z.object({ type: z.literal('session.open'), ...requestBase, payload: z.object(session).strict() }).strict(),
  z
    .object({
      type: z.literal('session.create'),
      ...requestBase,
      payload: z
        .object({
          workspaceId: id.optional(),
          folderId: z.string().uuid().optional(),
          sessionId: id.optional(),
          reuseWorkspaceBlank: z.literal(true).optional(),
          title: z.string().max(512).optional(),
          configuration: agentConfigurationSchema,
        })
        .strict()
        .refine((p) => p.folderId === undefined || (p.workspaceId === undefined && p.sessionId === undefined))
        .refine(
          (payload) =>
            payload.reuseWorkspaceBlank !== true ||
            (payload.workspaceId !== undefined && payload.sessionId !== undefined),
          { message: 'Reusing a workspace blank session requires workspaceId and sessionId.' },
        ),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.rename'),
      ...requestBase,
      payload: z.object({ sessionId: id, title: z.string().min(1).max(512) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.markReading'),
      ...requestBase,
      payload: z
        .object({ sessionId: id, unread: z.boolean(), throughTurn: z.number().int().nonnegative() })
        .strict(),
    })
    .strict(),
  z.object({ type: z.literal('session.deletionCapability'), ...requestBase }).strict(),
  z
    .object({ type: z.literal('session.remove'), ...requestBase, payload: z.object(session).strict() })
    .strict(),
  z
    .object({
      type: z.literal('session.fork'),
      ...requestBase,
      payload: z.object({ sessionId: id, atSeq: z.number().int().nonnegative().optional() }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.archive'),
      ...requestBase,
      payload: z.object({ sessionId: id, archived: z.boolean() }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.sendPrompt'),
      ...requestBase,
      payload: promptSchema.extend({ mode: z.enum(['queue', 'steer']).default('queue') }),
    })
    .strict(),
  z
    .object({ type: z.literal('session.queue.resume'), ...requestBase, payload: z.object(session).strict() })
    .strict(),
  z
    .object({ type: z.literal('session.queue.list'), ...requestBase, payload: z.object(session).strict() })
    .strict(),
  z
    .object({
      type: z.literal('session.queue.update'),
      ...requestBase,
      payload: z.object({ inputId: id, text: z.string().max(1_000_000) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.queue.remove'),
      ...requestBase,
      payload: z.object({ inputId: id }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.queue.steer'),
      ...requestBase,
      payload: z.object({ inputId: id }).strict(),
    })
    .strict(),
  z
    .object({ type: z.literal('session.cancel'), ...requestBase, payload: z.object(session).strict() })
    .strict(),
  z
    .object({
      type: z.literal('session.configure'),
      ...requestBase,
      payload: z.object({ sessionId: id, configuration: agentConfigurationSchema }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('session.setAgentTeamMode'),
      ...requestBase,
      payload: z.object({ sessionId: id, enabled: z.boolean() }).strict(),
    })
    .strict(),
] as const
