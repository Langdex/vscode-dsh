// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useMemo, useState, type ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FeatureRequest } from '@dsh-vscode/webview-protocol'
import {
  PluginInstallRecoveryController,
  type PluginInstallRecoveryState,
} from '../../app/plugin-install-recovery.js'
import { translate } from '../../i18n.js'
import { selectBundleUpdate, resultText, updateResultText } from './optional-bundle-model.js'
import { OptionalBundleManager, type OptionalBundleManagerProps } from './OptionalBundleManager.js'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const bundle = {
  name: '@dsh-community/review-layer',
  title: { en: 'Review layer', zh: '审查层' },
  description: { en: 'Reviews a proposed change.' },
  enabled: false,
  installed: true,
  optional: true,
  removable: true,
  rows: [
    { rowId: 'review', moduleName: '@dsh-community/review-layer/review', entryId: 'review:entry' },
    {
      rowId: 'help',
      moduleName: '@dsh-community/review-layer/help',
      entryId: 'help:entry',
      meta: { title: { en: 'Help plugin' }, description: { en: 'Creates release notes.' } },
    },
  ],
  overrides: [],
} as const

const plugin = {
  entryId: 'review:entry',
  moduleName: '@dsh-community/review-layer/review',
  meta: { title: { en: 'Review plugin' } },
  enabled: true,
  fiberPhase: 'active',
} as const

const standalonePlugin = {
  entryId: 'standalone:entry',
  moduleName: '@dsh-community/standalone',
  meta: { title: { en: 'Standalone plugin' } },
  enabled: true,
  fiberPhase: null,
} as const

const helpPlugin = {
  entryId: 'help:entry',
  moduleName: '@dsh-community/review-layer/help',
  meta: { title: { en: 'Help plugin' }, description: { en: 'Creates release notes.' } },
  enabled: false,
  fiberPhase: null,
} as const

const snapshot = {
  available: true,
  bundles: [bundle],
  plugins: [plugin, helpPlugin, standalonePlugin],
} as const

const registries = {
  registry: 'https://registry.example.test/',
  fallbackRegistries: ['https://mirror.example.test/'],
  resolved: 'https://registry.example.test/',
} as const

const autoReviewName = '@deepseek-ai/dsh-experimental-auto-review'
const autoReviewBundle = {
  name: autoReviewName,
  version: '0.1.7-rc.2',
  enabled: false,
  installed: false,
  optional: true,
  removable: false,
  rows: [{ rowId: 'auto-review', moduleName: autoReviewName }],
  overrides: [],
} as const

interface MountedManager {
  readonly requests: FeatureRequest[]
  readonly render: ReturnType<typeof render>
}

function ManagerHarness(props: {
  readonly featureRequest: OptionalBundleManagerProps['featureRequest']
  readonly revision?: number
  readonly installProgress?: OptionalBundleManagerProps['installProgress']
}): ReactElement {
  const [installOperation, setInstallOperation] = useState<PluginInstallRecoveryState>()
  const controller = useMemo(() => {
    let id = 0
    return new PluginInstallRecoveryController({
      featureRequest: props.featureRequest,
      requestId: () => `plugin-test-request-${++id}`,
      onStateChange: setInstallOperation,
    })
  }, [props.featureRequest])
  return (
    <OptionalBundleManager
      {...(props.revision === undefined ? {} : { revision: props.revision })}
      {...(props.installProgress === undefined ? {} : { installProgress: props.installProgress })}
      {...(installOperation === undefined ? {} : { installOperation })}
      onStartInstall={(input) => controller.start(input)}
      onCancelInstall={() => controller.cancel()}
      onRecoverInstall={() => controller.recover()}
      featureRequest={props.featureRequest}
    />
  )
}

function openSection(): void {
  const toggle = screen.getByRole('button', { name: 'DSH Plugin Manager' })
  if (toggle.getAttribute('aria-expanded') !== 'true') fireEvent.click(toggle)
}

it('installs an official catalog target by name through the existing recovery controller', async () => {
  const missing = {
    ...bundle,
    official: true,
    availability: 'missing',
    installed: false,
    installable: true,
    targetVersion: '0.2.1-alpha.2',
    rows: [],
    overrides: [],
  }
  const { requests } = mountManager((request) =>
    request.type === 'plugin.bundles.list'
      ? { kind: 'plugin.bundles', available: true, bundles: [missing], plugins: [] }
      : defaultResponse(request),
  )
  const install = await screen.findByRole('button', { name: 'Install official bundle 0.2.1-alpha.2' })
  expect(screen.getByRole('button', { name: /Enable.*Review layer/ }).hasAttribute('disabled')).toBe(true)
  fireEvent.click(install)
  await waitFor(() => expect(requests.some((request) => request.type === 'plugin.bundle.install')).toBe(true))
  expect(requests.find((request) => request.type === 'plugin.bundle.install')).toMatchObject({
    payload: { spec: bundle.name, officialBundle: true },
  })
  const request = requests.find((item) => item.type === 'plugin.bundle.install')
  if (request?.type !== 'plugin.bundle.install') throw new Error('Missing official install request')
  expect(typeof request.payload.installRequestId).toBe('string')
})

function mountManager(resolve: (request: FeatureRequest) => unknown = defaultResponse): MountedManager {
  const requests: FeatureRequest[] = []
  const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
    requests.push(request)
    return Promise.resolve().then(() => resolve(request) as T)
  }
  const mounted = render(<ManagerHarness featureRequest={featureRequest} />)
  // The manager panel collapses by default, so a test that touches its body opens it first.
  openSection()
  return { requests, render: mounted }
}

it('shows why a bundle is unavailable on the current platform', async () => {
  mountManager((request) =>
    request.type === 'plugin.bundles.list'
      ? {
          kind: 'plugin.bundles',
          available: true,
          bundles: [{ ...bundle, errorCode: 'unsupported-platform' }],
          plugins: [],
        }
      : defaultResponse(request),
  )
  expect(await screen.findByText(/This plugin does not support this platform/u)).toBeTruthy()
  expect(screen.getByRole('button', { name: /Enable.*Review layer/ }).hasAttribute('disabled')).toBe(true)
})

function defaultResponse(request: FeatureRequest): unknown {
  if (request.type === 'plugin.bundles.list') return { kind: 'plugin.bundles', ...snapshot }
  if (request.type === 'plugin.registries.list')
    return { kind: 'plugin.registries', available: true, registries }
  if (request.type === 'plugin.spec.inspect')
    return {
      kind: 'plugin.inspection',
      inspection: {
        status: 'accepted',
        kind: 'registry',
        name: '@dsh-community/new-plugin',
        version: '2.0.0',
        description: 'A new DSH plugin bundle.',
        bundle: true,
        registry: 'https://mirror.example.test/',
      },
    }
  if (request.type === 'plugin.bundle.install')
    return {
      kind: 'plugin.bundle.changed',
      result: { name: 'new-plugin', changed: true, application: 'applied', stage: 'install' },
    }
  if (request.type === 'plugin.bundle.setEnabled')
    return {
      kind: 'plugin.bundle.changed',
      result: {
        name: request.payload.name,
        changed: true,
        application: 'restart-required',
        enabled: request.payload.enabled,
        stage: 'enable',
      },
    }
  if (request.type === 'plugin.entry.setEnabled')
    return {
      kind: 'plugin.bundle.changed',
      result: {
        name: request.payload.entryId,
        changed: true,
        application: 'applied',
        enabled: request.payload.enabled,
        stage: 'enable',
      },
    }
  if (request.type === 'plugin.bundle.remove')
    return {
      kind: 'plugin.bundle.changed',
      result: { name: request.payload.name, changed: true, application: 'applied', stage: 'remove' },
    }
  throw new Error(`Unexpected feature request: ${request.type}`)
}

describe('OptionalBundleManager', () => {
  it('explains supported plugins with authors and GitHub links beside the view tabs without changing tabs', async () => {
    mountManager(defaultResponse)
    const trigger = await screen.findByRole('button', { name: 'Supported plugins' })
    fireEvent.click(trigger)
    const panel = screen.getByRole('dialog', { name: 'Supported plugins' })
    expect(within(panel).getByText('dsh-cost-meter')).toBeDefined()
    expect(within(panel).getByText('Archive Manager')).toBeDefined()
    expect(within(panel).getByText('dsh-vscode-connect')).toBeDefined()
    expect(within(panel).getByText('@mcdottok')).toBeDefined()
    expect(within(panel).getByText('@MichengAI')).toBeDefined()
    expect(within(panel).getByText('@han-1413141')).toBeDefined()
    expect(
      within(panel).getByRole('link', { name: 'Open dsh-vscode-connect on GitHub' }).getAttribute('href'),
    ).toBe('https://github.com/mcdottok/dsh-vscode-connect')
    expect(
      within(panel).getByRole('link', { name: 'Open Archive Manager on GitHub' }).getAttribute('href'),
    ).toBe('https://github.com/MichengAI/dsh-archive-manager')
    expect(
      within(panel).getByRole('link', { name: 'Open dsh-cost-meter on GitHub' }).getAttribute('href'),
    ).toBe('https://github.com/han-1413141/dsh-cost-meter')
    expect(within(panel).queryByText(/keyboard and mouse control/u)).toBeNull()
    expect(within(panel).queryByText('Computer use')).toBeNull()
    fireEvent.keyDown(panel, { key: 'Escape' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
  })

  it('groups bundles by DSH official experimental vs installed origin and hides empty groups during search', async () => {
    const official = { ...bundle, name: 'read-aloud', title: 'Read aloud', official: true, rows: [] }
    const experimental = {
      ...bundle,
      name: '@deepseek-ai/dsh-experimental-voice',
      title: 'Voice input',
      official: true,
      rows: [],
    }
    const thirdParty = { ...bundle, name: 'extra', title: 'Extra', official: false, rows: [] }
    mountManager((request) =>
      request.type === 'plugin.bundles.list'
        ? {
            kind: 'plugin.bundles',
            available: true,
            bundles: [thirdParty, bundle, experimental, official],
            plugins: [],
          }
        : defaultResponse(request),
    )
    const experimentalList = await screen.findByRole('list', { name: 'Experimental plugins' })
    expect(within(experimentalList).getByText('Read aloud')).toBeTruthy()
    expect(within(experimentalList).getByText('Voice input')).toBeTruthy()
    expect(within(experimentalList).getAllByText('Experimental')).toHaveLength(2)
    expect(within(screen.getByRole('list', { name: 'Installed plugins' })).getByText('Extra')).toBeTruthy()
    expect(
      within(screen.getByRole('list', { name: 'Unclassified plugins' })).getByText('Review layer'),
    ).toBeTruthy()
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search plugins' }), {
      target: { value: 'extra' },
    })
    expect(screen.queryByText('Experimental plugins')).toBeNull()
    expect(screen.queryByText('Unclassified plugins')).toBeNull()
    expect(screen.getByText('Extra')).toBeTruthy()
  })

  it('hides internal DSH runtime/profile bundles without leaking their rows into standalone plugins', async () => {
    const baseBundle = {
      name: '@deepseek-ai/dsh-base',
      enabled: true,
      installed: false,
      optional: false,
      official: false,
      removable: false,
      readOnlyReason: 'management-required' as const,
      rows: [{ rowId: 'core', moduleName: '@deepseek-ai/dsh-core', entryId: 'core:entry' }],
      overrides: [],
    }
    const acpBundle = {
      name: '@deepseek-ai/dsh-acp-app',
      title: 'ACP runtime profile',
      enabled: false,
      installed: false,
      optional: false,
      official: false,
      removable: false,
      rows: [],
      overrides: [],
    }
    const desktopHostBundle = {
      name: '@deepseek-ai/dsh-desktop-host',
      enabled: true,
      installed: true,
      optional: false,
      official: false,
      removable: true,
      rows: [{ rowId: 'desktop', moduleName: '@deepseek-ai/dsh-desktop', entryId: 'desktop:entry' }],
      overrides: [],
    }
    const userBundle = {
      ...bundle,
      name: 'dsh-vscode-connect',
      title: 'dsh-vscode-connect',
      official: false,
      installed: true,
      optional: false,
      rows: [],
    }
    const internalCorePlugin = {
      entryId: 'core:entry',
      moduleName: '@deepseek-ai/dsh-core',
      meta: { title: 'Internal core entry' },
      enabled: true,
      fiberPhase: 'active' as const,
    }
    const desktopPlugin = {
      entryId: 'desktop:entry',
      moduleName: '@deepseek-ai/dsh-desktop',
      meta: { title: 'Internal desktop entry' },
      enabled: true,
      fiberPhase: 'active' as const,
    }

    mountManager((request) =>
      request.type === 'plugin.bundles.list'
        ? {
            kind: 'plugin.bundles',
            available: true,
            bundles: [baseBundle, acpBundle, desktopHostBundle, userBundle],
            plugins: [internalCorePlugin, desktopPlugin],
          }
        : defaultResponse(request),
    )

    const installedList = await screen.findByRole('list', { name: 'Installed plugins' })
    expect(within(installedList).getByText('dsh-vscode-connect')).toBeTruthy()
    expect(screen.queryByText('@deepseek-ai/dsh-base')).toBeNull()
    expect(screen.queryByText('ACP runtime profile')).toBeNull()
    expect(screen.queryByText('@deepseek-ai/dsh-desktop-host')).toBeNull()
    expect(screen.queryByText('Internal core entry')).toBeNull()
    expect(screen.queryByText('Internal desktop entry')).toBeNull()
  })

  it('loads only after expansion, reuses the current catalog and defers folded invalidations', async () => {
    const requests: FeatureRequest[] = []
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      return Promise.resolve(defaultResponse(request) as T)
    }
    const onLoadPresetRoster = vi.fn().mockResolvedValue(undefined)
    const props = { featureRequest, onLoadPresetRoster, onStartCreatorDraft: vi.fn() }
    const view = render(<OptionalBundleManager {...props} revision={0} />)
    expect(requests).toHaveLength(0)
    expect(onLoadPresetRoster).not.toHaveBeenCalled()
    expect(screen.queryByText('Loading the DSH Plugin Manager…')).toBeNull()

    openSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    await screen.findByLabelText('Package name or supported package source')
    expect(requests).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'DSH Plugin Manager' }))
    openSection()
    expect(screen.getByLabelText('Package name or supported package source')).toBeDefined()
    expect(requests).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: 'DSH Plugin Manager' }))
    view.rerender(<OptionalBundleManager {...props} revision={1} />)
    expect(requests).toHaveLength(2)
    expect(screen.queryByText('Loading the DSH Plugin Manager…')).toBeNull()
    openSection()
    await screen.findByLabelText('Package name or supported package source')
    expect(requests).toHaveLength(4)
  })
  it('shows the installed manifest version when it differs from package inspection and needs restart', async () => {
    mountManager((request) => {
      if (request.type === 'plugin.bundle.install')
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: '@dsh-community/new-plugin',
            bundle: '@dsh-community/new-plugin',
            version: '1.2.3',
            changed: true,
            application: 'restart-required',
            restartReason: 'host-module',
            enabled: true,
            stage: 'install',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: '@dsh-community/new-plugin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect(await screen.findByText(/Installed version: 1\.2\.3\./u)).toBeTruthy()
    expect(screen.getByText(/DSH is using this package and must restart to update it\./u)).toBeTruthy()
  })
  it('renders live profile bundles, linked and standalone plugin entries, and DSH registry choices', async () => {
    const { requests } = mountManager()
    expect(await screen.findByRole('heading', { name: 'DSH Plugin Manager' })).toBeTruthy()
    expect(screen.getByText('Review layer')).toBeTruthy()
    // Descriptions preview inline on each row; child plugin rows and standalone list start collapsed.
    expect(screen.getByText('Reviews a proposed change.')).toBeTruthy()
    expect(screen.queryByText('Review plugin')).toBeNull()
    expect(screen.queryByText('Standalone plugin')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Review layer/u }))
    expect(screen.getByText('Reviews a proposed change.')).toBeTruthy()
    expect(screen.getByText('Review plugin')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /^Other plugin entries/u }))
    expect(screen.getByText('Standalone plugin')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    expect(screen.getByLabelText('Package registry')).toBeTruthy()
    expect(requests.map((request) => request.type)).toEqual(['plugin.bundles.list', 'plugin.registries.list'])
  })

  it('filters the dynamic catalog case-insensitively by bundle name and metadata without dropping rows', async () => {
    mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })

    fireEvent.change(search, { target: { value: '@DSH-COMMUNITY/REVIEW-LAYER' } })
    fireEvent.click(await screen.findByRole('button', { name: /^Review layer/u }))
    expect(screen.getByText('Review plugin')).toBeTruthy()
    expect(screen.getByText('Help plugin')).toBeTruthy()
    expect(screen.queryByText('Standalone plugin')).toBeNull()

    fireEvent.change(search, { target: { value: 'proposed CHANGE' } })
    expect(screen.getByText('Review layer')).toBeTruthy()
    expect(screen.getByText('Review plugin')).toBeTruthy()
    expect(screen.getByText('Help plugin')).toBeTruthy()
  })

  it('keeps only child entries matching an id or description and expands their bundle context', async () => {
    mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })

    fireEvent.change(search, { target: { value: 'HELP:ENTRY' } })
    const reviewBundle = await screen.findByRole('button', { name: /^Review layer/u })
    expect(reviewBundle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText('Help plugin')).toBeTruthy()
    expect(screen.queryByText('Review plugin')).toBeNull()

    fireEvent.change(search, { target: { value: 'RELEASE NOTES' } })
    expect(screen.getByText('Help plugin')).toBeTruthy()
    expect(screen.queryByText('Review plugin')).toBeNull()
  })

  it('filters standalone entries, reports no matches, and restores the full catalog when cleared', async () => {
    const { requests } = mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })

    fireEvent.change(search, { target: { value: 'STANDALONE:ENTRY' } })
    expect(await screen.findByText('Standalone plugin')).toBeTruthy()
    expect(screen.queryByText('Review layer')).toBeNull()

    fireEvent.change(search, { target: { value: 'does-not-match-any-dynamic-entry' } })
    expect(await screen.findByText('No matching plugins.')).toBeTruthy()
    expect(screen.queryByText('Standalone plugin')).toBeNull()

    fireEvent.change(search, { target: { value: '' } })
    expect(await screen.findByText('Review layer')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /^Other plugin entries/u }))
    expect(screen.getByText('Standalone plugin')).toBeTruthy()
    expect(requests.map((request) => request.type)).toEqual(['plugin.bundles.list', 'plugin.registries.list'])
  })

  it('keeps selection and install state while filtering without another DSH request', async () => {
    let selected = false
    let finishInstall: ((value: unknown) => void) | undefined
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return { kind: 'plugin.bundles', ...snapshot, bundles: [{ ...bundle, enabled: selected }] }
      if (request.type === 'plugin.bundle.setEnabled') {
        selected = request.payload.enabled
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: bundle.name,
            changed: true,
            application: 'applied',
            enabled: selected,
            stage: 'enable',
          },
        }
      }
      if (request.type === 'plugin.bundle.install')
        return new Promise((resolve) => {
          finishInstall = resolve
        })
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })

    fireEvent.click(screen.getByRole('button', { name: 'Enable Review layer' }))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Disable Review layer' }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    )
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })
    const requestsBeforeFiltering = requests.length
    fireEvent.change(search, { target: { value: 'hide every bundle' } })
    expect(await screen.findByText('No matching plugins.')).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Disable Review layer' }).getAttribute('aria-pressed')).toBe(
        'true',
      ),
    )
    expect(requests).toHaveLength(requestsBeforeFiltering)

    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: '@dsh-community/new-plugin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await screen.findByText('Installing through DSH…')
    const requestsBeforeInstallFilter = requests.length

    fireEvent.change(search, { target: { value: 'hide every bundle' } })
    expect(await screen.findByText('No matching plugins.')).toBeTruthy()
    expect(screen.getByText('Installing through DSH…')).toBeTruthy()
    fireEvent.change(search, { target: { value: '' } })
    expect(await screen.findByText('Review layer')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Disable Review layer' }).getAttribute('aria-pressed')).toBe(
      'true',
    )
    expect(screen.getByText('Installing through DSH…')).toBeTruthy()
    expect(requests).toHaveLength(requestsBeforeInstallFilter)

    act(() => {
      finishInstall?.({
        kind: 'plugin.bundle.changed',
        result: { name: 'new-plugin', changed: true, application: 'applied', stage: 'install' },
      })
    })
    expect(await screen.findByText('The plugin bundle was installed.')).toBeTruthy()
  })

  it('rereads both live catalogs after the shared Plugin Manager revision changes', async () => {
    const requests: FeatureRequest[] = []
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      const response =
        request.type === 'plugin.bundles.list'
          ? { kind: 'plugin.bundles', ...snapshot }
          : { kind: 'plugin.registries', available: true, registries }
      return Promise.resolve(response as T)
    }
    const view = render(<ManagerHarness revision={0} featureRequest={featureRequest} />)
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    openSection()
    await waitFor(() => expect(requests).toHaveLength(2))

    view.rerender(<ManagerHarness revision={1} featureRequest={featureRequest} />)
    await waitFor(() => expect(requests).toHaveLength(4))
    expect(requests.map((request) => request.type)).toEqual([
      'plugin.bundles.list',
      'plugin.registries.list',
      'plugin.bundles.list',
      'plugin.registries.list',
    ])
  })

  it('inspects a package against the chosen registry before enabling installation', async () => {
    const { requests } = mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: '@dsh-community/new-plugin' },
    })
    fireEvent.click(screen.getByLabelText('Package registry'))
    fireEvent.click(screen.getByRole('option', { name: 'mirror.example.test' }))
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    expect(await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Install' }).getAttribute('disabled')).toBeNull()
    expect(requests.filter((request) => request.type === 'plugin.spec.inspect')).toEqual([
      expect.objectContaining({
        type: 'plugin.spec.inspect',
        payload: { spec: '@dsh-community/new-plugin', registry: 'https://mirror.example.test/' },
      }),
    ])
  })

  it('names known registries, deduplicates normalized URLs, and keeps pnpm own settings distinct', async () => {
    mountManager((request) => {
      if (request.type === 'plugin.registries.list')
        return {
          kind: 'plugin.registries',
          available: true,
          registries: {
            registry: 'https://REGISTRY.NPMJS.ORG',
            fallbackRegistries: [
              'https://registry.npmjs.org/',
              'https://registry.npmmirror.com',
              'https://registry.npmmirror.com/',
              'https://npm.corp.example.test/repository/team',
            ],
            resolved: 'https://registry.npmjs.org/',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.click(screen.getByLabelText('Package registry'))

    const options = screen.getAllByRole('option')
    expect(options.map((option) => option.textContent)).toEqual([
      'Official npm registry (registry.npmjs.org)',
      'Mainland China mirror (registry.npmmirror.com)',
      'npm.corp.example.test',
      'Use DSH package manager settings (Official npm registry (registry.npmjs.org))',
      'Use another registry…',
    ])
    expect(options).toHaveLength(5)
    expect(options.some((option) => option.textContent?.includes('/repository/team'))).toBe(false)
  })

  it('offers a clean, focused spec field after a GitHub host network failure without changing the registry', async () => {
    const spec = 'git+https://github.com/deepseek-ai/dsh-experimental-auto-review.git'
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundle.install')
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: spec,
            changed: false,
            application: 'failed',
            failureKind: 'network',
            failedAt: 'spec-host',
            stage: 'install',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    const specInput = screen.getByLabelText<HTMLInputElement>('Package name or supported package source')
    fireEvent.change(specInput, { target: { value: spec } })
    fireEvent.click(screen.getByLabelText('Package registry'))
    fireEvent.click(screen.getByRole('option', { name: 'mirror.example.test' }))
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await screen.findByRole('button', { name: 'Try another way' })

    fireEvent.click(screen.getByRole('button', { name: 'Try another way' }))
    await waitFor(() => expect(specInput.value).toBe(''))
    expect(document.activeElement).toBe(specInput)
    expect(
      screen.getByRole('button', {
        name: 'Package registry: mirror.example.test',
      }),
    ).toBeTruthy()
    expect(screen.queryByText(/The package source or registry could not be reached/u)).toBeNull()
    expect(requests.filter((request) => request.type === 'plugin.bundle.install')).toHaveLength(1)
  })

  it('does not offer the GitHub recovery action for a registry-attributed failure', async () => {
    const spec = 'github:deepseek-ai/dsh-experimental-auto-review'
    mountManager((request) => {
      if (request.type === 'plugin.bundle.install')
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: spec,
            changed: false,
            application: 'failed',
            failureKind: 'network',
            failedAt: 'registry',
            stage: 'install',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: spec },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect(await screen.findByText(/The package source or registry could not be reached/u)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try another way' })).toBeNull()
  })

  it('retires a settled GitHub recovery action when the package source changes', async () => {
    const spec = 'git+https://github.com/deepseek-ai/dsh-experimental-auto-review.git'
    mountManager((request) => {
      if (request.type === 'plugin.bundle.install')
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: spec,
            changed: false,
            application: 'failed',
            failureKind: 'network',
            failedAt: 'spec-host',
            stage: 'install',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    const specInput = screen.getByLabelText<HTMLInputElement>('Package name or supported package source')
    fireEvent.change(specInput, { target: { value: spec } })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await screen.findByRole('button', { name: 'Try another way' })

    fireEvent.change(specInput, { target: { value: '@dsh-community/new-install-source' } })
    expect(specInput.value).toBe('@dsh-community/new-install-source')
    expect(screen.queryByRole('button', { name: 'Try another way' })).toBeNull()
    expect(screen.queryByText(/The package source or registry could not be reached/u)).toBeNull()
  })

  it('does not offer the GitHub recovery action for another source host', async () => {
    const spec = 'git+https://gitlab.com/deepseek-ai/dsh-experimental-auto-review.git'
    mountManager((request) => {
      if (request.type === 'plugin.bundle.install')
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: spec,
            changed: false,
            application: 'failed',
            failureKind: 'network',
            failedAt: 'spec-host',
            stage: 'install',
          },
        }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: spec },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect(await screen.findByText(/The package source or registry could not be reached/u)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Try another way' })).toBeNull()
  })

  it('enables the live RC2 Auto Review bundle through the generic bundle action', async () => {
    let enabled = false
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return {
          kind: 'plugin.bundles',
          available: true,
          bundles: [{ ...autoReviewBundle, enabled }],
          plugins: [],
        }
      if (request.type === 'plugin.bundle.setEnabled') {
        enabled = request.payload.enabled
        return {
          kind: 'plugin.bundle.changed',
          result: {
            name: request.payload.name,
            changed: true,
            application: 'applied',
            enabled,
            stage: 'enable',
          },
        }
      }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(screen.getByRole('button', { name: `Enable ${autoReviewName}` }))

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: `Disable ${autoReviewName}` }).getAttribute('aria-pressed'),
      ).toBe('true'),
    )
    expect(
      requests.find(
        (request) => request.type === 'plugin.bundle.setEnabled' && request.payload.name === autoReviewName,
      ),
    ).toEqual(
      expect.objectContaining({
        type: 'plugin.bundle.setEnabled',
        payload: { name: autoReviewName, enabled: true },
      }),
    )
  })

  it('routes a confirmed install request and displays its safe outcome', async () => {
    const { requests } = mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: '@dsh-community/new-plugin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    expect(await screen.findByText('The plugin bundle was installed.')).toBeTruthy()
    const installRequest = requests.find((request) => request.type === 'plugin.bundle.install')
    if (installRequest?.type !== 'plugin.bundle.install') throw new Error('install request missing')
    expect(installRequest.payload.spec).toBe('@dsh-community/new-plugin')
    expect(installRequest.payload.installRequestId).toEqual(expect.any(String))
    expect(installRequest.payload.registry).toBe('https://registry.example.test/')
  })

  it('keeps an unknown install recoverable across manager unmount without starting another install', async () => {
    const requests: FeatureRequest[] = []
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      return Promise.resolve(defaultResponse(request) as T)
    }
    const installOperation: PluginInstallRecoveryState = {
      requestId: 'private-install-request-id',
      phase: 'unknown',
      cancelRequested: false,
      waiting: false,
    }
    const onRecoverInstall = vi.fn().mockResolvedValue(undefined)
    const props = {
      featureRequest,
      installOperation,
      onRecoverInstall,
    } satisfies OptionalBundleManagerProps

    const first = render(<OptionalBundleManager {...props} />)
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    expect(
      screen.getByText(
        'The install result is still unknown. Check its status before starting another install.',
      ),
    ).toBeTruthy()
    expect(screen.queryByText(installOperation.requestId)).toBeNull()
    first.unmount()

    render(<OptionalBundleManager {...props} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Check install status' }))
    expect(onRecoverInstall).toHaveBeenCalledOnce()
    expect(requests.filter((request) => request.type === 'plugin.bundle.install')).toHaveLength(0)
  })

  it('keeps the install panel collapsed on reopen after a previous install has settled', async () => {
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) =>
      Promise.resolve(defaultResponse(request) as T)
    const settledInstall: PluginInstallRecoveryState = {
      requestId: 'settled-install-request-id',
      phase: 'settled',
      cancelRequested: false,
      waiting: false,
      result: {
        stage: 'install',
        changed: true,
        name: '@example/demo-plugin',
        bundle: '@example/demo-plugin',
        application: 'applied',
      },
    }

    render(
      <OptionalBundleManager
        defaultExpanded
        featureRequest={featureRequest}
        installOperation={settledInstall}
      />,
    )

    const addButton = await screen.findByRole('button', { name: 'Add plugin' })
    expect(addButton.getAttribute('aria-expanded')).toBe('false')
  })

  it('allows checking the same install after recovery fails during applying', async () => {
    const requests: FeatureRequest[] = []
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      return Promise.resolve(defaultResponse(request) as T)
    }
    const installOperation: PluginInstallRecoveryState = {
      requestId: 'applying-install-request-id',
      phase: 'applying',
      cancelRequested: false,
      waiting: false,
      cancellation: 'too-late',
    }
    const onRecoverInstall = vi.fn().mockResolvedValue(undefined)
    const props = {
      featureRequest,
      installOperation,
      onRecoverInstall,
    } satisfies OptionalBundleManagerProps

    const view = render(<OptionalBundleManager {...props} />)
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    const recover = screen.getByRole('button', { name: 'Check install status' })
    expect(recover.getAttribute('disabled')).toBeNull()
    fireEvent.click(recover)
    expect(onRecoverInstall).toHaveBeenCalledOnce()
    expect(requests.filter((request) => request.type === 'plugin.bundle.install')).toHaveLength(0)

    view.rerender(
      <OptionalBundleManager {...props} installOperation={{ ...installOperation, waiting: true }} />,
    )
    expect(
      screen.getByRole('button', { name: 'Checking the install status…' }).getAttribute('disabled'),
    ).not.toBeNull()
    view.unmount()
  })

  it.each(['too-late', 'cancelled'] as const)(
    'offers cancellation during a lost-reply recovery wait and handles the %s result',
    async (status) => {
      const requests: FeatureRequest[] = []
      let finishWait!: (value: unknown) => void
      let finishCancel!: (value: unknown) => void
      let waitCount = 0
      const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
        requests.push(request)
        if (request.type === 'plugin.bundle.install') return Promise.reject(new Error('reply lost'))
        if (request.type === 'plugin.bundle.waitForInstall') {
          waitCount += 1
          return new Promise<T>((resolve) => {
            finishWait = resolve as (value: unknown) => void
          })
        }
        if (request.type === 'plugin.bundle.cancelInstall')
          return new Promise<T>((resolve) => {
            finishCancel = resolve as (value: unknown) => void
          })
        return Promise.resolve(defaultResponse(request) as T)
      }
      const view = render(<ManagerHarness featureRequest={featureRequest} />)
      await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
      openSection()
      fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
      fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
        target: { value: '@dsh-community/new-plugin' },
      })
      fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
      await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
      fireEvent.click(screen.getByRole('button', { name: 'Install' }))

      const cancel = await screen.findByRole('button', { name: 'Cancel install' })
      expect(cancel.getAttribute('disabled')).toBeNull()
      expect(waitCount).toBe(1)
      const installRequest = requests.find((request) => request.type === 'plugin.bundle.install')
      if (installRequest?.type !== 'plugin.bundle.install') throw new Error('install request missing')
      const installId = installRequest.payload.installRequestId

      fireEvent.click(cancel)
      const cancelRequest = await waitFor(() => {
        const found = requests.find((request) => request.type === 'plugin.bundle.cancelInstall')
        if (found?.type !== 'plugin.bundle.cancelInstall') throw new Error('cancel request missing')
        return found
      })
      expect(cancelRequest.payload.installRequestId).toBe(installId)
      const cancellationPending = await screen.findByRole('button', {
        name: 'Waiting for DSH to stop and restore the profile…',
      })
      expect(cancellationPending.getAttribute('disabled')).not.toBeNull()
      await act(async () => {
        finishCancel({ kind: 'plugin.install.cancelled', status })
        await Promise.resolve()
      })

      if (status === 'too-late') {
        const applying = await screen.findByRole('button', {
          name: 'Applying plugin changes to the DSH profile…',
        })
        expect(applying.getAttribute('disabled')).not.toBeNull()
        await act(async () => {
          finishWait({
            kind: 'plugin.install.waited',
            result: {
              name: 'new-plugin',
              changed: true,
              application: 'applied',
              stage: 'install',
            },
          })
          await Promise.resolve()
        })
        expect(await screen.findByText('The plugin bundle was installed.')).toBeTruthy()
      } else {
        expect(await screen.findByText('The bundle change was cancelled.')).toBeTruthy()
        expect(screen.queryByRole('button', { name: 'Cancel install' })).toBeNull()
        await act(async () => {
          finishWait({ kind: 'plugin.install.waited', result: null })
          await Promise.resolve()
        })
        expect(screen.getByText('The bundle change was cancelled.')).toBeTruthy()
      }

      expect(requests.filter((request) => request.type === 'plugin.bundle.install')).toHaveLength(1)
      expect(requests.filter((request) => request.type === 'plugin.bundle.waitForInstall')).toEqual([
        expect.objectContaining({ payload: { installRequestId: installId } }),
      ])
      expect(requests.filter((request) => request.type === 'plugin.bundle.cancelInstall')).toEqual([
        expect.objectContaining({ payload: { installRequestId: installId } }),
      ])
      view.unmount()
    },
  )

  it('offers cancellation again when installing progress follows a not-running recovery', async () => {
    const requests: FeatureRequest[] = []
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      return Promise.resolve(defaultResponse(request) as T)
    }
    const installOperation: PluginInstallRecoveryState = {
      requestId: 'retryable-install-id',
      phase: 'unknown',
      cancelRequested: false,
      waiting: false,
      cancellation: 'not-running',
    }
    const onCancelInstall = vi.fn().mockResolvedValue(undefined)
    const props = {
      featureRequest,
      installOperation,
      onCancelInstall,
    } satisfies OptionalBundleManagerProps
    const view = render(<OptionalBundleManager {...props} />)
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    expect(screen.queryByRole('button', { name: 'Cancel install' })).toBeNull()

    view.rerender(
      <OptionalBundleManager
        {...props}
        installOperation={{ ...installOperation, phase: 'installing' }}
        installProgress={{ requestId: installOperation.requestId, phase: 'installing' }}
      />,
    )
    const cancel = await screen.findByRole('button', { name: 'Cancel install' })
    expect(cancel.getAttribute('disabled')).toBeNull()
    fireEvent.click(cancel)
    expect(onCancelInstall).toHaveBeenCalledOnce()
    expect(requests.filter((request) => request.type === 'plugin.bundle.install')).toHaveLength(0)
  })

  it('shows safe registry attempt and applying phases while the install request is active', async () => {
    const requests: FeatureRequest[] = []
    let finishInstall: (() => void) | undefined
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      requests.push(request)
      if (request.type === 'plugin.bundle.install')
        return new Promise<T>((resolve) => {
          finishInstall = () =>
            resolve({
              kind: 'plugin.bundle.changed',
              result: { name: 'new-plugin', changed: true, application: 'applied', stage: 'install' },
            } as T)
        })
      return Promise.resolve(defaultResponse(request) as T)
    }
    const view = render(<ManagerHarness featureRequest={featureRequest} />)
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    openSection()
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: '@dsh-community/new-plugin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    await screen.findByText('Package: @dsh-community/new-plugin · 2.0.0')
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await screen.findByText('Installing through DSH…')
    const installRequest = requests.find((request) => request.type === 'plugin.bundle.install')
    if (installRequest?.type !== 'plugin.bundle.install') throw new Error('install request missing')
    const installRequestId = installRequest.payload.installRequestId

    view.rerender(
      <ManagerHarness
        featureRequest={featureRequest}
        installProgress={{
          requestId: installRequestId,
          phase: 'installing',
          attemptIndex: 2,
          attemptTotal: 3,
        }}
      />,
    )
    expect(await screen.findByText('Checking package source 2 of 3…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Cancel install' }).getAttribute('disabled')).toBeNull()

    view.rerender(
      <ManagerHarness
        featureRequest={featureRequest}
        installProgress={{ requestId: installRequestId, phase: 'applying' }}
      />,
    )
    expect((await screen.findAllByText('Applying plugin changes to the DSH profile…')).length).toBe(2)
    expect(
      screen
        .getByRole('button', { name: 'Applying plugin changes to the DSH profile…' })
        .getAttribute('disabled'),
    ).not.toBeNull()

    if (finishInstall === undefined) throw new Error('install completion missing')
    const completeInstall = finishInstall
    await act(async () => {
      completeInstall()
      await Promise.resolve()
    })
  })

  it('dispatches bundle and plugin entry changes, and removal for removable bundles', async () => {
    const { requests } = mountManager()
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Enable Review layer' }))
    expect(await screen.findByText('Some changes take effect only after DSH restarts.')).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: /^Other plugin entries/u }))
    fireEvent.click(await screen.findByRole('button', { name: 'Disable Standalone plugin' }))
    await waitFor(() =>
      expect(requests.some((request) => request.type === 'plugin.entry.setEnabled')).toBe(true),
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Review layer' }))
    const removeDialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(removeDialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() =>
      expect(requests.some((request) => request.type === 'plugin.bundle.remove')).toBe(true),
    )
    expect(requests.filter((request) => request.type === 'plugin.bundle.setEnabled')).toEqual([
      expect.objectContaining({ payload: { name: bundle.name, enabled: true } }),
    ])
    expect(requests.filter((request) => request.type === 'plugin.entry.setEnabled')).toEqual([
      expect.objectContaining({ payload: { entryId: standalonePlugin.entryId, enabled: false } }),
    ])
    expect(requests.filter((request) => request.type === 'plugin.bundle.remove')).toEqual([
      expect.objectContaining({ payload: { name: bundle.name } }),
    ])
  })

  it('renders refused package inspection without exposing upstream diagnostics', async () => {
    mountManager((request) => {
      if (request.type === 'plugin.spec.inspect')
        return { kind: 'plugin.inspection', inspection: { status: 'refused', problem: 'not-a-bundle' } }
      return defaultResponse(request)
    })
    await screen.findByRole('heading', { name: 'DSH Plugin Manager' })
    fireEvent.click(await screen.findByRole('button', { name: 'Add plugin' }))
    fireEvent.change(await screen.findByLabelText('Package name or supported package source'), {
      target: { value: 'not-a-plugin' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Check package' }))
    expect(await screen.findByText(/This package does not declare a DSH plugin bundle/u)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Install' }).getAttribute('disabled')).not.toBeNull()
  })

  it('keeps failed refresh recoverable and presents unavailable and empty catalogs', async () => {
    let attempts = 0
    mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        attempts += 1
        if (attempts === 1) throw new Error('temporary failure')
        return { kind: 'plugin.bundles', available: true, bundles: [], plugins: [] }
      }
      if (request.type === 'plugin.registries.list')
        return { kind: 'plugin.registries', available: false, registries: null }
      throw new Error(`Unexpected feature request: ${request.type}`)
    })
    expect((await screen.findByRole('alert')).textContent).toContain(
      'The optional bundle list could not be loaded.',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('This DSH profile has no plugin bundles.')).toBeTruthy()

    cleanup()
    mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return { kind: 'plugin.bundles', available: false, bundles: [], plugins: [] }
      if (request.type === 'plugin.registries.list')
        return { kind: 'plugin.registries', available: false, registries: null }
      throw new Error(`Unexpected feature request: ${request.type}`)
    })
    expect(
      await screen.findByText('Optional bundle controls are unavailable in this DSH profile.'),
    ).toBeTruthy()
  })

  it.each([
    ['permission', 'permissions'],
    ['timeout', 'timed out'],
    ['integrity', 'integrity check'],
    ['not-found', 'Package not found'],
    ['no-matching-version', 'No matching version'],
    ['pnpm-missing', 'pnpm'],
    ['disk-full', 'Disk space'],
    ['build-blocked', 'build scripts'],
  ] as const)('prefers %s over a generic registry error', (failureKind, expected) => {
    expect(
      resultText(translate, {
        name: 'plugin',
        changed: false,
        application: 'failed',
        failureKind,
        failedAt: 'registry',
      }),
    ).toContain(expected)
  })

  it('shows the missing dependency and recovery steps for installs and unsuccessful rollbacks', () => {
    const result = {
      name: 'archive',
      application: 'failed' as const,
      changed: false,
      missingLocalDependency: 'dsh-example',
    }
    expect(resultText(translate, result)).toContain('dsh-example')
    const text = updateResultText(translate, {
      from: '1.0.0',
      to: '2.0.0',
      step: 'install',
      result,
      restore: { ...result, application: 'cancelled' },
    })
    expect(text).toContain('package.json')
    expect(text).toContain('Could not restore 1.0.0')
    expect(text).not.toContain('Restored previous version')
    expect(resultText(translate, { ...result, missingLocalDependency: null })).toContain('file:')
  })

  it('shows a registry check failure on the affected plugin', async () => {
    mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        return {
          kind: 'plugin.bundles',
          available: true,
          bundles: [{ ...bundle, official: false, update: 'registry' }],
          plugins: [],
        }
      }
      if (request.type === 'plugin.bundle.versions')
        return { kind: 'plugin.versions', versions: { status: 'refused', problem: 'network' } }
      return defaultResponse(request)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Check updates' }))
    expect(await screen.findByText(/Update check failed\. Check your network/u)).toBeTruthy()
  })

  it('explains a failed preflight without assuming a release age refusal', () => {
    expect(
      updateResultText(translate, {
        step: 'check',
        from: '1.0.0',
        to: '2.0.0',
        result: { name: 'test', application: 'failed', changed: false, errorCode: 'operation-error' },
      }),
    ).toContain('could not verify v2.0.0')
  })

  it('keeps held versions out of updates until the release window ends', () => {
    const now = Date.parse('2026-12-22T01:00:00Z')
    const recent = {
      version: '5.43.0',
      publishedAt: '2026-12-21T17:00:00Z',
      tags: ['latest'],
      prerelease: false,
    }
    const listed = {
      status: 'listed' as const,
      installed: '5.41.2',
      registry: null,
      versions: [recent],
      omitted: 0,
    }
    const until = now + 16 * 3600000
    expect(selectBundleUpdate(listed, now)).toEqual({ status: 'held', held: { version: '5.43.0', until } })
    expect(selectBundleUpdate(listed, until)).toMatchObject({ status: 'available', version: '5.43.0' })
    expect(
      selectBundleUpdate(
        {
          ...listed,
          versions: [recent, { ...recent, version: '5.42.0', publishedAt: '2026-12-20T00:00:00Z' }],
        },
        now,
      ),
    ).toMatchObject({ status: 'available', version: '5.42.0', held: { version: '5.43.0', until } })
    expect(
      selectBundleUpdate({ ...listed, versions: [{ ...recent, publishedAt: 'invalid' }] }, now).status,
    ).toBe('failed')
  })

  it('clears a failed update after Desktop installs the target', async () => {
    let version = '1.0.0'
    mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return {
          kind: 'plugin.bundles',
          available: true,
          bundles: [{ ...bundle, title: 'Example', version, official: false, update: 'registry' }],
          plugins: [],
        }
      if (request.type === 'plugin.bundle.versions')
        return {
          kind: 'plugin.versions',
          versions: {
            status: 'listed',
            installed: version,
            registry: null,
            omitted: 0,
            versions: [
              { version: '1.1.0', publishedAt: '2020-01-01T00:00:00Z', tags: [], prerelease: false },
            ],
          },
        }
      if (request.type === 'plugin.bundle.update')
        return {
          kind: 'plugin.bundle.updated',
          update: {
            from: version,
            to: '1.1.0',
            step: 'remove',
            result: { name: bundle.name, application: 'failed', changed: false, errorCode: 'hmr-conflict' },
          },
        }
      return defaultResponse(request)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Check updates' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Update Example to 1.1.0' }))
    expect(await screen.findByText(/nested hot reload/u)).toBeTruthy()
    version = '1.1.0'
    fireEvent.click(screen.getByRole('button', { name: 'Refresh bundles' }))
    await waitFor(() => expect(screen.queryByText(/nested hot reload/u)).toBeNull())
    expect(screen.queryByRole('button', { name: 'Update Example to 1.1.0' })).toBeNull()
  })

  it('checks registry updates and upgrades a bundle through plugin.bundle.update', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T01:00:00Z'))
    const updatableBundle = {
      ...bundle,
      name: 'dshmarket',
      title: 'Plugin Market',
      version: '1.88.1',
      official: false,
      installed: true,
      enabled: true,
      update: 'registry' as const,
      rows: [],
    }
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        return { kind: 'plugin.bundles', available: true, bundles: [updatableBundle], plugins: [] }
      }
      if (request.type === 'plugin.bundle.versions') {
        return {
          kind: 'plugin.versions',
          versions: {
            status: 'listed',
            installed: '1.88.1',
            registry: 'https://registry.npmjs.org/',
            versions: [
              { version: '1.88.3', publishedAt: '2026-12-21T17:00:00Z', tags: ['latest'], prerelease: false },
              { version: '1.88.2', publishedAt: '2020-01-01T00:00:00Z', tags: ['latest'], prerelease: false },
            ],
            omitted: 0,
          },
        }
      }
      if (request.type === 'plugin.bundle.update') {
        return {
          kind: 'plugin.bundle.updated',
          update: {
            from: '1.88.1',
            to: '1.88.2',
            step: 'install',
            result: {
              name: 'dshmarket',
              bundle: 'dshmarket',
              changed: true,
              application: 'applied',
              stage: 'install',
              version: '1.88.2',
            },
          },
        }
      }
      return defaultResponse(request)
    })

    await screen.findByText('Plugin Market')
    fireEvent.click(screen.getByRole('button', { name: 'Check updates' }))
    const updateButton = await screen.findByRole('button', { name: 'Update Plugin Market to 1.88.2' })
    expect(screen.getByTitle(/v1.88.3 is within/u).textContent).toContain('v1.88.3 · Expected')
    fireEvent.click(updateButton)
    expect((await screen.findAllByText('Updated to version 1.88.2.')).length).toBeGreaterThan(0)
    expect(requests.some((request) => request.type === 'plugin.bundle.versions')).toBe(true)
    expect(
      requests.some(
        (request) =>
          request.type === 'plugin.bundle.update' &&
          request.payload.name === 'dshmarket' &&
          request.payload.version === '1.88.2',
      ),
    ).toBe(true)
  })

  it('keeps same-name sources separate across pages, retries failures and installs the selected repository', async () => {
    const pkg = { name: 'clock', title: 'Clock', installSpec: 'clock', labels: [], author: 'registry-owner' }
    const git = {
      ...pkg,
      installSpec: 'https://github.com/another/clock',
      sourceId: 'a'.repeat(64),
      author: 'another',
      version: '9.0.0',
    }
    let fail = true
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return {
          kind: 'plugin.bundles',
          available: true,
          bundles: [
            { ...bundle, name: 'clock', version: '1.0.0', update: 'registry', official: false },
            { ...bundle, name: 'alias', update: 'git', official: false, sourceId: 'b'.repeat(64) },
          ],
          plugins: [],
        }
      if (request.type === 'plugin.market.search') {
        if (request.payload.offset && fail) {
          fail = false
          throw new Error('offline')
        }
        return {
          kind: 'plugin.market.results',
          available: true,
          total: 3,
          totalCatalog: 3,
          categories: [],
          ...(request.payload.offset
            ? {
                items: [
                  pkg,
                  git,
                  git,
                  {
                    ...git,
                    sourceId: 'b'.repeat(64),
                    installSpec: 'https://github.com/third/clock',
                    author: 'third',
                  },
                ],
              }
            : { items: [pkg], nextOffset: 1 }),
        }
      }
      return defaultResponse(request)
    })
    fireEvent.click(await screen.findByRole('tab', { name: 'Marketplace' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }))
    expect(await screen.findByText(/Could not load more plugins/u)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('another')).toBeTruthy()
    expect(screen.getAllByText('Clock')).toHaveLength(3)
    expect(screen.queryByRole('button', { name: 'Update' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) => request.type === 'plugin.bundle.install' && request.payload.spec === git.installSpec,
        ),
      ).toBe(true),
    )
  })

  it('prefers plugin icons, then owner avatars, then initials', async () => {
    const avatar = 'data:image/jpeg;base64,CCCC'
    const local = 'data:image/png;base64,AAAA'
    const remote = 'data:image/png;base64,BBBB'
    const { requests, render: mounted } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list')
        return {
          kind: 'plugin.bundles',
          available: true,
          plugins: [],
          bundles: [{ ...bundle, official: false, icon: local }],
        }
      if (request.type === 'plugin.market.search')
        return {
          kind: 'plugin.market.results',
          available: true,
          categories: [],
          total: 3,
          totalCatalog: 3,
          items: [bundle.name, 'dsh-event-log', 'dsh-task-board'].map((name, i) => ({
            name,
            title: name,
            installSpec: name,
            labels: [],
            ...(i < 2 ? { iconId: String(i).repeat(64) } : {}),
            avatarId: 'a'.repeat(64),
          })),
        }
      if (request.type === 'plugin.market.icon')
        return { kind: 'plugin.market.icon', icon: request.payload.iconId.startsWith('a') ? avatar : remote }
      return defaultResponse(request)
    })
    fireEvent.click(await screen.findByRole('tab', { name: 'Marketplace' }))
    await screen.findByText('dsh-task-board')
    const images = (): HTMLImageElement[] =>
      Array.from(mounted.container.querySelectorAll<HTMLImageElement>('.dsh-plugin-market__icon img'))
    await waitFor(() => expect(images().map((img) => img.src)).toEqual([local, remote, avatar]))
    expect(requests.filter((request) => request.type === 'plugin.market.icon')).toHaveLength(2)
    fireEvent.error(images()[1]!)
    await waitFor(() => expect(images().map((img) => img.src)).toEqual([local, avatar, avatar]))
    fireEvent.error(images()[1]!)
    expect(screen.getByText('EL')).toBeTruthy()
  })

  it('shows the previous catalog immediately and replaces it after automatic refresh', async () => {
    let finish!: (value: unknown) => void
    const result = {
      kind: 'plugin.market.results',
      available: true,
      total: 1,
      totalCatalog: 1,
      categories: [],
    }
    mountManager((request) => {
      if (request.type !== 'plugin.market.search') return defaultResponse(request)
      if (request.payload.waitForRefresh)
        return new Promise((resolve) => {
          finish = resolve
        })
      return {
        ...result,
        refreshing: true,
        items: [{ name: 'previous', title: 'Previous entry', labels: [], installSpec: 'previous' }],
      }
    })
    fireEvent.click(await screen.findByRole('tab', { name: 'Marketplace' }))
    expect(await screen.findByText('Previous entry')).toBeTruthy()
    await waitFor(() => expect(finish).toBeTypeOf('function'))
    finish({
      ...result,
      items: [{ name: 'current', title: 'Current entry', labels: [], installSpec: 'current' }],
    })
    expect(await screen.findByText('Current entry')).toBeTruthy()
    expect(screen.queryByText('Previous entry')).toBeNull()
  })

  it('keeps category switching working when a background refresh fails', async () => {
    const staleFetchedAt = new Date(Date.now() - 10 * 60_000).toISOString()
    let failWait = true
    const { requests } = mountManager((request) => {
      if (request.type !== 'plugin.market.search') return defaultResponse(request)
      if (request.payload.waitForRefresh) {
        if (failWait)
          return {
            kind: 'plugin.market.results',
            available: false,
            total: 0,
            totalCatalog: 0,
            categories: [],
            items: [],
            error: 'network',
          }
      }
      const category = request.payload.category ?? 'all'
      return {
        kind: 'plugin.market.results',
        available: true,
        refreshing: failWait,
        fetchedAt: staleFetchedAt,
        total: 1,
        totalCatalog: 2,
        categories: [{ id: 'tools', label: 'Utilities', count: 1 }],
        items: [
          {
            name: `stale-${category}`,
            title: `Stale ${category}`,
            installSpec: `stale-${category}`,
            labels: [],
          },
        ],
      }
    })
    fireEvent.click(await screen.findByRole('tab', { name: 'Marketplace' }))
    expect(await screen.findByText('Stale all')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Utilities/u }))
    expect(await screen.findByText('Stale tools')).toBeTruthy()
    await waitFor(() =>
      expect(
        requests.filter((r) => r.type === 'plugin.market.search' && r.payload.waitForRefresh),
      ).toHaveLength(2),
    )
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Stale tools')).toBeTruthy()

    // Once background retry settles during backoff, switching back reuses the short stale cache.
    failWait = false
    fireEvent.click(screen.getByRole('button', { name: /All/u }))
    expect(await screen.findByText('Stale all')).toBeTruthy()
    const countBeforeReturn = requests.filter((r) => r.type === 'plugin.market.search').length
    fireEvent.click(screen.getByRole('button', { name: /Utilities/u }))
    expect(await screen.findByText('Stale tools')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /All/u }))
    expect(await screen.findByText('Stale all')).toBeTruthy()
    expect(requests.filter((r) => r.type === 'plugin.market.search')).toHaveLength(countBeforeReturn + 1)
  })

  it('keeps the latest sort and category when responses race and reuses them after a failed refresh', async () => {
    const page = (name: string): unknown => ({
      kind: 'plugin.market.results',
      available: true,
      total: 1,
      totalCatalog: 3,
      categories: [{ id: 'tools', label: 'Utilities', count: 1 }],
      items: [{ name, title: name, installSpec: name, labels: [] }],
    })
    let finish!: (value: unknown) => void
    const calls: string[] = []
    const { requests } = mountManager((request) => {
      if (request.type !== 'plugin.market.search') return defaultResponse(request)
      const key = request.payload.category ?? request.payload.sort ?? 'popular'
      calls.push(key)
      if (request.payload.refresh) throw new Error('offline')
      if (key === 'stars')
        return new Promise((resolve) => {
          finish = resolve
        })
      return page('demo-' + key)
    })
    const select = (name: string): void => {
      fireEvent.click(screen.getByRole('button', { name: /Sort marketplace plugins/u }))
      fireEvent.click(screen.getByRole('option', { name }))
    }
    fireEvent.click(await screen.findByRole('tab', { name: 'Marketplace' }))
    await screen.findByText('demo-popular')
    select('Most stars')
    await waitFor(() => expect(calls).toContain('stars'))
    select('Recently updated')
    await screen.findByText('demo-updated')
    await act(async () => {
      finish(page('demo-stars'))
      await Promise.resolve()
    })
    expect(screen.queryByText('demo-stars')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Utilities/u }))
    await screen.findByText('demo-tools')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh marketplace' }))
    expect(await screen.findByText(/Refresh failed/u)).toBeTruthy()
    expect(screen.getByText('demo-tools')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Utilities/u }))
    expect(await screen.findByText('demo-updated')).toBeTruthy()
    select('Popular')
    expect(await screen.findByText('demo-popular')).toBeTruthy()
    expect(requests.filter((r) => r.type === 'plugin.market.search')).toHaveLength(5)
  })

  it('browses marketplace items, shows installed and update status, and installs directly', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-22T01:00:00Z'))
    const installedBundle = {
      ...bundle,
      name: 'dshmarket',
      title: 'dshmarket',
      version: '1.88.1',
      official: false,
      installed: true,
      enabled: true,
      update: 'registry' as const,
      rows: [],
    }
    const { requests } = mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        return { kind: 'plugin.bundles', available: true, bundles: [installedBundle], plugins: [] }
      }
      if (request.type === 'plugin.bundle.versions')
        return {
          kind: 'plugin.versions',
          versions: {
            status: 'listed',
            installed: '1.88.1',
            registry: null,
            omitted: 0,
            versions: [
              { version: '1.88.3', publishedAt: '2026-12-21T17:00:00Z', tags: ['latest'], prerelease: false },
              { version: '1.88.2', publishedAt: '2020-01-01T00:00:00Z', tags: [], prerelease: false },
            ],
          },
        }
      if (request.type === 'plugin.market.search') {
        return {
          kind: 'plugin.market.results',
          available: true,
          total: 2,
          totalCatalog: 2,
          categories: [{ id: 'developer-tools', label: { en: 'Developer tools', zh: '开发工具' }, count: 2 }],
          items: [
            {
              name: 'dshmarket',
              title: 'dshmarket',
              description: { en: 'Visual plugin marketplace for DSH.' },
              version: '1.88.3',
              author: 'dsh-market',
              category: 'developer-tools',
              labels: ['market'],
              downloads: 12000,
              stars: 500,
              installSpec: 'dshmarket',
            },
            {
              name: 'billion-context',
              title: 'billion-context',
              description: { en: 'Context compression plugin.' },
              version: '0.1.219',
              author: 'ranxianglei',
              category: 'developer-tools',
              labels: ['context'],
              downloads: 4_000_000,
              stars: 9_400,
              installSpec: 'billion-context',
            },
          ],
        }
      }
      return defaultResponse(request)
    })

    await screen.findByText('dshmarket')
    fireEvent.click(screen.getByRole('tab', { name: 'Marketplace' }))
    expect(await screen.findByText('billion-context')).toBeTruthy()
    expect(screen.getByText('4.0M')).toBeTruthy()
    expect(screen.getByText('9.4k')).toBeTruthy()
    const update = await screen.findByRole('button', { name: 'Update to v1.88.2' })
    const status = update.closest('.dsh-plugin-market__card-status')
    expect(status?.textContent).toContain('v1.88.3')
    expect(status?.closest('.dsh-plugin-market__card-heading')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Install' }))
    await waitFor(() =>
      expect(
        requests.some(
          (request) => request.type === 'plugin.bundle.install' && request.payload.spec === 'billion-context',
        ),
      ).toBe(true),
    )
  })

  it('keeps the plugin list mounted and in place while refreshing after a toggle', async () => {
    let listCalls = 0
    let resolveSecondList!: (value: unknown) => void
    const firstBundle = { ...bundle, name: 'alpha', title: 'Alpha plugin', official: true, enabled: false }
    const secondBundle = { ...bundle, name: 'beta', title: 'Beta plugin', official: true, enabled: false }

    mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        listCalls += 1
        if (listCalls === 1) {
          return {
            kind: 'plugin.bundles',
            available: true,
            bundles: [firstBundle, secondBundle],
            plugins: [],
          }
        }
        return new Promise((resolve) => {
          resolveSecondList = resolve
        })
      }
      return defaultResponse(request)
    })

    const list = await screen.findByRole('list', { name: 'Experimental plugins' })
    const toggle = within(list).getByRole('button', { name: 'Enable Beta plugin' })
    fireEvent.click(toggle)

    await waitFor(() => expect(listCalls).toBe(2))
    // The list must stay visible without collapsing to the initial loading indicator.
    expect(screen.queryByText('Loading the DSH Plugin Manager…')).toBeNull()
    expect(screen.getByRole('button', { name: 'Disable Beta plugin' })).toBeTruthy()
    const titlesBeforeRefresh = within(screen.getByRole('list', { name: 'Experimental plugins' }))
      .getAllByRole('button', { expanded: false })
      .map((button) => button.textContent ?? '')
    expect(titlesBeforeRefresh[0]).toContain('Alpha plugin')
    expect(titlesBeforeRefresh[1]).toContain('Beta plugin')

    act(() => {
      resolveSecondList({
        kind: 'plugin.bundles',
        available: true,
        bundles: [firstBundle, { ...secondBundle, enabled: true }],
        plugins: [],
      })
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Disable Beta plugin' })).toBeTruthy())
  })

  it('shows the first 6 experimental plugins by default, smoothly toggles the rest, and reveals matches on search', async () => {
    const experimentalBundles = Array.from({ length: 8 }, (_, index) => ({
      ...bundle,
      name: `exp-plugin-${index + 1}`,
      title: `Experimental ${index + 1}`,
      official: true,
      enabled: index === 7,
      rows: [],
    }))
    mountManager((request) => {
      if (request.type === 'plugin.bundles.list') {
        return { kind: 'plugin.bundles', available: true, bundles: experimentalBundles, plugins: [] }
      }
      return defaultResponse(request)
    })

    expect(await screen.findByText('Experimental 1')).toBeTruthy()
    expect(screen.getByText('Experimental 6')).toBeTruthy()
    expect(screen.queryByText('Experimental 7')).toBeNull()
    expect(screen.queryByText('Experimental 8')).toBeNull()

    const toggle = screen.getByRole('button', { name: 'Show 2 more' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const disclosure = document.getElementById('dsh-plugin-experimental-more')
    expect(disclosure?.getAttribute('data-open')).toBe('false')

    fireEvent.click(toggle)
    expect(await screen.findByText('Experimental 7')).toBeTruthy()
    expect(screen.getByText('Experimental 8')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show fewer' }).getAttribute('aria-expanded')).toBe('true')
    expect(disclosure?.getAttribute('data-open')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }))
    await waitFor(() => expect(screen.queryByText('Experimental 7')).toBeNull())
    expect(disclosure?.getAttribute('data-open')).toBe('false')

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search plugins' }), {
      target: { value: 'Experimental 8' },
    })
    expect(await screen.findByText('Experimental 8')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Show .* more|Show fewer/u })).toBeNull()
  })

  it('keeps built-in config visible above bundle filters and scopes Check updates to the installed group header', async () => {
    const installed = {
      ...bundle,
      name: 'community-kit',
      title: 'Community kit',
      official: false,
      enabled: false,
      update: 'registry' as const,
      rows: [],
    }
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      if (request.type === 'plugin.bundles.list') {
        return Promise.resolve({
          kind: 'plugin.bundles',
          available: true,
          bundles: [installed],
          plugins: [],
        } as T)
      }
      if (request.type === 'plugin.market.search') {
        return Promise.resolve({
          kind: 'plugin.market.results',
          available: true,
          total: 0,
          totalCatalog: 0,
          categories: [],
          items: [],
        } as T)
      }
      return Promise.resolve(defaultResponse(request) as T)
    }

    render(
      <OptionalBundleManager
        defaultExpanded
        builtinConfigSection={<section aria-label="Built-in config probe">Built-in settings</section>}
        featureRequest={featureRequest}
      />,
    )

    const builtin = await screen.findByRole('region', { name: 'Built-in config probe' })
    const search = screen.getByRole('searchbox', { name: 'Search plugins' })
    expect(builtin.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()

    const checkUpdates = screen.getByRole('button', { name: 'Check updates' })
    expect(checkUpdates.closest('.dsh-plugin-manager__group-head')?.textContent).toContain(
      'Installed plugins',
    )

    // Built-in config stays visible while filtering or searching bundles below it.
    fireEvent.click(screen.getByRole('button', { name: /Enabled/u }))
    expect(screen.getByText('Built-in settings')).toBeTruthy()
    fireEvent.change(search, { target: { value: 'no-such-plugin' } })
    expect(screen.getByText('Built-in settings')).toBeTruthy()

    // Switching to Marketplace hides Check updates so it does not leak across tabs.
    fireEvent.click(screen.getByRole('tab', { name: 'Marketplace' }))
    expect(screen.queryByRole('button', { name: 'Check updates' })).toBeNull()
  })

  it('reuses cached bundles immediately when remounted with the same revision', async () => {
    let listCalls = 0
    const featureRequest: OptionalBundleManagerProps['featureRequest'] = <T,>(request: FeatureRequest) => {
      if (request.type === 'plugin.bundles.list') listCalls += 1
      return Promise.resolve(defaultResponse(request) as T)
    }
    const first = render(
      <OptionalBundleManager defaultExpanded revision={3} featureRequest={featureRequest} />,
    )
    expect(await screen.findByText('Review layer')).toBeTruthy()
    expect(listCalls).toBe(1)
    first.unmount()

    render(<OptionalBundleManager defaultExpanded revision={3} featureRequest={featureRequest} />)
    expect(screen.getByText('Review layer')).toBeTruthy()
    expect(screen.queryByText('Loading the DSH Plugin Manager…')).toBeNull()
    expect(listCalls).toBe(1)
  })
})
