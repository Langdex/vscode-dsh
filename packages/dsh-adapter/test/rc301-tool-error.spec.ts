import { expect, it } from 'vitest'
import { tool } from '../src/versions/rc6/tool-mappers.js'

it('keeps the tool error identity and only treats structured interruptions as stopped', () => {
  const result = {
    callId: 'a',
    name: 'web_fetch',
    error: { name: 'FetchError', code: 'fetch/timeout', message: 'Timed out' },
  }
  expect(tool(result)).toMatchObject({
    status: 'failed',
    error: 'Timed out',
    errorIdentity: 'FetchError: fetch/timeout',
  })
  expect(tool({ ...result, error: { code: 'interrupted', reason: 'Stopped by user' } })).toMatchObject({
    status: 'cancelled',
    error: 'Stopped by user',
  })
  expect(tool({ ...result, error: 'interrupted' }).status).toBe('failed')
})
