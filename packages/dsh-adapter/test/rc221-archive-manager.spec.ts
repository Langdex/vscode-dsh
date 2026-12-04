import { describe, expect, it, vi, type Mock } from 'vitest'
import type { DshTransport } from '../src/contracts.js'
import { archiveManagerAvailable, permanentlyDeleteSession } from '../src/versions/rc221/archive-manager.js'

// Archive Manager 1.5.1, src/workspace.ts and src/archive-discovery.ts.
const plugin = {
  entryId: 'include:ui-workspace-archive-manager',
  moduleName: '@michengai/dsh-archive-manager',
  enabled: true,
  fiberPhase: 'active',
}
type ArchiveRemote = (
  endpoint: string,
  args: Readonly<Record<string, unknown>>,
  signal?: AbortSignal,
) => Promise<unknown>

function fixture(
  options: {
    readonly plugins?: readonly unknown[]
    readonly probeError?: Error
    readonly receipt?: unknown
    readonly deleteError?: boolean
  } = {},
): {
  readonly transport: DshTransport
  readonly remote: Mock<ArchiveRemote>
} {
  const remote = vi.fn<ArchiveRemote>().mockImplementation((endpoint, args) => {
    let value: unknown
    if (endpoint === 'pluginManager/listPlugins') value = options.plugins ?? [plugin]
    else if (endpoint === 'workspaceRegistry/searchArchivedContent') {
      if (options.probeError !== undefined) return Promise.reject(options.probeError)
      const { sessionIds } = args.input as { readonly sessionIds: readonly string[] }
      value = { items: [], failures: [{ sessionId: sessionIds[0], message: 'Not archived' }] }
    } else if (endpoint === 'workspaceRegistry/deleteSession') {
      if (options.deleteError === true)
        return Promise.resolve({
          ok: false,
          error: { code: 'internal', message: 'Cannot remove /private/session' },
        })
      value = options.receipt ?? { deleted: true }
    } else throw new Error(`Unexpected Remote ${endpoint}`)
    return Promise.resolve({ ok: true, value })
  })
  return {
    remote,
    transport: {
      remoteRequest: remote as DshTransport['remoteRequest'],
      request: () => Promise.reject(new Error('Unexpected legacy request')),
      openEventStream: async function* () {},
      close: async () => {},
    },
  }
}

describe('Archive Manager integration', () => {
  it.each([
    { plugins: [] },
    { plugins: [{ ...plugin, enabled: false }] },
    { plugins: [{ ...plugin, fiberPhase: 'pending' }] },
  ])('skips the capability probe without an enabled, active plugin', async ({ plugins }) => {
    const { transport, remote } = fixture({ plugins })
    await expect(archiveManagerAvailable(transport)).resolves.toBe(false)
    expect(remote).toHaveBeenCalledTimes(1)
  })

  it('keeps deletion unavailable if the plugin is active but its Remote is inaccessible', async () => {
    const { transport, remote } = fixture({ probeError: new Error('Unavailable') })
    await expect(permanentlyDeleteSession(transport, 'session-1')).rejects.toMatchObject({
      code: 'CAPABILITY_UNAVAILABLE',
    })
    expect(remote).toHaveBeenCalledTimes(2)
  })

  it('permanently deletes only the requested ID through the single-session Remote', async () => {
    const { transport, remote } = fixture()
    await expect(permanentlyDeleteSession(transport, 'session-1')).resolves.toBeUndefined()
    expect(remote).toHaveBeenNthCalledWith(
      3,
      'workspaceRegistry/deleteSession',
      { sessionId: 'session-1' },
      undefined,
    )
  })

  it.each([{}, { deleted: false }, { deleted: 'true' }])(
    'requires an affirmative receipt',
    async (receipt) => {
      const { transport } = fixture({ receipt })
      await expect(permanentlyDeleteSession(transport, 'session-1')).rejects.toMatchObject({
        code: 'PROTOCOL_ERROR',
      })
    },
  )

  it('does not forward storage paths from a failed deletion', async () => {
    const { transport } = fixture({ deleteError: true })
    await expect(permanentlyDeleteSession(transport, 'session-1')).rejects.toMatchObject({
      code: 'INTERNAL_ERROR',
      message: 'Archive Manager could not delete the session.',
    })
  })
})
