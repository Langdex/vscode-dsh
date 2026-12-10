import { describe, expect, it } from 'vitest'
import type { WorkspaceSummary } from '@dsh-vscode/domain'
import {
  DEFAULT_SESSION_FILTER,
  isFilteredSessionId,
  isSessionFilterTypo,
  normalizeSessionFilter,
  parseSessionFilters,
  visibleSessionCount,
} from './session-visibility.js'

describe('session visibility', () => {
  it('falls back to the default fragments only while the setting is unset', () => {
    expect(parseSessionFilters(undefined)).toEqual([DEFAULT_SESSION_FILTER])
    expect(parseSessionFilters('')).toEqual([])
  })

  it('canonicalizes fragments into one comparable spelling', () => {
    expect(normalizeSessionFilter(' Mnemon- , , Scratch ')).toBe('mnemon-,scratch')
    expect(parseSessionFilters(' Mnemon- , , Scratch ')).toEqual(['mnemon-', 'scratch'])
  })

  it('separates a deliberate empty filter from a draft that lost every fragment', () => {
    expect(isSessionFilterTypo('')).toBe(false)
    expect(isSessionFilterTypo(' , ')).toBe(true)
    expect(isSessionFilterTypo(',,')).toBe(true)
    expect(isSessionFilterTypo(' scratch ')).toBe(false)
  })

  it('hides a Session when any fragment is part of its identifier', () => {
    expect(isFilteredSessionId('mnemon-run-v1-aa94ed74', ['mnemon-'])).toBe(true)
    expect(isFilteredSessionId('mnemon-run-v1-aa94ed74', [])).toBe(false)
    expect(isFilteredSessionId('session-8dc1', ['mnemon-'])).toBe(false)
  })

  it('counts the Sessions the list would show', () => {
    const workspace: Pick<WorkspaceSummary, 'sessionCount' | 'sessionIds'> = {
      sessionCount: 3,
      sessionIds: ['session-a', 'mnemon-run-v1', 'session-b'],
    }
    expect(visibleSessionCount(workspace, ['mnemon-'])).toBe(2)
    expect(visibleSessionCount({ sessionCount: 3 }, ['mnemon-'])).toBe(3)
  })
})
