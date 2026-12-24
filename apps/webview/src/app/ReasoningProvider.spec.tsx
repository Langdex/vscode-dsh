// @vitest-environment jsdom
import { renderHook, act } from '@testing-library/react'
import { expect, it, afterEach } from 'vitest'
import { ReasoningProvider, useReasoningPreference } from './ReasoningProvider.js'
afterEach(() => localStorage.clear())
it('restores the selected reasoning level after remount', () => {
  const mount = (): ReturnType<typeof renderHook<ReturnType<typeof useReasoningPreference>, unknown>> =>
    renderHook(() => useReasoningPreference(), { wrapper: ReasoningProvider })
  const first = mount()
  expect(first.result.current?.reasoning).toBe('summary')
  act(() => first.result.current?.setReasoning('detailed'))
  first.unmount()
  const next = mount()
  expect(next.result.current?.reasoning).toBe('detailed')
  next.unmount()
})
