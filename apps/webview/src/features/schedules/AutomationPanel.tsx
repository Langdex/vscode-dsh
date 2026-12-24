import { useState, type ReactElement } from 'react'
import type { Automation, ScheduleHistoryResult } from '@dsh-vscode/domain'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import { useI18n } from '../../i18n.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { Icon } from '../../ui/Icon.js'
import { EmptyTasks, RecommendationIcon } from './AutomationArtwork.js'
import { formatAutomationFrequency, formatAutomationNextRun } from './automation-format.js'
import type { SchedulePanelProps } from './SchedulePanel.js'
import { AutomationEditor } from './AutomationEditor.js'
import {
  automationDraftTiming,
  draftFromTask,
  editorDraftChanged,
  editorTimingChanged,
  editorValidation,
  initialEditorDraft,
  type EditorDraft,
  type EditorTarget,
} from './automation-editor-model.js'
import { newRequestId } from './schedule-model.js'

export interface AutomationCatalog {
  kind: 'automation.catalog'
  items: readonly Automation[]
  workspaces: readonly { id: string; name: string }[]
}
type Action = Extract<FeatureRequest, { type: 'automation.execute' }>['payload']
type Result = {
  kind: 'automation.result'
  result: 'changed' | 'conflict' | 'pending' | ScheduleHistoryResult
}
type Props = Pick<SchedulePanelProps, 'getLinkedSession' | 'prepareLinkedSession' | 'onOpenLinkedSession'> & {
  catalog: AutomationCatalog
  status: string
  refresh: () => void
  request: SchedulePanelProps['featureRequest']
}
function featureTiming(
  timing: ReturnType<typeof automationDraftTiming>,
): Extract<Action, { action: 'create' }>['timing'] {
  return timing.kind === 'weekly' ? { ...timing, weekdays: [...timing.weekdays] } : timing
}
const filters = ['active', 'paused', 'ended', 'all'] as const
const templates = [
  { key: 'brief', time: '09:00', weekdays: [1, 2, 3, 4, 5] },
  { key: 'weekly', time: '16:00', weekdays: [5] },
  { key: 'issues', time: '10:00', weekdays: [1, 2, 3, 4, 5] },
  { key: 'plugins', time: '10:00', weekdays: [] },
] as const

export function AutomationPanel({
  catalog,
  status,
  refresh,
  request,
  getLinkedSession,
  prepareLinkedSession,
  onOpenLinkedSession,
}: Props): ReactElement {
  const { t, locale } = useI18n()
  const [filter, setFilter] = useState<(typeof filters)[number]>('active')
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<Automation | 'new'>()
  const [draft, setDraft] = useState<EditorDraft>(() => initialEditorDraft())
  const [baseline, setBaseline] = useState<EditorDraft>(() => initialEditorDraft())
  const [workspace, setWorkspace] = useState('')
  const [startingWorkspace, setStartingWorkspace] = useState('')
  const [error, setError] = useState<string>()
  const [pending, setPending] = useState(false)
  const [confirmation, setConfirmation] = useState<Action>()
  const [history, setHistory] = useState<{ id: string; dates: string[] }>()
  const busy = pending || status !== 'ready'
  const dirty =
    editing !== undefined && (editorDraftChanged(draft, baseline) || workspace !== startingWorkspace)
  const items = catalog.items.filter(
    ({ status, record }) =>
      (filter === 'all' || status === filter) &&
      [record.title, record.prompt].some((text) => text.toLowerCase().includes(query.trim().toLowerCase())),
  )
  const date = (value: string): string => new Date(value).toLocaleString(locale)
  const start = (task: Automation | 'new', values?: Partial<EditorDraft>): void => {
    const base = initialEditorDraft()
    let nextWorkspace: string
    if (task === 'new') {
      const opening: EditorDraft = { ...base, ...values }
      nextWorkspace = catalog.workspaces[0]?.id ?? ''
      setDraft(opening)
      setBaseline(opening)
    } else {
      const seed = draftFromTask(task)
      nextWorkspace = task.workspaceId ?? catalog.workspaces[0]?.id ?? ''
      setDraft(seed)
      setBaseline(seed)
    }
    setEditing(task)
    setWorkspace(nextWorkspace)
    setStartingWorkspace(nextWorkspace)
    setError(undefined)
    setConfirmation(undefined)
  }
  const openTemplate = ({ key, time, weekdays }: (typeof templates)[number]): void =>
    start('new', {
      title: t(`automation.${key}`),
      prompt: t(`automation.${key}.prompt`),
      repeat: weekdays.length ? 'weekly' : 'daily',
      time: `${time}:00`,
      ...(weekdays.length ? { weekdays: [...weekdays] } : {}),
    })
  const execute = async (payload: Action): Promise<void> => {
    if (busy) return
    setPending(true)
    setError(undefined)
    setConfirmation(undefined)
    try {
      const response = await request<Result>({
        type: 'automation.execute',
        requestId: newRequestId(),
        payload,
      })
      if (response.kind !== 'automation.result') throw new Error('Invalid result')
      const result = response.result
      if (typeof result !== 'string') {
        if ('records' in result)
          setHistory({ id: result.id, dates: result.records.map((r) => date(r.deliveredAt)) })
        else setError('automation.conflict')
        return
      }
      if (result === 'changed') {
        setEditing(undefined)
        setHistory(undefined)
        if (payload.action === 'create') {
          setFilter('active')
          setQuery('')
        }
      } else setError(result === 'pending' ? 'automation.pending' : 'automation.conflict')
      refresh()
    } catch {
      setError('automation.failed')
      refresh()
    } finally {
      setPending(false)
    }
  }
  const submit = (): void => {
    if (!editing) return
    const creating = editing === 'new'
    const timingChanged = creating || editorTimingChanged(draft, baseline)
    const now = Date.now()
    const validation = editorValidation(draft, { timingChanged, now })
    if (validation) {
      setError(validation)
      return
    }
    const fields = { title: draft.title.trim(), prompt: draft.prompt.trim() }
    if (creating) {
      void execute({
        action: 'create',
        workspaceId: workspace,
        ...fields,
        timing: featureTiming(automationDraftTiming(draft, { intervalFromNow: true, now })),
        target: draft.target === 'new' ? 'new' : 'new_once',
      })
      return
    }
    const originalTarget: EditorTarget =
      editing.target === 'session' && editing.sessionId ? 'session' : editing.target
    const destinationChanged = draft.target !== originalTarget || workspace !== startingWorkspace
    const destination = !destinationChanged
      ? {}
      : draft.target === 'session'
        ? { target: 'session' as const, sessionId: editing.sessionId ?? '' }
        : {
            target: draft.target === 'new' ? ('new' as const) : ('new_once' as const),
            workspaceId: workspace,
          }
    void execute({
      action: 'update',
      id: editing.record.id,
      revision: editing.revision,
      ...fields,
      ...destination,
      ...(timingChanged
        ? { timing: featureTiming(automationDraftTiming(draft, { intervalFromNow: true, now })) }
        : {}),
    })
  }
  return (
    <section className="dsh-schedule-panel dsh-automations">
      <div className="dsh-schedule-panel__catalog">
        {!editing && (
          <header className="dsh-schedule-panel__heading">
            <h1>{t('automation.title')}</h1>
            {!editing && (
              <div className="dsh-automation-create">
                <button
                  type="button"
                  className="dsh-schedule-panel__new"
                  disabled={busy || !catalog.workspaces.length}
                  onClick={() => start('new')}
                >
                  <Icon name="add" />
                  {t('automation.new')}
                </button>
                <SelectMenu
                  className="dsh-automation-more"
                  placement="below"
                  value=""
                  ariaLabel={t('automation.new')}
                  title={t('automation.new')}
                  label={t('automation.recommended')}
                  disabled={pending || status === 'loading'}
                  options={[
                    ...templates.map(({ key }) => ({
                      value: key,
                      label: t(`automation.${key}`),
                      disabled: busy || !catalog.workspaces.length,
                    })),
                    { value: 'refresh', label: t('automation.refresh') },
                  ]}
                  onChange={(value) => {
                    const template = templates.find((item) => item.key === value)
                    if (template) openTemplate(template)
                    else refresh()
                  }}
                />
              </div>
            )}
          </header>
        )}
        {status === 'error' && (
          <p role="alert">
            {t('schedules.stale')}{' '}
            <button type="button" onClick={refresh}>
              {t('schedules.retry')}
            </button>
          </p>
        )}
        {error && (
          <p className="dsh-schedule-panel__error" role="alert">
            {t(error)}
          </p>
        )}
        {!catalog.workspaces.length && <p>{t('automation.noWorkspace')}</p>}
        {editing ? (
          <AutomationEditor
            editing={editing}
            draft={draft}
            workspaces={catalog.workspaces}
            workspaceId={workspace}
            busy={busy}
            dirty={dirty}
            getLinkedSession={getLinkedSession}
            prepareLinkedSession={prepareLinkedSession}
            onOpenLinkedSession={onOpenLinkedSession}
            onChange={setDraft}
            onWorkspaceChange={setWorkspace}
            onSubmit={submit}
            onDiscard={() => {
              setEditing(undefined)
              setError(undefined)
            }}
          />
        ) : (
          <>
            <div className="dsh-schedule-panel__filters">
              {filters.map((f) => (
                <button
                  type="button"
                  key={f}
                  aria-pressed={filter === f}
                  onClick={() => {
                    setFilter(f)
                    setConfirmation(undefined)
                  }}
                >
                  {t(`automation.${f}`)}
                </button>
              ))}
            </div>
            <label className="dsh-schedule-panel__search">
              <Icon name="search" />
              <input
                type="search"
                aria-label={t('automation.search')}
                placeholder={t('automation.search')}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  setConfirmation(undefined)
                }}
              />
            </label>
            {items.map((task) => {
              const { record, revision } = task
              const { id } = record
              const nextRun =
                task.status === 'active' ? formatAutomationNextRun(record.scheduledAt, locale, t) : undefined
              const destination =
                task.workspaceId === undefined
                  ? undefined
                  : catalog.workspaces.find((item) => item.id === task.workspaceId)
              const missingDestination = task.workspaceId !== undefined && !destination
              const statusLabel = task.status === 'active' ? undefined : t(`automation.${task.status}`)
              const confirm =
                confirmation &&
                'revision' in confirmation &&
                confirmation.id === id &&
                confirmation.revision === revision
                  ? confirmation
                  : undefined
              return (
                <article
                  className={`dsh-automation${task.status === 'paused' ? ' dsh-automation--paused' : ''}`}
                  key={id}
                >
                  <Icon name="automation-clock" className="dsh-automation__clock" />
                  <header>
                    <strong>{record.title}</strong>
                    {task.workspaceId !== undefined && (
                      <small>{destination?.name ?? t('automation.deletedWorkspace')}</small>
                    )}
                  </header>
                  <small className="dsh-automation__trigger">
                    {statusLabel === undefined ? null : `${statusLabel} · `}
                    {formatAutomationFrequency(record, t)}
                    {nextRun === undefined
                      ? null
                      : ` · ${t('automation.nextScheduled', { time: nextRun.absolute, relative: nextRun.relative })}`}
                  </small>
                  <div className="dsh-schedule-panel__actions">
                    {task.status !== 'ended' && (
                      <>
                        <button
                          type="button"
                          disabled={busy || task.running || missingDestination}
                          onClick={() => setConfirmation({ action: 'run', id, revision })}
                        >
                          {t('automation.run')}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            void execute({
                              action: task.status === 'active' ? 'pause' : 'resume',
                              id,
                              revision,
                            })
                          }
                        >
                          {t(task.status === 'active' ? 'automation.pause' : 'automation.resume')}
                        </button>
                        <button type="button" disabled={busy} onClick={() => start(task)}>
                          {t('schedules.edit')}
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      aria-expanded={history?.id === id}
                      onClick={() =>
                        history?.id === id ? setHistory(undefined) : void execute({ action: 'history', id })
                      }
                    >
                      {t('schedules.detail.history')}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmation({ action: 'delete', id, revision })}
                    >
                      {t('common.delete')}
                    </button>
                  </div>
                  {confirm && (
                    <div className="dsh-schedule-panel__actions">
                      {confirm.action === 'delete'
                        ? t('schedules.delete.confirm', { title: record.title })
                        : t('automation.confirmRun', { title: record.title })}
                      <button type="button" onClick={() => setConfirmation(undefined)}>
                        {t('common.cancel')}
                      </button>
                      <button type="button" disabled={busy} onClick={() => void execute(confirm)}>
                        {t(confirm.action === 'delete' ? 'schedules.delete.confirmAction' : 'automation.run')}
                      </button>
                    </div>
                  )}
                  {history?.id === id && (
                    <div>
                      {history.dates.length
                        ? history.dates.map((stamp, i) => <div key={i}>{stamp}</div>)
                        : t('schedules.history.empty')}
                    </div>
                  )}
                </article>
              )
            })}
            {!items.length && (
              <div className="dsh-automation-empty">
                <EmptyTasks />
                <p>{query ? t('schedules.noMatches') : t(`automation.empty.${filter}`)}</p>
                {!query && filter === 'active' && catalog.workspaces.length > 0 && (
                  <button type="button" disabled={busy} onClick={() => start('new')}>
                    {t('automation.create')}
                  </button>
                )}
              </div>
            )}
            {!items.length && !query && filter === 'active' && catalog.workspaces.length > 0 && (
              <>
                <div className="dsh-automation-recommended">{t('automation.recommended')}</div>
                <div className="dsh-automation-templates">
                  {templates.map((template) => {
                    const { key, time, weekdays } = template
                    return (
                      <button type="button" key={key} disabled={busy} onClick={() => openTemplate(template)}>
                        <RecommendationIcon name={key} />
                        <strong>{t(`automation.${key}`)}</strong>
                        <span>{t(`automation.${key}.prompt`)}</span>
                        <small>
                          <Icon name="automation-clock" />
                          {t(
                            weekdays.length === 5
                              ? 'automation.workdays'
                              : weekdays.length
                                ? 'schedules.weekday.5'
                                : 'schedules.kind.daily',
                          )}{' '}
                          {time}
                        </small>
                      </button>
                    )
                  })}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </section>
  )
}
