import { randomUUID } from 'node:crypto'
import * as vscode from 'vscode'
import { AppError } from '@dsh-vscode/domain'
import type { SurfaceDraft, WebviewRequest } from '@dsh-vscode/webview-protocol'
import { SIDEBAR_SURFACE_ID, VIEW_ID } from '../constants.js'
import type { WebviewSurface } from '../view/webview-surface.js'
import type { PostSurfaceEvent } from './host-event-pipeline.js'

type Reply = Extract<WebviewRequest, { type: 'surface.moveReply' }>['payload']

/** One sidebar can install one editor draft at a time. Replies must come from the requested surface and phase. */
export class SidebarHandoff {
  private active: AbortController | undefined
  private pending:
    { id: string; phase: Reply['phase']; surface: string; resolve: (reply: Reply) => void } | undefined
  private source: WebviewSurface | undefined

  public constructor(private readonly post: PostSurfaceEvent) {}

  public reply(surface: string | undefined, reply: Reply): void {
    const pending = this.pending
    if (
      pending &&
      pending.surface === surface &&
      pending.id === reply.transferId &&
      pending.phase === reply.phase
    )
      pending.resolve(reply)
  }

  public cancel(surface: string): void {
    if (surface === SIDEBAR_SURFACE_ID || surface === this.source?.surfaceId) this.active?.abort()
  }

  public async move(
    source: WebviewSurface,
    sidebar: WebviewSurface,
    signal: AbortSignal,
    isCurrent: () => boolean,
  ): Promise<void> {
    if (this.active) throw failed()
    const sessionId = source.sessionId
    if (!sessionId) throw failed()
    const controller = new AbortController()
    this.active = controller
    this.source = source
    const expiresAt = Date.now() + 25_000
    const lifetime = AbortSignal.any([controller.signal, signal, AbortSignal.timeout(25_000)])
    const transferId = randomUUID()
    const current = (): boolean => !lifetime.aborted && isCurrent() && source.sessionId === sessionId
    const exchange = async (
      surface: WebviewSurface,
      phase: Reply['phase'],
      draft?: SurfaceDraft,
    ): Promise<Reply> => {
      if (!current()) throw failed()
      // Register before posting: a ready Webview may reply immediately.
      let receive!: (reply: Reply) => void
      const answer = new Promise<Reply>((resolve) => {
        receive = resolve
      })
      this.pending = { id: transferId, phase, surface: surface.surfaceId, resolve: receive }
      const abort = (): void => receive({ transferId, phase, accepted: false })
      lifetime.addEventListener('abort', abort, { once: true })
      try {
        void this.post(
          surface.surfaceId,
          'ui.surface.move',
          { transferId, sessionId, phase, expiresAt, ...(draft ? { draft } : {}) },
          current,
        ).then((delivered) => {
          if (!delivered) abort()
        }, abort)
        const reply = await answer
        if (!reply.accepted || !current()) throw failed()
        return reply
      } finally {
        lifetime.removeEventListener('abort', abort)
        this.pending = undefined
      }
    }
    try {
      if (!current()) throw failed()
      if (!source.visible) await source.reveal(true)
      if (!(await source.waitUntilReady())) throw failed()
      const { draft } = await exchange(source, 'read')
      if (!draft) throw failed()
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`)
      if (!(await sidebar.waitUntilReady())) throw failed()
      await exchange(sidebar, 'install', draft)
      await exchange(source, 'close')
      if (!current()) throw failed()
      source.dispose()
    } finally {
      this.active = undefined
      this.source = undefined
    }
  }
}

function failed(): AppError {
  return new AppError({
    code: 'FEATURE_DISABLED',
    message: 'The chat could not be moved. Its editor tab was kept open.',
    retryable: true,
  })
}
