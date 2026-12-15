import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
} from 'react'
import type { SessionSummary, SubagentCatalog, SubagentView } from '@dsh-vscode/domain'
import type { SubagentLocation } from '../../app/store/types.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

export interface SubagentCatalogProps {
  /** Owner of the direct-child catalog, including an empty catalog. */
  readonly parentSessionId: string
  /** Direct-child catalog of the active session, already held in app state. */
  readonly catalog: SubagentCatalog
  /** Session-list summaries used for the official token and duration metrics. */
  readonly summaries?: readonly SessionSummary[]
  readonly followUpWithoutLiveParent?: boolean
  /** Fetch one parent's catalog level (`subagent.list`). */
  readonly onLoadChildren: (sessionId: string) => Promise<SubagentCatalog | undefined>
  /** Open one child session for viewing, as upstream's `openChild`. */
  readonly onOpenChild: (
    entry: SubagentView,
    parentAvailable: boolean,
    ancestors: readonly SubagentLocation[],
  ) => void
}

interface CatalogNode {
  readonly entry: SubagentCatalog['entries'][number]
  readonly ancestors: readonly SubagentLocation[]
  readonly parentAvailable: boolean
}

interface FloatingMenuPosition {
  readonly top: number
  readonly left: number
  readonly width: number
  readonly maxHeight: number
  readonly indent: number
}

const MENU_BASE_WIDTH = 272
const MENU_MAX_WIDTH = 384
const MENU_MAX_HEIGHT = 216
const VIEWPORT_GUTTER = 12
const MENU_GAP = 6
const CATALOG_READ_CONCURRENCY = 4
const EMPTY_SUMMARIES: readonly SessionSummary[] = []

function isRunning(entry: SubagentView): boolean {
  return entry.activity === 'running'
}

function childEntries(catalog: SubagentCatalog): readonly SubagentView[] {
  return catalog.entries.filter((entry): entry is SubagentView => entry.kind === 'child')
}

function catalogBranches(catalog: SubagentCatalog): string[] {
  return childEntries(catalog)
    .filter((entry) => entry.hasChildren && entry.mode !== 'external')
    .map((entry) => entry.id)
}

function descendantMembership(summaries: readonly SessionSummary[], rootId: string): string {
  const childrenByParent = new Map<string, string[]>()
  for (const summary of summaries) {
    if (summary.origin !== 'subagent' || summary.parentSessionId === undefined) continue
    const siblings = childrenByParent.get(summary.parentSessionId)
    if (siblings === undefined) childrenByParent.set(summary.parentSessionId, [summary.id])
    else siblings.push(summary.id)
  }
  const descendants = new Set([rootId])
  for (const id of descendants) for (const child of childrenByParent.get(id) ?? []) descendants.add(child)
  descendants.delete(rootId)
  return JSON.stringify([...descendants].sort())
}

function record(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined
}

function nonNegativeInteger(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function formatTokens(value: number): string {
  const scaled = (next: number): string =>
    next >= 100 ? String(Math.round(next)) : String(Math.round(next * 10) / 10)
  if (value < 1_000) return String(value)
  if (value < 1_000_000) return `${scaled(value / 1_000)}K`
  return `${scaled(value / 1_000_000)}M`
}

function subagentTokenTotal(summary: SessionSummary | undefined): number | undefined {
  const usage = record(summary?.projection?.values.tokenUsage)
  if (usage === undefined) return undefined
  const input = nonNegativeInteger(usage.uncachedInputTokens ?? usage.inputTokens)
  const output = nonNegativeInteger(usage.outputTokens)
  const cacheRead = nonNegativeInteger(usage.cacheReadTokens)
  const cacheWrite = nonNegativeInteger(usage.cacheWriteTokens)
  if (
    input === undefined ||
    output === undefined ||
    (usage.cacheReadTokens !== undefined && cacheRead === undefined) ||
    (usage.cacheWriteTokens !== undefined && cacheWrite === undefined)
  )
    return undefined
  return (input ?? 0) + (output ?? 0) + (cacheRead ?? 0) + (cacheWrite ?? 0)
}

function subagentDurationMs(
  summary: SessionSummary | undefined,
  activity: SubagentView['activity'],
  now: number,
): number | undefined {
  const timing = record(summary?.projection?.values.subagentTiming)
  if (timing === undefined) return undefined
  const settledMs = nonNegativeInteger(timing.settledMs)
  if (settledMs === undefined) return undefined
  if (timing.active === undefined) return settledMs
  const active = record(timing.active)
  if (active === undefined) return undefined
  const since = nonNegativeInteger(active.since)
  const through = nonNegativeInteger(active.through)
  if (since === undefined || through === undefined) return undefined
  const end = activity === 'running' ? now : through
  return settledMs + Math.max(0, end - since)
}

function formatSubagentDuration(ms: number, t: ReturnType<typeof useI18n>['t']): string {
  const totalSeconds = Math.floor(Math.max(0, ms) / 1_000)
  const minutes = Math.floor(totalSeconds / 60)
  const hours = Math.floor(minutes / 60)
  if (hours > 0) return t('duration.hoursMinutes', { hours, minutes: String(minutes % 60).padStart(2, '0') })
  if (minutes > 0)
    return t('duration.minutesSeconds', { minutes, seconds: String(totalSeconds % 60).padStart(2, '0') })
  return t('duration.seconds', { seconds: totalSeconds })
}

interface SubagentAggregate {
  readonly total: number
  readonly running: number
}

function aggregateLoadedChildren(
  catalog: SubagentCatalog,
  catalogs: ReadonlyMap<string, SubagentCatalog>,
  seen: Set<string>,
): SubagentAggregate {
  let total = 0
  let running = 0
  for (const entry of childEntries(catalog)) {
    if (seen.has(entry.id)) continue
    seen.add(entry.id)
    total += 1
    if (isRunning(entry)) running += 1
    const branch = catalogs.get(entry.id)
    if (!entry.hasChildren || entry.mode === 'external' || branch === undefined) continue
    const nested = aggregateLoadedChildren(branch, catalogs, seen)
    total += nested.total
    running += nested.running
  }
  return { total, running }
}

function flatten(
  catalog: SubagentCatalog,
  catalogs: ReadonlyMap<string, SubagentCatalog>,
  expanded: ReadonlySet<string>,
  seen: Set<string>,
  ancestors: readonly SubagentLocation[] = [],
  output: CatalogNode[] = [],
): CatalogNode[] {
  const { parentAvailable } = catalog
  for (const entry of catalog.entries) {
    if (entry.kind === 'child') {
      if (seen.has(entry.id)) continue
      seen.add(entry.id)
    }
    output.push({ entry, ancestors, parentAvailable })
    if (entry.kind === 'child' && entry.mode !== 'external' && entry.hasChildren && expanded.has(entry.id)) {
      const branch = catalogs.get(entry.id)
      if (branch !== undefined)
        flatten(branch, catalogs, expanded, seen, [...ancestors, { entry, parentAvailable }], output)
    }
  }
  return output
}

/** Compact session-header catalog for navigating direct and nested subagents. */
export const SubagentDrawer = memo(function SubagentDrawer(props: SubagentCatalogProps): ReactElement | null {
  const { t } = useI18n()
  const menuId = useId()
  const [open, setOpen] = useState(false)
  const [catalogs, setCatalogs] = useState<ReadonlyMap<string, SubagentCatalog>>(() => new Map())
  const catalogRequests = useRef(new Map<string, Promise<SubagentCatalog | undefined>>())
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set())
  const [loadErrors, setLoadErrors] = useState<ReadonlySet<string>>(() => new Set())
  const [menuPosition, setMenuPosition] = useState<FloatingMenuPosition | undefined>()
  const [now, setNow] = useState(() => Date.now())
  /** The row the user last moved focus to; owns the tree's single tab stop. */
  const [activeRowId, setActiveRowId] = useState<string | undefined>(undefined)
  const rootRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const children = useMemo(() => childEntries(props.catalog), [props.catalog])
  const summaries = props.summaries ?? EMPTY_SUMMARIES
  const membership = useMemo(
    () => descendantMembership(summaries, props.parentSessionId),
    [summaries, props.parentSessionId],
  )
  const { catalog, onLoadChildren, parentSessionId } = props
  const readCatalog = useCallback(
    (id: string): Promise<SubagentCatalog | undefined> => {
      const requests = catalogRequests.current
      const existing = requests.get(id)
      if (existing !== undefined) return existing
      const request = Promise.resolve()
        .then(() => onLoadChildren(id))
        .catch(() => undefined)
        .finally(() => requests.delete(id))
      requests.set(id, request)
      return request
    },
    [onLoadChildren],
  )
  useEffect(() => {
    const seen = new Set([parentSessionId])
    const queue = catalogBranches(catalog)
    if (queue.length === 0) return
    let cancelled = false
    const readBranches = async (): Promise<void> => {
      while (!cancelled && queue.length > 0) {
        const batch = queue.splice(0, CATALOG_READ_CONCURRENCY).filter((id) => {
          if (seen.has(id)) return false
          seen.add(id)
          return true
        })
        const loaded = await Promise.all(batch.map(async (id) => [id, await readCatalog(id)] as const))
        if (cancelled) return
        const branches = loaded.filter(
          (entry): entry is readonly [string, SubagentCatalog] => entry[1] !== undefined,
        )
        for (const [, branch] of branches) queue.push(...catalogBranches(branch))
        if (branches.length > 0) setCatalogs((current) => new Map([...current, ...branches]))
      }
    }
    void readBranches()
    return () => {
      cancelled = true
    }
  }, [catalog, membership, parentSessionId, readCatalog])
  const summariesById = useMemo(() => {
    const result = new Map<string, SessionSummary>()
    for (const summary of summaries) result.set(summary.id, summary)
    return result
  }, [summaries])

  const loadedAggregate = useMemo(
    () => aggregateLoadedChildren(props.catalog, catalogs, new Set([props.parentSessionId])),
    [catalogs, props.catalog, props.parentSessionId],
  )
  const runningCount = loadedAggregate.running
  const diagnosticCount = props.catalog.entries.length - children.length

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  useEffect(() => {
    if (!open || runningCount === 0) return
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [open, runningCount])

  const toggleBranch = (entry: SubagentView): void => {
    const expanding = !expanded.has(entry.id)
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(entry.id)) next.delete(entry.id)
      else next.add(entry.id)
      return next
    })
    if (expanding && !busy.has(entry.id)) {
      setBusy((current) => new Set(current).add(entry.id))
      setLoadErrors((current) => {
        const next = new Set(current)
        next.delete(entry.id)
        return next
      })
      void readCatalog(entry.id)
        .then((loaded) => {
          if (loaded === undefined) throw new Error('Subagent catalog is unavailable.')
          setCatalogs((current) => new Map(current).set(entry.id, loaded))
        })
        .catch(() => {
          setLoadErrors((current) => new Set(current).add(entry.id))
        })
        .finally(() => {
          setBusy((current) => {
            const next = new Set(current)
            next.delete(entry.id)
            return next
          })
        })
    }
  }

  const treeitems = (): HTMLElement[] =>
    rootRef.current === null
      ? []
      : Array.from(
          rootRef.current.querySelectorAll<HTMLElement>('[role="treeitem"]:not([aria-disabled="true"])'),
        )

  const focusAt = (index: number): void => {
    const items = treeitems()
    if (items.length > 0) items[(index + items.length) % items.length]?.focus()
  }

  const navigate = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!open || event.defaultPrevented) return
    const items = treeitems()
    const index = items.indexOf(document.activeElement as HTMLElement)
    if (event.key === 'Escape') {
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    } else if (event.key === 'Home') {
      event.preventDefault()
      focusAt(0)
    } else if (event.key === 'End') {
      event.preventDefault()
      focusAt(items.length - 1)
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      focusAt(index + 1)
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      focusAt(index < 0 ? items.length - 1 : index - 1)
    }
  }

  const rows = useMemo(
    () => flatten(props.catalog, catalogs, expanded, new Set([props.parentSessionId])),
    [catalogs, expanded, props.catalog, props.parentSessionId],
  )
  const deepestLevel = rows.reduce((depth, row) => Math.max(depth, row.ancestors.length + 1), 1)
  useLayoutEffect(() => {
    if (!open) return
    const reposition = (): void => setMenuPosition(measureFloatingMenu(triggerRef.current, deepestLevel))
    reposition()
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open, deepestLevel])
  // Roving tabindex: the tree is one tab stop, and the arrow keys that already
  // roam here move focus between rows. The stop follows that focus — Tab and
  // Shift+Tab must leave the tree from the row the user is on, not snap back
  // to the first row. Diagnostic rows never take focus.
  const selectableRows = rows.filter(({ entry }) => entry.kind === 'child' && entry.mode !== 'external')
  const firstSelectableId = selectableRows[0]?.entry.id
  const tabStopId =
    activeRowId !== undefined && selectableRows.some((row) => row.entry.id === activeRowId)
      ? activeRowId
      : firstSelectableId
  if (props.catalog.entries.length === 0) return null

  const count = loadedAggregate.total
  const healthyLabel =
    runningCount > 0
      ? t('subagents.summary.running', { count, running: runningCount })
      : t('subagents.summary', { count })
  const countLabel =
    diagnosticCount === 0
      ? healthyLabel
      : `${healthyLabel}, ${t('subagents.diagnostics', { count: diagnosticCount })}`

  return (
    <div ref={rootRef} className="dsh-subagent-tree" onKeyDown={navigate}>
      <button
        ref={triggerRef}
        type="button"
        className="dsh-icon-button dsh-subagent-tree__trigger"
        data-running={runningCount > 0 || undefined}
        aria-haspopup="tree"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={countLabel}
        title={countLabel}
        onClick={() => {
          const next = !open
          setOpen(next)
          if (next)
            void readCatalog(props.parentSessionId)
              .then((catalog) => {
                if (catalog === undefined) throw new Error('Subagent catalog unavailable')
                setLoadErrors((current) => {
                  const next = new Set(current)
                  next.delete(props.parentSessionId)
                  return next
                })
              })
              .catch(() => setLoadErrors((current) => new Set(current).add(props.parentSessionId)))
        }}
      >
        <Icon name="users" />
        <span className="dsh-subagent-tree__trigger-count" aria-hidden="true">
          {count}
        </span>
      </button>
      {open ? (
        <div
          id={menuId}
          className="dsh-subagent-tree__menu"
          data-compact={menuPosition !== undefined && menuPosition.width < 248 ? true : undefined}
          role="tree"
          aria-label={t('subagents.tree.aria')}
          style={floatingMenuStyle(menuPosition)}
        >
          {loadErrors.has(props.parentSessionId) ? <div role="alert">{t('subagents.loadFailed')}</div> : null}
          {rows.map(({ entry, ancestors, parentAvailable }) => {
            const level = ancestors.length + 1
            const indent = (level - 1) * (menuPosition?.indent ?? 9)
            const style =
              level === 1 ? undefined : { paddingInlineStart: `calc(var(--dsh-space-2) + ${indent}px)` }
            if (entry.kind === 'diagnostic') {
              const reason = t(`subagents.diagnostic.${entry.reason}`)
              return (
                <div
                  key={`diagnostic:${entry.parentSessionId}:${entry.id}`}
                  role="treeitem"
                  aria-disabled="true"
                  aria-level={level}
                  aria-label={`${entry.id} · ${reason}`}
                  title={reason}
                  className="dsh-subagent-tree__row dsh-subagent-tree__row--disabled"
                  style={style}
                >
                  <span className="dsh-jobs-popover__dot" data-state="error" />
                  <span className="dsh-subagent-tree__label">{entry.id}</span>
                  <span className="dsh-subagent-tree__meta">{reason}</span>
                </div>
              )
            }
            const branch = entry.mode !== 'external' && entry.hasChildren
            const isExpanded = expanded.has(entry.id)
            const loading = busy.has(entry.id)
            const entryLabel = entry.label?.trim() || entry.id
            const mode =
              entry.mode === 'external'
                ? t('subagents.mode.external')
                : entry.mode === 'continuable'
                  ? t('subagents.mode.continuable')
                  : t('subagents.mode.oneShot')
            const status = isRunning(entry)
              ? t('subagents.activity.running')
              : t('subagents.activity.inactive')
            const availability =
              entry.mode === 'external'
                ? t('subagents.externalUnavailable')
                : entry.mode === 'continuable' && !parentAvailable && props.followUpWithoutLiveParent !== true
                  ? t('subagents.parentUnavailable')
                  : undefined
            const summary = summariesById.get(entry.id)
            const totalTokens = subagentTokenTotal(summary)
            const durationMs = subagentDurationMs(summary, entry.activity, now)
            const tokenMetric =
              totalTokens === undefined
                ? undefined
                : t('subagents.tokens', { count: formatTokens(totalTokens) })
            const durationMetric =
              durationMs === undefined ? undefined : formatSubagentDuration(durationMs, t)
            const metrics = [tokenMetric, durationMetric].filter(Boolean).join(' · ')
            const label = [entryLabel, mode, status, availability, metrics].filter(Boolean).join(' · ')
            const detail = loading
              ? t('subagents.loading')
              : loadErrors.has(entry.id)
                ? t('subagents.loadFailed')
                : entry.mode === 'external'
                  ? mode
                  : metrics
            return (
              <div
                key={entry.id}
                role="treeitem"
                tabIndex={entry.id === tabStopId ? 0 : -1}
                aria-level={level}
                aria-expanded={branch ? isExpanded : undefined}
                aria-label={label}
                aria-disabled={entry.mode === 'external' || undefined}
                aria-busy={loading || undefined}
                className="dsh-subagent-tree__row"
                style={style}
                title={label}
                onFocus={() => setActiveRowId(entry.id)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    if (entry.mode !== 'external') props.onOpenChild(entry, parentAvailable, ancestors)
                  } else if (
                    (event.key === 'ArrowRight' && branch && !isExpanded) ||
                    (event.key === 'ArrowLeft' && isExpanded)
                  ) {
                    event.preventDefault()
                    toggleBranch(entry)
                  }
                }}
                onClick={() => {
                  if (entry.mode !== 'external') props.onOpenChild(entry, parentAvailable, ancestors)
                }}
              >
                {branch ? (
                  <button
                    type="button"
                    tabIndex={-1}
                    className={`dsh-subagent-tree__disclosure${isExpanded ? ' dsh-subagent-tree__disclosure--open' : ''}`}
                    aria-label={
                      isExpanded
                        ? t('subagents.branch.collapse', { label: entryLabel })
                        : t('subagents.branch.expand', { label: entryLabel })
                    }
                    onClick={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      toggleBranch(entry)
                    }}
                  >
                    <Icon name="chevron-right" />
                  </button>
                ) : null}
                <span className="dsh-jobs-popover__dot" data-state={isRunning(entry) ? 'ongoing' : 'done'} />
                <span className="dsh-subagent-tree__label">{entryLabel}</span>
                {detail === '' ? null : (
                  <span className="dsh-subagent-tree__meta" data-metrics={detail === metrics || undefined}>
                    {detail}
                  </span>
                )}
                {entry.mode === 'external' ? null : (
                  <span className="dsh-subagent-tree__open-icon" aria-hidden="true">
                    <Icon name="chevron-right" />
                  </span>
                )}
              </div>
            )
          })}
        </div>
      ) : null}
    </div>
  )
})

function measureFloatingMenu(
  trigger: HTMLButtonElement | null,
  deepestLevel: number,
): FloatingMenuPosition | undefined {
  if (trigger === null) return undefined
  const rect = trigger.getBoundingClientRect()
  const availableWidth = Math.max(0, window.innerWidth - VIEWPORT_GUTTER * 2)
  const indentLevels = Math.max(1, deepestLevel - 1)
  const width = Math.min(MENU_BASE_WIDTH + (deepestLevel - 1) * 14, MENU_MAX_WIDTH, availableWidth)
  // Compress the whole visible tree uniformly when the viewport caps its width.
  const indent = Math.max(3, Math.min(9, Math.floor((width - 236) / indentLevels)))
  const maxLeft = Math.max(VIEWPORT_GUTTER, window.innerWidth - width - VIEWPORT_GUTTER)
  const left = Math.min(Math.max(VIEWPORT_GUTTER, rect.left), maxLeft)
  const belowHeight = Math.max(0, window.innerHeight - rect.bottom - VIEWPORT_GUTTER - MENU_GAP)
  const aboveHeight = Math.max(0, rect.top - VIEWPORT_GUTTER - MENU_GAP)
  const opensBelow = belowHeight >= aboveHeight
  const availableHeight = opensBelow ? belowHeight : aboveHeight
  const maxHeight = Math.min(MENU_MAX_HEIGHT, availableHeight)
  const preferredTop = opensBelow ? rect.bottom + MENU_GAP : rect.top - MENU_GAP - maxHeight
  const maxTop = Math.max(VIEWPORT_GUTTER, window.innerHeight - VIEWPORT_GUTTER - maxHeight)
  return {
    top: Math.min(Math.max(VIEWPORT_GUTTER, preferredTop), maxTop),
    left,
    width,
    maxHeight,
    indent,
  }
}

function floatingMenuStyle(position: FloatingMenuPosition | undefined): CSSProperties | undefined {
  if (position === undefined) return undefined
  return {
    top: position.top,
    left: position.left,
    width: position.width,
    maxHeight: position.maxHeight,
  }
}
