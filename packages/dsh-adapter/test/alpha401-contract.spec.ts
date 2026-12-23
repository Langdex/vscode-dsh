import { describe, expect, it } from 'vitest'
import {
  validAlpha171SessionEventFrame,
  readAlpha171HistoryRecord,
} from '../src/versions/alpha171/session-wire.js'
import { alpha401SessionProfile as profile } from '../src/versions/alpha401/session-wire.js'
import { rc222SessionProfile } from '../src/versions/rc222/session-wire.js'
import {
  validateEnvironmentBaseline,
  validateEnvironmentDelta,
} from '../src/versions/alpha401/environments.js'

describe('environment-aware session contract', () => {
  it('preserves an environment event only on the new wire and rejects malformed ids', () => {
    const event = { seq: 1, time: 100, type: 'environment/change', data: { id: 'env' } }
    const frame = { type: 'event', event }
    expect(validAlpha171SessionEventFrame(frame, profile)).toBe(true)
    expect(readAlpha171HistoryRecord(frame, profile)?.event).toEqual(event)
    expect(profile.normalizeEvent?.(event)).toMatchObject({ seq: 1, type: 'system/message' })
    expect(validAlpha171SessionEventFrame(frame, rc222SessionProfile)).toBe(false)
    expect(validAlpha171SessionEventFrame({ ...frame, event: { ...event, data: { id: '' } } }, profile)).toBe(
      false,
    )
  })
  it('matches each environment to its workspace even with shared main directories', () => {
    const ids = ['a', 'b']
    const items = ids.map((id) => ({ workspaceId: id, defaultEnvironmentId: id, path: '/shared' }))
    const environments = ids.map((id) => ({
      environmentId: id,
      createdAt: '2026-12-23T00:00:00Z',
      updatedAt: '2026-12-23T00:00:00Z',
      resources: [
        { kind: 'dir', path: '/shared' },
        { kind: 'dir', path: '/' + id },
      ],
    }))
    expect(() => validateEnvironmentBaseline({ items, environments })).not.toThrow()
    expect(() => validateEnvironmentBaseline({ items, environments: [...environments].reverse() })).toThrow()
    expect(validateEnvironmentDelta({ type: 'environment', environment: environments[0] })).toBe(true)
    expect(validateEnvironmentDelta({ type: 'environmentRemoved', environmentId: 'a' })).toBe(true)
    expect(() => validateEnvironmentDelta({ type: 'environmentRemoved' })).toThrow()
  })
})
