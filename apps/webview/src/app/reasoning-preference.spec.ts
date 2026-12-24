// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { readReasoningLevel, rememberReasoningLevel } from './reasoning-preference.js'

it('defaults to summary when the saved reasoning level is invalid or storage is blocked', () => {
  localStorage.setItem('dsh-webview-reasoning', 'unknown')
  try {
    expect(readReasoningLevel()).toBe('summary')
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readReasoningLevel()).toBe('summary')
    expect(() => rememberReasoningLevel('detailed')).not.toThrow()
  } finally {
    vi.restoreAllMocks()
    localStorage.removeItem('dsh-webview-reasoning')
  }
})
