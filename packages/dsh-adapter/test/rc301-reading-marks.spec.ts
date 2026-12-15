import { describe, expect, it, vi } from 'vitest'
import type { AlphaLoopbackApiClient } from '../src/versions/alpha/transport.js'
import { Rc301SessionRepository } from '../src/versions/rc301/session-repository.js'
import type { Rc6WorkspaceRepository } from '../src/repositories/workspace-repository.js'

function createRepository(client: Partial<AlphaLoopbackApiClient>): Rc301SessionRepository {
  return new Rc301SessionRepository(
    client as AlphaLoopbackApiClient,
    {} as Rc6WorkspaceRepository,
    undefined,
    {},
  )
}

describe('Rc301SessionRepository reading marks', () => {
  it('distinguishes unseen completions from manual unread marks', async () => {
    const repository = createRepository({
      openRemoteStream: async function* () {
        await Promise.resolve()
        yield {
          type: 'baseline',
          items: [
            { sessionId: 's-auto', completedTurn: 2, readTurn: 1, manualUnread: false },
            { sessionId: 's-manual', completedTurn: 2, readTurn: 2, manualUnread: true },
            { sessionId: 's-read', completedTurn: 2, readTurn: 2, manualUnread: false },
          ],
        }
      },
    })

    const marks = await repository.readMarks(AbortSignal.timeout(5000))
    expect(marks.get('s-auto')).toEqual({ throughTurn: 2, unread: true })
    expect(marks.get('s-manual')).toEqual({ throughTurn: 2, unread: true, manualUnread: true })
    expect(marks.get('s-read')).toEqual({ throughTurn: 2, unread: false })
  })

  it('forwards read and unread actions to sessionStatus/mark', async () => {
    const remoteRequest = vi.fn().mockResolvedValue({ ok: true, value: undefined })
    const repository = createRepository({ remoteRequest })
    const signal = AbortSignal.timeout(5000)

    await repository.markReading('s-1', false, 3, signal)
    await repository.markReading('s-1', true, 3, signal)

    expect(remoteRequest).toHaveBeenNthCalledWith(
      1,
      'sessionStatus/mark',
      { sessionId: 's-1', action: { type: 'read', throughTurn: 3 } },
      signal,
    )
    expect(remoteRequest).toHaveBeenNthCalledWith(
      2,
      'sessionStatus/mark',
      { sessionId: 's-1', action: { type: 'unread' } },
      signal,
    )
  })
})
