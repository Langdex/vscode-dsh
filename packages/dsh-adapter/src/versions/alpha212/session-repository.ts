import { AppError, type SessionDetail, type SessionSummary } from '@dsh-vscode/domain'

import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { requiredRecord, requiredSessionId } from '../../repositories/session/responses.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import { validAlpha171ProjectionBaseline } from '../alpha171/session-wire.js'
import { Rc172SessionRepository } from '../rc172/session-repository.js'

/** Most recently active sessions hydrated synchronously so top rows arrive titled immediately. */
const FOREGROUND_TITLE_HYDRATE_LIMIT = 8
const FOREGROUND_TITLE_CONCURRENCY = 6
const BACKGROUND_TITLE_CONCURRENCY = 2

/** Cold stored Sessions must be opened deliberately before migration and fork. */
export class Alpha212SessionRepository extends Rc172SessionRepository {
  private readonly titleRetryAt = new Map<string, number>()
  private readonly backgroundHydrateQueue: string[] = []
  private readonly backgroundHydrateQueued = new Set<string>()
  private readonly disposeController = new AbortController()
  private backgroundHydrateWorkers = 0

  public override dispose(): void {
    this.disposeController.abort()
    this.backgroundHydrateQueue.length = 0
    this.backgroundHydrateQueued.clear()
  }

  protected override async hydrateSessionTitles(
    items: readonly SessionSummary[],
    signal?: AbortSignal,
  ): Promise<void> {
    const now = Date.now()
    const missing = items
      .filter(
        (item) =>
          !item.blank &&
          item.formatStatus !== 'migration-required' &&
          !this.hasProjectedTitle(item.id) &&
          (this.titleRetryAt.get(item.id) ?? 0) <= now,
      )
      .sort((left, right) => {
        const rightTime = Date.parse(right.updatedAt)
        const leftTime = Date.parse(left.updatedAt)
        return (Number.isFinite(rightTime) ? rightTime : 0) - (Number.isFinite(leftTime) ? leftTime : 0)
      })
    const foreground = missing.slice(0, FOREGROUND_TITLE_HYDRATE_LIMIT)
    const background = missing.slice(FOREGROUND_TITLE_HYDRATE_LIMIT)
    let index = 0
    // Exact read-only observations rebuild cold projections without Agent
    // activation. Hydrate only the top recent sessions on the critical path;
    // older cold sessions backfill asynchronously so session.list stays fast.
    await Promise.all(
      Array.from({ length: Math.min(FOREGROUND_TITLE_CONCURRENCY, foreground.length) }, async () => {
        while (index < foreground.length) {
          signal?.throwIfAborted()
          const item = foreground[index++]
          if (item === undefined) return
          try {
            await this.readColdTitle(item.id, signal)
          } catch {
            signal?.throwIfAborted()
            this.titleRetryAt.set(item.id, Date.now() + 5_000)
          }
        }
      }),
    )
    if (background.length > 0 && !this.disposeController.signal.aborted) {
      this.enqueueBackgroundTitleHydration(background.map((item) => item.id))
    }
  }

  private enqueueBackgroundTitleHydration(sessionIds: readonly string[]): void {
    for (const sessionId of sessionIds) {
      if (this.backgroundHydrateQueued.has(sessionId) || this.hasProjectedTitle(sessionId)) continue
      this.backgroundHydrateQueued.add(sessionId)
      this.backgroundHydrateQueue.push(sessionId)
    }
    while (
      this.backgroundHydrateWorkers < BACKGROUND_TITLE_CONCURRENCY &&
      this.backgroundHydrateQueue.length > 0 &&
      !this.disposeController.signal.aborted
    ) {
      this.backgroundHydrateWorkers += 1
      void this.runBackgroundTitleWorker()
    }
  }

  private async runBackgroundTitleWorker(): Promise<void> {
    try {
      while (!this.disposeController.signal.aborted) {
        const sessionId = this.backgroundHydrateQueue.shift()
        if (sessionId === undefined) return
        try {
          if (this.hasProjectedTitle(sessionId) || (this.titleRetryAt.get(sessionId) ?? 0) > Date.now())
            continue
          const hydrated = await this.readColdTitle(sessionId, this.disposeController.signal)
          if (hydrated !== undefined && !this.disposeController.signal.aborted) {
            this.onBackendEvent?.({
              type: 'session.title',
              sessionId,
              title: hydrated.title,
              sequence: hydrated.sequence,
            })
          }
        } catch {
          if (this.disposeController.signal.aborted) return
          this.titleRetryAt.set(sessionId, Date.now() + 5_000)
        } finally {
          this.backgroundHydrateQueued.delete(sessionId)
        }
      }
    } finally {
      this.backgroundHydrateWorkers -= 1
    }
  }

  private async readColdTitle(
    sessionId: string,
    signal?: AbortSignal,
  ): Promise<{ readonly title: string; readonly sequence: number } | undefined> {
    const value = unwrapRpcResultValue<unknown>(
      await this.remoteTransport.remoteRequest('session/projections', { request: { sessionId } }, signal),
      'session/projections',
    )
    signal?.throwIfAborted()
    if (value === null) {
      this.titleRetryAt.set(sessionId, Date.now() + 30_000)
      return undefined
    }
    const projection = recordOrUndefined(value)
    // Migration is never triggered merely to decorate a directory row.
    if (projection?.kind === 'migration-required') {
      this.titleRetryAt.set(sessionId, Date.now() + 30_000)
      return undefined
    }
    if (projection?.kind !== 'sequenced') throw malformedTitleProjection()
    const { kind, ...baseline } = projection
    void kind
    if (!validAlpha171ProjectionBaseline(baseline) || typeof baseline.asOfSeq !== 'number')
      throw malformedTitleProjection()
    const values = recordOrUndefined(baseline.values)
    if (values?.title === undefined || values.title === null || values.title === '') {
      this.titleRetryAt.set(sessionId, Date.now() + 30_000)
      return undefined
    }
    if (typeof values.title !== 'string') throw malformedTitleProjection()
    this.remember({
      type: 'session.projection.baseline',
      projections: { [sessionId]: { asOfSequence: baseline.asOfSeq, values: { title: values.title } } },
    })
    this.titleRetryAt.delete(sessionId)
    return { title: values.title, sequence: baseline.asOfSeq }
  }

  public override async get(sessionId: string, signal?: AbortSignal): Promise<SessionDetail> {
    // This describes the decoded history. The catalog tracks the format on disk separately.
    return { ...(await super.get(sessionId, signal)), formatStatus: 'current' }
  }

  protected override mapSessionSummary(value: unknown): SessionSummary {
    const summary = super.mapSessionSummary(value)
    const status = recordOrUndefined(value)?.formatStatus
    if (status !== undefined && status !== 'current' && status !== 'migration-required')
      throw new AppError({
        code: 'PROTOCOL_ERROR',
        message: 'DSH returned an invalid session format status.',
        retryable: false,
      })
    return { ...summary, ...(status === undefined ? {} : { formatStatus: status }) }
  }

  public override async fork(
    sessionId: string,
    atSeq?: number,
    signal?: AbortSignal,
  ): Promise<SessionDetail> {
    let value: unknown
    try {
      value = unwrapRpcResultValue(
        await this.remoteTransport.remoteRequest(
          'session/fork',
          {
            request: { sessionId, allowMigration: false, ...(atSeq === undefined ? {} : { atSeq }) },
          },
          signal,
        ),
        'session/fork',
      )
    } catch (error) {
      if (
        error instanceof AppError &&
        (error.context?.rpcCode === 'session/migration-required' ||
          error.context?.wireCode === 'session/migration-required')
      )
        throw new AppError({
          code: 'INVALID_CONFIGURATION',
          message: 'Open the original session to migrate it before forking.',
          retryable: false,
        })
      throw error
    }
    return this.get(requiredSessionId(requiredRecord(value, 'session fork'), 'session fork'), signal)
  }
}

function malformedTitleProjection(): AppError {
  return new AppError({
    code: 'PROTOCOL_ERROR',
    message: 'DSH returned a malformed session title projection.',
    retryable: false,
  })
}
