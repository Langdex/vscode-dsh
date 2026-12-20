import type { Translate } from '../i18n.js'
import { publicProtocolErrorCode } from './protocol-client.js'

const EXACT_HOST_FALLBACK_KEYS: Readonly<Record<string, string>> = {
  'The local DSH instance is unreachable.': 'dshError.connectionLost',
  'The DSH connection is no longer active. Reconnect before continuing.': 'dshError.connectionLost',
  'No compatible local DSH instance is running.': 'dshError.noRunningInstance',
  'The DSH instance is busy.': 'dshError.busy',
  'The DSH settings changed; reload and retry.': 'dshError.settingsConflict',
  'This DSH settings namespace is not exposed by the host.': 'dshError.settingsNotExposed',
  'The selected DSH model or provider is unavailable.': 'dshError.modelUnavailable',
  'The operation is not permitted.': 'dshError.permissionDenied',
  'This DSH capability is unavailable.': 'dshError.capabilityUnavailable',
  'The DSH interaction is no longer pending.': 'dshError.staleInteraction',
  'The DSH request was cancelled.': 'dshError.cancelled',
  'The DSH returned an invalid response.': 'dshError.protocolError',
  'DSH returned an internal error.': 'dshError.internal',
  'The DSH configuration is invalid.': 'dshError.invalidConfiguration',
}

const RPC_CODE_KEYS: Readonly<Record<string, string>> = {
  'settings-conflict': 'dshError.settingsConflict',
  'settings-not-exposed': 'dshError.settingsNotExposed',
  'agent-preset-read-only': 'dshError.presetReadOnly',
  'agent-preset-locked': 'dshError.presetLocked',
  'agent-preset-conflict': 'dshError.presetConflict',
  'agent-preset-not-found': 'dshError.presetNotFound',
  'agent-preset-invalid': 'dshError.presetInvalid',
  'peer-disposed': 'dshError.connectionLost',
  'writer-held': 'app.error.sessionWriterHeld',
  'agent-busy': 'dshError.busy',
  'workspace-session-active': 'dshError.workspaceSessionActive',
  'session-not-found': 'dshError.sessionNotFound',
  'model-unavailable': 'dshError.modelUnavailable',
  'model-discovery-failed': 'dshError.modelDiscoveryFailed',
  'credential-rejected': 'dshError.credentialRejected',
  cancelled: 'dshError.cancelled',
}

function extractRpcCode(raw: string): string | undefined {
  return /\bDSH code:\s*([a-z0-9-]+)\b/iu.exec(raw)?.[1]?.toLowerCase()
}

function extractTrailingDetail(raw: string): string | undefined {
  const detailsMatch = /\bDetails:\s*(.+)$/iu.exec(raw)
  const candidate = detailsMatch?.[1]?.trim()
  if (candidate !== undefined && candidate !== '') return candidate
  return undefined
}

function errorCodeOf(reason: unknown): string | undefined {
  const validated = publicProtocolErrorCode(reason)
  if (validated !== undefined) return validated
  if (typeof reason === 'object' && reason !== null && 'code' in reason && typeof reason.code === 'string')
    return reason.code
  return undefined
}

/**
 * Turn raw Host / DSH RPC failure summaries into clear, localized, actionable
 * guidance while leaving specific authored or test messages intact.
 */
export function formatDshErrorMessage(raw: string, t: Translate, code?: string): string {
  const trimmed = raw.trim()
  if (trimmed === '') return raw

  if (/\bHMR transactions cannot be nested\b/iu.test(trimmed)) return t('dshError.hmrNested')

  const rpcCode = extractRpcCode(trimmed)
  if (code === 'SETTINGS_CONFLICT' || rpcCode === 'settings-conflict') return t('dshError.settingsConflict')

  if (rpcCode === 'settings-rejected') {
    const detail = extractTrailingDetail(trimmed)
    return detail === undefined
      ? t('dshError.settingsRejected')
      : t('dshError.settingsRejectedDetail', { detail })
  }

  if (rpcCode === 'internal') {
    const detail = extractTrailingDetail(trimmed)
    return detail === undefined ? t('dshError.internal') : t('dshError.internalDetail', { detail })
  }

  if (rpcCode !== undefined) {
    const mapped = RPC_CODE_KEYS[rpcCode]
    if (mapped !== undefined) return t(mapped)
  }

  const exactKey = EXACT_HOST_FALLBACK_KEYS[trimmed]
  if (exactKey !== undefined) return t(exactKey)

  if (/^DSH operation failed \(SETTINGS_CONFLICT\)(?:\.|$)/u.test(trimmed))
    return t('dshError.settingsConflict')

  return raw
}

export function formatDshError(reason: unknown, t: Translate, fallback: string): string {
  if (!(reason instanceof Error) || reason.message.trim() === '') return fallback
  return formatDshErrorMessage(reason.message, t, errorCodeOf(reason))
}
