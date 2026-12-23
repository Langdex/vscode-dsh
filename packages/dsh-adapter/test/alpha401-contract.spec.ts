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

  it('continues to admit compaction, retry, and legacy workflow history events on alpha401', () => {
    const events = [
      { seq: 1, time: 100, type: 'compaction/start', data: { compactionId: 'c1' } },
      { seq: 2, time: 101, type: 'compaction/end', data: { compactionId: 'c1' } },
      { seq: 3, time: 102, type: 'llm/retry-started', data: { retryId: 'r1', turn: 1, step: 1, retry: 1 } },
      { seq: 4, time: 103, type: 'tool-workflow/run-start', data: { runId: 'w1', name: 'legacy-flow' } },
      {
        seq: 5,
        time: 104,
        type: 'tool-workflow/agent-start',
        data: { runId: 'w1', seq: 1, label: 'Step 1', childId: 'child-1' },
      },
      {
        seq: 6,
        time: 105,
        type: 'tool-workflow/agent-end',
        data: { runId: 'w1', seq: 1, outcome: 'completed' },
      },
      {
        seq: 7,
        time: 106,
        type: 'tool-workflow/run-end',
        data: { runId: 'w1', stopReason: 'completed' },
      },
    ]
    for (const event of events) {
      const frame = { type: 'event', event }
      expect(validAlpha171SessionEventFrame(frame, profile)).toBe(true)
      expect(readAlpha171HistoryRecord(frame, profile)?.event).toEqual(event)
    }
  })
})
