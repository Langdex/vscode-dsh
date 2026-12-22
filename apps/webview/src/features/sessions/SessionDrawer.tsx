import { object } from '../../app/store/unknown-record.js'
import { formatDshError } from '../../app/friendly-error.js'
import { useSessionOrganizer, type SessionAction } from './useSessionOrganizer.js'
import { WorkspaceBrowserGroups } from './WorkspaceBrowserGroups.js'
import type { AppStore } from '../../app/store.js'
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactElement,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import type {
  PermissionRequest,
  UserQuestion,
  SessionPage,
  SessionSummary,
  WorkspaceSummary,
} from '@dsh-vscode/domain'
import { PopoverCard } from '../../components/common/PopoverCard.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'
import { motionScale } from '../../app/motion.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { Icon } from '../../ui/Icon.js'
import { displaySessionTitle } from './session-title.js'
import { DeleteSessionDialog, WorkspaceActionDialog, RenameDialog } from './session-drawer-dialogs.js'
import {
  SessionRow,
  WorkspaceCard,
  WorkspaceMenuButton,
  type ReorderRowFeedback,
  type WorkspaceTarget,
  type WorkspaceDisclosure,
} from './session-list-rows.js'
import {
  applyOptimisticOrder,
  detectDropEdge,
  measureRowStepHeight,
  reorderDisplacementY,
  resolveBeforeId,
  resolveTargetIndex,
  type ActiveReorderDrag,
} from './reorder-drag.js'
import { SessionListMotion } from './SessionListMotion.js'
import { SidebarAccountFooter, type SidebarAccountFooterProps } from './SidebarAccountFooter.js'
import { useI18n } from '../../i18n.js'
import {
  ARCHIVE_FILTERS,
  SEARCH_QUERY_MAX_CODE_UNITS,
  projectSessionLists,
  renameConflictFor,
  sanitizeSearchQuery,
  workspaceDisplayName,
  workspaceSessionsFor,
  ungroupedSessions,
  filterWorkspaceSessions,
  type ArchiveFilter,
  type RenameTarget,
  type SessionListProjectionInput,
  type SessionSorting,
  type WorkspaceDisplay,
} from './session-drawer-model.js'
import { useSessionContentSearch } from './useSessionContentSearch.js'

export interface SessionDrawerProps {
  readonly permissions?: readonly PermissionRequest[]
  readonly questions?: readonly UserQuestion[]
  readonly sessions: readonly SessionSummary[]
  readonly onMarkReading?: (sessionId: string, unread: boolean, throughTurn: number) => void
  readonly unreadCompletedSessionIds?: ReadonlySet<string>
  readonly workspaces: readonly WorkspaceSummary[]
  readonly directoryLoading?: boolean
  readonly activeSessionId: string | undefined
  readonly preferredWorkspaceId?: string | undefined
  /** Omitted or `undefined` leaves the switcher uncontrolled: it owns `open`. */
  readonly open?: boolean | undefined
  readonly onOpenChange?: (open: boolean) => void
  /** Controls whether the focused surface renders as the left sidebar or anchored popover. */
  readonly presentation?: 'popover' | 'sidebar' | undefined
  /** Docks the focused sidebar alongside the conversation when viewport width allows. */
  readonly onPlugins?: () => void
  readonly onAutomations?: () => void
  readonly sidebarDocked?: boolean | undefined
  readonly sidebarTriggerRef?: RefObject<HTMLButtonElement | null> | undefined
  readonly showTrigger?: boolean
  readonly fallbackFocusRef?: RefObject<HTMLButtonElement | null>
  readonly onFork?: (sessionId: string) => Promise<void>
  readonly organizerKey?: string | undefined
  readonly onOpen: (sessionId: string) => void
  /** Open one conversation as an editor-area chat tab instead of switching here. */
  readonly onOpenInEditor?: (sessionId: string) => void
  readonly onCreate: (workspaceId: string | undefined) => void
  readonly onArchive: (sessionId: string) => Promise<void>
  /** Archived rows the host still holds; fetched on demand by the section. */
  readonly archivedSessions: readonly SessionSummary[]
  readonly onLoadArchived: () => Promise<void>
  readonly canRestoreSessions?: boolean
  readonly onRestore: (sessionId: string) => Promise<void>
  /** Whether DSH supports permanent conversation deletion. */
  readonly canDeleteSessions?: boolean
  readonly onDelete: (sessionId: string) => Promise<void>
  readonly onRename: (sessionId: string, title: string) => Promise<void>
  readonly onRenameWorkspace: (workspaceId: string, name: string) => Promise<void>
  readonly onAddWorkspace: () => Promise<void>
  readonly onArchiveWorkspace?: ((workspaceId: string) => Promise<void>) | undefined
  readonly onRevealWorkspace?: (workspaceId: string) => Promise<void>
  readonly onRemoveWorkspace: (workspaceId: string) => Promise<void>
  readonly onMoveWorkspace: (workspaceId: string, beforeWorkspaceId?: string) => Promise<void>
  readonly onMoveSession: (workspaceId: string, sessionId: string, beforeSessionId?: string) => Promise<void>
  readonly browseWorkspaces?: AppStore['workspaceBrowser']
  readonly onSearch: (query: string, signal: AbortSignal) => Promise<SessionPage>
  readonly costMeter?: ReactElement | undefined
  readonly accountFooter?: SidebarAccountFooterProps | undefined
}

export const SessionDrawer = memo(function SessionDrawer(props: SessionDrawerProps): ReactElement {
  const { t } = useI18n()
  const focused = useConversationLayout()?.layout === 'focused'
  const sidebarPresentation = focused && props.presentation === 'sidebar'
  const sidebarDocked = sidebarPresentation && props.sidebarDocked === true
  const displayWorkspaceName = (name: string): string => workspaceDisplayName(name, t)
  const { onLoadArchived, onSearch } = props
  const [internalOpen, setInternalOpen] = useState(false)
  const [removingSessionId, setRemovingSessionId] = useState<string>()
  const [searchQuery, setSearchQuery] = useState('')
  const [composingSearch, setComposingSearch] = useState(false)
  const [sorting, setSorting] = useState<SessionSorting>('updated')
  const [archiveHelpOpen, setArchiveHelpOpen] = useState(false)
  const [workspaceDisplay, setWorkspaceDisplay] = useState<WorkspaceDisplay>('current')
  const [archiveFilter, setArchiveFilter] = useState<ArchiveFilter>('hide')
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>()
  const [renameTarget, setRenameTarget] = useState<RenameTarget>()
  const [renameDraft, setRenameDraft] = useState('')
  const [renameError, setRenameError] = useState<string>()
  const [workspaceAction, setWorkspaceAction] = useState<{
    kind: 'remove' | 'archive'
    workspace: WorkspaceTarget
  }>()
  const [removeError, setRemoveError] = useState<string>()
  const [archiveError, setArchiveError] = useState<string>()
  const [moveError, setMoveError] = useState<string>()
  const [activeDrag, setActiveDrag] = useState<ActiveReorderDrag>()
  const activeDragRef = useRef<ActiveReorderDrag | undefined>(undefined)
  const [pendingSessionOrder, setPendingSessionOrder] = useState<{
    readonly token: number
    readonly workspaceId: string
    readonly sessionIds: readonly string[]
  }>()
  const [pendingWorkspaceOrder, setPendingWorkspaceOrder] = useState<{
    readonly token: number
    readonly workspaceIds: readonly string[]
  }>()
  const reorderTokenRef = useRef(0)
  const [archivedOpen, setArchivedOpen] = useState(false)
  const [archivedLoading, setArchivedLoading] = useState(false)
  const [archivedError, setArchivedError] = useState<string>()
  const [restoringSessionId, setRestoringSessionId] = useState<string>()
  const [deleteTarget, setDeleteTarget] = useState<SessionSummary>()
  const [deleteError, setDeleteError] = useState<string>()
  const [mutationBusy, setMutationBusy] = useState(false)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const renameDialogRef = useRef<HTMLFormElement>(null)
  const removeDialogRef = useRef<HTMLDivElement>(null)
  const deleteDialogRef = useRef<HTMLDivElement>(null)
  /** Both dialogs are portalled `aria-modal` surfaces; the row control that
   * opened one takes the keyboard back when it closes. */
  const dialogTriggerRef = useRef<HTMLElement | null>(null)
  const panelId = useId()
  const archiveHelpId = `${panelId}-archive-help`
  const archivedBodyId = `${panelId}-archived`
  const renameDialogId = useId()
  const isControlled = props.open !== undefined
  const open = props.open ?? internalOpen
  const sidebarActive = open && sidebarPresentation
  const [sidebarMounted, setSidebarMounted] = useState(sidebarActive)
  const [sidebarVisible, setSidebarVisible] = useState(false)
  const updateActiveDrag = (next: ActiveReorderDrag | undefined): void => {
    activeDragRef.current = next
    setActiveDrag(next)
  }
  useEffect(() => {
    if (!open) setArchiveHelpOpen(false)
  }, [open])
  useEffect(() => {
    if (!open || sorting !== 'manual') {
      activeDragRef.current = undefined
      setActiveDrag(undefined)
    }
  }, [open, sorting])
  useEffect(() => {
    if (!sidebarPresentation) {
      setSidebarMounted(false)
      setSidebarVisible(false)
      return
    }
    if (sidebarActive) {
      setSidebarMounted(true)
      if (motionScale() === 0 || typeof window === 'undefined') {
        setSidebarVisible(true)
        return
      }
      let raf2 = 0
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setSidebarVisible(true)
        })
      })
      return () => {
        window.cancelAnimationFrame(raf1)
        if (raf2 !== 0) window.cancelAnimationFrame(raf2)
      }
    }
    setSidebarVisible(false)
    if (!sidebarMounted) return
    if (motionScale() === 0 || typeof window === 'undefined') {
      setSidebarMounted(false)
      return
    }
    const timer = window.setTimeout(() => {
      setSidebarMounted(false)
    }, 440)
    return () => window.clearTimeout(timer)
  }, [sidebarActive, sidebarMounted, sidebarPresentation])
  const renderSidebar = sidebarActive || (sidebarPresentation && sidebarMounted)
  const sidebarOpenVisual = sidebarActive && sidebarVisible
  const sidebarClosing = !sidebarActive && renderSidebar
  const panelOpen = open || renderSidebar
  const panelIsSidebar = sidebarActive || sidebarClosing
  const showTrigger = props.showTrigger !== false
  useLayoutEffect(() => {
    if (!open || sidebarPresentation) return
    const panel = panelRef.current
    const trigger = showTrigger ? triggerRef.current : props.fallbackFocusRef?.current
    if (panel === null || trigger == null) return
    const updateOrigin = (): void => {
      const anchor = trigger.getBoundingClientRect()
      // offsetLeft/Top describe the unscaled fixed panel. Its animated client
      // rect would feed the current scale back into the next origin update.
      panel.style.setProperty(
        '--dsh-session-origin',
        `${anchor.left + anchor.width / 2 - panel.offsetLeft}px ${anchor.top + anchor.height / 2 - panel.offsetTop}px`,
      )
    }
    updateOrigin()
    window.addEventListener('resize', updateOrigin)
    return () => window.removeEventListener('resize', updateOrigin)
  }, [open, sidebarPresentation, showTrigger, props.fallbackFocusRef])
  const setOpen = (next: boolean | ((current: boolean) => boolean)): void => {
    const resolved = typeof next === 'function' ? next(open) : next
    if (!isControlled) setInternalOpen(resolved)
    props.onOpenChange?.(resolved)
  }
  const [browserRevision, setBrowserRevision] = useState(0)
  const [revision, setRevision] = useState(0)
  const organizer = useSessionOrganizer(open, props.browseWorkspaces, props.organizerKey, revision)
  const runAction = (sessionId: string, action: SessionAction, target?: string): void => {
    if (mutationBusy) return
    const operation =
      action === 'fork' ? props.onFork?.(sessionId) : props.browseWorkspaces?.(action, target, sessionId)
    if (!operation) return
    setMutationBusy(true)
    setMoveError(undefined)
    void operation
      .then((result) => {
        // Discard cached previews and in-flight reads from before the move.
        if (action === 'relocateSession' && object(result)?.changed === true) setBrowserRevision((n) => n + 1)
        if (action === 'fork' && !sidebarDocked) setOpen(false)
        setRevision((n) => n + 1)
      })
      .catch(() => setMoveError(t('sessions.organizerError')))
      .finally(() => setMutationBusy(false))
  }
  const effectiveWorkspaces = useMemo(() => {
    let list = props.workspaces
    if (pendingWorkspaceOrder !== undefined) {
      const byId = new Map(list.map((workspace) => [workspace.id, workspace]))
      const ordered = pendingWorkspaceOrder.workspaceIds
        .map((id) => byId.get(id))
        .filter((workspace): workspace is WorkspaceSummary => workspace !== undefined)
      const seen = new Set(ordered.map((workspace) => workspace.id))
      list = [...ordered, ...list.filter((workspace) => !seen.has(workspace.id))]
    }
    if (pendingSessionOrder !== undefined) {
      list = list.map((workspace) =>
        workspace.id === pendingSessionOrder.workspaceId
          ? { ...workspace, sessionIds: pendingSessionOrder.sessionIds }
          : workspace,
      )
    }
    return list
  }, [props.workspaces, pendingWorkspaceOrder, pendingSessionOrder])
  const activeSession = props.sessions.find((session) => session.id === props.activeSessionId)
  const activeWorkspace =
    effectiveWorkspaces.find((workspace) => workspace.id === activeSession?.workspaceId) ??
    effectiveWorkspaces[0]
  const archivedWorkspaceIds = new Set(props.archivedSessions.map((session) => session.workspaceId))
  const archivedSessionIds = new Set(props.archivedSessions.map((session) => session.id))
  const visibleWorkspaces =
    archiveFilter === 'archived'
      ? effectiveWorkspaces.filter(
          (workspace) =>
            archivedWorkspaceIds.has(workspace.id) ||
            workspace.sessionIds?.some((sessionId) => archivedSessionIds.has(sessionId)) === true,
        )
      : effectiveWorkspaces
  const selectedWorkspace =
    visibleWorkspaces.find((workspace) => workspace.id === selectedWorkspaceId) ??
    visibleWorkspaces.find((workspace) => workspace.id === props.preferredWorkspaceId) ??
    visibleWorkspaces.find((workspace) => workspace.id === activeSession?.workspaceId) ??
    visibleWorkspaces[0]
  const selectedWorkspaceKey = selectedWorkspace?.id
  const trimmedSearchQuery = searchQuery.trim()
  const { contentSearch, unavailable: contentSearchUnavailable } = useSessionContentSearch({
    open,
    query: composingSearch ? '' : trimmedSearchQuery,
    archiveFilter,
    onSearch,
  })
  const contentMatches = contentSearch.query === trimmedSearchQuery ? contentSearch.matches : []
  const contentSearchHasMore = contentSearch.query === trimmedSearchQuery && contentSearch.searchHasMore
  const query = trimmedSearchQuery.toLowerCase()
  useLayoutEffect(() => {
    const results = panelRef.current?.querySelector<HTMLElement>('.dsh-session-switcher__results')
    if (results !== undefined && results !== null) results.scrollTop = 0
  }, [query, workspaceDisplay, archiveFilter, selectedWorkspaceKey])
  const closeRenameDialog = useCallback((): void => {
    if (mutationBusy) return
    setRenameTarget(undefined)
    setRenameDraft('')
    setRenameError(undefined)
  }, [mutationBusy])
  const closeRemoveDialog = useCallback((): void => {
    if (mutationBusy) return
    setWorkspaceAction(undefined)
  }, [mutationBusy])
  const closeDeleteDialog = useCallback((): void => {
    if (mutationBusy) return
    setDeleteTarget(undefined)
    setDeleteError(undefined)
  }, [mutationBusy])
  const closeSwitcher = (): void => {
    setOpen(false)
  }
  const closeSwitcherAndRefocus = (): void => {
    setOpen(false)
    if (sidebarPresentation) {
      if (props.sidebarTriggerRef?.current != null) {
        props.sidebarTriggerRef.current.focus()
        return
      }
      if (typeof window !== 'undefined') {
        window.requestAnimationFrame(() => {
          props.sidebarTriggerRef?.current?.focus()
        })
      }
      return
    }
    // Compact chrome opens this same drawer from another control. Returning
    // focus to its hidden desktop trigger would strand keyboard navigation.
    const trigger = triggerRef.current
    if (trigger !== null && getComputedStyle(trigger).display !== 'none') trigger.focus()
    else props.fallbackFocusRef?.current?.focus()
  }
  const chooseArchiveFilter = (value: string): void => {
    if (value !== 'hide' && value !== 'all' && value !== 'archived') return
    setArchiveFilter(value)
    if (value !== 'hide') setArchivedOpen(true)
  }
  // The switcher is the outer layer; its two portalled dialogs each own the
  // innermost layer, so one Escape closes the dialog and leaves the switcher
  // (and its search and scroll position) in place. The trigger belongs to the
  // layer as well: without it a real press (pointerdown then click) closes the
  // switcher on the pointerdown and the click toggles it straight back open.
  useDismissibleLayer({
    open: open && !sidebarDocked,
    refs: [
      triggerRef,
      ...(props.sidebarTriggerRef === undefined ? [] : [props.sidebarTriggerRef]),
      panelRef,
      renameDialogRef,
      removeDialogRef,
      deleteDialogRef,
    ],
    onDismiss: closeSwitcher,
    onEscape: closeSwitcherAndRefocus,
  })
  useDismissibleLayer({
    open: renameTarget !== undefined,
    refs: [renameDialogRef],
    onDismiss: closeRenameDialog,
    trapFocus: true,
  })
  useDismissibleLayer({
    open: workspaceAction !== undefined,
    refs: [removeDialogRef],
    onDismiss: closeRemoveDialog,
    trapFocus: true,
  })
  useDismissibleLayer({
    open: deleteTarget !== undefined && props.canDeleteSessions === true,
    refs: [deleteDialogRef],
    onDismiss: closeDeleteDialog,
    trapFocus: true,
  })

  useEffect(() => {
    if (props.canDeleteSessions === true) return
    setDeleteTarget(undefined)
    setDeleteError(undefined)
  }, [props.canDeleteSessions])

  useEffect(() => {
    if (renameTarget === undefined) return
    renameInputRef.current?.focus()
    renameInputRef.current?.select()
  }, [renameTarget])

  useEffect(() => {
    if (!open || archiveFilter === 'hide' || !archivedOpen) return
    let cancelled = false
    setArchivedError(undefined)
    setArchivedLoading(true)
    // A refused load must read as "the host did not answer", not as an empty
    // archive: only the host can say which rows it still holds.
    void onLoadArchived()
      .catch((reason: unknown) => {
        if (cancelled) return
        setArchivedError(formatDshError(reason, t, t('sessions.archivedLoadFailed')))
      })
      .finally(() => {
        if (!cancelled) setArchivedLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [archiveFilter, archivedOpen, open, onLoadArchived, t])

  const dialogOpen =
    renameTarget !== undefined ||
    workspaceAction !== undefined ||
    (deleteTarget !== undefined && props.canDeleteSessions === true)
  const dialogWasOpen = useRef(false)
  useEffect(() => {
    if (dialogWasOpen.current && !dialogOpen) {
      const target = dialogTriggerRef.current
      dialogTriggerRef.current = null
      if (target !== null && target.isConnected) target.focus()
      else panelRef.current?.focus()
    }
    dialogWasOpen.current = dialogOpen
  }, [dialogOpen])

  const listProjectionInput: SessionListProjectionInput = {
    sessions: props.sessions,
    pinned: organizer?.pins,
    archivedSessions: props.archivedSessions,
    visibleWorkspaces,
    activeSessionId: props.activeSessionId,
    selectedWorkspace,
    contentMatches,
    query,
    sorting,
    archiveFilter,
    workspaceDisplay,
    t,
  }

  const workspaceSessions = (workspace: WorkspaceSummary): readonly SessionSummary[] =>
    workspaceSessionsFor(listProjectionInput, workspace)

  const {
    current: currentWorkspaceSessions,
    grouped: groupedWorkspaceSessions,
    contentMatches: contentSearchResults,
    archivedInScope: archivedSessionsToShow,
    archived: filteredArchivedSessions,
  } = projectSessionLists(listProjectionInput)
  const matchedWorkspaceGroups = groupedWorkspaceSessions.filter((group) => group.sessions.length > 0)
  const waitingForArchivedRows = archivedLoading && filteredArchivedSessions.length === 0

  const openSession = (session: SessionSummary): void => {
    setSelectedWorkspaceId(session.workspaceId)
    if (!sidebarDocked) setOpen(false)
    props.onOpen(session.id)
  }

  const openSessionInEditor = (session: SessionSummary): void => {
    setSelectedWorkspaceId(session.workspaceId)
    if (!sidebarDocked) setOpen(false)
    props.onOpenInEditor?.(session.id)
  }

  const archiveSession = (session: SessionSummary): void => {
    if (
      archivedSessionIds.has(session.id) ||
      removingSessionId !== undefined ||
      restoringSessionId !== undefined ||
      mutationBusy
    )
      return
    setArchiveError(undefined)
    setRemovingSessionId(session.id)
    void props
      .onArchive(session.id)
      .catch((reason: unknown) => {
        setArchiveError(formatDshError(reason, t, t('app.error.archiveSession')))
      })
      .finally(() => setRemovingSessionId((current) => (current === session.id ? undefined : current)))
  }

  /**
   * Restore and delete are host operations whose refusal must be visible: a
   * silent failure would leave the row in the archived list looking untouched
   * even though nothing was written.
   */
  const restoreArchivedSession = (session: SessionSummary): void => {
    if (
      props.canRestoreSessions !== true ||
      removingSessionId !== undefined ||
      restoringSessionId !== undefined ||
      mutationBusy
    )
      return
    setArchivedError(undefined)
    setRestoringSessionId(session.id)
    void props
      .onRestore(session.id)
      .catch((reason: unknown) => {
        setArchivedError(formatDshError(reason, t, t('sessions.restoreFailed')))
      })
      .finally(() => setRestoringSessionId((current) => (current === session.id ? undefined : current)))
  }

  const confirmDeleteSession = (): void => {
    if (deleteTarget === undefined || props.canDeleteSessions !== true || mutationBusy) return
    setMutationBusy(true)
    setDeleteError(undefined)
    void props
      .onDelete(deleteTarget.id)
      .then(() => setDeleteTarget(undefined))
      .catch((reason: unknown) => {
        setDeleteError(formatDshError(reason, t, t('sessions.deleteFailed')))
      })
      .finally(() => setMutationBusy(false))
  }

  /**
   * Reorder drops are host work like any other mutation: a refused move leaves
   * the list unchanged, so without a report the drag is indistinguishable from
   * a no-op.
   */
  const moveSession = (
    workspaceId: string,
    sessionId: string,
    beforeSessionId?: string,
    orderedIds?: readonly string[],
  ): void => {
    setMoveError(undefined)
    const token = ++reorderTokenRef.current
    if (orderedIds !== undefined) {
      setPendingSessionOrder({
        token,
        workspaceId,
        sessionIds: applyOptimisticOrder(orderedIds, sessionId, beforeSessionId),
      })
    }
    void props
      .onMoveSession(workspaceId, sessionId, beforeSessionId)
      .catch((reason: unknown) => {
        setMoveError(formatDshError(reason, t, t('sessions.moveFailed')))
      })
      .finally(() => {
        setPendingSessionOrder((current) => (current?.token === token ? undefined : current))
      })
  }

  const moveWorkspace = (
    workspaceId: string,
    beforeWorkspaceId?: string,
    orderedIds?: readonly string[],
  ): void => {
    setMoveError(undefined)
    const token = ++reorderTokenRef.current
    if (orderedIds !== undefined) {
      setPendingWorkspaceOrder({
        token,
        workspaceIds: applyOptimisticOrder(orderedIds, workspaceId, beforeWorkspaceId),
      })
    }
    void props
      .onMoveWorkspace(workspaceId, beforeWorkspaceId)
      .catch((reason: unknown) => {
        setMoveError(formatDshError(reason, t, t('sessions.moveFailed')))
      })
      .finally(() => {
        setPendingWorkspaceOrder((current) => (current?.token === token ? undefined : current))
      })
  }

  const sessionReorderFeedback = (
    sessionId: string,
    workspaceId: string | undefined,
    orderedIds: readonly string[] | undefined,
    rowIndex: number | undefined,
  ): ReorderRowFeedback | undefined => {
    if (workspaceId === undefined || orderedIds === undefined || rowIndex === undefined) return undefined
    const sameList = activeDrag?.kind === 'session' && activeDrag.workspaceId === workspaceId
    const shiftY = sameList ? reorderDisplacementY(activeDrag, rowIndex) : 0
    const dragging = sameList && activeDrag.itemId === sessionId
    const dropEdge =
      sameList && activeDrag.dropTargetId === sessionId && activeDrag.targetIndex !== activeDrag.sourceIndex
        ? activeDrag.dropEdge
        : undefined
    return {
      dragging,
      shiftY,
      dropEdge,
      onDragStart: (element) => {
        updateActiveDrag({
          kind: 'session',
          workspaceId,
          itemId: sessionId,
          orderedIds,
          sourceIndex: rowIndex,
          targetIndex: rowIndex,
          stepHeight: measureRowStepHeight(element),
        })
      },
      onDragOver: (element, clientY) => {
        const current = activeDragRef.current
        if (current?.kind !== 'session' || current.workspaceId !== workspaceId) return
        if (current.itemId === sessionId) return
        const currentShift = reorderDisplacementY(current, rowIndex)
        const edge = detectDropEdge(element, clientY, currentShift)
        const nextTargetIndex = resolveTargetIndex(current.sourceIndex, rowIndex, edge)
        if (
          nextTargetIndex === current.targetIndex &&
          current.dropTargetId === sessionId &&
          current.dropEdge === edge
        )
          return
        updateActiveDrag({
          ...current,
          targetIndex: nextTargetIndex,
          dropTargetId: sessionId,
          dropEdge: edge,
        })
      },
      onDrop: (element, clientY, drag) => {
        const current = activeDragRef.current
        updateActiveDrag(undefined)
        if (
          current?.kind === 'session' &&
          current.workspaceId === workspaceId &&
          current.itemId === drag.itemId
        ) {
          const targetIndex =
            sessionId === drag.itemId
              ? current.targetIndex
              : resolveTargetIndex(
                  current.sourceIndex,
                  rowIndex,
                  detectDropEdge(element, clientY, reorderDisplacementY(current, rowIndex)),
                )
          if (targetIndex === current.sourceIndex) return false
          moveSession(
            workspaceId,
            drag.itemId,
            resolveBeforeId(orderedIds, drag.itemId, targetIndex),
            orderedIds,
          )
          return true
        }
        if (drag.itemId === sessionId) return false
        moveSession(workspaceId, drag.itemId, sessionId, orderedIds)
        return true
      },
      onDragEnd: () => {
        updateActiveDrag(undefined)
      },
    }
  }

  const workspaceReorderFeedback = (
    workspaceId: string,
    orderedIds: readonly string[],
    rowIndex: number,
  ): ReorderRowFeedback => {
    const sameList = activeDrag?.kind === 'workspace'
    const shiftY = sameList ? reorderDisplacementY(activeDrag, rowIndex) : 0
    const dragging = sameList && activeDrag.itemId === workspaceId
    const dropEdge =
      sameList && activeDrag.dropTargetId === workspaceId && activeDrag.targetIndex !== activeDrag.sourceIndex
        ? activeDrag.dropEdge
        : undefined
    return {
      dragging,
      shiftY,
      dropEdge,
      onDragStart: (element) => {
        updateActiveDrag({
          kind: 'workspace',
          itemId: workspaceId,
          orderedIds,
          sourceIndex: rowIndex,
          targetIndex: rowIndex,
          stepHeight: measureRowStepHeight(element),
        })
      },
      onDragOver: (element, clientY) => {
        const current = activeDragRef.current
        if (current?.kind !== 'workspace' || current.itemId === workspaceId) return
        const currentShift = reorderDisplacementY(current, rowIndex)
        const edge = detectDropEdge(element, clientY, currentShift)
        const nextTargetIndex = resolveTargetIndex(current.sourceIndex, rowIndex, edge)
        if (
          nextTargetIndex === current.targetIndex &&
          current.dropTargetId === workspaceId &&
          current.dropEdge === edge
        )
          return
        updateActiveDrag({
          ...current,
          targetIndex: nextTargetIndex,
          dropTargetId: workspaceId,
          dropEdge: edge,
        })
      },
      onDrop: (element, clientY, drag) => {
        const current = activeDragRef.current
        updateActiveDrag(undefined)
        if (current?.kind === 'workspace' && current.itemId === drag.itemId) {
          const targetIndex =
            workspaceId === drag.itemId
              ? current.targetIndex
              : resolveTargetIndex(
                  current.sourceIndex,
                  rowIndex,
                  detectDropEdge(element, clientY, reorderDisplacementY(current, rowIndex)),
                )
          if (targetIndex === current.sourceIndex) return false
          moveWorkspace(drag.itemId, resolveBeforeId(orderedIds, drag.itemId, targetIndex), orderedIds)
          return true
        }
        if (drag.itemId === workspaceId) return false
        moveWorkspace(drag.itemId, workspaceId, orderedIds)
        return true
      },
      onDragEnd: () => {
        updateActiveDrag(undefined)
      },
    }
  }

  const startRename = (target: RenameTarget): void => {
    setRenameTarget(target)
    setRenameDraft(
      target.kind === 'workspace' ? displayWorkspaceName(target.title.trim()) : target.title.trim(),
    )
    setRenameError(undefined)
  }

  const submitRename = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    if (renameTarget === undefined || mutationBusy) return
    const title = renameDraft.trim()
    if (title === '') {
      setRenameError(t('sessions.renameInvalid'))
      return
    }
    if (renameTarget.kind === 'workspace' && title === displayWorkspaceName(renameTarget.title.trim())) {
      closeRenameDialog()
      return
    }
    setMutationBusy(true)
    setRenameError(undefined)
    const operation =
      renameTarget.kind === 'session'
        ? props.onRename(renameTarget.id, title)
        : props.onRenameWorkspace(renameTarget.id, title)
    void operation
      .then(() => {
        if (
          renameTarget.kind === 'workspace' &&
          !props.workspaces.some((item) => item.id === renameTarget.id)
        )
          setBrowserRevision((n) => n + 1)
        closeRenameDialog()
      })
      .catch((reason: unknown) => {
        setRenameError(formatDshError(reason, t, t('sessions.renameFailed')))
      })
      .finally(() => setMutationBusy(false))
  }

  const confirmWorkspaceAction = (): void => {
    if (workspaceAction === undefined || mutationBusy) return
    setMutationBusy(true)
    setRemoveError(undefined)
    const { workspace, kind } = workspaceAction
    const action = kind === 'archive' ? props.onArchiveWorkspace : props.onRemoveWorkspace
    if (!action) {
      setWorkspaceAction(undefined)
      setMutationBusy(false)
      return
    }
    void action(workspace.id)
      .then(() => {
        if (kind === 'remove' || !props.workspaces.some((item) => item.id === workspace.id))
          setBrowserRevision((n) => n + 1)
        if (kind === 'remove')
          setSelectedWorkspaceId((current) => (current === workspace.id ? undefined : current))
        setWorkspaceAction(undefined)
      })
      .catch((reason: unknown) => {
        setRemoveError(
          kind === 'archive'
            ? t('sessions.archiveAllFailed')
            : reason instanceof Error
              ? reason.message
              : t('sessions.workspaceRemoveFailed'),
        )
      })
      .finally(() => setMutationBusy(false))
  }

  const renderSessionRow = (
    session: SessionSummary,
    workspaceName?: string,
    reorderWorkspaceId?: string,
    orderedIds?: readonly string[],
    rowIndex?: number,
  ): ReactElement => (
    <SessionRow
      key={session.id}
      session={session}
      reorderFeedback={sessionReorderFeedback(session.id, reorderWorkspaceId, orderedIds, rowIndex)}
      {...(archivedSessionIds.has(session.id) || session.blank
        ? {}
        : {
            actions: {
              ...(organizer?.pins ? { pinned: organizer.pins.has(session.id) } : {}),
              ...(props.canDeleteSessions && organizer?.favorites
                ? { favorite: organizer.favorites.has(session.id) }
                : {}),
              targets:
                props.canDeleteSessions && session.status !== 'running' && session.status !== 'awaiting-input'
                  ? (organizer?.targets.filter((item) => item.id !== session.workspaceId) ?? [])
                  : [],
              canFork: props.onFork !== undefined,
              run: (action: SessionAction, target?: string) => runAction(session.id, action, target),
            },
          })}
      unreadCompleted={
        session.reading?.unread === true || props.unreadCompletedSessionIds?.has(session.id) === true
      }
      {...(props.onMarkReading && session.reading && !session.blank
        ? {
            onMarkReading: (unread: boolean) =>
              props.onMarkReading?.(session.id, unread, session.reading!.throughTurn),
          }
        : {})}
      active={!archivedSessionIds.has(session.id) && session.id === props.activeSessionId}
      archived={archivedSessionIds.has(session.id)}
      canRestore={props.canRestoreSessions === true}
      {...(workspaceName === undefined ? {} : { workspaceName })}
      {...(reorderWorkspaceId === undefined ? {} : { reorderWorkspaceId })}
      {...(props.permissions === undefined ? {} : { permissions: props.permissions })}
      {...(props.questions === undefined ? {} : { questions: props.questions })}
      removing={removingSessionId === session.id || restoringSessionId === session.id}
      disabled={removingSessionId !== undefined || restoringSessionId !== undefined || mutationBusy}
      sorting={sorting}
      compactActivity={panelIsSidebar}
      onOpen={openSession}
      {...(props.onOpenInEditor === undefined ? {} : { onOpenInEditor: openSessionInEditor })}
      onArchive={archiveSession}
      onRestore={restoreArchivedSession}
      {...(props.canDeleteSessions === true
        ? {
            onDelete: (target: SessionSummary, trigger: HTMLElement) => {
              dialogTriggerRef.current = trigger
              setDeleteError(undefined)
              setDeleteTarget(target)
            },
          }
        : {})}
      onRename={(target, trigger) => {
        dialogTriggerRef.current = trigger
        startRename({
          kind: 'session',
          id: target.id,
          title: target.title,
          workspaceId: target.workspaceId,
        })
      }}
      onMove={moveSession}
    />
  )

  const renderWorkspaceActions = (
    workspace: WorkspaceTarget,
    canReveal = true,
    onOpenInNewWindow?: () => void,
  ): ReactElement => (
    <WorkspaceMenuButton
      workspace={workspace}
      busy={mutationBusy}
      onRename={(target, trigger) => {
        dialogTriggerRef.current = trigger
        startRename({ kind: 'workspace', id: target.id, title: target.name })
      }}
      onOpenInNewWindow={onOpenInNewWindow}
      onArchiveAll={
        props.onArchiveWorkspace === undefined
          ? undefined
          : (target, trigger) => {
              dialogTriggerRef.current = trigger
              setRemoveError(undefined)
              setWorkspaceAction({ kind: 'archive', workspace: target })
            }
      }
      onReveal={
        canReveal
          ? props.onRevealWorkspace &&
            (() => {
              setMoveError(undefined)
              void props
                .onRevealWorkspace?.(workspace.id)
                .catch(() => setMoveError(t('sessions.workspaceRevealFailed')))
            })
          : undefined
      }
      onRemove={(target, trigger) => {
        dialogTriggerRef.current = trigger
        setRemoveError(undefined)
        setWorkspaceAction({ kind: 'remove', workspace: target })
      }}
    />
  )
  const visibleWorkspaceIds = visibleWorkspaces.map((workspace) => workspace.id)
  const renderWorkspaceCard = (
    workspace: WorkspaceSummary,
    disclosure?: WorkspaceDisclosure,
  ): ReactElement => {
    const workspaceIndex = visibleWorkspaceIds.indexOf(workspace.id)
    return (
      <WorkspaceCard
        key={workspace.id}
        workspace={workspace}
        selected={workspace.id === selectedWorkspaceKey}
        disclosure={disclosure}
        sorting={sorting}
        sessionCount={
          archiveFilter === 'archived'
            ? props.archivedSessions.filter(
                (session) =>
                  session.origin !== 'subagent' &&
                  (session.workspaceId === workspace.id ||
                    workspace.sessionIds?.includes(session.id) === true),
              ).length
            : workspaceSessions(workspace).length
        }
        actions={renderWorkspaceActions(workspace)}
        onSelect={(target) => {
          setSelectedWorkspaceId(target.id)
          setWorkspaceDisplay('current')
        }}
        onMove={moveWorkspace}
        reorderFeedback={
          workspaceIndex >= 0
            ? workspaceReorderFeedback(workspace.id, visibleWorkspaceIds, workspaceIndex)
            : undefined
        }
      />
    )
  }

  const renderContentSearchResults = (): ReactElement | null => {
    if (contentSearchResults.length === 0) return null
    return (
      <>
        <p className="dsh-session-switcher__group-label">{t('sessions.contentMatches')}</p>
        <ul className="dsh-session-switcher__list" aria-label={t('sessions.otherMatches')}>
          {contentSearchResults.map((session) => {
            const workspace = visibleWorkspaces.find((candidate) => candidate.id === session.workspaceId)
            return renderSessionRow(
              session,
              workspace === undefined ? undefined : displayWorkspaceName(workspace.name),
            )
          })}
        </ul>
      </>
    )
  }

  const renameConflict = renameConflictFor({
    target: renameTarget,
    draft: renameDraft,
    sessions: props.sessions,
    workspaces: props.workspaces,
    t,
  })
  const workspaceNavigation =
    !panelOpen || visibleWorkspaces.length === 0 ? null : (
      <div
        role="group"
        className="dsh-session-switcher__workspaces"
        data-reordering={activeDrag?.kind === 'workspace' ? 'true' : undefined}
        aria-label={t('sessions.workspaces')}
      >
        {visibleWorkspaces.map((workspace) => renderWorkspaceCard(workspace))}
      </div>
    )

  return (
    <section
      className={`dsh-session-switcher${showTrigger ? '' : ' dsh-session-switcher--headless'}`}
      aria-labelledby="sessions-title"
    >
      <h2 id="sessions-title" className="dsh-sr-only">
        {t('sessions.title')}
      </h2>
      {showTrigger ? (
        <button
          ref={triggerRef}
          className={`dsh-session-switcher__trigger${open && !sidebarPresentation ? ' dsh-session-switcher__trigger--open' : ''}`}
          type="button"
          aria-expanded={open && !sidebarPresentation}
          aria-controls={panelId}
          aria-haspopup="dialog"
          aria-label={
            activeSession === undefined
              ? t('sessions.open')
              : t('sessions.switch', { title: displaySessionTitle(activeSession.title, t) })
          }
          title={
            activeSession === undefined ? t('sessions.open') : displaySessionTitle(activeSession.title, t)
          }
          onClick={() => {
            setMoveError(undefined)
            if (open && sidebarPresentation) setOpen(true)
            else setOpen((current) => !current)
          }}
        >
          <span className="dsh-session-switcher__icon" aria-hidden="true">
            <Icon name="session" />
          </span>
          <span className="dsh-session-switcher__trigger-label">
            {activeSession === undefined
              ? activeWorkspace === undefined
                ? t('sessions.open')
                : displayWorkspaceName(activeWorkspace.name)
              : displaySessionTitle(activeSession.title, t)}
          </span>
          <span className="dsh-session-switcher__chevron" aria-hidden="true">
            <Icon name="chevron-down" />
          </span>
        </button>
      ) : null}
      {panelOpen ? (
        <PopoverCard
          ref={panelRef}
          id={panelId}
          className={`dsh-session-switcher__panel${panelIsSidebar ? ' dsh-session-switcher__panel--docked' : ''}`}
          data-sidebar-mode={panelIsSidebar ? (sidebarDocked ? 'docked' : 'overlay') : undefined}
          data-sidebar-state={panelIsSidebar ? (sidebarOpenVisual ? 'open' : 'closed') : undefined}
          aria-hidden={sidebarClosing ? true : undefined}
          inert={sidebarClosing ? true : undefined}
          role={panelIsSidebar ? 'navigation' : 'dialog'}
          aria-label={t('sessions.title')}
          tabIndex={-1}
          onTransitionEnd={(event) => {
            if (
              event.target === event.currentTarget &&
              event.propertyName === 'transform' &&
              !sidebarActive
            ) {
              setSidebarMounted(false)
            }
          }}
        >
          <header className="dsh-session-switcher__panel-header">
            {panelIsSidebar ? (
              sidebarDocked && props.sidebarTriggerRef !== undefined ? (
                <span className="dsh-session-switcher__close-spacer" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  className="dsh-icon-button dsh-session-switcher__close"
                  aria-label={t('sessions.closeNavigation')}
                  title={t('sessions.closeNavigation')}
                  onClick={closeSwitcherAndRefocus}
                >
                  <Icon name={sidebarDocked ? 'panel-left' : 'close'} />
                </button>
              )
            ) : null}
            <span
              className={`dsh-session-switcher__panel-title${panelIsSidebar ? ' dsh-sr-only' : ''}`}
              title={
                panelIsSidebar || selectedWorkspace === undefined
                  ? t('sessions.title')
                  : displayWorkspaceName(selectedWorkspace.name)
              }
            >
              {panelIsSidebar || selectedWorkspace === undefined
                ? t('sessions.title')
                : displayWorkspaceName(selectedWorkspace.name)}
            </span>
            <div className="dsh-session-switcher__panel-actions">
              <button
                className="dsh-icon-button"
                type="button"
                aria-label={t('sessions.archiveHelp')}
                title={t('sessions.archiveHelp')}
                aria-expanded={archiveHelpOpen}
                aria-controls={archiveHelpId}
                onClick={() => setArchiveHelpOpen((current) => !current)}
              >
                <Icon name="help" />
              </button>
              <button
                className="dsh-icon-button"
                type="button"
                aria-label={sorting === 'manual' ? t('sessions.sortUpdated') : t('sessions.sortManual')}
                title={sorting === 'manual' ? t('sessions.sortUpdatedTitle') : t('sessions.sortManualTitle')}
                onClick={() => setSorting((current) => (current === 'manual' ? 'updated' : 'manual'))}
              >
                <Icon name={sorting === 'manual' ? 'list' : 'clock'} />
              </button>
              {panelIsSidebar ? null : (
                <button
                  className="dsh-button dsh-button--primary dsh-button--compact dsh-session-switcher__new"
                  type="button"
                  aria-label={t('sessions.new')}
                  title={t('sessions.new')}
                  onClick={() => {
                    setOpen(false)
                    props.onCreate(
                      selectedWorkspace?.pinnedFolder !== undefined ? undefined : selectedWorkspaceKey,
                    )
                  }}
                >
                  <Icon name="add" />
                  <span className="dsh-sr-only">{t('sessions.new')}</span>
                </button>
              )}
            </div>
            {panelIsSidebar ? (
              <button
                className="dsh-button dsh-session-switcher__new dsh-session-switcher__new--wide"
                type="button"
                aria-label={t('sessions.new')}
                title={t('sessions.new')}
                onClick={() => {
                  if (!sidebarDocked) setOpen(false)
                  props.onCreate(
                    selectedWorkspace?.pinnedFolder !== undefined ? undefined : selectedWorkspaceKey,
                  )
                }}
              >
                <Icon name="add" />
                <span className="dsh-session-switcher__new-label">{t('sessions.new')}</span>
              </button>
            ) : null}
            {panelIsSidebar && props.onPlugins && props.onAutomations ? (
              <div className="dsh-session-switcher__shortcuts">
                <button type="button" onClick={props.onPlugins}>
                  <Icon name="plugin-pinwheel" />
                  {t('settings.plugins')}
                </button>
                <button type="button" onClick={props.onAutomations}>
                  <Icon name="automation-clock" />
                  {t('automation.title')}
                </button>
              </div>
            ) : null}
          </header>
          <AnimatedDisclosure
            id={archiveHelpId}
            open={archiveHelpOpen}
            className="dsh-session-switcher__archive-help"
          >
            <div className="dsh-session-switcher__archive-help-content">
              <p>{t('sessions.archiveHelpInstall')}</p>
              <a
                href="https://github.com/MichengAI/dsh-archive-manager"
                target="_blank"
                rel="noopener noreferrer"
              >
                @michengai/dsh-archive-manager
              </a>
              <p>{t('sessions.archiveHelpDelete')}</p>
            </div>
          </AnimatedDisclosure>
          <div className="dsh-session-switcher__search">
            <input
              type="search"
              value={searchQuery}
              placeholder={t('sessions.search')}
              aria-label={t('sessions.searchAria')}
              maxLength={SEARCH_QUERY_MAX_CODE_UNITS}
              onCompositionStart={() => setComposingSearch(true)}
              onCompositionEnd={(event) => {
                setSearchQuery(sanitizeSearchQuery(event.currentTarget.value))
                setComposingSearch(false)
              }}
              onBlur={() => setComposingSearch(false)}
              onChange={(event) => setSearchQuery(sanitizeSearchQuery(event.target.value))}
            />
            <SelectMenu
              className={`dsh-session-switcher__archive-filter${
                archiveFilter !== 'hide' ? ' dsh-session-switcher__archive-filter--active' : ''
              }`}
              icon="box"
              label={t(`sessions.archiveFilter.${archiveFilter}`)}
              ariaLabel={t('sessions.archiveFilter')}
              title={`${t('sessions.archiveFilter')} · ${t(`sessions.archiveFilter.${archiveFilter}`)}`}
              value={archiveFilter}
              options={ARCHIVE_FILTERS.map((value) => ({
                value,
                label: t(`sessions.archiveFilter.${value}`),
              }))}
              onChange={chooseArchiveFilter}
            />
          </div>
          {archiveFilter !== 'archived' && contentSearchUnavailable ? (
            <p className="dsh-session-switcher__warning" role="status">
              {t('sessions.searchUnavailable')}
            </p>
          ) : null}
          {archiveFilter !== 'archived' && contentSearchHasMore ? (
            <p className="dsh-session-switcher__warning" role="status">
              {t('sessions.searchMore')}
            </p>
          ) : null}
          {archiveError === undefined ? null : (
            <p className="dsh-session-switcher__error" role="alert">
              {archiveError}
            </p>
          )}
          {archivedError === undefined ? null : (
            <p className="dsh-session-switcher__error" role="alert">
              {archivedError}
            </p>
          )}
          {moveError === undefined ? null : (
            <p className="dsh-session-switcher__error" role="alert">
              {moveError}
            </p>
          )}
          <SessionListMotion>
            {props.browseWorkspaces ? (
              <>
                <WorkspaceBrowserGroups
                  key={browserRevision}
                  open={open}
                  loading={props.directoryLoading === true}
                  request={props.browseWorkspaces}
                  workspaces={effectiveWorkspaces}
                  activeWorkspaceId={
                    props.preferredWorkspaceId ??
                    activeSession?.workspaceId ??
                    effectiveWorkspaces.find((workspace) =>
                      workspace.sessionIds?.some((id) => id === props.activeSessionId),
                    )?.id
                  }
                  query={composingSearch ? '' : query}
                  archiveFilter={archiveFilter}
                  onCreate={props.onCreate}
                  renderHeader={renderWorkspaceCard}
                  renderActions={renderWorkspaceActions}
                  renderUngrouped={() => {
                    const rows = ungroupedSessions(listProjectionInput, effectiveWorkspaces)
                    return rows.length ? (
                      <ul className="dsh-session-switcher__list" aria-label={t('sessions.ungrouped')}>
                        {rows.map((session) => renderSessionRow(session))}
                      </ul>
                    ) : null
                  }}
                  renderCurrent={(workspace) => {
                    const activeRows = filterWorkspaceSessions(listProjectionInput, workspace)
                    const reorderableWorkspaceId =
                      workspace.pinnedFolder !== undefined ? undefined : workspace.id
                    const orderedIds = activeRows.map((session) => session.id)
                    const rows =
                      archiveFilter === 'hide'
                        ? activeRows
                        : [
                            ...(archiveFilter === 'all' ? activeRows : []),
                            ...props.archivedSessions.filter(
                              (session) =>
                                session.origin !== 'subagent' &&
                                (session.workspaceId === workspace.id ||
                                  workspace.sessionIds?.includes(session.id)) &&
                                (!query || session.title.toLowerCase().includes(query)),
                            ),
                          ]
                    if (props.directoryLoading === true && rows.length === 0 && archiveFilter === 'hide') {
                      return (
                        <div
                          className="dsh-workspace-browser__skeleton-list"
                          role="status"
                          aria-label={t('sessions.browser.loading')}
                        >
                          <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
                          <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
                          <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
                        </div>
                      )
                    }
                    return (
                      <ul
                        className="dsh-session-switcher__list"
                        data-reordering={
                          activeDrag?.kind === 'session' && activeDrag.workspaceId === workspace.id
                            ? 'true'
                            : undefined
                        }
                        aria-label={workspace.name}
                      >
                        {rows.map((session, index) =>
                          renderSessionRow(
                            session,
                            undefined,
                            reorderableWorkspaceId,
                            archivedSessionIds.has(session.id) ? undefined : orderedIds,
                            archivedSessionIds.has(session.id) ? undefined : index,
                          ),
                        )}
                      </ul>
                    )
                  }}
                />
                {renderContentSearchResults()}
              </>
            ) : (
              <>
                {query === '' ? workspaceNavigation : null}
                {archiveFilter === 'archived' ? null : selectedWorkspace === undefined && query === '' ? (
                  <p className="dsh-session-switcher__empty">{t('sessions.ungrouped')}</p>
                ) : workspaceDisplay === 'grouped' ? (
                  <>
                    {matchedWorkspaceGroups.length === 0 && contentSearchResults.length === 0 ? (
                      <p className="dsh-session-switcher__empty">
                        {query === '' ? t('sessions.empty') : t('sessions.noMatch')}
                      </p>
                    ) : null}
                    <div className="dsh-session-switcher__groups">
                      {matchedWorkspaceGroups.map(({ workspace, sessions: groupSessions }) => (
                        <section
                          className="dsh-session-switcher__group"
                          key={workspace.id}
                          aria-labelledby={`workspace-${workspace.id}`}
                        >
                          <header className="dsh-session-switcher__group-header">
                            <strong id={`workspace-${workspace.id}`}>
                              {displayWorkspaceName(workspace.name)}
                            </strong>
                            <span>{groupSessions.length}</span>
                          </header>
                          <ul
                            className="dsh-session-switcher__list"
                            data-reordering={
                              activeDrag?.kind === 'session' && activeDrag.workspaceId === workspace.id
                                ? 'true'
                                : undefined
                            }
                            aria-label={displayWorkspaceName(workspace.name)}
                          >
                            {groupSessions.map((session, index) =>
                              renderSessionRow(
                                session,
                                undefined,
                                workspace.id,
                                groupSessions.map((item) => item.id),
                                index,
                              ),
                            )}
                          </ul>
                        </section>
                      ))}
                    </div>
                    {renderContentSearchResults()}
                  </>
                ) : currentWorkspaceSessions.length === 0 && contentSearchResults.length === 0 ? (
                  <p className="dsh-session-switcher__empty">
                    {query === '' ? t('sessions.empty') : t('sessions.noMatch')}
                  </p>
                ) : (
                  <>
                    <ul
                      className="dsh-session-switcher__list"
                      data-reordering={
                        activeDrag?.kind === 'session' && activeDrag.workspaceId === selectedWorkspace?.id
                          ? 'true'
                          : undefined
                      }
                      aria-label={t('sessions.title')}
                    >
                      {currentWorkspaceSessions.map((session, index) =>
                        renderSessionRow(
                          session,
                          undefined,
                          selectedWorkspace?.id,
                          currentWorkspaceSessions.map((item) => item.id),
                          index,
                        ),
                      )}
                    </ul>
                    {renderContentSearchResults()}
                  </>
                )}
              </>
            )}
            {props.browseWorkspaces || archiveFilter === 'hide' ? null : (
              <section className="dsh-session-switcher__archived" aria-label={t('sessions.archived')}>
                <button
                  className="dsh-session-switcher__archived-toggle"
                  type="button"
                  aria-expanded={archivedOpen}
                  aria-controls={archivedBodyId}
                  disabled={archiveFilter === 'archived'}
                  onClick={() => setArchivedOpen((current) => !current)}
                >
                  <Icon name="archive" />
                  <span className="dsh-session-switcher__archived-label">{t('sessions.archived')}</span>
                  {archivedSessionsToShow.length === 0 ? null : (
                    <small className="dsh-session-switcher__archived-count">
                      {archivedSessionsToShow.length}
                    </small>
                  )}
                  <span className="dsh-session-switcher__chevron" aria-hidden="true">
                    <Icon name="chevron-down" />
                  </span>
                </button>
                {archivedOpen && waitingForArchivedRows ? (
                  <p className="dsh-session-switcher__empty" role="status">
                    {t('sessions.archivedLoading')}
                  </p>
                ) : null}
                <AnimatedDisclosure
                  className="dsh-session-switcher__archived-body"
                  id={archivedBodyId}
                  open={archivedOpen && !waitingForArchivedRows}
                >
                  {filteredArchivedSessions.length === 0 ? (
                    <p className="dsh-session-switcher__empty">{t('sessions.archivedEmpty')}</p>
                  ) : (
                    <ul className="dsh-session-switcher__list" aria-label={t('sessions.archived')}>
                      {filteredArchivedSessions.map((session) => {
                        const workspace = props.workspaces.find(
                          (candidate) => candidate.id === session.workspaceId,
                        )
                        const workspaceName =
                          workspace === undefined ? undefined : displayWorkspaceName(workspace.name)
                        return renderSessionRow(session, workspaceName)
                      })}
                    </ul>
                  )}
                </AnimatedDisclosure>
              </section>
            )}
            {query === '' ? null : workspaceNavigation}
          </SessionListMotion>
          {panelIsSidebar ? props.costMeter : null}
          {panelIsSidebar && props.accountFooter !== undefined ? (
            <SidebarAccountFooter {...props.accountFooter} />
          ) : null}
        </PopoverCard>
      ) : null}
      {renameTarget === undefined || typeof document === 'undefined'
        ? null
        : createPortal(
            <RenameDialog
              target={renameTarget}
              draft={renameDraft}
              conflict={renameConflict}
              error={renameError}
              busy={mutationBusy}
              dialogId={renameDialogId}
              dialogRef={renameDialogRef}
              inputRef={renameInputRef}
              onDraftChange={setRenameDraft}
              onCancel={closeRenameDialog}
              onSubmit={submitRename}
            />,
            document.body,
          )}
      {workspaceAction === undefined || typeof document === 'undefined'
        ? null
        : createPortal(
            <WorkspaceActionDialog
              archive={workspaceAction.kind === 'archive'}
              name={displayWorkspaceName(workspaceAction.workspace.name)}
              error={removeError}
              busy={mutationBusy}
              titleId={`${panelId}-remove-title`}
              dialogRef={removeDialogRef}
              onCancel={closeRemoveDialog}
              onConfirm={confirmWorkspaceAction}
            />,
            document.body,
          )}
      {deleteTarget === undefined || props.canDeleteSessions !== true || typeof document === 'undefined'
        ? null
        : createPortal(
            <DeleteSessionDialog
              title={displaySessionTitle(deleteTarget.title, t)}
              error={deleteError}
              busy={mutationBusy}
              titleId={`${panelId}-delete-title`}
              dialogRef={deleteDialogRef}
              onCancel={closeDeleteDialog}
              onConfirm={confirmDeleteSession}
            />,
            document.body,
          )}
    </section>
  )
})
