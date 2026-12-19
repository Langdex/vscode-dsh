// @vitest-environment jsdom

import { describe, expect, it, vi } from 'vitest'
import {
  applyOptimisticOrder,
  detectDropEdge,
  reorderDisplacementY,
  resolveBeforeId,
  resolveTargetIndex,
  type ActiveReorderDrag,
} from './reorder-drag.js'

describe('reorder drag geometry', () => {
  it('computes target indices for upward and downward moves', () => {
    expect(resolveTargetIndex(0, 1, 'before')).toBe(0)
    expect(resolveTargetIndex(0, 1, 'after')).toBe(1)
    expect(resolveTargetIndex(0, 2, 'before')).toBe(1)
    expect(resolveTargetIndex(0, 2, 'after')).toBe(2)

    expect(resolveTargetIndex(2, 1, 'after')).toBe(2)
    expect(resolveTargetIndex(2, 1, 'before')).toBe(1)
    expect(resolveTargetIndex(2, 0, 'after')).toBe(1)
    expect(resolveTargetIndex(2, 0, 'before')).toBe(0)
  })

  it('shifts intervening rows and glides the dragged placeholder into the open slot', () => {
    const downward: ActiveReorderDrag = {
      kind: 'session',
      workspaceId: 'w1',
      itemId: 'a',
      orderedIds: ['a', 'b', 'c', 'd'],
      sourceIndex: 0,
      targetIndex: 2,
      stepHeight: 36,
    }
    expect(reorderDisplacementY(downward, 0)).toBe(72)
    expect(reorderDisplacementY(downward, 1)).toBe(-36)
    expect(reorderDisplacementY(downward, 2)).toBe(-36)
    expect(reorderDisplacementY(downward, 3)).toBe(0)

    const upward: ActiveReorderDrag = {
      ...downward,
      itemId: 'd',
      sourceIndex: 3,
      targetIndex: 1,
    }
    expect(reorderDisplacementY(upward, 0)).toBe(0)
    expect(reorderDisplacementY(upward, 1)).toBe(36)
    expect(reorderDisplacementY(upward, 2)).toBe(36)
    expect(reorderDisplacementY(upward, 3)).toBe(-72)
  })

  it('resolves beforeId including moving to the end of the list', () => {
    const ids = ['a', 'b', 'c']
    expect(resolveBeforeId(ids, 'a', 1)).toBe('c')
    expect(resolveBeforeId(ids, 'a', 2)).toBeUndefined()
    expect(resolveBeforeId(ids, 'c', 0)).toBe('a')
    expect(resolveBeforeId(ids, 'c', 1)).toBe('b')
  })

  it('applies optimistic order both before a sibling and at the tail', () => {
    expect(applyOptimisticOrder(['a', 'b', 'c'], 'a', 'c')).toEqual(['b', 'a', 'c'])
    expect(applyOptimisticOrder(['a', 'b', 'c'], 'a', undefined)).toEqual(['b', 'c', 'a'])
    expect(applyOptimisticOrder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b'])
  })

  it('measures drop edge against unshifted layout bounds and defaults to before on zero-height rows', () => {
    const element = document.createElement('li')
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValueOnce(new DOMRect(0, 0, 200, 0))
    expect(detectDropEdge(element, 0, 0)).toBe('before')

    // Row visually shifted up by -36px from unshifted top 72 -> visual rect top is 36.
    vi.spyOn(element, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 36, 200, 36))
    expect(detectDropEdge(element, 50, -36)).toBe('before')
    expect(detectDropEdge(element, 95, -36)).toBe('after')
  })
})
