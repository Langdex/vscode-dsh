import { z } from 'zod'
import { id, requestBase } from './request-common.js'

/**
 * Surface routes control where the chat is hosted. The chat UI can live in the
 * secondary-side-bar view or in an editor-area WebviewPanel; these requests let
 * the Webview ask the Host to move itself or to open a specific session in the
 * editor area. Surface identity itself is Host-owned and is delivered to the
 * Webview through the `ui.surface.assigned` event, never chosen by the client.
 */
const MAX_DRAFT_CHARS = 1_000_000
export const surfaceDraftSchema = z
  .object({
    id,
    text: z.string().max(MAX_DRAFT_CHARS),
    quotes: z.array(z.object({ id, text: z.string().max(MAX_DRAFT_CHARS) }).strict()).max(1024),
  })
  .strict()
  .refine(
    ({ text, quotes }) =>
      text.length + quotes.reduce((length, quote) => length + quote.text.length, 0) <= MAX_DRAFT_CHARS,
    'The draft exceeds the handoff size limit.',
  )
export type SurfaceDraft = z.infer<typeof surfaceDraftSchema>
const moveIdentity = { transferId: id, sessionId: id, expiresAt: z.number().int().positive() }
export const surfaceMovePayloadSchema = z.discriminatedUnion('phase', [
  z.object({ ...moveIdentity, phase: z.literal('read') }).strict(),
  z.object({ ...moveIdentity, phase: z.literal('install'), draft: surfaceDraftSchema }).strict(),
  z.object({ ...moveIdentity, phase: z.literal('close') }).strict(),
])

export const surfaceRequestSchemas = [
  z
    .object({
      type: z.literal('surface.titlebarLayout'),
      ...requestBase,
      payload: z.object({ layout: z.enum(['compact', 'regular', 'wide']) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('surface.openInEditor'),
      ...requestBase,
      payload: z
        .object({
          sessionId: id,
          replaceCurrent: z.literal(true).optional(),
          // Bounded, Host-sanitized editor tab title. The Webview already holds
          // the session name; the Host never trusts it as more than a label.
          title: z.string().max(120).optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('surface.moveReply'),
      ...requestBase,
      payload: z
        .object({
          transferId: id,
          phase: z.enum(['read', 'install', 'close']),
          accepted: z.boolean(),
          draft: surfaceDraftSchema.optional(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('surface.moveToSidebar'),
      ...requestBase,
      payload: z.object({ preferredSessionId: id }).strict().optional(),
    })
    .strict(),
] as const
