import { Rc301SessionRepository } from '../rc301/session-repository.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import { malformedResponse } from '../alpha/remote-mux.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'

export class Alpha401SessionRepository extends Rc301SessionRepository {
  public async resumeQueue(sessionId: string, signal?: AbortSignal): Promise<void> {
    const method = 'session/resumeQueue'
    const result = unwrapRpcResultValue<unknown>(
      await this.client.remoteRequest(method, { request: { sessionId } }, signal),
      method,
    )
    if (recordOrUndefined(result)?.accepted !== true) throw malformedResponse(method)
  }
}
