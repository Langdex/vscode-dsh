export type ReorderDropEdge = 'before' | 'after'

export interface ActiveReorderDrag {
  readonly kind: 'session' | 'workspace'
  readonly workspaceId?: string
  readonly itemId: string
  readonly orderedIds: readonly string[]
  readonly sourceIndex: number
  readonly targetIndex: number
  readonly stepHeight: number
  readonly dropTargetId?: string
  readonly dropEdge?: ReorderDropEdge
}

/** Measure one list row plus its vertical grid/flex gap for smooth live shifts. */
export function measureRowStepHeight(element: HTMLElement): number {
  const height = element.getBoundingClientRect().height
  if (!(height > 0)) return 0
  const parent = element.parentElement
  const gap = parent === null ? 0 : Number.parseFloat(getComputedStyle(parent).rowGap)
  return height + (Number.isFinite(gap) ? gap : 0)
}

/**
 * Resolve which half of a row the pointer is over relative to its unshifted
 * layout box. Subtracting the row's current visual shift creates a half-row
 * deadband so hovering near a boundary never oscillates between two slots.
 */
export function detectDropEdge(
  element: HTMLElement,
  clientY: number,
  currentShiftY: number,
): ReorderDropEdge {
  const rect = element.getBoundingClientRect()
  if (!(rect.height > 0)) return 'before'
  const unshiftedTop = rect.top - currentShiftY
  return clientY > unshiftedTop + rect.height / 2 ? 'after' : 'before'
}

export function resolveTargetIndex(sourceIndex: number, hoveredIndex: number, edge: ReorderDropEdge): number {
  if (hoveredIndex === sourceIndex) return sourceIndex
  if (sourceIndex < hoveredIndex) return edge === 'before' ? hoveredIndex - 1 : hoveredIndex
  return edge === 'before' ? hoveredIndex : hoveredIndex + 1
}

export function reorderDisplacementY(drag: ActiveReorderDrag | undefined, index: number): number {
  if (drag === undefined || !(drag.stepHeight > 0) || drag.sourceIndex === drag.targetIndex) return 0
  if (index === drag.sourceIndex) return (drag.targetIndex - drag.sourceIndex) * drag.stepHeight
  if (drag.sourceIndex < drag.targetIndex) {
    return index > drag.sourceIndex && index <= drag.targetIndex ? -drag.stepHeight : 0
  }
  return index >= drag.targetIndex && index < drag.sourceIndex ? drag.stepHeight : 0
}

export function resolveBeforeId(
  orderedIds: readonly string[],
  itemId: string,
  targetIndex: number,
): string | undefined {
  const remaining = orderedIds.filter((id) => id !== itemId)
  return remaining[targetIndex]
}

export function applyOptimisticOrder(
  orderedIds: readonly string[],
  itemId: string,
  beforeId: string | undefined,
): readonly string[] {
  const remaining = orderedIds.filter((id) => id !== itemId)
  if (remaining.length === orderedIds.length) return orderedIds
  if (beforeId === undefined) return [...remaining, itemId]
  const insertAt = remaining.indexOf(beforeId)
  if (insertAt < 0) return [...remaining, itemId]
  return [...remaining.slice(0, insertAt), itemId, ...remaining.slice(insertAt)]
}
