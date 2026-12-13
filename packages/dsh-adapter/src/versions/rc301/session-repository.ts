import { setTimeout as delay } from 'node:timers/promises'
import type { Rc6SessionRepositoryOptions } from '../../repositories/session-repository.js'
import type { Rc6WorkspaceRepository } from '../../repositories/workspace-repository.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { malformedResponse } from '../alpha/remote-mux.js'
import type { AlphaLoopbackApiClient } from '../alpha/transport.js'
import { readAlpha171SessionSnapshot } from '../alpha171/session-wire.js'
import { Rc222SessionRepository } from '../rc222/agent-team.js'
import { rc222SessionProfile } from '../rc222/session-wire.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'

export class Rc301SessionRepository extends Rc222SessionRepository {
  public constructor(
    private readonly client: AlphaLoopbackApiClient,
    workspaces: Rc6WorkspaceRepository,
    samePath: ((left: string, right: string) => boolean) | undefined,
    options: Rc6SessionRepositoryOptions,
  ) {
    super(client, workspaces, samePath, options)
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
      const snapshot = readAlpha171SessionSnapshot(frame, rc222SessionProfile)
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
