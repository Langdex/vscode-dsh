import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactElement,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import type { WorkspaceSummary } from '@dsh-vscode/domain'
import type { AppStore } from '../../app/store.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { MarkdownContent } from '../chat/MarkdownContent.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useConversationLayout } from '../../app/ConversationLayoutProvider.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { ModalDialog } from '../../components/common/ModalDialog.js'
import type { WorkspaceDisclosure, WorkspaceTarget } from './session-list-rows.js'
import { formatSessionActivity } from './session-drawer-model.js'

type Request = AppStore['workspaceBrowser']
type Project = {
  id: string
  name: string
  current: boolean
  canOpen: boolean
  canPin: boolean
  isChildFolder: boolean
  isOtherFolder: boolean
  folderName?: string
}
type Row = { id: string; title: string; archived: boolean; updatedAt?: string }
type Message = { id: string; role: string; text: string }
type PathHintTarget = { id: string; anchor: HTMLElement }
function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}
function items(value: unknown): Record<string, unknown>[] {
  const rows = record(value).items
  return Array.isArray(rows) ? rows.map(record) : []
}
export function WorkspaceBrowserGroups(props: {
  open: boolean
  loading?: boolean
  request: Request
  workspaces: readonly WorkspaceSummary[]
  activeWorkspaceId?: string | undefined
  query: string
  archiveFilter: string
  renderUngrouped?: () => ReactNode
  renderActions?: (
    workspace: WorkspaceTarget,
    canReveal: boolean,
    onOpenInNewWindow?: () => void,
  ) => ReactNode
  renderHeader: (workspace: WorkspaceSummary, disclosure: WorkspaceDisclosure) => ReactNode
  renderCurrent: (workspace: WorkspaceSummary) => ReactNode
  onCreate: (workspaceId: string) => void
}): ReactElement {
  const { locale, t } = useI18n()
  const disclosureId = useId()
  const { open: browserOpen, request } = props
  const [projects, setProjects] = useState<Project[]>([])
  const [rows, setRows] = useState<Record<string, Row[]>>({})
  const [searchBatch, setSearchBatch] = useState<AbortController>()
  const batchRef = useRef<AbortController | undefined>(undefined)
  useEffect(
    () => () => {
      batchRef.current?.abort()
    },
    [browserOpen, props.query, request],
  )
  const [otherGroupOverrides, setOtherGroupOverrides] = useState<Map<string, boolean>>(new Map())
  const [currentGroupOverrides, setCurrentGroupOverrides] = useState<Map<string, boolean>>(new Map())
  const [error, setError] = useState<string>()
  const [changingPin, setChangingPin] = useState(false)
  const [pinTarget, setPinTarget] = useState<Project>()
  const [pinError, setPinError] = useState<string>()
  const [preview, setPreview] = useState<{ project: Project; session: Row }>()
  const [pathHintTarget, setPathHintTarget] = useState<PathHintTarget>()
  const [pathHint, setPathHint] = useState<{ target: PathHintTarget; text: string }>()
  const dismissPathHint = useCallback((): void => {
    setPathHintTarget(undefined)
    setPathHint(undefined)
  }, [])
  const epoch = useRef(0)
  const loading = useRef(new Set<string>())
  useEffect(() => {
    const version = ++epoch.current
    void Promise.resolve()
      .then(() => {
        if (version !== epoch.current) return undefined
        setPreview(undefined)
        setPathHintTarget(undefined)
        setPathHint(undefined)
        setPinTarget(undefined)
        setPinError(undefined)
        setRows({})
        setProjects([])
        setOtherGroupOverrides(new Map())
        setCurrentGroupOverrides(new Map())
        setError(undefined)
        loading.current.clear()
        return browserOpen ? request('list') : undefined
      })
      .then((value) => {
        if (version !== epoch.current) return
        setProjects(
          items(value)
            .filter((row) => typeof row.id === 'string' && typeof row.name === 'string')
            .map((row) => ({
              id: String(row.id),
              name: String(row.name),
              current: row.current === true,
              canOpen: row.canOpen === true,
              canPin: row.canPin === true,
              isChildFolder: row.isChildFolder === true,
              isOtherFolder: row.isOtherFolder === true,
              ...(typeof row.folderName === 'string' ? { folderName: row.folderName } : {}),
            })),
        )
      })
      .catch(() => {
        if (version === epoch.current) setError(t('sessions.browser.loadFailed'))
      })
    return () => {
      epoch.current = version + 1
    }
  }, [browserOpen, request, t])
  useEffect(() => {
    if (!browserOpen || pathHintTarget === undefined) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      void request('pathHint', pathHintTarget.id)
        .then((value) => {
          const text = record(value).absolutePath
          if (!cancelled && typeof text === 'string') setPathHint({ target: pathHintTarget, text })
        })
        .catch(() => undefined)
    }, 250)
    window.addEventListener('click', dismissPathHint, true)
    window.addEventListener('scroll', dismissPathHint, true)
    window.addEventListener('resize', dismissPathHint)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      window.removeEventListener('click', dismissPathHint, true)
      window.removeEventListener('scroll', dismissPathHint, true)
      window.removeEventListener('resize', dismissPathHint)
    }
  }, [browserOpen, dismissPathHint, pathHintTarget, request])
  const visiblePathHint = browserOpen && pathHint?.target === pathHintTarget ? pathHint : undefined
  useEffect(() => {
    if (visiblePathHint === undefined) return
    window.addEventListener('mousemove', dismissPathHint, true)
    return () => window.removeEventListener('mousemove', dismissPathHint, true)
  }, [dismissPathHint, visiblePathHint])
  const pathHintId = `${disclosureId}-path`
  const pathHintEvents = (id: string): HTMLAttributes<HTMLElement> => ({
    'aria-describedby': visiblePathHint?.target.id === id ? pathHintId : undefined,
    onMouseEnter: ({ currentTarget }) => setPathHintTarget({ id, anchor: currentTarget }),
    onMouseLeave: dismissPathHint,
    onFocus: ({ currentTarget, relatedTarget }) => {
      if (!currentTarget.contains(relatedTarget)) setPathHintTarget({ id, anchor: currentTarget })
    },
    onBlur: ({ currentTarget, relatedTarget }) => {
      if (currentTarget.contains(relatedTarget)) return
      dismissPathHint()
    },
  })
  const pendingCurrentProjects = useMemo(
    () => (props.workspaces.length === 0 ? projects.filter((item) => item.current) : []),
    [projects, props.workspaces.length],
  )
  const others = useMemo(() => {
    const currentIds = new Set(props.workspaces.map((item) => item.id))
    return projects.filter((item) => !item.current && !currentIds.has(item.id))
  }, [projects, props.workspaces])
  const load = useCallback(
    async (id: string, signal?: AbortSignal): Promise<void> => {
      if (loading.current.has(id) || rows[id] !== undefined) return
      const version = epoch.current
      loading.current.add(id)
      setError(undefined)
      try {
        const value = signal
          ? await request('sessions', id, undefined, undefined, signal)
          : await request('sessions', id)
        if (version !== epoch.current || signal?.aborted) return
        setRows((previous) => ({
          ...previous,
          [id]: items(value)
            .filter((row) => typeof row.id === 'string' && typeof row.title === 'string')
            .map((row) => ({
              id: String(row.id),
              title: String(row.title),
              archived: row.archived === true,
              ...(typeof row.updatedAt === 'string' ? { updatedAt: row.updatedAt } : {}),
            })),
        }))
      } catch {
        if (version === epoch.current && !signal?.aborted) setError(t('sessions.browser.loadFailed'))
      } finally {
        if (version === epoch.current) loading.current.delete(id)
      }
    },
    [request, rows, t],
  )
  const unreadProjects = others.filter((project) => rows[project.id] === undefined)
  const searchMoreProjects = async (): Promise<void> => {
    if (batchRef.current && !batchRef.current.signal.aborted) return
    const controller = new AbortController()
    batchRef.current = controller
    setSearchBatch(controller)
    try {
      for (const project of unreadProjects.slice(0, 5)) {
        if (controller.signal.aborted) break
        await load(project.id, controller.signal)
      }
    } finally {
      if (batchRef.current === controller) {
        batchRef.current = undefined
        setSearchBatch(undefined)
      }
    }
  }
  const changePin = async (action: 'pin' | 'unpin', id: string): Promise<void> => {
    setChangingPin(true)
    setError(undefined)
    setPinError(undefined)
    try {
      await request(action, id)
      if (action === 'pin') {
        setCurrentGroupOverrides((previous) => new Map(previous).set(id, true))
        setPinTarget(undefined)
      }
    } catch {
      const message = t('sessions.browser.pinFailed')
      if (action === 'pin') setPinError(message)
      else setError(message)
    } finally {
      setChangingPin(false)
    }
  }
  const closePin = (): void => {
    if (changingPin) return
    setPinTarget(undefined)
    setPinError(undefined)
  }
  const openWorkspaceInNewWindow = (workspaceId: string): void => {
    setError(undefined)
    void request('open', workspaceId).catch(() => {
      setError(t('sessions.browser.openFailed'))
    })
  }
  // An empty workspace ID explicitly selects Ungrouped. Only a missing or
  // unknown selection should fall back to the current window's workspace.
  const defaultGroupId =
    props.activeWorkspaceId === '' || props.workspaces.some(({ id }) => id === props.activeWorkspaceId)
      ? props.activeWorkspaceId
      : (props.workspaces.find(({ pinnedFolder }) => pinnedFolder === undefined)?.id ??
        props.workspaces[0]?.id ??
        '')
  const isCurrentGroupOpen = (id: string): boolean =>
    currentGroupOverrides.get(id) ?? (props.query !== '' || id === defaultGroupId)
  const ungrouped = props.renderUngrouped?.()
  const ungroupedOpen = isCurrentGroupOpen('')
  const pathHintAnchor = visiblePathHint?.target.anchor.getBoundingClientRect()
  const showPathHintAbove = pathHintAnchor !== undefined && pathHintAnchor.bottom > window.innerHeight / 2
  const pathHintLeft = Math.max(10, pathHintAnchor?.left ?? 0)
  return (
    <div className="dsh-workspace-browser">
      {visiblePathHint && pathHintAnchor
        ? createPortal(
            <div
              id={pathHintId}
              className="dsh-workspace-browser__path-hint"
              role="tooltip"
              style={{
                left: pathHintLeft,
                maxWidth: window.innerWidth - pathHintLeft - 10,
                ...(showPathHintAbove
                  ? { bottom: window.innerHeight - pathHintAnchor.top + 4 }
                  : { top: pathHintAnchor.bottom + 4 }),
              }}
            >
              {visiblePathHint.text}
            </div>,
            document.body,
          )
        : null}
      {props.loading === true && props.workspaces.length === 0 ? (
        pendingCurrentProjects.length > 0 ? (
          pendingCurrentProjects.map((project) => (
            <section
              key={project.id}
              className="dsh-workspace-browser__group dsh-workspace-browser__group--loading"
              aria-busy="true"
            >
              <div className="dsh-workspace-browser__current-header">
                <div className="dsh-workspace-browser__heading dsh-workspace-browser__heading--placeholder">
                  <Icon name="chevron-right" className="dsh-workspace-browser__chevron" />
                  <Icon name="folder-open" />
                  <span className="dsh-workspace-browser__heading-title">
                    <strong>{project.name}</strong>
                  </span>
                </div>
                <small>{t('sessions.browser.current')}</small>
              </div>
              <div
                className="dsh-workspace-browser__skeleton-list"
                role="status"
                aria-label={t('sessions.browser.loading')}
              >
                <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
                <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
                <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
              </div>
            </section>
          ))
        ) : (
          <section
            className="dsh-workspace-browser__group dsh-workspace-browser__group--loading"
            aria-busy="true"
          >
            <div className="dsh-workspace-browser__skeleton-heading" aria-hidden="true" />
            <div
              className="dsh-workspace-browser__skeleton-list"
              role="status"
              aria-label={t('sessions.browser.loading')}
            >
              <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
              <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
              <span className="dsh-workspace-browser__skeleton-row" aria-hidden="true" />
            </div>
          </section>
        )
      ) : null}
      {props.workspaces.map((workspace, index) => {
        const disclosure: WorkspaceDisclosure = {
          id: `${disclosureId}-current-${index}`,
          expanded: isCurrentGroupOpen(workspace.id),
          describedBy: visiblePathHint?.target.id === workspace.id ? pathHintId : undefined,
          onToggle: () =>
            setCurrentGroupOverrides((previous) =>
              new Map(previous).set(workspace.id, !isCurrentGroupOpen(workspace.id)),
            ),
        }
        return (
          <section key={workspace.id} className="dsh-workspace-browser__group">
            {workspace.pinnedFolder && !props.workspaces[index - 1]?.pinnedFolder && (
              <p className="dsh-workspace-browser__label">{t('sessions.browser.pinnedGroup')}</p>
            )}
            <div
              className="dsh-workspace-browser__current-header"
              data-workspace-menu-row=""
              {...pathHintEvents(workspace.id)}
            >
              {workspace.pinnedFolder !== undefined ? (
                <>
                  <button
                    className="dsh-workspace-browser__heading dsh-workspace-browser__pinned-heading"
                    type="button"
                    aria-label={t('sessions.browser.toggle', { name: workspace.name })}
                    aria-describedby={disclosure.describedBy}
                    aria-expanded={disclosure.expanded}
                    aria-controls={disclosure.id}
                    onClick={disclosure.onToggle}
                  >
                    <Icon name="chevron-right" className="dsh-workspace-browser__chevron" />
                    <Icon name={disclosure.expanded ? 'folder-open' : 'folder'} />
                    <span className="dsh-workspace-browser__heading-title">
                      <strong>{workspace.name}</strong>
                      <span className="dsh-workspace-browser__status">
                        <Icon name="pin" />
                        {t(
                          workspace.pinnedFolder === 'other'
                            ? 'sessions.browser.pinned'
                            : workspace.pinnedFolder === 'child'
                              ? 'sessions.browser.pinnedChild'
                              : 'sessions.browser.pinnedParent',
                        )}
                      </span>
                    </span>
                  </button>
                  <button
                    className="dsh-icon-button dsh-workspace-browser__action"
                    type="button"
                    aria-label={t('sessions.browser.newInParent', { name: workspace.name })}
                    title={t('sessions.browser.newInParent', { name: workspace.name })}
                    onClick={() => props.onCreate(workspace.id)}
                  >
                    <Icon name="new-chat" />
                  </button>
                  {props.renderActions?.(
                    workspace,
                    true,
                    projects.find((item) => item.id === workspace.id)?.canOpen
                      ? () => openWorkspaceInNewWindow(workspace.id)
                      : undefined,
                  )}
                  <button
                    className="dsh-icon-button dsh-workspace-browser__action dsh-workspace-browser__pin"
                    type="button"
                    aria-label={t('sessions.browser.unpin')}
                    title={t('sessions.browser.unpin')}
                    disabled={changingPin}
                    onClick={() => void changePin('unpin', workspace.id)}
                  >
                    <Icon name="pin-off" />
                  </button>
                </>
              ) : (
                <>
                  <div>{props.renderHeader(workspace, disclosure)}</div>
                  <small>{t('sessions.browser.current')}</small>
                </>
              )}
            </div>
            <AnimatedDisclosure id={disclosure.id} open={disclosure.expanded}>
              {props.renderCurrent(workspace)}
            </AnimatedDisclosure>
          </section>
        )
      })}
      {ungrouped && (
        <section className="dsh-workspace-browser__group">
          <div className="dsh-workspace-browser__other-header">
            <button
              className="dsh-workspace-browser__heading"
              type="button"
              aria-expanded={ungroupedOpen}
              aria-controls={disclosureId + '-ungrouped'}
              onClick={() =>
                setCurrentGroupOverrides((previous) => new Map(previous).set('', !ungroupedOpen))
              }
            >
              <Icon name="chevron-right" className="dsh-workspace-browser__chevron" />
              <Icon name={ungroupedOpen ? 'folder-open' : 'folder'} />
              <strong>{t('sessions.ungrouped')}</strong>
            </button>
          </div>
          <AnimatedDisclosure id={disclosureId + '-ungrouped'} open={ungroupedOpen}>
            {ungrouped}
          </AnimatedDisclosure>
        </section>
      )}
      {others.length === 0 ? null : (
        <p className="dsh-workspace-browser__label">{t('sessions.browser.others')}</p>
      )}
      {props.query && unreadProjects.length > 0 ? (
        <button
          type="button"
          className="dsh-button dsh-button--ghost"
          disabled={searchBatch !== undefined && !searchBatch.signal.aborted}
          onClick={() => void searchMoreProjects()}
        >
          {t('sessions.browser.searchMoreProjects')}
        </button>
      ) : null}
      {others.map((project, index) => {
        const matches = rows[project.id]?.filter(
          (row) =>
            (props.archiveFilter === 'all' || row.archived === (props.archiveFilter === 'archived')) &&
            (!props.query ||
              project.name.toLowerCase().includes(props.query) ||
              row.title.toLowerCase().includes(props.query)),
        )
        if (props.query && (matches?.length ?? 0) === 0 && !project.name.toLowerCase().includes(props.query))
          return null
        const open = otherGroupOverrides.get(project.id) ?? (props.query !== '' && matches !== undefined)
        const waitingForRows = matches === undefined && error === undefined
        return (
          <section key={project.id} className="dsh-workspace-browser__group">
            <div className="dsh-workspace-browser__other-header" data-workspace-menu-row="">
              <button
                className="dsh-workspace-browser__heading"
                {...pathHintEvents(project.id)}
                type="button"
                aria-expanded={open}
                aria-controls={`${disclosureId}-other-${index}`}
                onClick={() => {
                  setOtherGroupOverrides((previous) => new Map(previous).set(project.id, !open))
                  if (!open) void load(project.id)
                }}
              >
                <Icon name="chevron-right" className="dsh-workspace-browser__chevron" />
                <Icon name={open ? 'folder-open' : 'folder'} />
                <span className="dsh-workspace-browser__heading-title">
                  <strong>{project.name}</strong>
                  {!project.isOtherFolder && (project.canPin || project.isChildFolder) ? (
                    <span className="dsh-workspace-browser__status">
                      {t(
                        project.isChildFolder
                          ? 'sessions.browser.childFolder'
                          : 'sessions.browser.parentFolder',
                      )}
                    </span>
                  ) : null}
                </span>
                {matches && <small>{matches.length}</small>}
              </button>
              {props.renderActions?.(
                project,
                project.canOpen,
                project.canOpen ? () => openWorkspaceInNewWindow(project.id) : undefined,
              )}
              {project.canPin ? (
                <button
                  className="dsh-icon-button dsh-workspace-browser__action dsh-workspace-browser__pin"
                  type="button"
                  aria-label={t('sessions.browser.pin')}
                  title={t('sessions.browser.pin')}
                  disabled={changingPin}
                  onClick={() => setPinTarget(project)}
                >
                  <Icon name="pin" />
                </button>
              ) : null}
            </div>
            {open && waitingForRows ? (
              <div className="dsh-workspace-browser__sessions">
                <p role="status">{t('sessions.browser.loading')}</p>
              </div>
            ) : null}
            <AnimatedDisclosure id={`${disclosureId}-other-${index}`} open={open && !waitingForRows}>
              <div className="dsh-workspace-browser__sessions">
                {matches === undefined ? (
                  <button
                    className="dsh-button dsh-button--ghost"
                    onClick={() => {
                      loading.current.delete(project.id)
                      void load(project.id)
                    }}
                  >
                    {t('runtime.retry')}
                  </button>
                ) : matches.length === 0 ? (
                  <p>{t('sessions.empty')}</p>
                ) : (
                  matches.map((session) => {
                    const activity = formatSessionActivity(session.updatedAt, locale)
                    const activityLabel =
                      activity === undefined ? undefined : t('sessions.lastActivity', { time: activity })
                    return (
                      <button
                        className="dsh-workspace-browser__row"
                        data-archived={session.archived}
                        key={session.id}
                        type="button"
                        aria-description={activityLabel}
                        onClick={() => setPreview({ project, session })}
                      >
                        {session.archived ? (
                          <Icon name="archive" />
                        ) : (
                          <span className="dsh-workspace-browser__icon-placeholder" aria-hidden="true" />
                        )}
                        <span>{session.title}</span>
                        {activity === undefined ? null : (
                          <time
                            className="dsh-session-activity"
                            dateTime={session.updatedAt}
                            title={activityLabel}
                            aria-hidden="true"
                          >
                            <Icon name="clock" />
                            {activity}
                          </time>
                        )}
                        <small>
                          {t(session.archived ? 'sessions.archived' : 'sessions.browser.preview')}
                        </small>
                      </button>
                    )
                  })
                )}
              </div>
            </AnimatedDisclosure>
          </section>
        )
      })}
      {error ? <p role="alert">{error}</p> : null}
      {pinTarget !== undefined ? (
        <ModalDialog
          title={t(
            pinTarget.isOtherFolder
              ? 'sessions.browser.pinOtherTitle'
              : pinTarget.isChildFolder
                ? 'sessions.browser.pinChildTitle'
                : 'sessions.browser.pinTitle',
          )}
          onClose={closePin}
        >
          <p className="dsh-session-dialog__description">
            {t(
              pinTarget.isOtherFolder
                ? 'sessions.browser.pinOtherDescription'
                : pinTarget.isChildFolder
                  ? 'sessions.browser.pinChildDescription'
                  : 'sessions.browser.pinDescription',
              { folder: pinTarget.folderName ?? pinTarget.name },
            )}
          </p>
          {pinError !== undefined ? (
            <p className="dsh-session-dialog__error" role="alert">
              {pinError}
            </p>
          ) : null}
          <div className="dsh-session-dialog__actions">
            <button
              className="dsh-button dsh-button--secondary"
              type="button"
              disabled={changingPin}
              onClick={closePin}
            >
              {t('common.cancel')}
            </button>
            <button
              className="dsh-button dsh-button--primary"
              type="button"
              disabled={changingPin}
              onClick={() => void changePin('pin', pinTarget.id)}
            >
              {t('sessions.browser.pin')}
            </button>
          </div>
        </ModalDialog>
      ) : null}
      {preview ? (
        <ProjectPreview
          key={`${preview.project.id}/${preview.session.id}`}
          project={preview.project}
          session={preview.session}
          request={props.request}
          onClose={() => setPreview(undefined)}
        />
      ) : null}
    </div>
  )
}
function ProjectPreview({
  project,
  session,
  request,
  onClose,
}: {
  project: Project
  session: Row
  request: Request
  onClose: () => void
}): ReactElement {
  const { t } = useI18n()
  const conversationLayout = useConversationLayout()?.layout ?? 'focused'
  const noticeId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const anchor = useRef<{ height: number; top: number } | 'latest'>('latest')
  const [messages, setMessages] = useState<Message[]>([])
  const [before, setBefore] = useState<number>()
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  useDismissibleLayer({ open: true, refs: [panel], onDismiss: onClose, onEscape: onClose, trapFocus: true })
  const read = useCallback(
    async (cursor?: number): Promise<void> => {
      if (!alive.current) return
      const older = cursor !== undefined
      setBusy(true)
      setError(undefined)
      try {
        const result = record(await request('preview', project.id, session.id, cursor))
        if (!alive.current) return
        const next = items(result)
          .filter(
            (item) =>
              typeof item.id === 'string' &&
              typeof item.text === 'string' &&
              (item.role === 'user' || item.role === 'assistant'),
          )
          .map((item) => ({ id: String(item.id), role: String(item.role), text: String(item.text) }))
        anchor.current =
          older && scroll.current
            ? { height: scroll.current.scrollHeight, top: scroll.current.scrollTop }
            : 'latest'
        setMessages((previous) =>
          older ? [...next, ...previous.filter((item) => !next.some((row) => row.id === item.id))] : next,
        )
        setBefore(typeof result.beforeSequence === 'number' ? result.beforeSequence : undefined)
        setMore(result.hasMore === true && typeof result.beforeSequence === 'number')
      } catch {
        if (alive.current) setError(t('sessions.browser.loadFailed'))
      } finally {
        if (alive.current) setBusy(false)
      }
    },
    [request, project.id, session.id, t],
  )
  useLayoutEffect(() => {
    const element = scroll.current
    if (!element) return
    element.scrollTop =
      anchor.current === 'latest'
        ? element.scrollHeight
        : anchor.current.top + element.scrollHeight - anchor.current.height
  }, [messages])
  useEffect(() => {
    alive.current = true
    void Promise.resolve().then(() => read())
    return () => {
      alive.current = false
    }
  }, [read])
  return createPortal(
    <div className="dsh-project-preview__backdrop">
      <div
        ref={panel}
        className="dsh-project-preview"
        role="dialog"
        aria-modal="true"
        aria-label={session.title}
        aria-describedby={noticeId}
        tabIndex={-1}
      >
        <header>
          <div>
            <strong>{session.title}</strong>
            <small>{project.name}</small>
          </div>
          <button className="dsh-icon-button" aria-label={t('sessions.browser.close')} onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div id={noticeId} className="dsh-project-preview__notice">
          <strong>{t('sessions.browser.readonly')}</strong> {t('sessions.browser.readonlyHint')}
          {project.canPin && !session.archived ? (
            <div className="dsh-project-preview__pin-hint">
              <Icon name="pin" />
              <span>{t('sessions.browser.pinHint')}</span>
            </div>
          ) : null}
        </div>
        <div
          ref={scroll}
          className="dsh-project-preview__messages dsh-timeline"
          data-conversation-layout={conversationLayout}
          aria-busy={busy}
        >
          {more ? (
            <button
              className="dsh-button"
              disabled={busy}
              onClick={() => {
                void read(before)
              }}
            >
              {t('sessions.browser.older')}
            </button>
          ) : null}
          <div className="dsh-timeline__canvas">
            {messages.map((message) => (
              <div className="dsh-timeline__row" key={message.id}>
                <div
                  className={`dsh-timeline__message-stack${message.role === 'user' ? ' dsh-timeline__message-stack--user' : ''}`}
                >
                  <article
                    className={`dsh-timeline__card dsh-timeline__card--${message.role}`}
                    data-role={message.role}
                    aria-label={t(
                      message.role === 'user' ? 'timeline.yourMessage' : 'sessions.browser.assistant',
                    )}
                  >
                    <MarkdownContent markdown={message.text} onOpenLink={() => undefined} />
                  </article>
                </div>
              </div>
            ))}
          </div>
          {busy ? <p role="status">{t('sessions.browser.loading')}</p> : null}
          {error ? (
            <p role="alert">
              {error}{' '}
              <button
                onClick={() => {
                  void read()
                }}
              >
                {t('runtime.retry')}
              </button>
            </p>
          ) : null}
          {!busy && !error && messages.length === 0 ? <p>{t('sessions.browser.noText')}</p> : null}
        </div>
        <footer>
          <button
            className={project.canOpen && !session.archived ? 'dsh-button dsh-button--primary' : 'dsh-button'}
            disabled={!project.canOpen || busy || session.archived}
            onClick={() => {
              setBusy(true)
              setError(undefined)
              void request('open', project.id, session.id)
                .then(onClose)
                .catch(() => {
                  if (alive.current) setError(t('sessions.browser.openFailed'))
                })
                .finally(() => {
                  if (alive.current) setBusy(false)
                })
            }}
          >
            {t('sessions.browser.continue')}
          </button>
          {session.archived ? (
            <small>{t('sessions.browser.archivedHint')}</small>
          ) : project.canOpen ? null : (
            <small>{t('sessions.browser.remote')}</small>
          )}
        </footer>
      </div>
    </div>,
    document.body,
  )
}
