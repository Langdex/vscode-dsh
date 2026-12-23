import { setTimeout as delay } from 'node:timers/promises'
import type { SessionReadingMark } from '@dsh-vscode/domain'
import type { Rc6SessionRepositoryOptions } from '../../repositories/session-repository.js'
import type { Rc6WorkspaceRepository } from '../../repositories/workspace-repository.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { malformedResponse } from '../alpha/remote-mux.js'
import type { AlphaLoopbackApiClient } from '../alpha/transport.js'
import { readAlpha171SessionSnapshot } from '../alpha171/session-wire.js'
import { Rc222SessionRepository } from '../rc222/agent-team.js'
import { rc222SessionProfile } from '../rc222/session-wire.js'
import { unwrapOptionalRpcResultValue, unwrapRpcResultValue } from '../rc6/rpc.js'

export class Rc301SessionRepository extends Rc222SessionRepository {
  public constructor(
    protected readonly client: AlphaLoopbackApiClient,
    workspaces: Rc6WorkspaceRepository,
    samePath: ((left: string, right: string) => boolean) | undefined,
    options: Rc6SessionRepositoryOptions,
  ) {
    super(client, workspaces, samePath, options)
  }

  public async readMarks(signal: AbortSignal): Promise<ReadonlyMap<string, SessionReadingMark>> {
    for await (const frame of this.client.openRemoteStream('sessionStatus/follow', {}, signal)) {
      const base = recordOrUndefined(frame)
      if (base?.type !== 'baseline' || !Array.isArray(base.items)) break
      const marks = new Map<string, SessionReadingMark>()
      for (const raw of base.items) {
        const item = recordOrUndefined(raw)
        if (
          !item ||
          typeof item.sessionId !== 'string' ||
          typeof item.completedTurn !== 'number' ||
          !Number.isSafeInteger(item.completedTurn) ||
          item.completedTurn < 0 ||
          typeof item.readTurn !== 'number' ||
          !Number.isSafeInteger(item.readTurn) ||
          item.readTurn < 0 ||
          typeof item.manualUnread !== 'boolean'
        )
          throw malformedResponse('sessionStatus/follow')
        marks.set(item.sessionId, {
          throughTurn: item.completedTurn,
          unread: item.manualUnread || item.completedTurn > item.readTurn,
          ...(item.manualUnread ? { manualUnread: true } : {}),
        })
      }
      return marks
    }
    throw malformedResponse('sessionStatus/follow')
  }

  public async markReading(
    sessionId: string,
    unread: boolean,
    throughTurn: number,
    signal: AbortSignal,
  ): Promise<void> {
    const action = unread ? { type: 'unread' } : { type: 'read', throughTurn }
    unwrapOptionalRpcResultValue(
      await this.client.remoteRequest('sessionStatus/mark', { sessionId, action }, signal),
      'sessionStatus/mark',
    )
  }

  public async activateForMigration(
    sessionId: string,
    signal: AbortSignal,
  ): Promise<'current' | 'migration-required' | undefined> {
    // V4 history can be synthesized from a legacy file. Consult the catalog,
    // not the decoded detail. Restored windows can open before the first list.
    const summary = await this.getSummary(sessionId, signal)
    if (summary.formatStatus === 'current' || summary.origin === 'subagent') return
    const readFormat = async (): Promise<'current' | 'migration-required' | undefined> => {
      const projection = unwrapRpcResultValue<unknown>(
        await this.client.remoteRequest('session/projections', { request: { sessionId } }, signal),
        'session/projections',
      )
      const kind = recordOrUndefined(projection)?.kind
      if (kind === 'sequenced') return 'current'
      return kind === 'migration-required' ? kind : undefined
    }
    if (summary.formatStatus === undefined && (await readFormat()) !== 'migration-required') return
    signal.throwIfAborted()
    // DSH retains the activation lease before yielding the first snapshot.
    // Leave the ordinary follow stream (including its reconnects) passive.
    const request = { address: { kind: 'session', sessionId }, activate: true, maxMessages: 1 }
    for await (const frame of this.client.openRemoteStream('session/follow', { request }, signal)) {
      const snapshot = readAlpha171SessionSnapshot(
        frame,
        this.client.sessionWireProfile ?? rc222SessionProfile,
      )
      if (recordOrUndefined(snapshot?.header)?.id !== sessionId)
        throw malformedResponse('session/follow snapshot')
      // The first frame is a readable history, not a migration receipt. Keep
      // the stream alive briefly while DSH acquires its writer and publishes.
      for (const ms of [50, 150, 300]) {
        await delay(ms, undefined, { signal })
        if ((await readFormat()) === 'current') return 'current'
      }
      return 'migration-required'
    }
    signal.throwIfAborted()
    throw malformedResponse('session/follow snapshot')
  }
}
