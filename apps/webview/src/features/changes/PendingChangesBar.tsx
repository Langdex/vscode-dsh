import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ChangeRejectResult, ChangeSetFile, ChangeSnapshotState } from '@dsh-vscode/domain'

import { motionScale, subscribeToMotion } from '../../app/motion.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

export interface PendingChangesBarProps {
  readonly changes: readonly ChangeSetFile[]
  readonly disabled?: boolean
  readonly onOpenDiff: (changeId: string) => Promise<void>
  readonly onAccept: (changeIds: readonly string[]) => Promise<readonly ChangeSetFile[]>
  readonly onReject: (changeIds: readonly string[]) => Promise<ChangeRejectResult | undefined>
}

interface PendingFileGroup {
  readonly key: string
  readonly relativePath: string
  readonly primaryChangeId: string
  readonly changeIds: readonly string[]
  readonly additions?: number
  readonly deletions?: number
  readonly snapshotState: ChangeSnapshotState | undefined
}

interface DisplayRow {
  readonly group: PendingFileGroup
  readonly status: 'entering' | 'steady' | 'exiting'
}

const FALLBACK_FAST_MS = 120
const FALLBACK_DISCLOSURE_MS = 180
const EXIT_BUFFER_MS = 48

function isPendingChange(change: ChangeSetFile): boolean {
  return (
    change.historyOnly !== true &&
    change.evidence !== 'failed' &&
    (change.reviewState === 'unreviewed' ||
      change.reviewState === 'viewed' ||
      change.reviewState === 'needs-attention')
  )
}

function groupPendingByFile(changes: readonly ChangeSetFile[]): readonly PendingFileGroup[] {
  const byKey = new Map<string, ChangeSetFile[]>()
  for (const change of changes) {
    if (!isPendingChange(change)) continue
    const key = `${change.workspaceFolderId}\u0000${change.relativePath}`
    const existing = byKey.get(key)
    if (existing === undefined) byKey.set(key, [change])
    else existing.push(change)
  }
  const groups: PendingFileGroup[] = []
  for (const [key, rows] of byKey) {
    const ordered = [...rows].sort((a, b) => b.lastSeenAt - a.lastSeenAt)
    const authoritative = ordered.find((row) => row.evidence === 'filesystemObserved')
    const primary = authoritative ?? ordered[0]!
    let additions: number | undefined
    let deletions: number | undefined
    if (authoritative !== undefined) {
      additions = authoritative.additions
      deletions = authoritative.deletions
    } else {
      for (const row of ordered) {
        if (row.additions !== undefined) additions = (additions ?? 0) + row.additions
        if (row.deletions !== undefined) deletions = (deletions ?? 0) + row.deletions
      }
    }
    const snapshotState = ordered.some((row) => row.snapshotState === 'ready')
      ? 'ready'
      : ordered.some((row) => row.snapshotState === 'conflict')
        ? 'conflict'
        : ordered.some((row) => row.snapshotState === 'missing')
          ? 'missing'
          : undefined
    groups.push({
      key,
      relativePath: primary.relativePath,
      primaryChangeId: primary.changeId,
      changeIds: ordered.map((row) => row.changeId),
      ...(additions === undefined ? {} : { additions }),
      ...(deletions === undefined ? {} : { deletions }),
      snapshotState,
    })
  }
  return groups
}

function reconcileDisplayRows(
  previous: readonly DisplayRow[],
  groups: readonly PendingFileGroup[],
  options: { readonly animateRowChanges: boolean },
): readonly DisplayRow[] {
  const incomingByKey = new Map(groups.map((group) => [group.key, group]))
  const next: DisplayRow[] = []
  const seen = new Set<string>()
  for (const row of previous) {
    const updated = incomingByKey.get(row.group.key)
    if (updated !== undefined) {
      seen.add(row.group.key)
      next.push({
        group: updated,
        status: row.status === 'entering' && options.animateRowChanges ? 'entering' : 'steady',
      })
      continue
    }
    if (options.animateRowChanges) next.push({ group: row.group, status: 'exiting' })
  }
  for (const group of groups) {
    if (seen.has(group.key)) continue
    next.push({ group, status: options.animateRowChanges && previous.length > 0 ? 'entering' : 'steady' })
  }
  const rank = new Map(groups.map((group, index) => [group.key, index]))
  return next.sort((left, right) => {
    const leftRank = rank.get(left.group.key)
    const rightRank = rank.get(right.group.key)
    if (leftRank !== undefined && rightRank !== undefined) return leftRank - rightRank
    return 0
  })
}

function readDurationMs(element: Element | null, token: string, fallbackMs: number): number {
  if (element === null || typeof getComputedStyle !== 'function') return fallbackMs
  const raw = getComputedStyle(element).getPropertyValue(token).trim()
  const value = Number.parseFloat(raw)
  if (!Number.isFinite(value) || value <= 0) return fallbackMs
  return raw.endsWith('ms') ? value : value * 1000
}

function readEasing(element: Element | null, token: string, fallback: string): string {
  if (element === null || typeof getComputedStyle !== 'function') return fallback
  return getComputedStyle(element).getPropertyValue(token).trim() || fallback
}

function scheduleNextFrame(callback: () => void): () => void {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(callback)
    return () => cancelAnimationFrame(id)
  }
  const timer = setTimeout(callback, 0)
  return () => clearTimeout(timer)
}

/**
 * Compact sticky review strip above the composer summarizing unsettled live file
 * changes with expandable file rows, native diff opening, and Accept / Reject actions.
 * Appearance, dismissal, list disclosure, notices, and row shifts animate using the
 * shared motion tokens and immediately settle under Reduced Motion.
 */
export function PendingChangesBar({
  changes,
  disabled = false,
  onOpenDiff,
  onAccept,
  onReject,
}: PendingChangesBarProps): ReactElement | null {
  const { t } = useI18n()
  const groups = useMemo(() => groupPendingByFile(changes), [changes])
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState<'accept' | 'reject' | undefined>()
  const [notice, setNotice] = useState<string | undefined>()

  const [prevGroups, setPrevGroups] = useState<readonly PendingFileGroup[]>(() => groups)
  const [mounted, setMounted] = useState(() => groups.length > 0)
  const [barOpen, setBarOpen] = useState(() => groups.length > 0 && motionScale() === 0)
  const [displayRows, setDisplayRows] = useState<readonly DisplayRow[]>(() =>
    groups.map((group) => ({ group, status: 'steady' })),
  )
  const [summaryGroups, setSummaryGroups] = useState<readonly PendingFileGroup[]>(() => groups)

  const [prevNotice, setPrevNotice] = useState<string | undefined>(undefined)
  const [renderedNotice, setRenderedNotice] = useState<string | undefined>(undefined)
  const [noticeOpen, setNoticeOpen] = useState(false)

  // Synchronize prop-derived transition states during render (no cascading setState in effects).
  if (prevGroups !== groups) {
    setPrevGroups(groups)
    const scale = motionScale()
    if (groups.length > 0) {
      setSummaryGroups(groups)
      if (!mounted) {
        setMounted(true)
        setBarOpen(scale === 0)
        setDisplayRows(groups.map((group) => ({ group, status: 'steady' })))
      } else {
        setDisplayRows((previous) =>
          reconcileDisplayRows(previous, groups, { animateRowChanges: expanded && scale > 0 }),
        )
      }
    } else if (mounted) {
      setBarOpen(false)
      if (scale === 0) {
        setMounted(false)
        setExpanded(false)
        setDisplayRows([])
        setSummaryGroups([])
      }
    }
  }

  if (prevNotice !== notice) {
    setPrevNotice(notice)
    const scale = motionScale()
    if (notice !== undefined) {
      setRenderedNotice(notice)
      if (scale === 0) setNoticeOpen(true)
    } else {
      setNoticeOpen(false)
      if (scale === 0) setRenderedNotice(undefined)
    }
  }

  const barRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const rowRefs = useRef(new Map<string, HTMLLIElement>())
  const prevRowPositions = useRef(new Map<string, { readonly top: number; readonly index: number }>())
  const rowExitTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>())
  const barExitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const noticeExitTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const barExiting = groups.length === 0 && mounted
  const hasEnteringRows = displayRows.some((row) => row.status === 'entering')

  // Promote newly mounted bar from 0fr -> 1fr on the next animation frame, or schedule exit cleanup.
  useEffect(() => {
    if (barExitTimer.current !== undefined) {
      clearTimeout(barExitTimer.current)
      barExitTimer.current = undefined
    }
    if (!mounted) return
    if (groups.length > 0) {
      if (!barOpen) return scheduleNextFrame(() => setBarOpen(true))
      return
    }
    const scale = motionScale()
    const exitMs = readDurationMs(barRef.current, '--dsh-motion-base-fast', FALLBACK_FAST_MS) * scale
    barExitTimer.current = setTimeout(() => {
      barExitTimer.current = undefined
      setMounted(false)
      setExpanded(false)
      setDisplayRows([])
      setSummaryGroups([])
    }, exitMs + EXIT_BUFFER_MS)
    return () => {
      if (barExitTimer.current !== undefined) {
        clearTimeout(barExitTimer.current)
        barExitTimer.current = undefined
      }
    }
  }, [barOpen, groups.length, mounted])

  // Promote newly entering rows on the next frame.
  useEffect(() => {
    if (!hasEnteringRows) return
    return scheduleNextFrame(() => {
      setDisplayRows((current) =>
        current.some((row) => row.status === 'entering')
          ? current.map((row) => (row.status === 'entering' ? { ...row, status: 'steady' } : row))
          : current,
      )
    })
  }, [hasEnteringRows])

  // Remove exiting rows after their collapse transition finishes, and cancel timers for revived rows.
  useEffect(() => {
    const timers = rowExitTimers.current
    const exitingKeys = new Set(
      displayRows.filter((row) => row.status === 'exiting').map((row) => row.group.key),
    )
    for (const [key, timer] of timers) {
      if (!exitingKeys.has(key)) {
        clearTimeout(timer)
        timers.delete(key)
      }
    }
    if (exitingKeys.size === 0 || barExiting) return
    const scale = motionScale()
    const exitMs = readDurationMs(barRef.current, '--dsh-motion-base-fast', FALLBACK_FAST_MS) * scale
    for (const key of exitingKeys) {
      if (timers.has(key)) continue
      const timer = setTimeout(() => {
        timers.delete(key)
        setDisplayRows((current) =>
          current.filter((entry) => entry.group.key !== key || entry.status !== 'exiting'),
        )
      }, exitMs + EXIT_BUFFER_MS)
      timers.set(key, timer)
    }
  }, [barExiting, displayRows])

  // Promote notice banner open on next frame, or clear rendered notice after exit collapse.
  useEffect(() => {
    if (noticeExitTimer.current !== undefined) {
      clearTimeout(noticeExitTimer.current)
      noticeExitTimer.current = undefined
    }
    if (notice !== undefined) {
      if (!noticeOpen) return scheduleNextFrame(() => setNoticeOpen(true))
      return
    }
    if (renderedNotice === undefined) return
    const scale = motionScale()
    const exitMs = readDurationMs(barRef.current, '--dsh-motion-base-fast', FALLBACK_FAST_MS) * scale
    noticeExitTimer.current = setTimeout(() => {
      noticeExitTimer.current = undefined
      setRenderedNotice(undefined)
    }, exitMs + EXIT_BUFFER_MS)
    return () => {
      if (noticeExitTimer.current !== undefined) {
        clearTimeout(noticeExitTimer.current)
        noticeExitTimer.current = undefined
      }
    }
  }, [notice, noticeOpen, renderedNotice])

  // Animate pure reorder displacements (FLIP) using shared disclosure tokens.
  useLayoutEffect(() => {
    const list = listRef.current
    const scale = motionScale()
    const nextPositions = new Map<string, { readonly top: number; readonly index: number }>()
    const listTop = list?.getBoundingClientRect().top ?? 0
    const survivingOrder: string[] = []
    let index = 0
    for (const row of displayRows) {
      if (row.status === 'exiting') continue
      const element = rowRefs.current.get(row.group.key)
      if (element === undefined) continue
      const top = element.getBoundingClientRect().top - listTop
      nextPositions.set(row.group.key, { top, index })
      if (prevRowPositions.current.has(row.group.key)) survivingOrder.push(row.group.key)
      index += 1
    }
    const previousOrder = [...survivingOrder].sort(
      (a, b) => (prevRowPositions.current.get(a)?.index ?? 0) - (prevRowPositions.current.get(b)?.index ?? 0),
    )
    const reordered = survivingOrder.some((key, i) => previousOrder[i] !== key)
    if (reordered && scale > 0 && expanded) {
      const duration = readDurationMs(list, '--dsh-motion-base-disclosure', FALLBACK_DISCLOSURE_MS)
      const easing = readEasing(list, '--dsh-motion-ease-disclosure', 'cubic-bezier(0.2, 0.4, 0.3, 1)')
      for (const key of survivingOrder) {
        const element = rowRefs.current.get(key)
        const prev = prevRowPositions.current.get(key)
        const next = nextPositions.get(key)
        if (element === undefined || prev === undefined || next === undefined) continue
        if (typeof element.animate !== 'function') continue
        const dy = prev.top - next.top
        if (Math.abs(dy) < 1) continue
        const animation = element.animate(
          [{ transform: `translate3d(0, ${dy}px, 0)` }, { transform: 'translate3d(0, 0, 0)' }],
          { duration, easing },
        )
        animation.playbackRate = 1 / scale
      }
    }
    prevRowPositions.current = nextPositions
  }, [displayRows, expanded])

  // Settle any pending timers immediately if the user enables Reduced Motion, and clean up on unmount.
  useEffect(() => {
    const timers = rowExitTimers.current
    const unsubscribe = subscribeToMotion(() => {
      if (motionScale() !== 0) return
      if (barExitTimer.current !== undefined) {
        clearTimeout(barExitTimer.current)
        barExitTimer.current = undefined
        setMounted(false)
        setExpanded(false)
        setDisplayRows([])
        setSummaryGroups([])
      }
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      setDisplayRows((current) =>
        current
          .filter((row) => row.status !== 'exiting')
          .map((row) => (row.status === 'entering' ? { ...row, status: 'steady' } : row)),
      )
      if (noticeExitTimer.current !== undefined) {
        clearTimeout(noticeExitTimer.current)
        noticeExitTimer.current = undefined
        setRenderedNotice(undefined)
      }
    })
    return () => {
      unsubscribe()
      if (barExitTimer.current !== undefined) clearTimeout(barExitTimer.current)
      if (noticeExitTimer.current !== undefined) clearTimeout(noticeExitTimer.current)
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
    }
  }, [])

  const activeGroups = barExiting ? summaryGroups : groups
  const allChangeIds = useMemo(() => activeGroups.flatMap((group) => group.changeIds), [activeGroups])
  const totals = useMemo(() => {
    let additions = 0
    let deletions = 0
    let hasStats = false
    for (const group of activeGroups) {
      if (group.additions !== undefined) {
        additions += group.additions
        hasStats = true
      }
      if (group.deletions !== undefined) {
        deletions += group.deletions
        hasStats = true
      }
    }
    return hasStats ? { additions, deletions } : undefined
  }, [activeGroups])

  if (!mounted || activeGroups.length === 0) return null

  const summaryText =
    activeGroups.length === 1
      ? t('changes.pending.one')
      : t('changes.pending.many', { count: activeGroups.length })
  const controlsDisabled = disabled || busy !== undefined || barExiting

  const handleAccept = (ids: readonly string[]): void => {
    if (controlsDisabled || ids.length === 0) return
    setBusy('accept')
    setNotice(undefined)
    void onAccept(ids)
      .catch(() => setNotice(t('changes.pending.acceptFailed')))
      .finally(() => setBusy(undefined))
  }

  const handleReject = (ids: readonly string[]): void => {
    if (controlsDisabled || ids.length === 0) return
    setBusy('reject')
    setNotice(undefined)
    void onReject(ids)
      .then((result) => {
        if (result === undefined) {
          setNotice(t('changes.pending.rejectFailed'))
          return
        }
        if (result.skipped.length > 0) {
          const reasonLabels = [
            ...new Set(result.skipped.map((entry) => t(`changes.pending.skip.${entry.reason}`))),
          ]
          setNotice(
            result.reverted.length > 0
              ? t('changes.pending.skipped', {
                  reverted: result.reverted.length,
                  skipped: result.skipped.length,
                  reasons: reasonLabels.join(', '),
                })
              : t('changes.pending.skippedAll', {
                  skipped: result.skipped.length,
                  reasons: reasonLabels.join(', '),
                }),
          )
        }
      })
      .catch(() => setNotice(t('changes.pending.rejectFailed')))
      .finally(() => setBusy(undefined))
  }

  const handleOpenDiff = (changeId: string): void => {
    if (disabled || barExiting) return
    setNotice(undefined)
    void onOpenDiff(changeId).catch(() => setNotice(t('changes.pending.diffFailed')))
  }

  const finishBarExit = (): void => {
    if (!barExiting) return
    if (barExitTimer.current !== undefined) {
      clearTimeout(barExitTimer.current)
      barExitTimer.current = undefined
    }
    setMounted(false)
    setExpanded(false)
    setDisplayRows([])
    setSummaryGroups([])
  }

  const finishRowExit = (key: string): void => {
    const timer = rowExitTimers.current.get(key)
    if (timer !== undefined) {
      clearTimeout(timer)
      rowExitTimers.current.delete(key)
    }
    setDisplayRows((current) =>
      current.filter((entry) => entry.group.key !== key || entry.status !== 'exiting'),
    )
  }

  return (
    <div
      ref={barRef}
      className={`dsh-disclosure dsh-pending-changes-slot${barOpen ? '' : ' dsh-pending-changes-slot--closing'}`}
      data-open={barOpen ? 'true' : 'false'}
      aria-hidden={barExiting || undefined}
      inert={barExiting}
      onTransitionEnd={(event) => {
        if (event.target === event.currentTarget && event.propertyName === 'grid-template-rows')
          finishBarExit()
      }}
    >
      <div className="dsh-disclosure__inner">
        <div className="dsh-pending-changes-frame">
          <section className="dsh-pending-changes" aria-label={t('changes.pending.aria')}>
            <div
              className={`dsh-disclosure dsh-pending-changes__notice-slot${
                noticeOpen ? '' : ' dsh-pending-changes__notice-slot--closing'
              }`}
              data-open={noticeOpen ? 'true' : 'false'}
              aria-hidden={!noticeOpen || undefined}
              inert={!noticeOpen}
              onTransitionEnd={(event) => {
                if (
                  event.target === event.currentTarget &&
                  event.propertyName === 'grid-template-rows' &&
                  notice === undefined
                ) {
                  if (noticeExitTimer.current !== undefined) {
                    clearTimeout(noticeExitTimer.current)
                    noticeExitTimer.current = undefined
                  }
                  setRenderedNotice(undefined)
                }
              }}
            >
              <div className="dsh-disclosure__inner">
                {renderedNotice !== undefined ? (
                  <div
                    className="dsh-pending-changes__notice"
                    role={notice !== undefined ? 'alert' : undefined}
                  >
                    <Icon name="alert" />
                    <span>{renderedNotice}</span>
                    <button
                      type="button"
                      className="dsh-icon-button"
                      aria-label={t('changes.pending.dismiss')}
                      onClick={() => setNotice(undefined)}
                    >
                      <Icon name="close" />
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
            <div
              className="dsh-disclosure dsh-pending-changes__list-slot"
              data-open={expanded ? 'true' : 'false'}
              aria-hidden={!expanded || undefined}
              inert={!expanded}
            >
              <div className="dsh-disclosure__inner">
                <ul ref={listRef} className="dsh-pending-changes__list">
                  {displayRows.map(({ group, status }) => {
                    const rowOpen = status === 'steady'
                    const fileName = group.relativePath.split(/[\\/]/u).at(-1) ?? group.relativePath
                    const directory = group.relativePath.replace(/(?:^|[\\/])[^\\/]*$/u, '')
                    const snapshotTip =
                      group.snapshotState === 'ready'
                        ? t('changes.pending.snapshotReady')
                        : group.snapshotState === 'conflict'
                          ? t('changes.pending.snapshotConflict')
                          : t('changes.pending.snapshotMissing')
                    return (
                      <li
                        key={group.key}
                        ref={(node) => {
                          if (node !== null) rowRefs.current.set(group.key, node)
                          else rowRefs.current.delete(group.key)
                        }}
                        className={`dsh-disclosure dsh-pending-changes__row-slot${
                          status === 'exiting' ? ' dsh-pending-changes__row-slot--exiting' : ''
                        }`}
                        data-open={rowOpen ? 'true' : 'false'}
                        aria-hidden={status === 'exiting' || undefined}
                        inert={status === 'exiting'}
                        onTransitionEnd={(event) => {
                          if (
                            event.target === event.currentTarget &&
                            event.propertyName === 'grid-template-rows' &&
                            status === 'exiting'
                          )
                            finishRowExit(group.key)
                        }}
                      >
                        <div className="dsh-disclosure__inner">
                          <div
                            className="dsh-pending-changes__row"
                            data-snapshot-state={group.snapshotState ?? 'missing'}
                          >
                            <button
                              type="button"
                              className="dsh-pending-changes__row-open"
                              title={`${group.relativePath} — ${snapshotTip}`}
                              aria-label={t('changes.pending.openDiff', { path: group.relativePath })}
                              disabled={disabled || barExiting}
                              onClick={() => handleOpenDiff(group.primaryChangeId)}
                            >
                              <Icon name={group.snapshotState === 'ready' ? 'file' : 'alert'} />
                              {group.additions !== undefined || group.deletions !== undefined ? (
                                <span className="dsh-pending-changes__stats" aria-hidden="true">
                                  <span className="dsh-pending-changes__added">+{group.additions ?? 0}</span>
                                  <span className="dsh-pending-changes__removed">
                                    -{group.deletions ?? 0}
                                  </span>
                                </span>
                              ) : null}
                              <span className="dsh-pending-changes__path">
                                <strong aria-hidden="true">{fileName}</strong>
                                {directory !== '' ? <small aria-hidden="true">{directory}</small> : null}
                              </span>
                            </button>
                            <div className="dsh-pending-changes__row-actions">
                              <button
                                type="button"
                                className="dsh-icon-button"
                                title={t('changes.pending.rejectOne', { path: group.relativePath })}
                                aria-label={t('changes.pending.rejectOne', { path: group.relativePath })}
                                disabled={controlsDisabled}
                                onClick={() => handleReject(group.changeIds)}
                              >
                                <Icon name="close" />
                              </button>
                              <button
                                type="button"
                                className="dsh-icon-button"
                                title={t('changes.pending.acceptOne', { path: group.relativePath })}
                                aria-label={t('changes.pending.acceptOne', { path: group.relativePath })}
                                disabled={controlsDisabled}
                                onClick={() => handleAccept(group.changeIds)}
                              >
                                <Icon name="check" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </div>
            </div>
            <div className="dsh-pending-changes__header">
              <button
                type="button"
                className="dsh-pending-changes__toggle"
                aria-expanded={expanded}
                disabled={barExiting}
                onClick={() => setExpanded((current) => !current)}
              >
                <Icon name="file" />
                <span className="dsh-pending-changes__summary">{summaryText}</span>
                {totals !== undefined ? (
                  <span className="dsh-pending-changes__stats" aria-hidden="true">
                    <span className="dsh-pending-changes__added">+{totals.additions}</span>
                    <span className="dsh-pending-changes__removed">-{totals.deletions}</span>
                  </span>
                ) : null}
                <Icon name="chevron-down" className="dsh-pending-changes__chevron" />
              </button>
              <div className="dsh-pending-changes__actions">
                <button
                  type="button"
                  className="dsh-button dsh-button--secondary dsh-button--compact"
                  disabled={controlsDisabled}
                  onClick={() => handleReject(allChangeIds)}
                >
                  {busy === 'reject' ? t('changes.pending.working') : t('changes.pending.rejectAll')}
                </button>
                <button
                  type="button"
                  className="dsh-button dsh-button--primary dsh-button--compact"
                  disabled={controlsDisabled}
                  onClick={() => handleAccept(allChangeIds)}
                >
                  {busy === 'accept' ? t('changes.pending.working') : t('changes.pending.acceptAll')}
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
