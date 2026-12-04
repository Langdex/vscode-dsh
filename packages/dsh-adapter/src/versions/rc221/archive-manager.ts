import { randomUUID } from 'node:crypto'
import { AppError } from '@dsh-vscode/domain'
import type { DshTransport } from '../../contracts.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import { Rc221PluginBundleRepository } from './plugin-manager-repository.js'

const PACKAGE = '@michengai/dsh-archive-manager'
const PROBE = 'workspaceRegistry/searchArchivedContent'
const DELETE = 'workspaceRegistry/deleteSession'

export async function archiveManagerAvailable(
  transport: DshTransport,
  signal?: AbortSignal,
): Promise<boolean> {
  const timeout = AbortSignal.timeout(2_000)
  const probeSignal = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  try {
    const plugins = await new Rc221PluginBundleRepository(transport).listPlugins(probeSignal)
    if (
      !plugins.some((entry) => entry.moduleName === PACKAGE && entry.enabled && entry.fiberPhase === 'active')
    )
      return false

    // This read-only Remote checks the archive set before opening any history.
    // A fresh ID reliably exercises its registered handler without reading user sessions.
    const sessionId = randomUUID()
    const result = recordOrUndefined(
      unwrapRpcResultValue<unknown>(
        await transport.remoteRequest(
          PROBE,
          { input: { sessionIds: [sessionId], query: 'archive capability' } },
          probeSignal,
        ),
        PROBE,
      ),
    )
    return (
      Array.isArray(result?.items) &&
      result.items.length === 0 &&
      Array.isArray(result.failures) &&
      result.failures.length === 1 &&
      recordOrUndefined(result.failures[0])?.sessionId === sessionId
    )
  } catch {
    signal?.throwIfAborted()
    return false
  }
}

export async function permanentlyDeleteSession(
  transport: DshTransport,
  sessionId: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!(await archiveManagerAvailable(transport, signal)))
    throw new AppError({
      code: 'CAPABILITY_UNAVAILABLE',
      message: 'Permanent session deletion requires an active Archive Manager plugin.',
      retryable: false,
    })

  signal?.throwIfAborted()
  // The plugin serializes the single-session operation for both archive states.
  let result: Record<string, unknown> | undefined
  try {
    result = recordOrUndefined(
      unwrapRpcResultValue<unknown>(await transport.remoteRequest(DELETE, { sessionId }, signal), DELETE),
    )
  } catch (error) {
    signal?.throwIfAborted()
    // Plugin errors can contain absolute paths to the session's storage.
    throw new AppError({
      code: error instanceof AppError ? error.code : 'INTERNAL_ERROR',
      message: 'Archive Manager could not delete the session.',
      retryable: error instanceof AppError && error.retryable,
    })
  }
  if (result?.deleted !== true)
    throw new AppError({
      code: 'PROTOCOL_ERROR',
      message: 'Archive Manager did not return a valid deletion result.',
      retryable: false,
    })
}
