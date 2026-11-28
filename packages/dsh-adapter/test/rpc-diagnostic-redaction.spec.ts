import { describe, expect, it } from 'vitest'
import { unwrapRpcResult } from '../src/versions/rc6/rpc.js'

describe('RPC diagnostic credential boundary', () => {
  it.each([
    ['authorization: Bearer fixture-private-token', 'fixture-private-token'],
    ['Authorization: Basic fixture-private-basic', 'fixture-private-basic'],
    ['Bearer fixture-bare-token', 'fixture-bare-token'],
    [
      'https://fixture-user:fixture-password@example.invalid/route?key=fixture-query-token',
      'fixture-password',
    ],
    ['https://example.invalid/route?key=fixture-query-token', 'fixture-query-token'],
    ['failed to open "C:\\fixture-private\\profile data\\session.jsonl"', 'fixture-private'],
  ])('redacts %s before returning an application error', (detail, secret) => {
    try {
      unwrapRpcResult(
        { result: { ok: false, error: { code: 'model-unavailable', message: detail } } },
        'session.selectModel',
      )
      throw new Error('Expected a rejected model selection')
    } catch (error) {
      expect(error).toMatchObject({ code: 'INVALID_CONFIGURATION' })
      expect((error as Error).message).toContain('The selected DSH model is unavailable.')
      expect((error as Error).message).not.toContain(secret)
    }
  })
})

describe('model discovery failures', () => {
  // DSH 0.2.2-rc.5 dsh-llm wraps the pi-ai discovery message without the provider error code.
  it.each([
    [
      'llm-pi-ai: no credential for provider route "example"; its profile resolves FIXTURE_KEY, which is not set',
      'MODEL_DISCOVERY_MISSING_KEY',
      false,
    ],
    [
      'https://example.invalid/models?key=fixture-private-token answered 401; check the API key',
      'MODEL_DISCOVERY_AUTH_FAILED',
      false,
    ],
    ['https://example.invalid/models answered 403; check the API key', 'MODEL_DISCOVERY_AUTH_FAILED', false],
    ['https://example.invalid/models answered 404', 'MODEL_DISCOVERY_ENDPOINT_NOT_FOUND', false],
    ['https://example.invalid/models answered 429', 'MODEL_DISCOVERY_RATE_LIMITED', true],
    ['https://example.invalid/models answered 504', 'MODEL_DISCOVERY_TIMEOUT', true],
    ['https://example.invalid/models answered 502', 'MODEL_DISCOVERY_SERVICE_ERROR', true],
    ['could not reach https://example.invalid/models', 'MODEL_DISCOVERY_UNREACHABLE', true],
    ['https://example.invalid/models did not answer with JSON', 'PROTOCOL_ERROR', false],
    [
      'pi-ai protocol "example" has no model listing this build can read; enter this provider\'s models by hand',
      'CAPABILITY_UNAVAILABLE',
      false,
    ],
    ['model discovery aborted by caller', 'REQUEST_CANCELLED', false],
    ['unrecognized provider error: fixture-private-text', 'MODEL_DISCOVERY_FAILED', false],
  ] as const)('classifies %s without retaining provider diagnostics', (message, code, retryable) => {
    expect(() =>
      unwrapRpcResult(
        { result: { ok: false, error: { code: 'model-discovery-failed', message } } },
        'llm.discoverModels',
      ),
    ).toThrowError(
      expect.objectContaining({ code, message: 'The DSH model catalog could not be loaded.', retryable }),
    )
  })
})
