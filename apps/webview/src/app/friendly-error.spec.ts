// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppError, type AppErrorCode } from '@dsh-vscode/domain'
import { PROTOCOL_VERSION, type WebviewRequest } from '@dsh-vscode/webview-protocol'
import { ProtocolClient, publicProtocolErrorCode, publicProtocolErrorMessage } from './protocol-client.js'
import { setActiveLocale, translate, type Locale, type Translate } from '../i18n.js'
import { formatDshError, formatDshErrorMessage } from './friendly-error.js'

function translator(locale: Locale): Translate {
  return (key, params) => {
    setActiveLocale(locale)
    return translate(key, params)
  }
}

describe('formatDshError', () => {
  const zh = translator('zh')
  const en = translator('en')
  afterEach(() => setActiveLocale('en'))

  it('recognizes a legacy conflict summary without structured error metadata', () => {
    expect(formatDshErrorMessage('DSH operation failed (SETTINGS_CONFLICT).', zh)).toBe(
      zh('dshError.settingsConflict'),
    )
  })

  const cases: {
    request: WebviewRequest
    code: AppErrorCode
    rpcCode: string
    key: string
  }[] = [
    {
      request: { type: 'preset.remove', requestId: 'remove', payload: { presetId: 'basic' } },
      code: 'PERMISSION_DENIED',
      rpcCode: 'agent-preset-read-only',
      key: 'dshError.presetReadOnly',
    },
    {
      request: { type: 'preset.read', requestId: 'read', payload: { presetId: 'missing' } },
      code: 'INVALID_CONFIGURATION',
      rpcCode: 'agent-preset-not-found',
      key: 'dshError.presetNotFound',
    },
    {
      request: {
        type: 'session.configure',
        requestId: 'configure',
        payload: {
          sessionId: 's1',
          configuration: {
            preset: 'basic',
            toolMode: 'native',
            permissionPreset: 'ask',
            planMode: false,
            model: { providerId: 'provider', modelId: 'model' },
          },
        },
      },
      code: 'INVALID_CONFIGURATION',
      rpcCode: 'agent-preset-locked',
      key: 'dshError.presetLocked',
    },
    {
      request: { type: 'plugin.credential.configure', requestId: 'credential', payload: { ref: 'plugin' } },
      code: 'PERMISSION_DENIED',
      rpcCode: 'credential-rejected',
      key: 'dshError.credentialRejected',
    },
    {
      request: {
        type: 'session.archive',
        requestId: 'archive',
        payload: { sessionId: 's1', archived: true },
      },
      code: 'BACKEND_BUSY',
      rpcCode: 'workspace-session-active',
      key: 'dshError.workspaceSessionActive',
    },
    {
      request: { type: 'plugin.credential.remove', requestId: 'unknown', payload: { ref: 'plugin' } },
      code: 'PERMISSION_DENIED',
      rpcCode: 'private-unknown',
      key: 'dshError.permissionDenied',
    },
  ]

  it.each(cases)(
    'delivers $rpcCode through the Host router and Webview client',
    async ({ request, code, rpcCode, key }) => {
      // The Host belongs to a separate TypeScript project.
      const { WebviewMessageRouter } = await vi.importActual<{
        WebviewMessageRouter: new (dependencies: {
          postMessage: (message: unknown) => Promise<boolean>
          handleRequest: () => Promise<unknown>
        }) => { handle(message: unknown): Promise<void> }
      }>('../../../extension/src/view/message-router.js')
      const router = new WebviewMessageRouter({
        handleRequest: () =>
          Promise.reject(
            new AppError({
              code,
              message: 'private-diagnostic',
              retryable: false,
              context: { rpcCode, rpcMethod: 'private-method' },
            }),
          ),
        postMessage: (message) => {
          window.dispatchEvent(
            new MessageEvent('message', { data: { protocolVersion: PROTOCOL_VERSION, message } }),
          )
          return Promise.resolve(true)
        },
      })
      const client = new ProtocolClient({
        postMessage: (message) => {
          void router.handle(message)
        },
        getState: () => undefined,
        setState: () => {},
      })
      try {
        const failure = await client.request<unknown>(request).catch((reason: unknown) => reason)
        expect(publicProtocolErrorCode(failure)).toBe(code)
        expect(publicProtocolErrorMessage(failure)).not.toContain('private-')
        expect(formatDshError(failure, zh, 'fallback')).toBe(zh(key))
        expect(formatDshError(failure, en, 'fallback')).toBe(en(key))
      } finally {
        client.dispose()
      }
    },
  )

  it('explains nested DSH HMR transactions with restart guidance in both locales', () => {
    const raw =
      'The DSH configuration is invalid. DSH method: settings.mutate. DSH code: settings-rejected. DSH detail: The DSH settings change was rejected. Details: HMR transactions cannot be nested'
    expect(formatDshError(new Error(raw), zh, 'fallback')).toContain('重启 DSH')
    expect(formatDshError(new Error(raw), zh, 'fallback')).not.toContain('settings.mutate')
    expect(formatDshError(new Error(raw), en, 'fallback')).toContain('restart DSH')
  })

  it('translates settings conflicts and extracts concise settings-rejected details', () => {
    const conflict = Object.assign(
      new Error(
        'DSH operation failed (SETTINGS_CONFLICT). DSH method: settings.mutate. DSH code: settings-conflict. DSH detail: The DSH settings changed; reload and retry.',
      ),
      { code: 'SETTINGS_CONFLICT' },
    )
    expect(formatDshError(conflict, zh, 'fallback')).toBe(zh('dshError.settingsConflict'))

    const rejected = new Error(
      'The DSH configuration is invalid. DSH method: settings.mutate. DSH code: settings-rejected. DSH detail: The DSH settings change was rejected. Details: default must be a string',
    )
    expect(formatDshError(rejected, zh, 'fallback')).toBe('DSH 拒绝了本次设置修改：default must be a string')
  })

  it('translates preset, connection, busy, and internal RPC errors', () => {
    expect(
      formatDshErrorMessage(
        'The DSH configuration is invalid. DSH method: agent-presets.set. DSH code: agent-preset-locked.',
        zh,
      ),
    ).toBe(zh('dshError.presetLocked'))
    expect(formatDshErrorMessage('The local DSH instance is unreachable.', zh)).toBe(
      zh('dshError.connectionLost'),
    )
    expect(formatDshErrorMessage('The DSH instance is busy.', zh)).toBe(zh('dshError.busy'))
    expect(
      formatDshErrorMessage(
        'DSH returned an internal error. DSH method: settings.mutate. DSH code: internal.',
        zh,
      ),
    ).toContain('重启 DSH')
  })

  it('preserves specific custom or test error messages without stripping them', () => {
    expect(formatDshError(new Error('Validated Host summary.'), en, 'fallback')).toBe(
      'Validated Host summary.',
    )
    expect(
      formatDshError(
        Object.assign(new Error('settings-rejected'), { code: 'INVALID_CONFIGURATION' }),
        en,
        'fallback',
      ),
    ).toBe('settings-rejected')
    expect(formatDshError('not an error', zh, '自定义回退')).toBe('自定义回退')
  })
})
