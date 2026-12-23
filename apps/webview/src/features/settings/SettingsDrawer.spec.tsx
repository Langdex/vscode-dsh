// @vitest-environment jsdom

import { ConversationLayoutProvider } from '../../app/ConversationLayoutProvider.js'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  DshUpdateSnapshot,
  ExtensionSettingsSummary,
  ModelDescriptor,
  ModelProvider,
} from '@dsh-vscode/domain'
import type { AccountProfileDetailsSnapshotDto, WebviewRequest } from '@dsh-vscode/webview-protocol'
import type { ProtocolClient } from '../../app/protocol-client.js'
import * as protocol from '../../app/protocol-client.js'
import { createAppStore, type DshSettingsSnapshot } from '../../app/store.js'
import { I18nProvider } from '../../i18n.js'
import { RECENT_UPDATES } from './recent-updates.js'
import { SettingsDrawer } from './SettingsDrawer.js'

const baseProvider: ModelProvider = {
  id: 'deepseek',
  name: 'DeepSeek',
  kind: 'remote',
  configurable: true,
  fields: [
    { key: 'apiKeyEnv', label: 'API key', secret: true, required: true, writable: true },
    {
      key: 'baseUrl',
      label: 'Base URL',
      secret: false,
      required: false,
      value: 'https://api.deepseek.com',
    },
  ],
}

const providers: readonly ModelProvider[] = [baseProvider]

const models: readonly ModelDescriptor[] = [
  {
    id: 'deepseek-chat',
    providerId: 'deepseek',
    label: 'DeepSeek Chat',
    contextWindow: 128_000,
    supportsReasoning: false,
  },
  {
    id: 'deepseek-reasoner',
    providerId: 'deepseek',
    label: 'DeepSeek Reasoner',
    contextWindow: 64_000,
    supportsReasoning: true,
  },
]

function settingsFixture(): ExtensionSettingsSummary {
  return {
    extensionVersion: '0.1.3',
    connection: { mode: 'new-isolated', customEndpointConfigured: false },
    runtime: { customExecutableConfigured: false, autoStart: true },
    security: { defaultPermissionPreset: 'workspace-write' },
    defaultAgent: {
      preset: 'standard',
      toolMode: 'native',
      permissionPreset: 'workspace-write',
      planMode: false,
      model: { providerId: 'deepseek', modelId: 'deepseek-chat' },
    },
  }
}

function dshSettingsFixture(): DshSettingsSnapshot {
  return {
    schema: {
      version: 'rc6-settings-v2',
      writable: true,
      hasDocument: false,
      fields: [
        {
          path: 'permission.defaultPreset',
          label: 'defaultPreset',
          type: 'enum',
          required: true,
          enumValues: ['read-only', 'workspace-write', 'danger-full-access'],
          restartRequired: false,
        },
        {
          path: 'locale.preference',
          label: 'preference',
          type: 'enum',
          required: false,
          enumValues: ['zh', 'en'],
          restartRequired: false,
        },
        {
          path: 'ui-theme.preference',
          label: 'preference',
          type: 'enum',
          required: false,
          enumValues: ['light', 'dark', 'system'],
          restartRequired: false,
        },
        {
          path: 'ui-conversation.busyEnter',
          label: 'busyEnter',
          type: 'enum',
          required: false,
          enumValues: ['queue', 'steer'],
          restartRequired: false,
        },
        {
          path: 'shell.timeoutMs',
          label: 'timeoutMs',
          type: 'number',
          required: false,
          restartRequired: true,
        },
      ],
      namespaces: [
        { ns: 'permission', applies: 'live', revision: 1, userFields: ['defaultPreset'], secrets: [] },
        { ns: 'shell', applies: 'restart', revision: 2, userFields: ['timeoutMs'], secrets: [] },
        { ns: 'ui-theme', applies: 'live', revision: 3, userFields: ['preference'], secrets: [] },
        { ns: 'ui-chat', applies: 'live', revision: 4, userFields: [], secrets: [] },
        { ns: 'ui-settings', applies: 'live', revision: 5, userFields: ['enabled'], secrets: [] },
        { ns: 'agent-presets', applies: 'live', revision: 6, userFields: ['default'], secrets: [] },
        { ns: 'llm-pi-ai', applies: 'live', revision: 7, userFields: [], secrets: [] },
        { ns: 'ui-conversation', applies: 'live', revision: 8, userFields: ['busyEnter'], secrets: [] },
        { ns: 'locale', applies: 'live', revision: 9, userFields: [], secrets: [] },
        { ns: 'agent-preset-registry', applies: 'live', revision: 10, userFields: [], secrets: [] },
      ],
    },
    values: {
      permission: { defaultPreset: 'workspace-write' },
      'ui-conversation': { busyEnter: 'queue' },
    },
  }
}

function rc2GeneralSettingsFixture(
  options: { writable?: boolean; values?: DshSettingsSnapshot['values'] } = {},
): DshSettingsSnapshot {
  const base = dshSettingsFixture()
  return {
    schema: {
      ...base.schema,
      version: 'rc2-settings-v1',
      writable: options.writable ?? true,
      fields: [
        ...base.schema.fields,
        {
          path: 'ui-chat.transcriptView',
          label: 'transcriptView',
          type: 'enum',
          required: false,
          enumValues: ['compact', 'standard', 'detailed', 'verbose'],
          restartRequired: false,
        },
        {
          path: 'ui-chat.performanceUsage',
          label: 'performanceUsage',
          type: 'enum',
          required: false,
          enumValues: ['compact', 'detailed'],
          restartRequired: false,
        },
        {
          path: 'ui-settings.enabled',
          label: 'enabled',
          type: 'boolean',
          required: false,
          restartRequired: false,
        },
        {
          path: 'ui-theme.fontSize',
          label: 'fontSize',
          type: 'number',
          required: false,
          restartRequired: false,
        },
      ],
    },
    values: options.values ?? {
      ...base.values,
      'ui-theme': { preference: 'system', fontSize: 14 },
      'ui-settings': { enabled: true },
    },
  }
}

function drawerElement(
  overrides: Partial<Parameters<typeof SettingsDrawer>[0]> = {},
  localized = false,
  /** An older Host exposes no writer for the Session filter. */
  withoutSessionFilter = false,
): ReactElement {
  const sessionFilterWriter = withoutSessionFilter
    ? {}
    : { onSetSessionFilter: vi.fn<(filter: string) => Promise<string>>().mockResolvedValue('mnemon-') }
  const drawer = (
    <SettingsDrawer
      open
      onOpenChange={vi.fn()}
      connected
      connectedDshVersion="0.6.0"
      onConfigureConnection={vi.fn().mockResolvedValue(undefined)}
      providers={providers}
      models={models}
      onLoadSettings={vi.fn().mockResolvedValue(settingsFixture())}
      onLoadDshSettings={vi.fn().mockResolvedValue(dshSettingsFixture())}
      onOpenDshSettingsDocument={vi.fn().mockResolvedValue(undefined)}
      onOpenKeyboardShortcuts={vi.fn().mockResolvedValue(undefined)}
      onUpdateDshSetting={vi.fn().mockResolvedValue(undefined)}
      onUnsetDshSetting={vi.fn().mockResolvedValue(undefined)}
      onMutateDshSettings={vi.fn().mockResolvedValue(undefined)}
      onCreateCustomProvider={vi.fn().mockResolvedValue({
        profileCommitted: true,
        credentialConfigured: false,
      })}
      theme="system"
      onThemeChange={vi.fn()}
      locale="en"
      onLocaleChange={vi.fn()}
      onLocaleFromDsh={vi.fn()}
      conversationFontSize="medium"
      onConversationFontSizeChange={vi.fn()}
      onDiscoverModels={vi.fn().mockResolvedValue([])}
      onDiscoverCustomModels={vi.fn().mockResolvedValue([])}
      onConfigureSecret={vi.fn().mockResolvedValue(true)}
      onRemoveSecret={vi.fn().mockResolvedValue(undefined)}
      onRefreshCatalog={vi.fn().mockResolvedValue(undefined)}
      onLoadPresetRoster={vi.fn().mockResolvedValue(undefined)}
      onReadPresetDocument={vi.fn().mockResolvedValue(undefined)}
      onCopyPreset={vi.fn().mockResolvedValue(undefined)}
      onRemovePreset={vi.fn().mockResolvedValue(undefined)}
      onOpenPresetDocument={vi.fn().mockResolvedValue(undefined)}
      onLoadPluginInventory={vi.fn().mockResolvedValue(undefined)}
      {...sessionFilterWriter}
      {...overrides}
    />
  )
  return localized ? <I18nProvider>{drawer}</I18nProvider> : drawer
}

function renderDrawer(
  overrides: Partial<Parameters<typeof SettingsDrawer>[0]> = {},
  localized = false,
): ReturnType<typeof render> {
  return render(drawerElement(overrides, localized))
}

function expectActiveTabControlsMountedPanel(): void {
  const tabs = screen.getAllByRole('tab')
  const selectedTabs = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true')
  const controlledTabs = tabs.filter((tab) => tab.hasAttribute('aria-controls'))
  expect(selectedTabs).toHaveLength(1)
  expect(controlledTabs).toHaveLength(1)

  const selectedTab = selectedTabs[0]
  const controlledTab = controlledTabs[0]
  if (selectedTab === undefined || controlledTab === undefined)
    throw new Error('Settings should have exactly one selected tab and one tab with a panel control.')
  expect(controlledTab).toBe(selectedTab)

  const panelId = controlledTab.getAttribute('aria-controls')
  if (panelId === null) throw new Error('The selected settings tab must control its panel.')
  const panel = document.getElementById(panelId)
  expect(panel?.getAttribute('role')).toBe('tabpanel')
  expect(panel?.getAttribute('aria-labelledby')).toBe(selectedTab.id)
  expect(document.querySelectorAll(`[id="${panelId}"]`)).toHaveLength(1)
}

describe('SettingsDrawer', () => {
  it('sends the comma separated Session filter to the Host and keeps typos out of it', async () => {
    const onSetSessionFilter = vi
      .fn<(filter: string) => Promise<string>>()
      .mockResolvedValue('mnemon-,scratch')
    renderDrawer({
      onSetSessionFilter,
      onLoadSettings: vi.fn().mockResolvedValue({ ...settingsFixture(), sessionFilter: 'mnemon-' }),
    })
    const input = (): HTMLInputElement =>
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Session filter' })
    await waitFor(() => expect(input().disabled).toBe(false))
    expect(input().value).toBe('mnemon-')
    // A draft holding only separators or spaces is a typo, not a request to stop
    // filtering, so it reverts instead of clearing the stored list.
    fireEvent.change(input(), { target: { value: ' , ' } })
    fireEvent.blur(input())
    expect(onSetSessionFilter).not.toHaveBeenCalled()
    expect(input().value).toBe('mnemon-')
    // Fragments match case-insensitively on the Host, so a re-spelling writes nothing.
    fireEvent.change(input(), { target: { value: 'MNEMON-' } })
    fireEvent.blur(input())
    expect(onSetSessionFilter).not.toHaveBeenCalled()
    fireEvent.change(input(), { target: { value: ' mnemon- , scratch ' } })
    fireEvent.blur(input())
    expect(onSetSessionFilter).toHaveBeenCalledWith('mnemon-,scratch')

    onSetSessionFilter.mockResolvedValue('')
    await waitFor(() => expect(input().value).toBe('mnemon-,scratch'))
    fireEvent.change(input(), { target: { value: '' } })
    fireEvent.blur(input())
    expect(onSetSessionFilter).toHaveBeenLastCalledWith('')
  })

  it('hides the Plugin settings section when the Host cannot store a Session filter', () => {
    render(
      drawerElement(
        { onLoadSettings: vi.fn().mockResolvedValue({ ...settingsFixture(), sessionFilter: 'mnemon-' }) },
        false,
        true,
      ),
    )
    expect(screen.queryByRole('region', { name: 'Plugin settings' })).toBeNull()
    expect(screen.queryByRole('textbox', { name: 'Session filter' })).toBeNull()
  })

  it('names the reason the Session filter is rejected and marks the input invalid', async () => {
    const onSetSessionFilter = vi
      .fn<(filter: string) => Promise<string>>()
      .mockRejectedValue(new Error('unavailable'))
    renderDrawer({
      onSetSessionFilter,
      onLoadSettings: vi.fn().mockResolvedValue({ ...settingsFixture(), sessionFilter: 'mnemon-' }),
    })
    const input = (): HTMLInputElement =>
      screen.getByRole<HTMLInputElement>('textbox', { name: 'Session filter' })
    await waitFor(() => expect(input().disabled).toBe(false))
    fireEvent.change(input(), { target: { value: 'scratch' } })
    fireEvent.blur(input())
    await waitFor(() => expect(input().getAttribute('aria-invalid')).toBe('true'))
    expect(input().getAttribute('aria-describedby')).toBe('dsh-session-filter-error')
    expect(document.getElementById('dsh-session-filter-error')?.textContent).toBe(
      'Could not save the session filter.',
    )
  })

  it('opens the repository bug form from the About feedback menu with only public environment fields', async () => {
    const onOpenChange = vi.fn()
    render(
      <ConversationLayoutProvider>
        {drawerElement({
          onOpenChange,
          connectionSource: 'desktop',
          connectedDshVersion: '0.3.0-rc.4',
          onLoadSettings: vi.fn().mockResolvedValue({
            ...settingsFixture(),
            hostOS: 'Windows 11',
            hostArch: 'x64',
            vscodeVersion: '1.107.0',
            sessionFilter: 'private-filter',
          }),
        })}
      </ConversationLayoutProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'About', expanded: false }))
    const aboutRegion = screen.getByRole('region', { name: 'About' })
    const feedbackTrigger = within(aboutRegion).getByRole('button', { name: 'Feedback', expanded: false })
    expect(feedbackTrigger.closest('.dsh-settings__about-actions')).toBe(
      within(aboutRegion).getByRole('button', { name: "What's new" }).closest('.dsh-settings__about-actions'),
    )
    fireEvent.click(feedbackTrigger)
    const menu = screen.getByRole('menu', { name: 'Feedback' })
    const link = within(menu).getByRole<HTMLAnchorElement>('menuitem', { name: 'Report a bug' })
    await waitFor(() => expect(new URL(link.href).searchParams.get('environment')).toContain('0.1.3'))
    const url = new URL(link.href)
    expect(url.origin + url.pathname).toBe('https://github.com/mcdottok/vscode-dsh/issues/new')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      template: 'bug_report_en.yml',
      environment:
        'Extension version: 0.1.3\nVS Code: 1.107.0\nDSH version: 0.3.0-rc.4\nExtension host OS: Windows 11 (x64)\nConnection source: DSH Desktop\nConnection mode: new-isolated\nUI language: English',
    })
    for (const [name, template] of [
      ['Suggest a feature', 'feature_request_en.yml'],
      ['Request plugin support', 'plugin_request_en.yml'],
    ] as const) {
      expect(within(menu).getByRole<HTMLAnchorElement>('menuitem', { name }).href).toBe(
        `https://github.com/mcdottok/vscode-dsh/issues/new?template=${template}`,
      )
    }
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'Feedback' })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('opens the Chinese feedback forms with localized environment details and no layout', async () => {
    window.localStorage.setItem('dsh-webview-locale', 'zh')
    renderDrawer({ locale: 'zh', connected: false }, true)
    fireEvent.click(screen.getByRole('button', { name: '关于', expanded: false }))
    const about = screen.getByRole('region', { name: '关于' })
    fireEvent.click(within(about).getByRole('button', { name: '使用反馈', expanded: false }))
    const menu = screen.getByRole('menu', { name: '使用反馈' })
    const params = (name: string): URLSearchParams =>
      new URL(within(menu).getByRole<HTMLAnchorElement>('menuitem', { name }).href).searchParams
    await waitFor(() => expect(params('Bug 反馈').get('environment')).toContain('扩展版本：0.1.3'))
    expect(params('Bug 反馈').get('template')).toBe('bug_report.yml')
    const environment = params('Bug 反馈').get('environment')
    expect(environment).toContain('连接方式：未连接')
    expect(environment).toContain('界面语言：简体中文')
    expect(environment).not.toMatch(/界面布局|DSH 版本/u)
    expect(params('功能建议').get('template')).toBe('feature_request.yml')
    expect(params('插件适配需求').get('template')).toBe('plugin_request.yml')
  })

  it('guides users from the header Feedback button to General About without linking directly to GitHub', async () => {
    renderDrawer({ initialTab: 'connection' })
    expect(screen.queryByRole('link', { name: 'Feedback' })).toBeNull()
    const headerFeedback = screen.getByRole('button', { name: 'Feedback' })
    expect(screen.getByRole('tooltip').textContent).toContain('General → About')
    fireEvent.click(headerFeedback)
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'General' }).getAttribute('aria-selected')).toBe('true'),
    )
    expect(screen.getByRole('button', { name: 'About', expanded: true })).toBeDefined()
    const aboutRegion = screen.getByRole('region', { name: 'About' })
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(aboutRegion).getByRole('button', { name: 'Feedback', expanded: false }),
      ),
    )
  })

  it('omits untrusted version text from GitHub links', async () => {
    renderDrawer({ connectedDshVersion: '0.3.0-rc.4&body=private' })
    fireEvent.click(screen.getByRole('button', { name: 'About', expanded: false }))
    const aboutRegion = screen.getByRole('region', { name: 'About' })
    fireEvent.click(within(aboutRegion).getByRole('button', { name: 'Feedback', expanded: false }))
    const link = screen.getByRole<HTMLAnchorElement>('menuitem', { name: 'Report a bug' })
    await waitFor(() => expect(new URL(link.href).searchParams.get('environment')).toContain('0.1.3'))
    expect(link.href).not.toContain('private')
    expect(new URL(link.href).searchParams.get('environment')).not.toContain('DSH version')
  })

  it('opens the recent updates dialog from About without closing the settings drawer on Escape and remembers star dismissal', () => {
    const onOpenChange = vi.fn()
    renderDrawer({ onOpenChange })
    fireEvent.click(screen.getByRole('button', { name: 'About', expanded: false }))

    const changelogLink = screen.getByRole('link', { name: 'Changelog' })
    expect(changelogLink.getAttribute('href')).toBe('https://github.com/mcdottok/vscode-dsh/releases')
    const starLink = screen.getByRole('link', { name: 'Star on GitHub' })
    expect(starLink.getAttribute('href')).toBe('https://github.com/mcdottok/vscode-dsh')

    const recentButton = screen.getByRole('button', { name: "What's new" })
    fireEvent.click(recentButton)
    const dialog = screen.getByRole('dialog', { name: "What's new" })
    expect(RECENT_UPDATES.length).toBeGreaterThan(0)
    for (const entry of RECENT_UPDATES) {
      expect(within(dialog).getByText('v' + entry.version)).toBeDefined()
      for (const group of entry.groups)
        expect(within(dialog).getAllByRole('heading', { name: group.title.en }).length).toBeGreaterThan(0)
    }

    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: "What's new" })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()

    expect(screen.queryByRole('link', { name: 'GitHub' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByRole('link', { name: 'Star on GitHub' })).toBeNull()
    expect(screen.getByRole('link', { name: 'GitHub' }).getAttribute('href')).toBe(
      'https://github.com/mcdottok/vscode-dsh',
    )
    expect(window.localStorage.getItem('dsh.settings.aboutStarDismissed')).toBe('true')
  })

  afterEach(() => {
    cleanup()
    window.localStorage.clear()
    document.documentElement.lang = 'en'
    vi.unstubAllGlobals()
  })

  it('folds environment facts and gives an unset default model a readable value', async () => {
    const settings = settingsFixture()
    renderDrawer({
      onLoadSettings: vi.fn().mockResolvedValue({
        ...settings,
        defaultAgent: { ...settings.defaultAgent, model: { providerId: '', modelId: '' } },
      }),
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    const toggle = await screen.findByRole('button', { name: 'Environment details', expanded: false })
    const details = document.getElementById(toggle.getAttribute('aria-controls') ?? '')
    expect(details?.hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('radiogroup', { name: 'Connection mode' })).toBeDefined()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(details?.hasAttribute('inert')).toBe(false)
    expect(details?.querySelector('dd:last-child')?.textContent).toBe('Automatic')
    expect(within(details!).getByText(settings.extensionVersion)).toBeDefined()
    fireEvent.click(toggle)
    expect(details?.hasAttribute('inert')).toBe(true)
  })

  it('keeps aria-controls attached only to the mounted panel after click and keyboard changes', () => {
    renderDrawer()
    expectActiveTabControlsMountedPanel()

    const models = screen.getByRole('tab', { name: 'Models' })
    fireEvent.click(models)
    expectActiveTabControlsMountedPanel()
    expect(models.getAttribute('aria-controls')).toBe('dsh-settings-panel-models')

    const orientation = screen.getByRole('tablist').getAttribute('aria-orientation')
    fireEvent.keyDown(models, { key: orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown' })
    expectActiveTabControlsMountedPanel()
    expect(screen.getByRole('tab', { name: 'Presets' }).getAttribute('aria-controls')).toBe(
      'dsh-settings-panel-presets',
    )
  })

  it('moves through vertical settings tabs with arrow keys, Home, and End', () => {
    renderDrawer()

    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('vertical')
    const general = screen.getByRole('tab', { name: 'General' })
    fireEvent.keyDown(general, { key: 'ArrowDown' })
    const models = screen.getByRole('tab', { name: 'Models' })
    expect(document.activeElement).toBe(models)
    expect(models.getAttribute('aria-selected')).toBe('true')

    fireEvent.keyDown(models, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(general)
    fireEvent.keyDown(general, { key: 'ArrowUp' })
    const connection = screen.getByRole('tab', { name: 'Connection' })
    expect(document.activeElement).toBe(connection)
    fireEvent.keyDown(connection, { key: 'ArrowUp' })
    const plugins = screen.getByRole('tab', { name: 'Plugins' })
    expect(document.activeElement).toBe(plugins)

    fireEvent.keyDown(plugins, { key: 'Home' })
    expect(document.activeElement).toBe(connection)
    fireEvent.keyDown(connection, { key: 'End' })
    expect(document.activeElement).toBe(plugins)
  })

  it('uses horizontal arrow keys when the settings tabs wrap at a narrow width', () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      }),
    )
    renderDrawer()

    expect(screen.getByRole('tablist').getAttribute('aria-orientation')).toBe('horizontal')
    const general = screen.getByRole('tab', { name: 'General' })
    fireEvent.keyDown(general, { key: 'ArrowRight' })
    const models = screen.getByRole('tab', { name: 'Models' })
    expect(document.activeElement).toBe(models)
    fireEvent.keyDown(models, { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(general)
  })

  it('shows only reasoning levels even with a saved classic layout', async () => {
    localStorage.setItem('dsh-webview-conversation-layout', 'classic')
    try {
      const view = render(<ConversationLayoutProvider>{drawerElement()}</ConversationLayoutProvider>)
      const levels = within(await screen.findByRole('group', { name: 'Reasoning' }))
      expect(screen.queryByText('Conversation layout')).toBeNull()
      expect(levels.getAllByRole('button').map((button) => button.textContent)).toEqual([
        'Folded',
        'Summary',
        'Detailed',
      ])
      fireEvent.click(levels.getByRole('button', { name: 'Detailed' }))
      view.unmount()
      render(<ConversationLayoutProvider>{drawerElement()}</ConversationLayoutProvider>)
      expect((await screen.findByRole('button', { name: 'Detailed' })).getAttribute('aria-pressed')).toBe(
        'true',
      )
    } finally {
      localStorage.removeItem('dsh-webview-conversation-layout')
      localStorage.removeItem('dsh-webview-reasoning')
    }
  })

  it('opens VS Code keyboard shortcuts from General settings', async () => {
    const onOpenKeyboardShortcuts = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onOpenKeyboardShortcuts })

    fireEvent.click(await screen.findByRole('button', { name: 'Open keyboard shortcuts' }))

    await waitFor(() => expect(onOpenKeyboardShortcuts).toHaveBeenCalledOnce())
  })

  it('keeps account controls and balance requests out of General settings when signed in', async () => {
    const onLoadAccountDetails = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      accountLifecycleAvailable: true,
      accountLifecycle: { status: 'credential-stored', attempt: null },
      onLoadAccountDetails,
    })

    await screen.findByRole('button', { name: 'Open keyboard shortcuts' })
    const general = within(screen.getByRole('tabpanel', { name: 'General' }))
    expect(general.queryByRole('heading', { name: 'DSH account' })).toBeNull()
    expect(general.queryByRole('heading', { name: 'Account details' })).toBeNull()
    expect(onLoadAccountDetails).not.toHaveBeenCalled()
  })

  it('localizes general and model settings when Chinese is selected', async () => {
    window.localStorage.setItem('dsh-webview-locale', 'zh')
    renderDrawer({}, true)

    expect(await screen.findByRole('heading', { name: '设置' })).toBeDefined()
    expect(screen.getByRole('tab', { name: '常规' })).toBeDefined()
    expect(screen.getByRole('tab', { name: '连接' })).toBeDefined()
    expect(screen.getByRole('group', { name: '界面语言' })).toBeDefined()
    expect(screen.getByRole('button', { name: '中文' })).toBeDefined()

    fireEvent.click(screen.getByRole('tab', { name: '模型' }))
    expect(screen.getByText('1 个服务商 · 2 个模型')).toBeDefined()
    expect(screen.getByText('缺失')).toBeDefined()
    expect(screen.getByRole('button', { name: '配置' })).toBeDefined()
  })

  it('keeps a live-only provider visible when DSH reports no settings namespace', async () => {
    renderDrawer({
      providers: [
        {
          id: 'runtime-only',
          name: 'Runtime only',
          kind: 'provider',
          configurable: true,
          active: true,
          settingsNs: '',
          settingsPath: [],
          fields: [],
        },
      ],
    })

    fireEvent.click(await screen.findByRole('tab', { name: 'Models' }))
    expect(await screen.findByText('Runtime only')).toBeDefined()
    expect(screen.getByText('1 provider · 2 models')).toBeDefined()
    expect(screen.queryByText('No providers reported by DSH.')).toBeNull()
  })

  it('loads and renders connection settings facts', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    await screen.findByRole('heading', { name: 'Connection source' })
    const toggle = screen.getByRole('button', { name: 'Environment details' })
    const environment = document.getElementById(toggle.getAttribute('aria-controls') ?? '')!
    fireEvent.click(toggle)
    expect(within(environment).getByText('DSH CLI')).toBeDefined()
    expect(screen.getByText('0.1.3')).toBeDefined()
    expect(screen.getByText('0.6.0')).toBeDefined()
    expect(screen.getByText('deepseek/deepseek-chat')).toBeDefined()
  })

  it('keeps manual Desktop address input and connection on the Connection tab', async () => {
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onConfigureConnection })
    expect(screen.queryByLabelText('Desktop VS Code connection address')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    const desktop = await screen.findByRole('radio', { name: /DSH Desktop/ })
    fireEvent.click(desktop)
    fireEvent.click(screen.getByText('Enter a connection address manually'))
    const field = screen.getByLabelText('Desktop VS Code connection address')
    expect(field.getAttribute('type')).toBe('password')
    fireEvent.change(field, { target: { value: 'http://127.0.0.1:43120/?token=fixture-only' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Desktop' }))
    await waitFor(() =>
      expect(onConfigureConnection).toHaveBeenCalledWith(
        'desktop',
        'http://127.0.0.1:43120/?token=fixture-only',
      ),
    )
    expect(field).toHaveProperty('value', '')
  })

  it('applies valid sizes immediately and keeps the input focused across updates', async () => {
    const onConversationFontSizeChange = vi.fn()
    const view = renderDrawer({ onConversationFontSizeChange })
    const input = await screen.findByRole('spinbutton', { name: 'Conversation font size' })
    input.focus()
    fireEvent.change(input, { target: { value: '1' } })
    expect(onConversationFontSizeChange).not.toHaveBeenCalled()
    fireEvent.change(input, { target: { value: '12' } })
    expect(onConversationFontSizeChange).toHaveBeenCalledWith(12)
    view.rerender(drawerElement({ conversationFontSize: 12, onConversationFontSizeChange }))
    expect(document.activeElement).toBe(input)
    fireEvent.change(input, { target: { value: '99' } })
    fireEvent.blur(input)
    expect(input).toHaveProperty('value', '12')
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(onConversationFontSizeChange).toHaveBeenCalledOnce()
  })

  it('commits the focused session filter before closing settings', async () => {
    const onSetSessionFilter = vi.fn().mockResolvedValue('scratch')
    const onOpenChange = vi.fn()
    renderDrawer({ onSetSessionFilter, onOpenChange })
    const input = await screen.findByRole<HTMLInputElement>('textbox', { name: 'Session filter' })
    await waitFor(() => expect(input.disabled).toBe(false))
    input.focus()
    fireEvent.change(input, { target: { value: ' Scratch ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
    expect(onSetSessionFilter).toHaveBeenCalledWith('scratch')
    expect(onSetSessionFilter).toHaveBeenCalledOnce()
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('changes local pixel size without writing shared DSH settings', async () => {
    const onConversationFontSizeChange = vi.fn()
    const onUpdateDshSetting = vi.fn()
    renderDrawer({ onConversationFontSizeChange, onUpdateDshSetting })
    const input = await screen.findByRole('spinbutton', { name: 'Conversation font size' })
    expect(input).toHaveProperty('value', '13')
    fireEvent.change(input, { target: { value: '17' } })
    fireEvent.blur(input)
    expect(onConversationFontSizeChange).toHaveBeenCalledWith(17)
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('changes the extension language even when DSH settings are unavailable', async () => {
    const onLocaleChange = vi.fn()
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      onLocaleChange,
      onUpdateDshSetting,
      onLoadDshSettings: vi.fn().mockResolvedValue(undefined),
    })

    const group = await screen.findByRole('group', { name: 'Interface language' })
    fireEvent.click(within(group).getByRole('button', { name: '中文' }))

    expect(onLocaleChange).toHaveBeenCalledWith('zh')
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('adopts the authoritative DSH language when settings are loaded', async () => {
    const onLocaleFromDsh = vi.fn()
    const fixture = dshSettingsFixture()
    renderDrawer({
      onLocaleFromDsh,
      onLoadDshSettings: vi.fn().mockResolvedValue({
        ...fixture,
        values: { ...fixture.values, locale: { preference: 'zh' } },
      }),
    })

    await waitFor(() => expect(onLocaleFromDsh).toHaveBeenCalledWith('zh'))
  })

  it('applies appearance locally without writing or adopting the Desktop preference', async () => {
    const onThemeChange = vi.fn()
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onThemeChange, onUpdateDshSetting })

    await waitFor(() => expect(screen.getByRole('group', { name: 'Appearance' })).toBeDefined())
    expect(screen.getByRole('button', { name: 'system', pressed: true })).toBeDefined()

    fireEvent.click(screen.getByRole('button', { name: 'light' }))

    expect(onThemeChange).toHaveBeenCalledWith('light')
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it.each([true, false])(
    'keeps local appearance independent of Host theme and writable=%s',
    async (writable) => {
      const onThemeChange = vi.fn()
      const fixture = dshSettingsFixture()
      const onLoadDshSettings = vi.fn().mockResolvedValue({
        ...fixture,
        schema: { ...fixture.schema, writable },
        values: { ...fixture.values, 'ui-theme': { preference: 'dark' } },
      })
      const onUpdateDshSetting = vi.fn()
      renderDrawer({ theme: 'light', onThemeChange, onLoadDshSettings, onUpdateDshSetting })
      await screen.findByRole('group', { name: 'Permission' })
      expect(screen.getByRole('button', { name: 'light', pressed: true })).toHaveProperty('disabled', false)
      expect(onThemeChange).not.toHaveBeenCalled()
      fireEvent.click(screen.getByRole('button', { name: 'dark' }))
      expect(onThemeChange).toHaveBeenCalledExactlyOnceWith('dark')
      expect(onUpdateDshSetting).not.toHaveBeenCalled()
    },
  )

  it('allows changing appearance while Desktop settings are unavailable', async () => {
    const onThemeChange = vi.fn()
    renderDrawer({ onThemeChange, onLoadDshSettings: vi.fn().mockRejectedValue(new Error('offline')) })
    fireEvent.click(await screen.findByRole('button', { name: 'dark' }))
    expect(onThemeChange).toHaveBeenCalledExactlyOnceWith('dark')
  })

  it('keeps general settings sections in a predictable order', async () => {
    renderDrawer({
      onCheckDshUpdates: vi.fn().mockResolvedValue(undefined),
      onInstallDshVersion: vi.fn().mockResolvedValue(undefined),
    })

    const panel = await screen.findByRole('tabpanel')
    expect(within(panel).queryByRole('region', { name: 'Connection source' })).toBeNull()
    expect(within(panel).queryByText('Environment details')).toBeNull()
    expect(within(panel).queryByRole('region', { name: 'Editor integration' })).toBeNull()
    const about = within(panel).getByRole('region', { name: 'About' })
    const interfaceSettings = within(panel).getByRole('region', { name: 'Interface settings' })
    const pluginSettings = within(panel).getByRole('region', { name: 'Plugin settings' })
    const preferences = within(panel).getByRole('region', { name: 'DSH preferences' })
    const position = (element: Element): number => Array.from(panel.children).indexOf(element)

    expect(position(interfaceSettings)).toBe(position(about) + 1)
    expect(position(preferences)).toBe(position(interfaceSettings) + 1)
    expect(position(pluginSettings)).toBe(position(preferences) + 1)
    expect(within(pluginSettings).getByRole('textbox', { name: 'Session filter' })).toBeDefined()
    expect(within(interfaceSettings).getByRole('group', { name: 'Interface language' })).toBeDefined()
    expect(within(interfaceSettings).getByRole('group', { name: 'Appearance' })).toBeDefined()
    expect(
      within(interfaceSettings).getByRole('spinbutton', { name: 'Conversation font size' }),
    ).toBeDefined()
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    const connectionPanel = await screen.findByRole('tabpanel', { name: 'Connection' })
    const connection = await within(connectionPanel).findByRole('region', { name: 'Connection source' })
    const updates = await within(connectionPanel).findByRole('region', {
      name: 'DSH CLI installation and version',
    })
    expect(connection.compareDocumentPosition(updates) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(within(connectionPanel).queryByRole('region', { name: 'DSH preferences' })).toBeNull()
  })

  it('applies a Desktop loopback address and reconnects through the Host', async () => {
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onConfigureConnection })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    await screen.findByRole('heading', { name: 'Connection source' })
    fireEvent.click(screen.getByRole('radio', { name: /DSH Desktop/ }))
    fireEvent.click(screen.getByText('Enter a connection address manually'))
    fireEvent.change(screen.getByLabelText('Desktop VS Code connection address'), {
      target: { value: 'http://127.0.0.1:4310' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Desktop' }))

    await waitFor(() =>
      expect(onConfigureConnection).toHaveBeenCalledWith('desktop', 'http://127.0.0.1:4310'),
    )
    expect(await screen.findByRole('status', { name: '' })).toBeDefined()
  })

  it('reveals the companion instructions in place without opening GitHub', async () => {
    renderDrawer({ initialTab: 'connection', preferDesktopConnection: true })
    const link = await screen.findByRole('button', { name: 'dsh-vscode-connect' })
    const about = screen.getByRole('button', { name: 'About dsh-vscode-connect', expanded: false })
    expect(screen.queryByRole('link', { name: 'dsh-vscode-connect' })).toBeNull()
    const repo = screen.getByRole('link', { name: 'dsh-vscode-connect · GitHub' })
    expect(repo.getAttribute('href')).toBe('https://github.com/mcdottok/dsh-vscode-connect')
    expect(repo.getAttribute('target')).toBe('_blank')
    expect(repo.textContent).toContain('↗')
    fireEvent.click(link)
    expect(about.getAttribute('aria-expanded')).toBe('true')
    expect(await screen.findByText('dsh-vscode-connect@latest')).toBeDefined()
    fireEvent.click(link)
    expect(about.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(about)
    expect(link.getAttribute('aria-expanded')).toBe('false')
  })

  it('allows Desktop discovery without requiring a saved or pasted address', async () => {
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onConfigureConnection, initialTab: 'connection', preferDesktopConnection: true })
    await screen.findByRole('heading', { name: 'Connection source' })
    expect(screen.getByRole('tab', { name: 'Connection', selected: true })).toBeDefined()
    expect(screen.getByRole('radio', { name: /DSH Desktop/ })).toHaveProperty('checked', true)
    expect(
      screen.getByRole('button', { name: 'Enter a connection address manually', expanded: false }),
    ).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Desktop' }))

    await waitFor(() => expect(onConfigureConnection).toHaveBeenCalledWith('desktop', undefined))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('keeps DSH CLI selected when opening connection settings directly', async () => {
    renderDrawer({ initialTab: 'connection' })
    expect(screen.getByRole('tab', { name: 'Connection', selected: true })).toBeDefined()
    expect(await screen.findByRole('radio', { name: /DSH CLI/ })).toHaveProperty('checked', true)
  })

  it('opens Connection on DSH CLI with a highlighted update banner when jumping from a DSH update notice', async () => {
    const base = settingsFixture()
    renderDrawer({
      initialTab: 'connection',
      preferLocalRuntimeUpdate: true,
      onLoadSettings: vi.fn().mockResolvedValue({
        ...base,
        connection: { ...base.connection, mode: 'custom' },
      }),
      onCheckDshUpdates: vi.fn().mockResolvedValue(undefined),
      onInstallDshVersion: vi.fn().mockResolvedValue(undefined),
      dshUpdate: {
        status: 'ready',
        checkedAt: '2026-12-18T00:00:00.000Z',
        currentVersion: '0.3.0-rc.3',
        latestVersion: '0.3.0-rc.4',
        availableVersions: ['0.3.0-rc.4', '0.3.0-rc.3'],
        updateAvailable: true,
        restartRequired: false,
      },
    })
    expect(screen.getByRole('tab', { name: 'Connection', selected: true })).toBeDefined()
    expect(await screen.findByRole('radio', { name: /DSH CLI/ })).toHaveProperty('checked', true)
    const notice = screen.getByText('DSH 0.3.0-rc.4 is available.').closest('p')
    expect(notice?.classList.contains('dsh-settings__runtime-update-notice--available')).toBe(true)
  })

  it('shows Desktop recovery steps next to the action and clears them on retry', async () => {
    const code = vi.spyOn(protocol, 'publicProtocolErrorCode').mockReturnValueOnce('BACKEND_UNREACHABLE')
    try {
      const onConfigureConnection = vi
        .fn()
        .mockRejectedValueOnce(new Error('The local DSH instance is unreachable.'))
        .mockResolvedValue(undefined)
      renderDrawer({ initialTab: 'connection', preferDesktopConnection: true, onConfigureConnection })
      const connect = await screen.findByRole('button', { name: 'Connect to Desktop' })
      fireEvent.click(connect)
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toContain('Couldn’t connect to DSH Desktop')
      expect(alert.textContent).toContain('enable dsh-vscode-connect')
      expect(alert.textContent).not.toContain('unreachable')
      expect(connect.parentElement?.nextElementSibling).toBe(alert)
      fireEvent.click(connect)
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    } finally {
      code.mockRestore()
    }
  })

  it('clears a Desktop login address even when the Host rejects the connection', async () => {
    const onConfigureConnection = vi.fn().mockRejectedValue(new Error('Connection rejected'))
    const onConnectDesktop = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onConfigureConnection, onConnectDesktop })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    fireEvent.click(await screen.findByRole('radio', { name: /DSH Desktop/ }))
    fireEvent.click(screen.getByText('Enter a connection address manually'))
    const field = screen.getByLabelText('Desktop VS Code connection address')
    expect(field.getAttribute('type')).toBe('password')
    fireEvent.change(field, { target: { value: 'http://127.0.0.1:43120/?token=fixture-private-login' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect to Desktop' }))
    expect((await screen.findByRole('alert')).textContent).toContain('Connection rejected')
    expect(field).toHaveProperty('value', '')
    expect(onConfigureConnection).toHaveBeenCalledWith(
      'desktop',
      'http://127.0.0.1:43120/?token=fixture-private-login',
    )
    expect(onConnectDesktop).not.toHaveBeenCalled()
  })

  it('discards an unsubmitted Desktop address on source changes and drawer close', async () => {
    const onLoadSettings = vi.fn().mockResolvedValue({
      ...settingsFixture(),
      connection: { mode: 'custom', customEndpointConfigured: true },
    })
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    const props = { onLoadSettings, onConfigureConnection }
    const view = renderDrawer(props)
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enter a connection address manually' }))
    const field = screen.getByLabelText('Desktop VS Code connection address')
    fireEvent.change(field, { target: { value: 'http://127.0.0.1:43120/?token=fixture-draft' } })
    fireEvent.click(screen.getByRole('radio', { name: /DSH CLI/ }))
    fireEvent.click(screen.getByRole('radio', { name: /DSH Desktop/ }))
    fireEvent.click(screen.getByText('Enter a connection address manually'))
    expect(screen.getByLabelText('Desktop VS Code connection address')).toHaveProperty('value', '')

    fireEvent.change(screen.getByLabelText('Desktop VS Code connection address'), {
      target: { value: 'http://127.0.0.1:43120/?token=fixture-draft' },
    })
    view.rerender(drawerElement({ ...props, open: false }))
    view.rerender(drawerElement(props))
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Enter a connection address manually' }))
    expect(await screen.findByLabelText('Desktop VS Code connection address')).toHaveProperty('value', '')
    expect(onConfigureConnection).not.toHaveBeenCalled()
  })

  it('does not preselect a connection mode the page cannot represent and blocks Apply until one is chosen', async () => {
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      onConfigureConnection,
      onLoadSettings: vi.fn().mockResolvedValue({
        ...settingsFixture(),
        connection: { mode: 'attach-only', customEndpointConfigured: false },
      }),
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    await screen.findByRole('heading', { name: 'Connection source' })
    const automatic = screen.getByRole('radio', { name: /DSH CLI/ })
    const custom = screen.getByRole('radio', { name: /DSH Desktop/ })
    expect(automatic).toHaveProperty('checked', false)
    expect(custom).toHaveProperty('checked', false)
    expect(screen.getByText(/is managed in VS Code settings/)).toBeDefined()

    const apply = screen.getByRole('button', { name: 'Start and connect' })
    expect(apply).toHaveProperty('disabled', true)
    fireEvent.click(apply)
    expect(onConfigureConnection).not.toHaveBeenCalled()

    fireEvent.click(automatic)
    expect(screen.getByRole('button', { name: 'Start and connect' })).toHaveProperty('disabled', false)
    fireEvent.click(screen.getByRole('button', { name: 'Start and connect' }))
    await waitFor(() => expect(onConfigureConnection).toHaveBeenCalledWith('local', undefined))
  })

  it('reloads extension settings each time the drawer reopens', async () => {
    const updated: ExtensionSettingsSummary = {
      ...settingsFixture(),
      connection: { mode: 'custom', customEndpointConfigured: true },
    }
    const onLoadSettings = vi
      .fn<() => Promise<ExtensionSettingsSummary>>()
      .mockResolvedValueOnce(settingsFixture())
      .mockResolvedValueOnce(updated)
    const view = renderDrawer({ onLoadSettings })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    await screen.findByRole('heading', { name: 'Connection source' })
    expect(screen.getByRole('radio', { name: /DSH CLI/ })).toHaveProperty('checked', true)
    expect(screen.getByRole('radio', { name: /DSH Desktop/ })).toHaveProperty('checked', false)

    view.rerender(drawerElement({ open: false, onLoadSettings }))
    view.rerender(drawerElement({ open: true, onLoadSettings }))
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    await screen.findByRole('heading', { name: 'Connection source' })
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /DSH Desktop/ })).toHaveProperty('checked', true),
    )
  })

  it('ignores an extension settings read from a closed drawer', async () => {
    const updated: ExtensionSettingsSummary = {
      ...settingsFixture(),
      connection: { mode: 'custom', customEndpointConfigured: true },
    }
    let resolveOld: ((value: ExtensionSettingsSummary) => void) | undefined
    const onLoadSettings = vi
      .fn<() => Promise<ExtensionSettingsSummary>>()
      .mockImplementationOnce(
        () =>
          new Promise<ExtensionSettingsSummary>((resolve) => {
            resolveOld = resolve
          }),
      )
      .mockResolvedValueOnce(updated)
    const view = renderDrawer({ onLoadSettings })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    view.rerender(drawerElement({ open: false, onLoadSettings }))
    await act(async () => {
      resolveOld?.(settingsFixture())
      await Promise.resolve()
    })
    view.rerender(drawerElement({ open: true, onLoadSettings }))
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    await waitFor(() => expect(onLoadSettings).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByRole('radio', { name: /DSH Desktop/ })).toHaveProperty('checked', true),
    )
  })

  it('keeps keyboard focus and pointer reach inside the settings dialog while it is open', async () => {
    const background = document.createElement('button')
    background.type = 'button'
    background.textContent = 'background target'
    document.body.appendChild(background)
    try {
      renderDrawer()

      const dialog = await screen.findByRole('dialog', { name: 'Settings' })
      expect(background.hasAttribute('inert')).toBe(true)

      const closeButton = screen.getByRole('button', { name: 'Close settings' })
      expect(document.activeElement).toBe(closeButton)
      fireEvent.keyDown(closeButton, { key: 'Tab' })
      expect(document.activeElement).not.toBe(closeButton)
      expect(dialog.contains(document.activeElement)).toBe(true)

      fireEvent.keyDown(closeButton, { key: 'Tab', shiftKey: true })
      expect(document.activeElement).toBe(closeButton)
    } finally {
      background.remove()
    }
  })

  it('closes the remove-provider confirmation with Escape without closing the drawer', async () => {
    const onOpenChange = vi.fn()
    const minimax: ModelProvider = {
      ...baseProvider,
      id: 'minimax-cn',
      name: 'minimax-cn',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'minimax-cn'],
      fields: [],
    }
    const snapshot: DshSettingsSnapshot = {
      ...dshSettingsFixture(),
      values: { 'llm-pi-ai': { providers: { 'minimax-cn': { models: [{ id: 'MiniMax-M1' }] } } } },
    }
    renderDrawer({
      providers: [minimax],
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
      onOpenChange,
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Remove provider' }))
    const confirmation = await screen.findByRole('alertdialog', { name: 'Remove provider' })
    expect(within(confirmation).getByRole('button', { name: 'Cancel' })).toBeDefined()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('alertdialog', { name: 'Remove provider' })).toBeNull()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeDefined()
    expect(onOpenChange).not.toHaveBeenCalled()
  })

  it('shows the upstream DSH version picker and installs the selected exact version', async () => {
    const dshUpdate: DshUpdateSnapshot = {
      status: 'ready',
      currentVersion: '0.1.0-rc.6',
      currentSource: 'npm-global',
      globalVersion: '0.1.0-rc.6',
      latestVersion: '0.1.0-rc.8',
      latestTagVersion: '0.1.0-rc.7',
      nextTagVersion: '0.1.0-rc.8',
      availableVersions: ['0.1.0-rc.8', '0.1.0-rc.7', '0.1.0-rc.6'],
      updateAvailable: true,
      checkedAt: '2026-08-21T00:00:00.000Z',
    }
    const onCheckDshUpdates = vi.fn().mockResolvedValue(dshUpdate)
    const onInstallDshVersion = vi.fn().mockResolvedValue(dshUpdate)
    renderDrawer({ dshUpdate, onCheckDshUpdates, onInstallDshVersion })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    expect(await screen.findByText('DSH 0.1.0-rc.8 is available.')).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Recheck DSH' }))
    await waitFor(() => expect(onCheckDshUpdates).toHaveBeenCalledWith(true))
    fireEvent.click(screen.getByRole('button', { name: /Version to install: 0\.1\.0-rc\.8/u }))
    fireEvent.click(screen.getByRole('option', { name: '0.1.0-rc.7' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Install in Terminal' }))
    await waitFor(() => expect(onInstallDshVersion).toHaveBeenCalledWith('0.1.0-rc.7'))
  })

  it('does not offer a redundant install when the selected version is already global', async () => {
    const dshUpdate: DshUpdateSnapshot = {
      status: 'ready',
      currentVersion: '0.1.0-rc.8',
      currentSource: 'npm-global',
      globalVersion: '0.1.0-rc.8',
      latestVersion: '0.1.0-rc.8',
      availableVersions: ['0.1.0-rc.8', '0.1.0-rc.7'],
      updateAvailable: false,
      checkedAt: '2026-08-21T00:00:00.000Z',
    }
    const onInstallDshVersion = vi.fn().mockResolvedValue(dshUpdate)
    renderDrawer({
      dshUpdate,
      onCheckDshUpdates: vi.fn().mockResolvedValue(dshUpdate),
      onInstallDshVersion,
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    expect(await screen.findByText('Version 0.1.0-rc.8 is already installed.')).toBeDefined()
    const installButton = screen.getByRole('button', { name: 'Already installed' })
    expect((installButton as HTMLButtonElement).disabled).toBe(true)
    expect(onInstallDshVersion).not.toHaveBeenCalled()
  })

  it('shows the Host-side npm failure reason instead of hiding it behind a generic warning', async () => {
    const dshUpdate: DshUpdateSnapshot = {
      status: 'unavailable',
      availableVersions: [],
      updateAvailable: false,
      checkedAt: '2026-08-21T00:00:00.000Z',
      failure: 'npm-not-found',
    }
    renderDrawer({
      dshUpdate,
      onCheckDshUpdates: vi.fn().mockResolvedValue(dshUpdate),
      onInstallDshVersion: vi.fn().mockResolvedValue(dshUpdate),
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    expect(await screen.findByText(/Could not run npm in the extension environment/i)).toBeDefined()
    expect(screen.getByText('not detected')).toBeDefined()
    expect(screen.queryByText(/you can still use start and connect/i)).toBeNull()
  })

  it('keeps a detected CLI visible and actionable when the online check fails', async () => {
    const dshUpdate: DshUpdateSnapshot = {
      status: 'unavailable',
      currentVersion: '0.2.2-rc.5',
      currentSource: 'path',
      availableVersions: [],
      updateAvailable: false,
      checkedAt: '2026-08-21T00:00:00.000Z',
      failure: 'registry-unavailable',
    }
    const onConfigureConnection = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      dshUpdate,
      onCheckDshUpdates: vi.fn().mockResolvedValue(dshUpdate),
      onInstallDshVersion: vi.fn().mockResolvedValue(dshUpdate),
      onConfigureConnection,
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))

    const update = await screen.findByRole('region', { name: 'DSH CLI installation and version' })
    expect(within(update).getByText('Local DSH CLI')).toBeDefined()
    expect(within(update).getByText('0.2.2-rc.5')).toBeDefined()
    expect(within(update).getByRole('status').textContent).toContain('Could not reach the npm registry')
    expect(within(update).queryByRole('button', { name: /Version to install/u })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Start and connect' }))
    await waitFor(() => expect(onConfigureConnection).toHaveBeenCalledWith('local', undefined))
  })

  it('opens the host-owned settings document when the host advertises one', async () => {
    const onOpenDshSettingsDocument = vi.fn().mockResolvedValue(undefined)
    const fixture = dshSettingsFixture()
    renderDrawer({
      onOpenDshSettingsDocument,
      onLoadDshSettings: vi.fn().mockResolvedValue({
        ...fixture,
        schema: { ...fixture.schema, hasDocument: true },
      }),
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Open settings file' }))
    await waitFor(() => expect(onOpenDshSettingsDocument).toHaveBeenCalledTimes(1))
  })

  it('does not report a connected host as disconnected when its version is unavailable', async () => {
    renderDrawer({ connected: true, connectedDshVersion: undefined })
    fireEvent.click(screen.getByRole('tab', { name: 'Connection' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Environment details' }))
    await waitFor(() => expect(screen.getByText(/version unavailable/i)).toBeDefined())
    expect(screen.queryByText('not connected')).toBeNull()
  })

  it('renders the official General rows only for schema-advertised enum fields', async () => {
    renderDrawer()
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    expect(screen.getByRole('group', { name: 'Interface language' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'Enter while running' })).toBeDefined()
    // Non-enum and non-General fields never gain a fabricated control.
    expect(screen.queryByRole('group', { name: 'timeoutMs' })).toBeNull()
    const permission = screen.getByRole('button', { name: 'Permission: Workspace Write' })
    fireEvent.click(permission)
    expect(screen.getByRole('option', { name: 'Workspace Write', selected: true })).toBeDefined()
    fireEvent.click(permission)
  })

  it('renders the rc2 General preferences with their upstream defaults', async () => {
    renderDrawer({ onLoadDshSettings: vi.fn().mockResolvedValue(rc2GeneralSettingsFixture()) })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    const performance = screen.getByRole('group', { name: 'Usage statistics' })
    expect(within(transcript).getByRole('button', { name: 'Standard', pressed: true })).toBeDefined()
    expect(within(performance).getByRole('button', { name: 'Detailed', pressed: true })).toBeDefined()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
    expect(screen.getByRole('spinbutton', { name: 'Conversation font size' })).toHaveProperty('value', '13')
  })

  it('keeps preset selection and Creator independent of Developer Tools and writes the exact default path', async () => {
    let hostSnapshot = rc2GeneralSettingsFixture({ values: {} })
    const onLoadDshSettings = vi.fn().mockImplementation(() => Promise.resolve(hostSnapshot))
    const onUpdateDshSetting = vi.fn().mockImplementation((path: string, value: unknown) => {
      if (path === 'ui-settings.enabled') {
        hostSnapshot = {
          ...hostSnapshot,
          values: { ...hostSnapshot.values, 'ui-settings': { enabled: value } },
        }
      }
      return Promise.resolve()
    })
    const onStartCreatorDraft = vi.fn().mockResolvedValue(undefined)
    const presetRoster = {
      authorable: false,
      compositionReadable: true,
      defaultSettingPath: 'agent-preset-registry.selectedDefault',
      presets: [
        { id: 'standard', trust: 'system', isDefault: true },
        { id: 'ptc', trust: 'system', isDefault: false },
        { id: 'cordis', trust: 'system', isDefault: false },
      ],
    } as const
    const presetClient = {
      request<T>(request: WebviewRequest): Promise<T> {
        if (request.type !== 'preset.list')
          return Promise.reject(new Error(`unexpected request ${request.type}`))
        return Promise.resolve(presetRoster as unknown as T)
      },
      subscribe: () => () => undefined,
      dispose: () => undefined,
    } as unknown as ProtocolClient
    const store = createAppStore(presetClient)

    try {
      renderDrawer({
        onLoadDshSettings,
        onUpdateDshSetting,
        onLoadPresetRoster: () => store.loadPresetRoster(),
        onStartCreatorDraft,
      })

      expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
      fireEvent.click(screen.getByRole('tab', { name: 'Presets' }))

      expect(await screen.findByRole('button', { name: 'In use: Standard' })).toBeDefined()
      const mode = await screen.findByRole('button', { name: 'Set as default: PTC' })
      const creator = await screen.findByRole('button', { name: 'Ask Agent to create a mode' })
      expect(store.presets).toEqual(presetRoster.presets)
      expect(mode).toHaveProperty('disabled', false)
      expect(creator).toHaveProperty('disabled', false)
      fireEvent.click(mode)
      await waitFor(() =>
        expect(onUpdateDshSetting).toHaveBeenCalledWith('agent-preset-registry.selectedDefault', 'ptc', 10),
      )
      fireEvent.click(await screen.findByRole('button', { name: 'Ask Agent to create a mode' }))
      await waitFor(() => expect(onStartCreatorDraft).toHaveBeenCalledOnce())

      fireEvent.click(screen.getByRole('tab', { name: 'General' }))
      expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()

      fireEvent.click(screen.getByRole('tab', { name: 'Presets' }))
      const enabledMode = await screen.findByRole('button', { name: 'Set as default: PTC' })
      const enabledCreator = screen.getByRole('button', { name: 'Ask Agent to create a mode' })
      expect(enabledMode).toHaveProperty('disabled', false)
      expect(enabledCreator).toHaveProperty('disabled', false)
    } finally {
      store.dispose()
    }
  })

  it.each(['pending', 'failed'] as const)(
    'keeps Creator usable when auxiliary settings are %s while guarding default writes',
    async (status) => {
      const onStartCreatorDraft = vi.fn().mockResolvedValue(undefined)
      const onLoadDshSettings = vi.fn(() =>
        status === 'pending'
          ? new Promise<DshSettingsSnapshot>(() => undefined)
          : Promise.reject(new Error('settings unavailable')),
      )
      const onUpdateDshSetting = vi.fn()
      renderDrawer({
        onLoadDshSettings,
        onUpdateDshSetting,
        onStartCreatorDraft,
        onLoadPresetRoster: vi.fn().mockResolvedValue({
          authorable: false,
          presets: [
            { id: 'standard', trust: 'system', isDefault: true },
            { id: 'cordis', name: 'Cordis', trust: 'system', isDefault: false },
          ],
        }),
      })
      fireEvent.click(screen.getByRole('tab', { name: 'Presets' }))
      const creator = await screen.findByRole('button', { name: 'Ask Agent to create a mode' })
      const makeDefault = screen.getByRole('button', { name: 'Set as default: Cordis' })
      expect(makeDefault).toHaveProperty('disabled', true)
      expect(creator).toHaveProperty('disabled', false)
      fireEvent.click(makeDefault)
      fireEvent.click(creator)
      await waitFor(() => expect(onStartCreatorDraft).toHaveBeenCalledOnce())
      expect(onUpdateDshSetting).not.toHaveBeenCalled()
    },
  )

  it('reads legacy transcript values without offering or writing them back', async () => {
    const base = rc2GeneralSettingsFixture({
      values: {
        ...dshSettingsFixture().values,
        'ui-chat': { transcriptView: 'expanded' },
      },
    })
    const snapshot: DshSettingsSnapshot = {
      ...base,
      schema: {
        ...base.schema,
        fields: base.schema.fields.map((field) =>
          field.path === 'ui-chat.transcriptView'
            ? { ...field, enumValues: [...(field.enumValues ?? []), 'normal', 'expanded'] }
            : field,
        ),
      },
    }
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
      onUpdateDshSetting,
    })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    expect(within(transcript).getAllByRole('button')).toHaveLength(4)
    expect(within(transcript).getByRole('button', { name: 'Detailed', pressed: true })).toBeDefined()
    expect(within(transcript).queryByRole('button', { name: 'expanded' })).toBeNull()
    expect(within(transcript).queryByRole('button', { name: 'normal' })).toBeNull()
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('writes transcript and usage through Host but keeps font size local', async () => {
    const onConversationFontSizeChange = vi.fn()
    let hostSnapshot = rc2GeneralSettingsFixture()
    const onLoadDshSettings = vi.fn().mockImplementation(() => Promise.resolve(hostSnapshot))
    const onUpdateDshSetting = vi.fn().mockImplementation((path: string, value: unknown) => {
      if (path !== 'ui-chat.transcriptView' && path !== 'ui-chat.performanceUsage') return Promise.resolve()
      const preference = path === 'ui-chat.transcriptView' ? 'transcriptView' : 'performanceUsage'
      const currentUiChat = hostSnapshot.values['ui-chat']
      hostSnapshot = {
        ...hostSnapshot,
        values: {
          ...hostSnapshot.values,
          'ui-chat': {
            ...(currentUiChat !== null && typeof currentUiChat === 'object' ? currentUiChat : {}),
            [preference]: value,
          },
        },
      }
      return Promise.resolve()
    })
    renderDrawer({ onLoadDshSettings, onUpdateDshSetting, onConversationFontSizeChange })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    fireEvent.click(within(transcript).getByRole('button', { name: 'Compact' }))
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('ui-chat.transcriptView', 'compact', 4),
    )
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(within(transcript).getByRole('button', { name: 'Compact', pressed: true })).toBeDefined(),
    )

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Usage statistics' })).getByRole('button', {
        name: 'Compact',
      }),
    )
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('ui-chat.performanceUsage', 'compact', 4),
    )
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(3))
    await waitFor(() =>
      expect(
        within(screen.getByRole('group', { name: 'Usage statistics' })).getByRole('button', {
          name: 'Compact',
          pressed: true,
        }),
      ).toBeDefined(),
    )
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
    const fontSize = screen.getByRole<HTMLInputElement>('spinbutton', { name: 'Conversation font size' })
    fireEvent.change(fontSize, { target: { value: '16' } })
    fireEvent.blur(fontSize)
    expect(onConversationFontSizeChange).toHaveBeenCalledWith(16)
    expect(onUpdateDshSetting.mock.calls.some(([path]) => path === 'ui-theme.fontSize')).toBe(false)
  })

  it('keeps an accepted General preference visible when the follow-up read fails', async () => {
    const initial = rc2GeneralSettingsFixture()
    const refreshed: DshSettingsSnapshot = {
      ...initial,
      schema: {
        ...initial.schema,
        namespaces: initial.schema.namespaces.map((namespace) =>
          namespace.ns === 'ui-chat' ? { ...namespace, revision: 5 } : namespace,
        ),
      },
      values: { ...initial.values, 'ui-chat': { transcriptView: 'compact' } },
    }
    const onLoadDshSettings = vi
      .fn()
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(refreshed)
      .mockResolvedValue(refreshed)
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onLoadDshSettings, onUpdateDshSetting })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    fireEvent.click(within(transcript).getByRole('button', { name: 'Compact' }))
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('ui-chat.transcriptView', 'compact', 4),
    )
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
    expect(within(transcript).getByRole('button', { name: 'Compact', pressed: true })).toBeDefined()
    expect(within(transcript).getByRole<HTMLButtonElement>('button', { name: 'Detailed' }).disabled).toBe(
      true,
    )
    expect(screen.getByText(/change was saved/i)).toBeDefined()
    expect(screen.queryByRole('alert')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(3))
    expect(within(transcript).getByRole<HTMLButtonElement>('button', { name: 'Standard' }).disabled).toBe(
      false,
    )
    fireEvent.click(within(transcript).getByRole('button', { name: 'Standard' }))
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('ui-chat.transcriptView', 'standard', 5),
    )
  })

  it('reloads Host-backed General preferences each time the drawer reopens', async () => {
    const initial = rc2GeneralSettingsFixture()
    const updated: DshSettingsSnapshot = {
      ...initial,
      values: { ...initial.values, 'ui-chat': { transcriptView: 'verbose' } },
    }
    const onLoadDshSettings = vi.fn().mockResolvedValueOnce(initial).mockResolvedValueOnce(updated)
    const view = renderDrawer({ onLoadDshSettings })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    expect(within(transcript).getByRole('button', { name: 'Standard', pressed: true })).toBeDefined()

    view.rerender(drawerElement({ open: false, onLoadDshSettings }))
    view.rerender(drawerElement({ open: true, onLoadDshSettings }))

    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
    expect(
      within(screen.getByRole('group', { name: 'Tool details' })).getByRole('button', {
        name: 'Verbose',
        pressed: true,
      }),
    ).toBeDefined()
  })

  it('does not invent rc2 controls for an older schema and keeps the local font fallback', async () => {
    renderDrawer({ onLoadDshSettings: vi.fn().mockResolvedValue(dshSettingsFixture()) })

    await screen.findByRole('group', { name: 'Appearance' })
    expect(screen.queryByRole('group', { name: 'Tool details' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Usage statistics' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
    expect(screen.getByRole('spinbutton', { name: 'Conversation font size' })).toBeDefined()
  })

  it('hides new controls when the rc2 settings schema is read-only', async () => {
    renderDrawer({
      onLoadDshSettings: vi.fn().mockResolvedValue(rc2GeneralSettingsFixture({ writable: false })),
    })

    await waitFor(() => expect(screen.getByText(/DSH settings are read-only/i)).toBeDefined())
    expect(screen.queryByRole('group', { name: 'Tool details' })).toBeNull()
    expect(screen.queryByRole('group', { name: 'Usage statistics' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
    expect(screen.getByRole('spinbutton', { name: 'Conversation font size' })).toHaveProperty(
      'disabled',
      false,
    )
  })

  it('keeps rc2 controls unavailable while the settings snapshot is loading or fails', async () => {
    let resolveSettings: ((snapshot: DshSettingsSnapshot) => void) | undefined
    const pendingSettings = new Promise<DshSettingsSnapshot>((resolve) => {
      resolveSettings = resolve
    })
    renderDrawer({ onLoadDshSettings: vi.fn().mockReturnValue(pendingSettings) })
    expect(screen.getByText(/loading DSH settings/i)).toBeDefined()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
    act(() => resolveSettings?.(rc2GeneralSettingsFixture()))
    expect(await screen.findByRole('group', { name: 'Tool details' })).toBeDefined()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()

    cleanup()
    renderDrawer({ onLoadDshSettings: vi.fn().mockRejectedValue(new Error('offline')) })
    expect(await screen.findByText(/Could not load DSH preferences/)).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Tool details' })).toBeNull()
    expect(screen.queryByRole('switch', { name: 'Developer Tools' })).toBeNull()
  })

  it('keeps an rc2 preference unchanged after a failed Host update', async () => {
    const onUpdateDshSetting = vi.fn().mockRejectedValue(new Error('settings-conflict'))
    renderDrawer({
      onLoadDshSettings: vi.fn().mockResolvedValue(rc2GeneralSettingsFixture()),
      onUpdateDshSetting,
    })

    const transcript = await screen.findByRole('group', { name: 'Tool details' })
    fireEvent.click(within(transcript).getByRole('button', { name: 'Compact' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('settings-conflict'))
    expect(within(transcript).getByRole('button', { name: 'Standard', pressed: true })).toBeDefined()
    expect(onUpdateDshSetting).toHaveBeenCalledWith('ui-chat.transcriptView', 'compact', 4)
  })

  it('writes a picked value through the settings update channel and reloads', async () => {
    const fixture = dshSettingsFixture()
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    const onLoadDshSettings = vi.fn().mockResolvedValue(fixture)
    renderDrawer({ onUpdateDshSetting, onLoadDshSettings })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Permission: Workspace Write' }))
    fireEvent.click(screen.getByRole('option', { name: 'Read Only' }))
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('permission.defaultPreset', 'read-only', 1),
    )
    // A successful write reloads the authoritative snapshot.
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
  })

  it('keeps the pressed segment enabled and ignores a re-pick of the stored value', async () => {
    const fixture = dshSettingsFixture()
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      onLoadDshSettings: vi.fn().mockResolvedValue(fixture),
      onUpdateDshSetting,
    })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Appearance' })).toBeDefined())

    // The pressed segment names the stored value: it must stay tabbable and
    // announce "selected" instead of reading as dimmed, and re-picking it
    // must not write anything.
    const theme = screen.getByRole<HTMLButtonElement>('button', { name: 'system' })
    expect(theme.getAttribute('aria-pressed')).toBe('true')
    expect(theme.disabled).toBe(false)
    fireEvent.click(theme)
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('requires an explicit confirmation before saving full access', async () => {
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onUpdateDshSetting })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    const trigger = screen.getByRole('button', { name: 'Permission: Workspace Write' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('option', { name: 'Full Access' }))
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
    const dialog = screen.getByRole('alertdialog', { name: 'Confirm full access' })
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)
    fireEvent.keyDown(cancel, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog', { name: 'Confirm full access' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('saves full access after the explicit confirmation', async () => {
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onUpdateDshSetting })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Permission: Workspace Write' }))
    fireEvent.click(screen.getByRole('option', { name: 'Full Access' }))
    const confirm = screen.getByRole<HTMLButtonElement>('button', { name: 'Confirm full access' })
    expect(confirm.disabled).toBe(true)
    fireEvent.click(
      screen.getByRole('checkbox', { name: 'I understand that Full access removes permission prompts.' }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Confirm full access' }))
    await waitFor(() =>
      expect(onUpdateDshSetting).toHaveBeenCalledWith('permission.defaultPreset', 'danger-full-access', 1),
    )
  })

  it('disables every General write control for a read-only settings provider', async () => {
    const fixture = dshSettingsFixture()
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      onLoadDshSettings: vi.fn().mockResolvedValue({
        ...fixture,
        schema: { ...fixture.schema, writable: false },
      }),
      onUpdateDshSetting,
    })

    expect(await screen.findByText(/DSH settings are read-only/i)).toBeDefined()
    const permission = screen.getByRole<HTMLButtonElement>('button', { name: 'Permission: Workspace Write' })
    expect(permission.disabled).toBe(true)
    fireEvent.click(permission)
    expect(onUpdateDshSetting).not.toHaveBeenCalled()
  })

  it('surfaces a write failure and reloads the authoritative values', async () => {
    const failure = new Error('settings-conflict')
    const fixture = dshSettingsFixture()
    const onUpdateDshSetting = vi.fn().mockRejectedValue(failure)
    const onLoadDshSettings = vi.fn().mockResolvedValue(fixture)
    renderDrawer({ onUpdateDshSetting, onLoadDshSettings })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Enter while running' })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'steer' }))
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('settings-conflict'))
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
  })

  it('degrades to an explicit note when the host settings cannot be read', async () => {
    renderDrawer({ onLoadDshSettings: vi.fn().mockResolvedValue(undefined) })
    await waitFor(() => expect(screen.getByText(/Could not load DSH preferences/)).toBeDefined())
    expect(screen.queryByRole('group', { name: 'Permission' })).toBeNull()
  })

  it('switches to the models tab and lists providers with secret state', async () => {
    renderDrawer()
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(await screen.findByText('DeepSeek')).toBeDefined()
    expect(await screen.findByText('Missing')).toBeDefined()
    expect(screen.queryByText('Configured')).toBeNull()
    expect(screen.queryByRole('img', { name: 'Configured' })).toBeNull()
    expect(await screen.findByText('1 provider · 2 models')).toBeDefined()
    expect(await screen.findByRole('button', { name: 'Configure' })).toBeDefined()
  })

  it('matches the official provider join: configured rows stay visible, dormant catalog rows stay hidden until added', async () => {
    const deepseek: ModelProvider = {
      ...baseProvider,
      settingsNs: 'llm-deepseek',
      settingsPath: [],
    }
    const minimax: ModelProvider = {
      ...baseProvider,
      id: 'minimax-cn',
      name: 'minimax-cn',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'minimax-cn'],
      fields: [],
    }
    const dormant: ModelProvider = {
      ...baseProvider,
      id: 'amazon-bedrock',
      name: 'amazon-bedrock',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'amazon-bedrock'],
      fields: [],
    }
    const snapshot: DshSettingsSnapshot = {
      ...dshSettingsFixture(),
      values: {
        'llm-deepseek': {},
        'llm-pi-ai': { providers: { 'minimax-cn': { models: [{ id: 'MiniMax-M1' }] } } },
      },
    }
    renderDrawer({
      providers: [deepseek, minimax, dormant],
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    await waitFor(() => expect(screen.getByText('2 providers · 2 models')).toBeDefined())
    expect(screen.getByText('DeepSeek')).toBeDefined()
    expect(screen.getByText('minimax-cn')).toBeDefined()
    expect(screen.queryByText('amazon-bedrock')).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Edit' })).toHaveLength(2)
  })

  it('reads and refreshes the signed-in DeepSeek Account balances beside its read-only status', async () => {
    const accountProvider: ModelProvider = {
      id: 'deepseek-account',
      name: 'DeepSeek Account',
      kind: 'remote',
      configurable: true,
      settingsNs: 'llm-deepseek-account',
      settingsPath: [],
      fields: [{ key: 'apiKeyEnv', label: 'API key', secret: true, required: true, writable: true }],
    }
    const officialProvider: ModelProvider = {
      ...baseProvider,
      id: 'deepseek-official',
      name: 'DeepSeek',
      settingsNs: 'llm-deepseek',
      settingsPath: [],
      fields: baseProvider.fields.map((field) => (field.secret ? { ...field, value: '••••' } : field)),
    }
    const accountModel: ModelDescriptor = {
      id: 'account-chat',
      providerId: 'deepseek-account',
      label: 'Account Chat',
      inputModalities: ['text'],
      supportsReasoning: false,
    }
    const officialModel: ModelDescriptor = {
      id: 'deepseek-chat',
      providerId: 'deepseek-official',
      label: 'DeepSeek Chat',
      supportsReasoning: false,
    }
    const snapshot: DshSettingsSnapshot = {
      ...dshSettingsFixture(),
      values: {
        'llm-deepseek-account': { models: [{ id: 'account-chat' }] },
        'llm-deepseek': { models: [{ id: 'deepseek-chat' }] },
      },
    }
    const onLoadDshSettings = vi.fn().mockResolvedValue(snapshot)
    const onRefreshCatalog = vi.fn().mockResolvedValue(undefined)
    const onLoadAccountDetails = vi.fn().mockResolvedValue(undefined)
    const availableProviders = {
      providers: [officialProvider, accountProvider],
      onLoadDshSettings,
      onRefreshCatalog,
      onLoadAccountDetails,
    }
    const signedIn = {
      ...availableProviders,
      models: [officialModel, accountModel],
      accountLifecycleAvailable: true,
      accountLifecycle: { status: 'credential-stored', attempt: null },
    } as const
    const accountProfileDetails: AccountProfileDetailsSnapshotDto = {
      accountScopeRevision: 1,
      profile: { status: 'failed' },
      balance: {
        status: 'ready',
        value: {
          wallets: [
            { currency: 'CNY', balance: '0E-16' },
            { currency: 'USD', balance: '2.75' },
          ],
          bonusWallets: [
            { currency: 'CNY', balance: '6.00' },
            { currency: 'USD', balance: '0.00' },
          ],
        },
      },
      bonus: { status: 'unavailable' },
    }
    const view = renderDrawer({
      ...availableProviders,
      models: [officialModel],
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    await waitFor(() => expect(screen.getByText('DeepSeek')).toBeDefined())
    expect(screen.queryByText('DeepSeek Account')).toBeNull()
    expect(onLoadAccountDetails).not.toHaveBeenCalled()

    view.rerender(drawerElement({ ...signedIn, accountLifecycleAvailable: false }))
    expect(screen.getByText('Balance unavailable')).toBeDefined()
    expect(onLoadAccountDetails).not.toHaveBeenCalled()

    view.rerender(drawerElement({ ...signedIn, accountProfileLoading: true }))
    await waitFor(() => expect(onLoadAccountDetails).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Loading balance…')).toBeDefined()
    view.rerender(drawerElement({ ...signedIn, accountProfileDetails }))
    const rows = [...view.container.querySelectorAll('.dsh-settings__providers > li')]
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('DeepSeek Account')
    expect(rows[1]?.textContent).toContain('DeepSeek')
    const accountRow = within(screen.getByText('DeepSeek Account').closest('li')!)
    expect(accountRow.getByText('Signed in')).toBeDefined()
    expect(accountRow.queryByRole('button')).toBeNull()
    expect(accountRow.queryByText('Missing')).toBeNull()
    const balanceDisplay = within(accountRow.getByRole('status'))
    expect(balanceDisplay.getByText('¥0.00 / $2.75')).toBeDefined()
    expect(balanceDisplay.getByText('¥6.00')).toBeDefined()
    expect(balanceDisplay.queryByText('$0.00')).toBeNull()
    const officialRow = within(screen.getByText('DeepSeek').closest('li')!)
    expect(officialRow.getByRole('button', { name: 'Edit' })).toBeDefined()
    expect(officialRow.getByRole('img', { name: 'Configured' })).toBeDefined()
    expect(officialRow.getByText('Configured')).toBeDefined()
    expect(officialRow.queryByRole('status')).toBeNull()

    view.rerender(drawerElement({ ...signedIn, accountProfileDetails, accountProfileLoading: true }))
    expect(balanceDisplay.getByText('¥0.00 / $2.75')).toBeDefined()
    expect(balanceDisplay.queryByText('Loading balance…')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Refresh providers, models, and account balance' }))
    expect(onLoadAccountDetails).toHaveBeenCalledTimes(2)
    expect(onLoadAccountDetails).toHaveBeenLastCalledWith({ force: true })
    await waitFor(() => expect(onRefreshCatalog).toHaveBeenCalledOnce())

    view.rerender(drawerElement({ ...signedIn, accountProfileDetails, accountProfileRequestFailed: true }))
    expect(accountRow.getByRole('status').textContent).toBe('Balance unavailable')
    expect(accountRow.queryByText('¥6.00')).toBeNull()

    view.rerender(
      drawerElement({
        ...signedIn,
        accountProfileDetails,
        accountLifecycle: { status: 'signed-out', attempt: null },
      }),
    )
    expect(screen.queryByText('DeepSeek Account')).toBeNull()
    expect(onLoadAccountDetails).toHaveBeenCalledTimes(2)
  })

  it('switches between catalog and custom forms in the shared add panel', async () => {
    const wholeSection: ModelProvider = {
      ...baseProvider,
      id: 'deepseek-official',
      name: 'DeepSeek',
      settingsNs: 'llm-deepseek',
      settingsPath: [],
      fields: [],
    }
    const dormant: ModelProvider = {
      ...baseProvider,
      id: 'amazon-bedrock',
      name: 'Amazon Bedrock',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'amazon-bedrock'],
      fields: [],
    }
    const secondDormant: ModelProvider = {
      ...dormant,
      id: 'openai',
      name: 'OpenAI',
      settingsPath: ['providers', 'openai'],
      fields: [
        { key: 'apiKeyEnv', label: 'API key', secret: true, required: false, writable: true },
        {
          key: 'api',
          label: 'API protocol',
          secret: false,
          required: true,
          enumValues: ['openai-completions', 'anthropic-messages'],
          value: 'openai-completions',
        },
      ],
    }
    const snapshot: DshSettingsSnapshot = {
      ...dshSettingsFixture(),
      values: { ...dshSettingsFixture().values, 'llm-pi-ai': { providers: {} } },
    }
    const onMutateDshSettings = vi.fn().mockResolvedValue(undefined)
    const onConfigureSecret = vi.fn().mockResolvedValue(true)
    renderDrawer({
      providers: [baseProvider, wholeSection, dormant, secondDormant],
      onMutateDshSettings,
      onConfigureSecret,
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    const addProvider = await screen.findByRole<HTMLButtonElement>('button', { name: 'Add provider' })
    expect(addProvider.disabled).toBe(false)
    expect(screen.queryByRole('tab', { name: 'Custom provider' })).toBeNull()
    fireEvent.click(addProvider)

    const tabs = screen.getByRole('tablist', { name: 'Add provider' })
    const catalogTab = within(tabs).getByRole('tab', { name: 'Add provider', selected: true })
    expect(document.activeElement).toBe(catalogTab)

    fireEvent.keyDown(catalogTab, { key: 'ArrowRight' })
    const customTab = within(tabs).getByRole('tab', { name: 'Custom provider', selected: true })
    expect(document.activeElement).toBe(customTab)
    const customCard = screen.getByRole('tabpanel', { name: 'Custom provider' })
    fireEvent.change(within(customCard).getByRole('textbox', { name: 'Provider ID' }), {
      target: { value: 'gateway' },
    })

    const pointer = { pointerId: 1, pointerType: 'touch', isPrimary: true }
    fireEvent.pointerDown(tabs, { ...pointer, clientX: 60, clientY: 20 })
    fireEvent.pointerUp(tabs, { ...pointer, clientX: 65, clientY: 120 })
    expect(customTab.getAttribute('aria-selected')).toBe('true')
    fireEvent.pointerDown(tabs, { ...pointer, clientX: 60, clientY: 20 })
    fireEvent.pointerUp(tabs, { ...pointer, clientX: 140, clientY: 22 })
    expect(catalogTab.getAttribute('aria-selected')).toBe('true')
    expect(screen.queryByRole('tabpanel', { name: 'Custom provider' })).toBeNull()
    fireEvent.pointerDown(tabs, { ...pointer, clientX: 140, clientY: 20 })
    fireEvent.pointerUp(tabs, { ...pointer, clientX: 60, clientY: 22 })
    expect(customTab.getAttribute('aria-selected')).toBe('true')
    expect(within(customCard).getByRole('textbox', { name: 'Provider ID' })).toHaveProperty(
      'value',
      'gateway',
    )
    fireEvent.click(catalogTab)
    fireEvent.wheel(tabs, { deltaX: 25 })
    fireEvent.wheel(tabs, { deltaX: 25 })
    expect(customTab.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(catalogTab)

    const card = screen.getByRole('tabpanel', { name: 'Add provider' })
    const selector = within(card).getByRole('button', { name: 'Provider: DeepSeek' })
    fireEvent.click(selector)
    expect(within(card).getAllByRole('option')).toHaveLength(3)
    fireEvent.click(within(card).getByRole('option', { name: 'OpenAI' }))
    expect(screen.getByRole('button', { name: 'Provider: OpenAI' })).toBeDefined()
    fireEvent.change(within(card).getByLabelText('API key'), { target: { value: 'fixture-key' } })
    expect(onConfigureSecret).not.toHaveBeenCalled()
    fireEvent.click(within(card).getByRole('button', { name: 'Add' }))
    await waitFor(() =>
      expect(onMutateDshSettings).toHaveBeenCalledWith(
        'llm-pi-ai',
        [{ op: 'set', path: ['providers', 'openai'], value: {} }],
        7,
      ),
    )
    await waitFor(() =>
      expect(onConfigureSecret).toHaveBeenCalledExactlyOnceWith('openai', 'apiKeyEnv', 'fixture-key'),
    )
    expect(onMutateDshSettings.mock.invocationCallOrder[0]).toBeLessThan(
      onConfigureSecret.mock.invocationCallOrder[0] ?? 0,
    )

    fireEvent.click(await screen.findByRole('button', { name: 'Add provider' }))
    const reopenedCard = screen.getByRole('tabpanel', { name: 'Add provider' })
    fireEvent.click(within(reopenedCard).getByRole('button', { name: 'Cancel' }))
    expect(onMutateDshSettings).toHaveBeenCalledTimes(1)
  })

  it('does not render the provider directory before the settings join is ready', () => {
    const dormant: ModelProvider = {
      ...baseProvider,
      id: 'amazon-bedrock',
      name: 'amazon-bedrock',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'amazon-bedrock'],
    }
    renderDrawer({
      providers: [dormant],
      onLoadDshSettings: vi.fn(() => new Promise<DshSettingsSnapshot>(() => undefined)),
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(screen.getByText(/Loading DSH settings/)).toBeDefined()
    expect(screen.queryByText('amazon-bedrock')).toBeNull()
  })

  it('lets the user retry DSH settings after the initial read fails', async () => {
    const onLoadDshSettings = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(dshSettingsFixture())
    renderDrawer({ onLoadDshSettings }, true)

    expect(await screen.findByText(/Could not load DSH preferences/)).toBeDefined()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
    expect(await screen.findByRole('group', { name: 'Enter while running' })).toBeDefined()
  })

  it('configures a secret and refreshes the catalog afterwards', async () => {
    const onConfigureSecret = vi.fn().mockResolvedValue(true)
    const onRefreshCatalog = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ onConfigureSecret, onRefreshCatalog })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Configure' }))
    await waitFor(() => expect(onConfigureSecret).toHaveBeenCalledWith('deepseek', 'apiKeyEnv'))
    await waitFor(() => expect(onRefreshCatalog).toHaveBeenCalled())
  })

  it('replaces a configured API key in a masked dialog and discards cancelled input', async () => {
    const providers: readonly ModelProvider[] = [
      {
        ...baseProvider,
        fields: baseProvider.fields.map((field) =>
          field.secret ? { ...field, value: '[configured]' } : field,
        ),
      },
    ]
    const onConfigureSecret = vi.fn().mockResolvedValue(true)
    const onRefreshCatalog = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ providers, onConfigureSecret, onRefreshCatalog })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    const trigger = await screen.findByRole('button', { name: 'Replace' })
    const title = 'Replace API key for DeepSeek'
    fireEvent.click(trigger)
    const dialog = screen.getByRole('dialog', { name: title })
    const field = within(dialog).getByLabelText<HTMLInputElement>('New API key')
    expect(document.activeElement).toBe(field)
    expect(field.type).toBe('password')
    expect(field.value).toBe('')
    fireEvent.change(field, { target: { value: 'discarded-test-key' } })
    fireEvent.keyDown(field, { key: 'Escape' })
    expect(screen.queryByRole('dialog', { name: title })).toBeNull()
    expect(document.activeElement).toBe(trigger)
    expect(onConfigureSecret).not.toHaveBeenCalled()

    fireEvent.click(trigger)
    const reopened = screen.getByRole('dialog', { name: title })
    const reopenedField = within(reopened).getByLabelText<HTMLInputElement>('New API key')
    expect(reopenedField.value).toBe('')
    fireEvent.change(reopenedField, { target: { value: 'test-replacement-key' } })
    fireEvent.click(within(reopened).getByRole('button', { name: 'Replace' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: title })).toBeNull())
    expect(onConfigureSecret).toHaveBeenCalledExactlyOnceWith('deepseek', 'apiKeyEnv', 'test-replacement-key')
    expect(onRefreshCatalog).toHaveBeenCalledOnce()
  })

  it('edits a schema-advertised model list and imports discovered models', async () => {
    const provider: ModelProvider = {
      ...baseProvider,
      id: 'openai',
      name: 'OpenAI',
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
      fields: [
        {
          key: 'baseURL',
          label: 'Base URL',
          secret: false,
          required: false,
          value: 'https://api.deepseek.com',
        },
      ],
    }
    const fixture = dshSettingsFixture()
    const snapshot: DshSettingsSnapshot = {
      ...fixture,
      schema: {
        ...fixture.schema,
        fields: [
          ...fixture.schema.fields,
          {
            path: 'llm-pi-ai.providers.openai.models',
            label: 'models',
            type: 'array',
            required: false,
            restartRequired: false,
          },
        ],
      },
      values: {
        ...fixture.values,
        'llm-pi-ai': {
          providers: {
            openai: {
              models: [{ id: 'local-chat', name: 'Local Chat', inputModalities: ['text', 'image'] }],
            },
          },
        },
      },
    }
    const onDiscoverModels = vi
      .fn()
      .mockResolvedValue([{ id: 'remote-chat', label: 'Remote Chat', contextWindow: 64_000 }])
    const onMutateDshSettings = vi.fn().mockResolvedValue(undefined)
    renderDrawer({
      providers: [provider],
      onDiscoverModels,
      onMutateDshSettings,
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
    })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const editor = screen.getAllByRole('region', { name: 'Configured model list' })[0]!
    expect(editor).toBeDefined()
    fireEvent.click(within(editor).getByRole('button', { name: 'Get available models' }))
    await waitFor(() =>
      expect(onDiscoverModels).toHaveBeenCalledWith({
        settingsNamespace: 'llm-pi-ai',
        providerId: 'openai',
        baseUrl: 'https://api.deepseek.com',
      }),
    )
    const picker = await screen.findByRole('dialog', { name: 'Available models' })
    fireEvent.click(within(picker).getByRole('button', { name: 'Add selected' }))
    expect(
      screen.getAllByRole('textbox').some((input) => (input as HTMLInputElement).value === 'remote-chat'),
    ).toBe(true)
    fireEvent.change(screen.getByRole('textbox', { name: /^API URL/u }), {
      target: { value: 'https://gateway.example/v1' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(onMutateDshSettings).toHaveBeenCalledWith(
        'llm-pi-ai',
        [
          { op: 'set', path: ['providers', 'openai', 'baseURL'], value: 'https://gateway.example/v1' },
          {
            op: 'set',
            path: ['providers', 'openai', 'models'],
            value: [
              { id: 'local-chat', name: 'Local Chat', inputModalities: ['text', 'image'] },
              { id: 'remote-chat', name: 'Remote Chat', contextWindow: 64_000 },
            ],
          },
        ],
        7,
      ),
    )
  })

  it('offers a dashed custom-provider card from a dynamic settings path', async () => {
    const provider: ModelProvider = {
      ...baseProvider,
      id: 'openai',
      fields: [
        ...baseProvider.fields,
        {
          key: 'api',
          label: 'API protocol',
          secret: false,
          required: true,
          enumValues: ['openai-completions', 'anthropic-messages'],
          value: 'openai-completions',
        },
      ],
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
    }
    const fixture = dshSettingsFixture()
    const snapshot: DshSettingsSnapshot = {
      ...fixture,
      schema: {
        ...fixture.schema,
        fields: [
          ...fixture.schema.fields,
          {
            path: 'llm-pi-ai.providers.openai.models',
            label: 'models',
            type: 'array',
            required: false,
            restartRequired: false,
          },
        ],
      },
      values: {
        ...fixture.values,
        'llm-pi-ai': { providers: { openai: { api: 'openai-completions', models: [] } } },
      },
    }
    const onCreateCustomProvider = vi.fn().mockResolvedValue({
      profileCommitted: true,
      credentialConfigured: false,
    })
    renderDrawer({
      providers: [provider],
      onCreateCustomProvider,
      onLoadDshSettings: vi.fn().mockResolvedValue(snapshot),
    })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add provider' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Custom provider' }))
    const card = screen.getByRole('region', { name: 'Add custom provider' })
    expect(within(card).queryByRole('combobox')).toBeNull()
    const apiMenu = within(card).getByRole('button', { name: 'API protocol: openai-completions' })
    fireEvent.click(apiMenu)
    expect(within(card).getByRole('listbox', { name: 'API protocol' })).toBeDefined()
    fireEvent.click(within(card).getByRole('option', { name: 'openai-completions' }))
    fireEvent.change(within(card).getByRole('textbox', { name: 'Provider ID' }), {
      target: { value: 'gateway' },
    })
    fireEvent.change(within(card).getByRole('textbox', { name: 'API URL' }), {
      target: { value: 'http://127.0.0.1:9000/v1' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Add model' }))
    fireEvent.change(within(card).getByRole('textbox', { name: 'Model ID' }), {
      target: { value: 'gateway-chat' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Save provider' }))
    await waitFor(() =>
      expect(onCreateCustomProvider).toHaveBeenCalledWith(
        {
          settingsNamespace: 'llm-pi-ai',
          collectionPath: ['providers'],
          providerId: 'gateway',
          api: 'openai-completions',
          baseUrl: 'http://127.0.0.1:9000/v1',
          models: [{ id: 'gateway-chat' }],
          expectedRevision: 7,
        },
        expect.stringMatching(/^[a-f\d-]{36}$/u),
        '',
      ),
    )
    // A committed create closes the shared panel after the save settles.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Add custom provider' })).toBeNull())
  })

  it('submits the same draft and key after a committed custom profile reports a key failure', async () => {
    const provider: ModelProvider = {
      ...baseProvider,
      id: 'openai',
      fields: [
        ...baseProvider.fields,
        {
          key: 'api',
          label: 'API protocol',
          secret: false,
          required: true,
          enumValues: ['openai-completions'],
          value: 'openai-completions',
        },
      ],
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
    }
    const onCreateCustomProvider = vi
      .fn()
      .mockResolvedValueOnce({
        profileCommitted: true,
        credentialConfigured: false,
        credentialError: 'The API key could not be stored. Try again from the provider row.',
      })
      .mockResolvedValueOnce({ profileCommitted: true, credentialConfigured: true })
    const onConfigureSecret = vi.fn().mockResolvedValue(true)
    renderDrawer({ providers: [provider], onCreateCustomProvider, onConfigureSecret })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add provider' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Custom provider' }))
    const card = screen.getByRole('region', { name: 'Add custom provider' })
    fireEvent.change(within(card).getByRole('textbox', { name: 'Provider ID' }), {
      target: { value: 'gateway' },
    })
    fireEvent.change(within(card).getByRole('textbox', { name: 'API URL' }), {
      target: { value: 'http://127.0.0.1:9000/v1' },
    })
    fireEvent.change(within(card).getByLabelText('API key'), { target: { value: 'fixture-key' } })
    fireEvent.click(within(card).getByRole('button', { name: 'Add model' }))
    fireEvent.change(within(card).getByRole('textbox', { name: 'Model ID' }), {
      target: { value: 'gateway-chat' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Save provider' }))

    const retry = await within(card).findByRole('button', { name: 'Retry saving API key' })
    expect(onCreateCustomProvider).toHaveBeenCalledOnce()
    fireEvent.click(retry)

    await waitFor(() => expect(onCreateCustomProvider).toHaveBeenCalledTimes(2))
    expect(onCreateCustomProvider.mock.calls[1]).toEqual(onCreateCustomProvider.mock.calls[0])
    expect(onConfigureSecret).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Add custom provider' })).toBeNull())
  })

  it('does not repeat a committed custom profile when catalog refresh fails', async () => {
    const provider: ModelProvider = {
      ...baseProvider,
      id: 'openai',
      fields: [
        ...baseProvider.fields,
        {
          key: 'api',
          label: 'API protocol',
          secret: false,
          required: true,
          enumValues: ['openai-completions'],
          value: 'openai-completions',
        },
      ],
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
    }
    const onCreateCustomProvider = vi.fn().mockResolvedValue({
      profileCommitted: true,
      credentialConfigured: false,
    })
    const onRefreshCatalog = vi.fn().mockRejectedValue(new Error('catalog refresh unavailable'))
    renderDrawer({ providers: [provider], onCreateCustomProvider, onRefreshCatalog })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add provider' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Custom provider' }))
    const card = screen.getByRole('region', { name: 'Add custom provider' })
    fireEvent.change(within(card).getByRole('textbox', { name: 'Provider ID' }), {
      target: { value: 'gateway' },
    })
    fireEvent.change(within(card).getByRole('textbox', { name: 'API URL' }), {
      target: { value: 'http://127.0.0.1:9000/v1' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Add model' }))
    fireEvent.change(within(card).getByRole('textbox', { name: 'Model ID' }), {
      target: { value: 'gateway-chat' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'Save provider' }))

    await waitFor(() => expect(onCreateCustomProvider).toHaveBeenCalledOnce())
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Add custom provider' })).toBeNull())
    expect(screen.getByText('catalog refresh unavailable')).toBeDefined()
  })

  it('clears a saved credential only after confirmation and offers a retry on failure', async () => {
    const configured: readonly ModelProvider[] = [
      {
        ...baseProvider,
        fields: [
          {
            key: 'apiKeyEnv',
            label: 'API key',
            secret: true,
            required: true,
            writable: true,
            value: '[configured]',
          },
        ],
      },
    ]
    const onRemoveSecret = vi
      .fn()
      .mockRejectedValueOnce(new Error('Credential unavailable'))
      .mockResolvedValue(undefined)
    const onUnsetDshSetting = vi.fn().mockResolvedValue(undefined)
    renderDrawer({ providers: configured, onRemoveSecret, onUnsetDshSetting })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(await screen.findByText('Configured')).toBeDefined()
    expect(await screen.findByRole('button', { name: 'Replace' })).toBeDefined()
    const trigger = await screen.findByRole('button', { name: 'Clear DeepSeek API key' })
    fireEvent.click(trigger)
    const dialog = screen.getByRole('alertdialog', { name: 'Clear credential' })
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' })
    expect(document.activeElement).toBe(cancel)
    expect(onRemoveSecret).not.toHaveBeenCalled()
    fireEvent.click(cancel)
    expect(document.activeElement).toBe(trigger)
    expect(onRemoveSecret).not.toHaveBeenCalled()

    fireEvent.click(trigger)
    const reopened = screen.getByRole('alertdialog', { name: 'Clear credential' })
    fireEvent.click(within(reopened).getByRole('button', { name: 'Clear' }))
    expect((await within(reopened).findByRole('alert')).textContent).toBe('Credential unavailable')
    await waitFor(() => {
      expect(within(reopened).getByRole<HTMLButtonElement>('button', { name: 'Clear' }).disabled).toBe(false)
    })
    fireEvent.click(within(reopened).getByRole('button', { name: 'Clear' }))

    await waitFor(() => expect(screen.queryByRole('alertdialog', { name: 'Clear credential' })).toBeNull())
    expect(onRemoveSecret.mock.calls).toEqual([
      ['deepseek', 'apiKeyEnv'],
      ['deepseek', 'apiKeyEnv'],
    ])
    expect(onUnsetDshSetting).not.toHaveBeenCalled()
  })

  it('keeps an environment-shadowed credential visible but disables replacement and removal', async () => {
    const configured: readonly ModelProvider[] = [
      {
        ...baseProvider,
        fields: [
          {
            key: 'apiKeyEnv',
            label: 'API key',
            secret: true,
            required: true,
            writable: false,
            value: '[configured]',
          },
        ],
      },
    ]
    renderDrawer({ providers: configured })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))

    expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Replace' })).disabled).toBe(true)
    expect(
      (await screen.findByRole<HTMLButtonElement>('button', { name: 'Clear DeepSeek API key' })).disabled,
    ).toBe(true)
  })

  it('switches to the plugins tab and reads the read-only inventory', async () => {
    const onLoadPluginInventory = vi.fn().mockResolvedValue({
      entries: [
        {
          entryId: 'ui-settings',
          moduleName: '@deepseek-ai/dsh-client-ui-settings',
          enabled: true,
          fiberPhase: 'active',
        },
      ],
    })
    const featureRequest = <T,>(): Promise<T> =>
      Promise.resolve({ kind: 'plugin.bundles', available: true, bundles: [], plugins: [] } as T)
    renderDrawer({ onLoadPluginInventory, featureRequest })
    fireEvent.click(screen.getByRole('tab', { name: 'Plugins' }))
    const addPlugin = await screen.findByRole('button', { name: 'Add plugin' })
    expect(addPlugin.getAttribute('aria-expanded')).toBe('false')
    expect(onLoadPluginInventory).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText('Advanced settings'))
    await waitFor(() => expect(onLoadPluginInventory).toHaveBeenCalled())
    await waitFor(() => expect(screen.getByRole('region', { name: 'Global plugins' })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Global plugins' }))
    await waitFor(() => expect(screen.getByText('ui-settings')).toBeDefined())
    fireEvent.change(
      within(screen.getByRole('region', { name: 'Plugin list' })).getByRole('searchbox', {
        name: 'Search plugins',
      }),
      {
        target: { value: 'ui-settings' },
      },
    )
    fireEvent.click(screen.getByRole('tab', { name: 'General' }))
    expect(screen.queryByRole('searchbox', { name: 'Search plugins' })).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Plugins' }))
    expect(
      within(screen.getByRole('region', { name: 'Plugin list' })).getByRole('searchbox', {
        name: 'Search plugins',
      }),
    ).toHaveProperty('value', 'ui-settings')
    expect(screen.getByText('ui-settings')).toBeDefined()
    expect(onLoadPluginInventory).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape', () => {
    const onOpenChange = vi.fn()
    renderDrawer({ onOpenChange })
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onOpenChange).toHaveBeenCalledWith(false)
  })

  it('keeps the drawer open when Escape only dismisses a provider dropdown', async () => {
    const provider: ModelProvider = {
      ...baseProvider,
      id: 'openai',
      fields: [
        ...baseProvider.fields,
        {
          key: 'api',
          label: 'API protocol',
          secret: false,
          required: true,
          enumValues: ['openai-completions', 'anthropic-messages'],
          value: 'openai-completions',
        },
      ],
      settingsNs: 'llm-pi-ai',
      settingsPath: ['providers', 'openai'],
    }
    const onOpenChange = vi.fn()
    renderDrawer({ providers: [provider], onOpenChange })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add provider' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Custom provider' }))
    const card = screen.getByRole('region', { name: 'Add custom provider' })
    fireEvent.change(within(card).getByRole('textbox', { name: 'Provider ID' }), {
      target: { value: 'gateway' },
    })
    fireEvent.click(within(card).getByRole('button', { name: 'API protocol: openai-completions' }))
    expect(within(card).getByRole('listbox', { name: 'API protocol' })).toBeDefined()

    fireEvent.keyDown(within(card).getByRole('option', { name: 'openai-completions' }), {
      key: 'Escape',
    })

    expect(screen.queryByRole('listbox', { name: 'API protocol' })).toBeNull()
    expect(onOpenChange).not.toHaveBeenCalled()
    const reopened = screen.getByRole('region', { name: 'Add custom provider' })
    expect(within(reopened).getByRole('textbox', { name: 'Provider ID' })).toHaveProperty('value', 'gateway')
  })

  it('lets a preset modal consume Escape so the drawer underneath stays open', async () => {
    const onOpenChange = vi.fn()
    const onLoadPresetRoster = vi.fn().mockResolvedValue({
      presets: [{ id: 'standard', trust: 'system' as const, isDefault: true, name: 'Standard' }],
      authorable: true,
      hasDocument: true,
    })
    renderDrawer({ onOpenChange, onLoadPresetRoster })
    await screen.findByRole('group', { name: 'Appearance' })
    fireEvent.click(screen.getByRole('tab', { name: 'Presets' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Copy preset: Standard' }))
    expect(screen.getByRole('dialog', { name: 'Copy preset' })).toBeDefined()

    fireEvent.keyDown(document, { key: 'Escape' })

    // The modal is the innermost layer: one Escape closes it and stops there.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Copy preset' })).toBeNull())
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog', { name: 'Settings' })).toBeDefined()
  })

  it('takes focus into the provider removal confirmation and gives it back to the row', async () => {
    const customProvider: ModelProvider = {
      id: 'my-llm',
      name: 'My LLM',
      kind: 'remote',
      configurable: true,
      settingsNs: 'llm-my-llm',
      settingsPath: ['my-llm'],
      fields: [],
    }
    const fixture = dshSettingsFixture()
    const removable: DshSettingsSnapshot = {
      ...fixture,
      schema: {
        ...fixture.schema,
        namespaces: [
          ...fixture.schema.namespaces,
          { ns: 'llm-my-llm', applies: 'live', revision: 1, userFields: [], secrets: [] },
        ],
      },
      values: { ...fixture.values, 'llm-my-llm': { 'my-llm': { api: 'openai-completions' } } },
    }
    renderDrawer({
      providers: [customProvider],
      models: [],
      onLoadDshSettings: vi.fn().mockResolvedValue(removable),
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    const edit = await screen.findByRole('button', { name: 'Edit' })
    fireEvent.click(edit)
    fireEvent.click(screen.getByRole('button', { name: 'Collapse', expanded: true }))
    expect(screen.getByRole('button', { name: 'Edit', expanded: false })).toBe(edit)

    const trigger = await screen.findByRole('button', { name: 'Remove provider' })
    trigger.focus()
    fireEvent.click(trigger)

    const dialog = screen.getByRole('alertdialog', { name: 'Remove provider' })
    expect(dialog.contains(document.activeElement)).toBe(true)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('alertdialog', { name: 'Remove provider' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('keeps the keyboard where the user put it while settings load and the host re-renders', async () => {
    let settle: ((value: ExtensionSettingsSummary) => void) | undefined
    const onLoadSettings = vi.fn(
      () =>
        new Promise<ExtensionSettingsSummary>((resolve) => {
          settle = resolve
        }),
    )
    const view = renderDrawer({ onLoadSettings })
    const tab = screen.getByRole('tab', { name: 'Models' })
    tab.focus()
    expect(document.activeElement).toBe(tab)

    // The drawer takes the keyboard once, when it opens. The settings answer
    // lands later and the App keeps re-rendering behind it (a streamed token, a
    // session event, a fresh callback identity) — none of that may move the
    // keyboard the user has since placed on a control of their own choosing.
    await act(async () => {
      settle?.(settingsFixture())
      await Promise.resolve()
    })
    expect(document.activeElement).toBe(tab)

    view.rerender(drawerElement({ onLoadSettings: () => Promise.resolve(settingsFixture()) }))
    expect(document.activeElement).toBe(tab)
  })

  it('returns focus to the opener when the drawer closes', () => {
    const opener = document.createElement('button')
    opener.textContent = 'Open settings'
    document.body.append(opener)
    opener.focus()

    const onOpenChange = vi.fn()
    try {
      const view = renderDrawer({ onOpenChange })
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Close settings' }))

      fireEvent.click(screen.getByRole('button', { name: 'Close settings' }))
      expect(onOpenChange).toHaveBeenCalledWith(false)

      view.rerender(drawerElement({ open: false, onOpenChange }))
      expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
      expect(document.activeElement).toBe(opener)
    } finally {
      opener.remove()
    }
  })

  it('renders nothing when closed', () => {
    renderDrawer({ open: false })
    expect(screen.queryByRole('dialog', { name: 'Settings' })).toBeNull()
  })

  it('re-reads DSH settings on every open instead of showing the stale snapshot', async () => {
    const first = dshSettingsFixture()
    const second: DshSettingsSnapshot = {
      ...first,
      values: { ...first.values, permission: { defaultPreset: 'read-only' } },
    }
    const onLoadDshSettings = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second)
    const view = render(drawerElement({ onLoadDshSettings }))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    expect(screen.getByRole('button', { name: 'Permission: Workspace Write' })).toBeDefined()

    view.rerender(drawerElement({ open: false, onLoadDshSettings }))
    view.rerender(drawerElement({ open: true, onLoadDshSettings }))

    // The settings changed elsewhere while the drawer was closed: until the
    // re-read lands, the reopened drawer shows its loading state rather than
    // the stale snapshot, and no row control can be touched in between.
    expect(screen.getByText('Loading DSH settings…')).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Permission' })).toBeNull()

    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    expect(onLoadDshSettings).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: 'Permission: Read Only' })).toBeDefined()
    expect(screen.queryByRole('button', { name: 'Permission: Workspace Write' })).toBeNull()
  })

  it('ignores a snapshot read that lands after the drawer closed and re-reads on reopen', async () => {
    const initial = dshSettingsFixture()
    const externallyChanged: DshSettingsSnapshot = {
      ...initial,
      values: { ...initial.values, permission: { defaultPreset: 'read-only' } },
    }
    let resolveFollowUpRead: ((snapshot: DshSettingsSnapshot) => void) | undefined
    let resolveReopenRead: ((snapshot: DshSettingsSnapshot) => void) | undefined
    const onLoadDshSettings = vi
      .fn()
      .mockResolvedValueOnce(initial) // the open that started the save
      .mockImplementationOnce(
        () =>
          new Promise<DshSettingsSnapshot>((resolve) => {
            resolveFollowUpRead = resolve
          }),
      ) // the save's follow-up read, still pending at close
      .mockImplementationOnce(
        () =>
          new Promise<DshSettingsSnapshot>((resolve) => {
            resolveReopenRead = resolve
          }),
      )
    const onUpdateDshSetting = vi.fn().mockResolvedValue(undefined)
    const view = renderDrawer({ onLoadDshSettings, onUpdateDshSetting })
    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Permission: Workspace Write' }))
    fireEvent.click(screen.getByRole('option', { name: 'Read Only' }))
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))

    // Close with the save's follow-up read in flight, then let it finish: it
    // belongs to a session that already ended, so it must not mark the stale
    // snapshot as ready and fresh again.
    view.rerender(drawerElement({ open: false, onLoadDshSettings, onUpdateDshSetting }))
    await act(async () => {
      resolveFollowUpRead?.(initial)
      await Promise.resolve()
    })

    // Reopening must show the loading state and offer nothing to write until
    // the fresh read (which now sees an externally changed value) lands.
    view.rerender(drawerElement({ open: true, onLoadDshSettings, onUpdateDshSetting }))
    expect(screen.getByText('Loading DSH settings…')).toBeDefined()
    expect(screen.queryByRole('group', { name: 'Permission' })).toBeNull()

    await act(async () => {
      resolveReopenRead?.(externallyChanged)
      await Promise.resolve()
    })
    expect(await screen.findByRole('group', { name: 'Permission' })).toBeDefined()
    expect(screen.getByRole('button', { name: 'Permission: Read Only' })).toBeDefined()
    expect(onUpdateDshSetting).toHaveBeenCalledTimes(1)
  })

  it('defers external auxiliary refresh while editing a provider and reloads once editing closes', async () => {
    const editableProvider: ModelProvider = {
      ...baseProvider,
      settingsNs: 'llm-deepseek',
      settingsPath: [],
    }
    const base = dshSettingsFixture()
    const makeSnapshot = (slotModel: 'primary' | 'auxiliary'): DshSettingsSnapshot => ({
      schema: {
        ...base.schema,
        namespaces: [
          ...base.schema.namespaces,
          { ns: 'llm-deepseek', applies: 'live', revision: 4, userFields: [], secrets: [] },
          { ns: 'auxiliary-model', applies: 'live', revision: 5, userFields: [], secrets: [] },
          { ns: 'auxiliary-model-title', applies: 'live', revision: 6, userFields: [], secrets: [] },
        ],
        auxiliary: {
          automatic: 'primary',
          slots: [
            {
              namespace: 'auxiliary-model-title',
              en: 'Title',
              zh: '标题',
              defaultModel: 'primary',
              defaultEffort: 'lowest',
            },
          ],
        },
      },
      values: {
        ...base.values,
        'llm-deepseek': { baseURL: 'https://api.deepseek.com' },
        'auxiliary-model-title': { model: slotModel },
      },
    })
    const listeners = new Set<
      Parameters<NonNullable<Parameters<typeof SettingsDrawer>[0]['subscribeFeature']>>[0]
    >()
    const subscribeFeature: NonNullable<Parameters<typeof SettingsDrawer>[0]['subscribeFeature']> = (
      listener,
    ) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    const onLoadDshSettings = vi
      .fn()
      .mockResolvedValueOnce(makeSnapshot('primary'))
      .mockResolvedValueOnce(makeSnapshot('auxiliary'))

    renderDrawer({
      providers: [editableProvider],
      onLoadDshSettings,
      subscribeFeature,
    })

    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Title: Conversation model' })).toBeDefined(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }))
    const baseUrlInput = screen.getByLabelText<HTMLInputElement>(/^API URL/u)
    fireEvent.change(baseUrlInput, { target: { value: 'https://proxy.example.com' } })

    act(() => {
      for (const listener of listeners) {
        listener({
          type: 'feature.event',
          name: 'auxiliary.invalidated',
          identity: {
            backendInstanceId: 'backend-1',
            connectionGeneration: 1,
            stream: 'local',
            localSeq: 1,
          },
        })
      }
    })

    // Editing remains uninterrupted and no reload starts while the form is open.
    expect(onLoadDshSettings).toHaveBeenCalledTimes(1)
    expect(baseUrlInput.disabled).toBe(false)
    expect(baseUrlInput.value).toBe('https://proxy.example.com')
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Title: Conversation model' }).disabled,
    ).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(onLoadDshSettings).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Title: Shared auxiliary model' })).toBeDefined(),
    )
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Title: Shared auxiliary model' }).disabled,
    ).toBe(false)
  })

  it('refreshes auxiliary settings on external invalidation without marking general settings stale', async () => {
    const base = dshSettingsFixture()
    const makeSnapshot = (slotModel: 'primary' | 'auxiliary'): DshSettingsSnapshot => ({
      schema: {
        ...base.schema,
        namespaces: [
          ...base.schema.namespaces,
          { ns: 'auxiliary-model', applies: 'live', revision: 5, userFields: [], secrets: [] },
          { ns: 'auxiliary-model-title', applies: 'live', revision: 6, userFields: [], secrets: [] },
        ],
        auxiliary: {
          automatic: 'primary',
          slots: [
            {
              namespace: 'auxiliary-model-title',
              en: 'Title',
              zh: '标题',
              defaultModel: 'primary',
              defaultEffort: 'lowest',
            },
          ],
        },
      },
      values: {
        ...base.values,
        'auxiliary-model-title': { model: slotModel },
      },
    })
    const listeners = new Set<
      Parameters<NonNullable<Parameters<typeof SettingsDrawer>[0]['subscribeFeature']>>[0]
    >()
    const subscribeFeature: NonNullable<Parameters<typeof SettingsDrawer>[0]['subscribeFeature']> = (
      listener,
    ) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
    let resolveReload: ((snapshot: DshSettingsSnapshot) => void) | undefined
    const onLoadDshSettings = vi
      .fn()
      .mockResolvedValueOnce(makeSnapshot('primary'))
      .mockImplementationOnce(
        () =>
          new Promise<DshSettingsSnapshot>((resolve) => {
            resolveReload = resolve
          }),
      )

    renderDrawer({
      onLoadDshSettings,
      subscribeFeature,
    })

    await waitFor(() => expect(screen.getByRole('group', { name: 'Permission' })).toBeDefined())
    act(() => {
      for (const listener of listeners) {
        listener({
          type: 'feature.event',
          name: 'auxiliary.invalidated',
          identity: {
            backendInstanceId: 'backend-1',
            connectionGeneration: 1,
            stream: 'local',
            localSeq: 2,
          },
        })
      }
    })

    // General settings stay writable and do not flash a stale-revision warning.
    expect(
      screen.getByRole<HTMLButtonElement>('button', { name: 'Permission: Workspace Write' }).disabled,
    ).toBe(false)
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()

    await act(async () => {
      resolveReload?.(makeSnapshot('auxiliary'))
      await Promise.resolve()
    })
    fireEvent.click(screen.getByRole('tab', { name: 'Models' }))
    expect(await screen.findByRole('button', { name: 'Title: Shared auxiliary model' })).toBeDefined()
  })
})
