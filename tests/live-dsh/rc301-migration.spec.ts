import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { zstdCompressSync } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { LIVE_TIMEOUT_MS, startManagedRuntime } from './harness.js'

const supportedVersions = ['0.3.0-rc.1', '0.3.0-rc.2', '0.3.0-rc.3', '0.3.0-rc.4']
const version = process.env.DSH_LIVE_RUNTIME_VERSION ?? ''

describe.skipIf(process.env.DSH_LIVE_SMOKE !== '1' || !supportedVersions.includes(version))(
  'DSH legacy session migration',
  () => {
    it.each([0, 3])(
      'persists an explicitly opened V%i session across runtime restarts',
      async (version) => {
        const home = await mkdtemp(path.join(os.tmpdir(), 'dsh-live-migration-'))
        const id = 'migration-fixture'
        const slug = home
          .replace(
            /[^A-Za-z0-9._\-\\/:]/g,
            (character) => `~${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`,
          )
          .replace(/[\\/:]+/g, '-')
          .replace(/^-+/, '')
        const directory = path.join(home, 'sessions', `--${slug.slice(0, 251)}--`, id)
        await mkdir(directory, { recursive: true })
        const header = {
          type: 'session',
          version,
          id,
          cwd: home,
          createdAt: 1000,
          ...(version === 0 ? { agentPreset: 'standard' } : { isSeeded: false }),
          delegationDepth: 0,
        }
        await writeFile(
          path.join(directory, version === 0 ? 'session.jsonl.zstd' : 'session.v3.jsonl.zstd'),
          zstdCompressSync(JSON.stringify(header) + '\n'),
        )
        const runtime = await startManagedRuntime({ dshHome: home, removeDshHomeOnStop: false })
        const unsubscribe = runtime.backend.events.subscribe(() => undefined)
        try {
          const sessions = runtime.backend.sessions
          const status = async (): Promise<string | undefined> =>
            (await sessions.list()).items.find((item) => item.id === id)?.formatStatus
          expect(await status()).toBe('migration-required')
          await sessions.open?.(id)
          expect(await status()).toBe('migration-required')
          await sessions.activateForMigration?.(id, new AbortController().signal)
          await vi.waitFor(async () => expect(await status()).toBe('current'), { timeout: 5000 })
        } finally {
          unsubscribe()
          await runtime.stop()
        }
        const restarted = await startManagedRuntime({ dshHome: home, removeDshHomeOnStop: true })
        try {
          expect(
            (await restarted.backend.sessions.list()).items.find((item) => item.id === id)?.formatStatus,
          ).toBe('current')
        } finally {
          await restarted.stop()
        }
      },
      LIVE_TIMEOUT_MS,
    )
  },
)
