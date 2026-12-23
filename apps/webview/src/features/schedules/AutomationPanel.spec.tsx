// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Automation } from '@dsh-vscode/domain'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'

import { AutomationPanel, type AutomationCatalog } from './AutomationPanel.js'

vi.mock(import('./schedule-model.js'), async (original) => ({
  ...(await original()),
  systemTimeZone: () => 'Asia/Shanghai',
}))

type PanelProps = Parameters<typeof AutomationPanel>[0]
type AutomationPayload = Extract<FeatureRequest, { type: 'automation.execute' }>['payload']

const task: Automation = {
  record: {
    id: 'schedule-9784abc0-2ee0-4f60-bf45-e7ce36e6ab67',
    kind: 'rrule',
    title: '推荐家常菜做法',
    prompt: 'SECRET PROMPT BODY THAT MUST NOT APPEAR IN THE LIST',
    scheduledAt: '2026-12-23T09:30:00.000Z',
    rrule: 'DTSTART;TZID=Asia/Shanghai:20261221T173000\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=WE,FR',
  },
  status: 'active',
  revision: '2026-12-21T09:37:10.061Z',
  target: 'session',
  sessionId: 'session-1279cd9a-4d53-42f6-a46f-90032d3d50de',
  running: false,
  lastDelivery: '2026-12-21T09:30:01.377Z',
}

const project = { id: 'workspace-1', name: 'Project' }
const secondWorkspace = { id: 'workspace-2', name: 'DeepSeek' }

interface MountOptions {
  readonly linkedTitle?: string
  readonly workspaces?: readonly { readonly id: string; readonly name: string }[]
  readonly getLinkedSession?: PanelProps['getLinkedSession']
  readonly prepareLinkedSession?: PanelProps['prepareLinkedSession']
  readonly holdAutomation?: boolean
}

function automationPayloads(requests: readonly FeatureRequest[]): AutomationPayload[] {
  const payloads: AutomationPayload[] = []
  for (const request of requests) {
    if (request.type === 'automation.execute') payloads.push(request.payload)
  }
  return payloads
}

function mount(
  items: readonly Automation[] = [],
  options: MountOptions = {},
): {
  readonly requests: FeatureRequest[]
  readonly opened: string[]
  readonly releaseAutomation: () => void
  readonly rerender: () => void
} {
  const requests: FeatureRequest[] = []
  const opened: string[] = []
  const deferred: (() => void)[] = []
  const catalog: AutomationCatalog = {
    kind: 'automation.catalog',
    items,
    workspaces: [...(options.workspaces ?? [project])],
  }
  const request: PanelProps['request'] = <T,>(value: FeatureRequest): Promise<T> => {
    requests.push(value)
    const response = (
      value.type === 'automation.execute' ? { kind: 'automation.result', result: 'changed' } : catalog
    ) as T
    if (value.type === 'automation.execute' && options.holdAutomation === true) {
      return new Promise<T>((resolve) => deferred.push(() => resolve(response)))
    }
    return Promise.resolve(response)
  }
  const linkedTitle = options.linkedTitle
  const element = (): React.ReactElement => (
    <AutomationPanel
      catalog={catalog}
      status="ready"
      refresh={vi.fn()}
      request={request}
      getLinkedSession={
        options.getLinkedSession ??
        (() =>
          linkedTitle === undefined ? { status: 'missing' } : { status: 'available', title: linkedTitle })
      }
      {...(options.prepareLinkedSession === undefined
        ? {}
        : { prepareLinkedSession: options.prepareLinkedSession })}
      onOpenLinkedSession={(sessionId) => opened.push(sessionId)}
    />
  )
  const view = render(element())
  return {
    requests,
    opened,
    releaseAutomation: () => {
      for (const release of deferred.splice(0)) release()
    },
    rerender: () => view.rerender(element()),
  }
}

async function openWeeklyTemplate(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /New: Recommended/u }))
  fireEvent.click(screen.getByRole('option', { name: 'Weekly review' }))
  await screen.findByLabelText('Task name')
}

function openTaskEditor(title: string): void {
  const heading = screen.getByText(title)
  const article = heading.closest('article')
  if (article === null) throw new Error('Task article missing')
  fireEvent.click(within(article).getByRole('button', { name: 'Edit' }))
}

function inputValue(label: string): string {
  return screen.getByLabelText<HTMLInputElement>(label).value
}

afterEach(() => cleanup())

describe('AutomationPanel', () => {
  it('shows only the task name, parsed trigger time and action buttons', async () => {
    mount([task])
    const title = await screen.findByText('推荐家常菜做法')
    const article = title.closest('article')
    expect(article).not.toBeNull()
    if (article === null) return

    const trigger = within(article).getByText(/Weekly on Wed, Fri at 17:30/u)
    expect(trigger.className).toContain('dsh-automation__trigger')
    expect(trigger.textContent).toMatch(/^Weekly on Wed, Fri at 17:30/u)
    expect(trigger.textContent).toContain('Next scheduled time:')
    expect(trigger.textContent).toContain('Dec 23')
    expect(within(article).queryByText(/SECRET PROMPT BODY/u)).toBeNull()
    expect(within(article).queryByText(/DTSTART|RRULE/u)).toBeNull()
    expect(within(article).queryByText(/Last delivery/u)).toBeNull()
    expect(within(article).queryByText('Active')).toBeNull()
    expect(
      within(article).queryByRole('button', { name: 'session-1279cd9a-4d53-42f6-a46f-90032d3d50de' }),
    ).toBeNull()
    expect(article.querySelectorAll('p')).toHaveLength(0)
    for (const name of ['Run now', 'Pause', 'Edit', 'Delivery history', 'Delete'])
      expect(within(article).getByRole('button', { name })).toBeDefined()
  })

  it('greys out paused tasks and prefixes their trigger time with the paused status', async () => {
    const paused: Automation = {
      record: {
        id: 'schedule-brief',
        kind: 'weekly',
        title: '每日简报',
        prompt: '汇总今天的消息',
        scheduledAt: '2026-12-23T01:00:00.000Z',
        time: '09:00:00.000',
        timeZone: 'Asia/Shanghai',
        weekdays: [1, 2, 3, 4, 5],
      },
      status: 'paused',
      revision: '2026-12-21T09:37:10.061Z',
      target: 'new',
      running: false,
    }
    mount([paused])
    fireEvent.click(screen.getByRole('button', { name: 'Paused' }))
    const title = await screen.findByText('每日简报')
    const article = title.closest('article')
    expect(article?.className).toContain('dsh-automation--paused')
    if (article === null) return
    const trigger = within(article).getByText(/Paused/u)
    expect(trigger.className).toContain('dsh-automation__trigger')
    expect(trigger.textContent).toMatch(/^Paused · Weekly on Mon, Tue, Wed, Thu, Fri at 09:00/u)
    expect(trigger.textContent).not.toContain('09:00:00')
    expect(trigger.textContent).not.toContain('Asia/Shanghai')
    expect(trigger.textContent).not.toContain('Next scheduled time')
    expect(within(article).getByRole('button', { name: 'Resume' })).toBeDefined()
  })

  it('opens an empty creation form with DSH defaults and the two creation destinations', async () => {
    const { requests } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    expect(await screen.findByRole('heading', { name: 'New task', level: 2 })).toBeDefined()
    expect(screen.getByRole('heading', { name: 'Run time', level: 3 })).toBeDefined()
    expect(inputValue('Task name')).toBe('')
    expect(inputValue('Task content')).toBe('')
    expect(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Workspace: Project' })).toBeDefined()
    expect(screen.getByRole('combobox', { name: 'Repeat: Once' })).toBeDefined()
    expect(inputValue('Date')).toMatch(/^\d{4}-\d{2}-\d{2}$/u)
    expect(inputValue('Time')).toMatch(/^\d{2}:\d{2}:00$/u)
    expect(screen.getByRole('combobox', { name: /^Time zone: UTC\+08:00/u })).toBeDefined()
    expect(screen.queryByText('Linked session')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent?.trim())).toEqual([
      'Create a session and reuse it',
      'New session for every run',
    ])
    expect(requests).toHaveLength(0)
  })

  it('floats destination and workspace menus without changing the editor flow', async () => {
    const { requests } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    await screen.findByRole('heading', { name: 'New task', level: 2 })
    const editor = document.querySelector('.dsh-automation-editor')
    expect(editor).not.toBeNull()
    const baseline = editor?.innerHTML

    const targetTrigger = screen.getByRole('button', { name: 'Run in: Create a session and reuse it' })
    fireEvent.click(targetTrigger)
    const targetMenu = screen.getByRole('listbox', { name: 'Run in' })
    expect(targetTrigger.closest('.dsh-select-menu')?.className).not.toContain('dsh-select-menu--flow')
    expect(targetMenu.className).toContain('dsh-select-menu__menu')
    expect(targetMenu.style.position).toBe('fixed')
    expect(targetMenu.style.width).toMatch(/px$/u)
    expect(document.querySelector('.dsh-select-menu--flow')).toBeNull()
    fireEvent.click(targetTrigger)
    expect(screen.queryByRole('listbox', { name: 'Run in' })).toBeNull()

    const workspaceTrigger = screen.getByRole('button', { name: 'Workspace: Project' })
    fireEvent.click(workspaceTrigger)
    const workspaceMenu = screen.getByRole('listbox', { name: 'Workspace' })
    expect(workspaceTrigger.closest('.dsh-select-menu')?.className).not.toContain('dsh-select-menu--flow')
    expect(workspaceMenu.style.position).toBe('fixed')
    expect(workspaceMenu.style.width).toMatch(/px$/u)
    expect(document.querySelector('.dsh-select-menu--flow')).toBeNull()
    expect(
      screen
        .getAllByRole('option')
        .every((option) => option.closest('.dsh-select-menu__menu') === workspaceMenu),
    ).toBe(true)
    fireEvent.click(workspaceTrigger)
    expect(screen.queryByRole('listbox', { name: 'Workspace' })).toBeNull()

    // The positioned overlays are removed from flow, leaving the form structure intact.
    expect(editor?.innerHTML).toBe(baseline)
    expect(requests).toHaveLength(0)
  })

  it('creates from a weekly template with the reusable new_once target by default', async () => {
    const { requests } = mount()
    await openWeeklyTemplate()
    expect(screen.getByRole('heading', { name: 'New task', level: 2 })).toBeDefined()
    expect(inputValue('Task name')).toBe('Weekly review')
    expect(inputValue('Task content')).toContain('Review this week')
    expect(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Workspace: Project' })).toBeDefined()
    expect(screen.getByRole('combobox', { name: 'Repeat: Weekly' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Friday' }).getAttribute('aria-pressed')).toBe('true')
    expect(inputValue('Time')).toBe('16:00:00')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' })
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)

    const time = screen.getByLabelText('Time')
    fireEvent.change(time, { target: { value: '17:15:00' } })
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(false)
    fireEvent.change(time, { target: { value: '16:00:00' } })
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)

    fireEvent.change(time, { target: { value: '17:15:00' } })
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    fireEvent.click(create)
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    const created = automationPayloads(requests)[0]
    expect(created).toMatchObject({
      action: 'create',
      workspaceId: 'workspace-1',
      title: 'Weekly review',
      target: 'new_once',
    })
    if (created === undefined || created.action !== 'create') throw new Error('Expected a create action.')
    expect(created.prompt).toContain('Review this week')
    if (created.timing.kind !== 'rrule') throw new Error('Expected an RRULE timing.')
    expect(created.timing.rrule).toMatch(
      /^DTSTART;TZID=[^:]+:\d{8}T171500\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=FR$/u,
    )
  })

  it('submits target new when every run should create its own session', async () => {
    const { requests } = mount()
    await openWeeklyTemplate()
    fireEvent.click(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' }))
    fireEvent.click(screen.getByRole('option', { name: 'New session for every run' }))
    expect(screen.getByRole('button', { name: 'Run in: New session for every run' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toMatchObject({
      action: 'create',
      target: 'new',
      workspaceId: 'workspace-1',
    })
  })

  it('keeps creation disabled until both required fields are filled and creates a delayed reminder', async () => {
    const { requests } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    await screen.findByRole('heading', { name: 'New task', level: 2 })
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' })
    expect(create.disabled).toBe(true)
    fireEvent.click(create)
    expect(requests).toHaveLength(0)
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '提醒喝水' } })
    expect(create.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Task content'), { target: { value: '   ' } })
    expect(create.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Task content'), { target: { value: '喝一杯水' } })
    expect(create.disabled).toBe(false)
    fireEvent.click(screen.getByRole('combobox', { name: 'Repeat: Once' }))
    fireEvent.click(screen.getByRole('option', { name: 'After delay' }))
    expect(screen.getByRole('combobox', { name: 'Repeat: After delay' })).toBeDefined()
    expect(screen.queryByLabelText('Time zone')).toBeNull()
    const delay = screen.getByRole('spinbutton', { name: 'Delay' })
    expect((delay as HTMLInputElement).value).toBe('300')
    fireEvent.change(delay, { target: { value: '120' } })
    fireEvent.click(screen.getByRole('button', { name: 'Increase Delay' }))
    expect((delay as HTMLInputElement).value).toBe('121')
    fireEvent.change(delay, { target: { value: '120' } })

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toMatchObject({
      action: 'create',
      title: '提醒喝水',
      prompt: '喝一杯水',
      target: 'new_once',
      timing: { kind: 'after', seconds: 120 },
    })
  })

  it('shows unsaved changes while creating only after a field differs from the opening form', async () => {
    const { requests } = mount([], { workspaces: [project, secondWorkspace] })
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    await screen.findByRole('heading', { name: 'New task', level: 2 })
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' })
    const name = screen.getByLabelText('Task name')
    const content = screen.getByLabelText('Task content')
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(create.disabled).toBe(true)
    expect(discard.disabled).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Workspace: Project' }))
    fireEvent.click(screen.getByRole('option', { name: 'DeepSeek' }))
    expect(screen.getByRole('button', { name: 'Workspace: DeepSeek' })).toBeDefined()
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Workspace: DeepSeek' }))
    fireEvent.click(screen.getByRole('option', { name: 'Project' }))
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(discard.disabled).toBe(false)

    fireEvent.change(name, { target: { value: '提醒喝水' } })
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)
    fireEvent.change(name, { target: { value: '' } })
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)

    fireEvent.change(name, { target: { value: '提醒喝水' } })
    fireEvent.change(content, { target: { value: '喝一杯水' } })
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(false)
    fireEvent.change(name, { target: { value: '   ' } })
    expect(create.disabled).toBe(true)
    expect(discard.disabled).toBe(false)
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    fireEvent.change(name, { target: { value: '提醒喝水' } })
    fireEvent.change(content, { target: { value: '' } })
    expect(create.disabled).toBe(true)
    expect(discard.disabled).toBe(false)
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    fireEvent.change(name, { target: { value: '' } })
    expect(create.disabled).toBe(true)
    expect(discard.disabled).toBe(false)
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(requests).toHaveLength(0)

    fireEvent.click(discard)
    expect(screen.queryByRole('heading', { name: 'New task', level: 2 })).toBeNull()
    expect(requests).toHaveLength(0)
  })

  it('keeps Discard available as a back action while creating, even when saving is pending', async () => {
    const { requests, releaseAutomation } = mount([], { holdAutomation: true })
    await openWeeklyTemplate()
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    const create = screen.getByRole<HTMLButtonElement>('button', { name: 'Create' })
    expect(discard.disabled).toBe(false)
    expect(create.disabled).toBe(true)
    fireEvent.click(discard)
    expect(screen.queryByRole('heading', { name: 'New task', level: 2 })).toBeNull()
    expect(requests).toHaveLength(0)

    await openWeeklyTemplate()
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '17:15:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Create' }).disabled).toBe(true)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' }).disabled).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByRole('heading', { name: 'New task', level: 2 })).toBeNull()
    expect(automationPayloads(requests)).toHaveLength(1)
    releaseAutomation()
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New' }).disabled).toBe(false),
    )
  })

  it('omits the fixed interval from repeat choices and creates a guided recurrence', async () => {
    const { requests } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '检查构建状态' } })
    fireEvent.change(screen.getByLabelText('Task content'), { target: { value: '检查并汇报状态' } })
    fireEvent.click(screen.getByRole('combobox', { name: 'Repeat: Once' }))
    const choices = screen.getAllByRole('option')
    expect(choices.map((option) => option.textContent?.trim())).toEqual([
      'After delay',
      'Once',
      'Every minute',
      'Every hour',
      'Daily',
      'Weekly',
      'Monthly',
      'Cron rule',
    ])
    expect(screen.queryByRole('option', { name: 'Fixed interval' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Fixed interval unit' })).toBeNull()

    fireEvent.click(screen.getByRole('option', { name: 'Every hour' }))
    expect(screen.getByRole('combobox', { name: 'Repeat: Every hour' })).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Fixed interval unit' })).toBeNull()
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Repeat interval' }).value).toBe('1')

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    const created = automationPayloads(requests)[0]
    expect(created).toMatchObject({ action: 'create', timing: { kind: 'rrule' } })
    if (created?.action !== 'create' || created.timing.kind !== 'rrule')
      throw new Error('Expected RRULE timing.')
    expect(created.timing.rrule).toMatch(/RRULE:FREQ=HOURLY;INTERVAL=1$/u)
  })

  it('still opens an existing fixed-interval task and preserves its timing when saving other fields', async () => {
    const fixedInterval: Automation = {
      record: {
        id: 'schedule-fixed-interval',
        kind: 'every',
        title: '检查构建状态',
        prompt: '检查并汇报状态',
        scheduledAt: '2026-12-23T09:30:00.000Z',
        everySeconds: 3600,
      },
      status: 'active',
      revision: '2026-12-23T09:00:00.000Z',
      target: 'new_once',
      workspaceId: 'workspace-1',
      running: false,
    }
    const { requests } = mount([fixedInterval])
    expect(await screen.findByText('检查构建状态')).toBeDefined()
    openTaskEditor('检查构建状态')
    expect(await screen.findByRole('heading', { name: '检查构建状态', level: 2 })).toBeDefined()
    expect(screen.getByRole('combobox', { name: 'Repeat: Every N hours' })).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Repeat interval' }).value).toBe('1')

    fireEvent.click(screen.getByRole('combobox', { name: 'Repeat: Every N hours' }))
    const choices = screen.getAllByRole('option')
    expect(choices.map((option) => option.textContent?.trim())).toEqual([
      'After delay',
      'Once',
      'Every minute',
      'Every hour',
      'Daily',
      'Weekly',
      'Monthly',
      'Cron rule',
    ])
    expect(screen.queryByRole('option', { name: 'Fixed interval' })).toBeNull()
    for (const option of choices) expect(option.getAttribute('aria-selected')).toBe('false')
    expect(screen.getByRole('group', { name: 'Fixed interval unit' })).toBeDefined()
    expect(screen.queryByText('Unsaved changes')).toBeNull()

    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '检查每小时构建状态' } })
    expect(screen.getByRole('heading', { name: '检查每小时构建状态', level: 2 })).toBeDefined()
    expect(screen.getByText('Unsaved changes')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toEqual({
      action: 'update',
      id: fixedInterval.record.id,
      revision: fixedInterval.revision,
      title: '检查每小时构建状态',
      prompt: fixedInterval.record.prompt,
    })
  })

  it('edits a linked task with three destinations and omits unchanged timing', async () => {
    const { requests, opened } = mount([{ ...task, workspaceId: 'workspace-1' }], {
      linkedTitle: '自动化任务-推荐家常菜',
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Active' }))
    openTaskEditor('推荐家常菜做法')
    expect(await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })).toBeDefined()
    expect(screen.queryByRole('heading', { name: 'Automations', level: 1 })).toBeNull()
    expect(screen.getByText(/^Next run /u)).toBeDefined()
    expect(inputValue('Task name')).toBe('推荐家常菜做法')
    expect(inputValue('Task content')).toBe(task.record.prompt)
    expect(screen.getByRole('button', { name: 'Run in: Current linked session' })).toBeDefined()
    expect(screen.queryByRole('button', { name: /^Workspace:/u })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Run in: Current linked session' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent?.trim())).toEqual([
      'Current linked session',
      'Create a session and reuse it',
      'New session for every run',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'Current linked session' }))

    expect(screen.getByRole('combobox', { name: 'Repeat: Weekly' })).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Repeat interval' }).value).toBe('1')
    for (const day of ['Monday', 'Tuesday', 'Thursday', 'Saturday', 'Sunday'])
      expect(screen.getByRole('button', { name: day }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Wednesday' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Friday' }).getAttribute('aria-pressed')).toBe('true')
    expect(inputValue('Time')).toBe('17:30:00')
    expect(screen.getByRole('combobox', { name: /^Time zone: UTC\+08:00/u })).toBeDefined()

    expect(screen.getByText('Linked session')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: '自动化任务-推荐家常菜' }))
    expect(opened).toEqual([task.sessionId])

    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '新标题' } })
    expect(screen.getByRole('heading', { name: '新标题', level: 2 })).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toEqual({
      action: 'update',
      id: task.record.id,
      revision: task.revision,
      title: '新标题',
      prompt: task.record.prompt,
    })
  })

  it('shows unsaved changes for an edit only after modifying and hides them after restoring', async () => {
    const { requests, opened } = mount([{ ...task, workspaceId: 'workspace-1' }], {
      linkedTitle: '自动化任务-推荐家常菜',
      workspaces: [project, secondWorkspace],
    })
    openTaskEditor('推荐家常菜做法')
    await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    const save = screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' })
    const expectPristine = (): void => {
      expect(screen.queryByText('Unsaved changes')).toBeNull()
      expect(discard.disabled).toBe(false)
      expect(save.disabled).toBe(true)
    }
    const expectModified = (): void => {
      expect(screen.getByText('Unsaved changes')).toBeDefined()
      expect(discard.disabled).toBe(false)
      expect(save.disabled).toBe(false)
    }
    expectPristine()

    const name = screen.getByLabelText('Task name')
    const form = name.closest('form')
    if (form === null) throw new Error('The automation editor form is missing.')
    // Keyboard submission cannot bypass the disabled actions.
    fireEvent.submit(form)
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(name, { target: { value: '新标题' } })
    expectModified()
    fireEvent.change(name, { target: { value: '推荐家常菜做法' } })
    expectPristine()

    const time = screen.getByLabelText('Time')
    fireEvent.change(time, { target: { value: '18:00:00' } })
    expectModified()
    fireEvent.change(time, { target: { value: '17:30:00' } })
    expectPristine()

    fireEvent.click(screen.getByRole('button', { name: 'Run in: Current linked session' }))
    fireEvent.click(screen.getByRole('option', { name: 'Create a session and reuse it' }))
    expectModified()
    fireEvent.click(screen.getByRole('button', { name: 'Workspace: Project' }))
    fireEvent.click(screen.getByRole('option', { name: 'DeepSeek' }))
    expect(screen.getByRole('button', { name: 'Workspace: DeepSeek' })).toBeDefined()
    expectModified()
    fireEvent.click(screen.getByRole('button', { name: 'Workspace: DeepSeek' }))
    fireEvent.click(screen.getByRole('option', { name: 'Project' }))
    expectModified()
    fireEvent.click(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' }))
    fireEvent.click(screen.getByRole('option', { name: 'Current linked session' }))
    expectPristine()

    // An invalid edit keeps Discard available and enables Save; saving reports the problem instead of sending.
    fireEvent.change(name, { target: { value: '   ' } })
    expectModified()
    fireEvent.click(save)
    expect(screen.getByRole('alert').textContent).toContain('Enter a reminder name.')
    expect(requests).toHaveLength(0)
    expect(opened).toEqual([])
    fireEvent.click(discard)
    expect(screen.queryByRole('heading', { name: '推荐家常菜做法', level: 2 })).toBeNull()
    expect(requests).toHaveLength(0)
  })

  it('keeps Discard available as a back action while editing, even when saving is pending', async () => {
    const { requests, opened, releaseAutomation } = mount([{ ...task, workspaceId: 'workspace-1' }], {
      linkedTitle: '自动化任务-推荐家常菜',
      workspaces: [project, secondWorkspace],
      holdAutomation: true,
    })
    openTaskEditor('推荐家常菜做法')
    await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    expect(discard.disabled).toBe(false)
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(true)
    fireEvent.click(discard)
    expect(screen.queryByRole('heading', { name: '推荐家常菜做法', level: 2 })).toBeNull()
    expect(requests).toHaveLength(0)

    openTaskEditor('推荐家常菜做法')
    await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toMatchObject({
      action: 'update',
      id: task.record.id,
      title: '新标题',
    })
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Save changes' }).disabled).toBe(true)
    const activeDiscard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    expect(activeDiscard.disabled).toBe(false)
    fireEvent.click(activeDiscard)
    expect(screen.queryByRole('heading', { name: '推荐家常菜做法', level: 2 })).toBeNull()
    expect(automationPayloads(requests)).toHaveLength(1)
    expect(opened).toEqual([])
    releaseAutomation()
    await waitFor(() =>
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'New' }).disabled).toBe(false),
    )
  })

  it('switches a linked task to a reusable session in another workspace with updated timing', async () => {
    const { requests, opened } = mount([{ ...task, workspaceId: 'workspace-1' }], {
      linkedTitle: '自动化任务-推荐家常菜',
      workspaces: [project, secondWorkspace],
    })
    openTaskEditor('推荐家常菜做法')
    await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })
    fireEvent.click(screen.getByRole('button', { name: 'Run in: Current linked session' }))
    fireEvent.click(screen.getByRole('option', { name: 'Create a session and reuse it' }))
    expect(screen.getByRole('button', { name: 'Run in: Create a session and reuse it' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Workspace: Project' })).toBeDefined()
    expect(screen.getByRole('button', { name: '自动化任务-推荐家常菜' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Workspace: Project' }))
    fireEvent.click(screen.getByRole('option', { name: 'DeepSeek' }))
    expect(screen.getByRole('button', { name: 'Workspace: DeepSeek' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Monday' }))
    fireEvent.click(screen.getByRole('button', { name: 'Wednesday' }))
    expect(screen.getByRole('button', { name: 'Monday' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: 'Wednesday' }).getAttribute('aria-pressed')).toBe('false')
    expect(screen.getByRole('button', { name: 'Friday' }).getAttribute('aria-pressed')).toBe('true')

    fireEvent.change(screen.getByRole('spinbutton', { name: 'Repeat interval' }), { target: { value: '2' } })
    fireEvent.change(screen.getByLabelText('Time'), { target: { value: '18:45:00' } })
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '新标题' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toEqual({
      action: 'update',
      id: task.record.id,
      revision: task.revision,
      title: '新标题',
      prompt: task.record.prompt,
      target: 'new_once',
      workspaceId: 'workspace-2',
      timing: {
        kind: 'rrule',
        rrule: 'DTSTART;TZID=Asia/Shanghai:20261221T184500\nRRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,FR',
      },
    })
    expect(opened).toEqual([])
  })

  it('identifies a deleted workspace and disables immediate execution until reassigned', () => {
    mount([{ ...task, target: 'new', workspaceId: 'gone' }])
    expect(screen.getByText('Workspace deleted')).toBeDefined()
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run now' }).disabled).toBe(true)
  })
  it('retries a failed remote session lookup only on request without submitting the editor', () => {
    const prepareLinkedSession = vi.fn()
    const { requests } = mount([task], {
      getLinkedSession: () => ({ status: 'error', retryable: true }),
      prepareLinkedSession,
    })
    openTaskEditor('推荐家常菜做法')
    expect(prepareLinkedSession).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(prepareLinkedSession).toHaveBeenCalledExactlyOnceWith(task.sessionId)
    expect(requests).toHaveLength(0)
  })

  it('asks for a cross-workspace linked Session and opens its preview once it becomes available', async () => {
    let link: ReturnType<PanelProps['getLinkedSession']> = { status: 'missing' }
    const prepareLinkedSession = vi.fn()
    const { opened, rerender } = mount([{ ...task, workspaceId: 'workspace-1' }], {
      getLinkedSession: () => link,
      prepareLinkedSession,
    })
    openTaskEditor('推荐家常菜做法')
    await screen.findByRole('heading', { name: '推荐家常菜做法', level: 2 })
    await waitFor(() => expect(prepareLinkedSession).toHaveBeenCalledWith(task.sessionId))
    expect(prepareLinkedSession).toHaveBeenCalledTimes(1)
    expect(screen.getByText('The original session is not available in this workspace.')).toBeDefined()
    expect(screen.queryByRole('button', { name: task.sessionId ?? '' })).toBeNull()

    link = {
      status: 'available',
      title: 'Remote task conversation',
      preview: { workspaceId: 'workspace-2', workspaceName: 'DeepSeek' },
    }
    rerender()
    const linked = screen.getByRole<HTMLButtonElement>('button', { name: 'Remote task conversation' })
    expect(linked.disabled).toBe(false)
    fireEvent.click(linked)
    expect(opened).toEqual([task.sessionId])
    expect(prepareLinkedSession).toHaveBeenCalledTimes(1)
  })

  it('edits an unlinked task with pending session and moves it to another workspace', async () => {
    const pending: Automation = {
      record: {
        id: 'schedule-pending',
        kind: 'rrule',
        title: '提醒喝水',
        prompt: '喝水',
        scheduledAt: '2026-12-23T02:00:00.000Z',
        rrule: 'DTSTART;TZID=Asia/Shanghai:20261222T100000\nRRULE:FREQ=DAILY;INTERVAL=1;BYHOUR=10;BYMINUTE=0',
      },
      status: 'active',
      revision: '2026-12-22T01:00:00.000Z',
      target: 'new',
      workspaceId: 'workspace-2',
      running: false,
    }
    const { requests } = mount([pending], { workspaces: [project, secondWorkspace] })
    openTaskEditor('提醒喝水')
    expect(await screen.findByRole('heading', { name: '提醒喝水', level: 2 })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Run in: New session for every run' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Workspace: DeepSeek' })).toBeDefined()
    expect(screen.getByRole('combobox', { name: 'Repeat: Daily' })).toBeDefined()
    expect(screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Repeat interval' }).value).toBe('1')
    expect(inputValue('Time')).toBe('10:00:00')
    expect(screen.getByRole('combobox', { name: /^Time zone: UTC\+08:00/u })).toBeDefined()
    expect(screen.getByText('Linked session')).toBeDefined()
    expect(screen.getByText('Not created yet')).toBeDefined()
    expect(screen.queryByRole('button', { name: /自动化任务/u })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Run in: New session for every run' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent?.trim())).toEqual([
      'Create a session and reuse it',
      'New session for every run',
    ])
    fireEvent.click(screen.getByRole('option', { name: 'New session for every run' }))
    fireEvent.click(screen.getByRole('button', { name: 'Workspace: DeepSeek' }))
    fireEvent.click(screen.getByRole('option', { name: 'Project' }))
    expect(screen.getByRole('button', { name: 'Workspace: Project' })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    expect(automationPayloads(requests)[0]).toEqual({
      action: 'update',
      id: 'schedule-pending',
      revision: pending.revision,
      title: '提醒喝水',
      prompt: '喝水',
      target: 'new',
      workspaceId: 'workspace-1',
    })
  })

  it('searches and selects an IANA time zone for a new task', async () => {
    const { requests } = mount()
    fireEvent.click(screen.getByRole('button', { name: 'New' }))
    fireEvent.change(screen.getByLabelText('Task name'), { target: { value: '东京晨间提醒' } })
    fireEvent.change(screen.getByLabelText('Task content'), { target: { value: '查看今天的安排' } })
    fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2099-12-31' } })

    fireEvent.click(screen.getByRole('combobox', { name: /^Time zone: UTC\+08:00/u }))
    const search = screen.getByLabelText('Search UTC offset, IANA identifier, or city')
    fireEvent.change(search, { target: { value: 'Tokyo' } })
    const choices = screen.getAllByRole('option')
    expect(choices).toHaveLength(1)
    expect(choices[0]?.textContent).toContain('UTC+09:00')
    fireEvent.click(choices[0] as HTMLElement)
    expect(screen.getByRole('combobox', { name: /^Time zone: UTC\+09:00/u })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await waitFor(() => expect(automationPayloads(requests)).toHaveLength(1))
    const created = automationPayloads(requests)[0]
    if (created === undefined || created.action !== 'create') throw new Error('Expected a create action.')
    expect(created.title).toBe('东京晨间提醒')
    expect(created.timing).toMatchObject({ kind: 'rrule' })
    if (created.timing.kind !== 'rrule') throw new Error('Expected an RRULE timing.')
    expect(created.timing.rrule).toMatch(
      /^DTSTART;TZID=Asia\/Tokyo:20991231T\d{6}\nRRULE:FREQ=DAILY;COUNT=1$/u,
    )
  })
})
