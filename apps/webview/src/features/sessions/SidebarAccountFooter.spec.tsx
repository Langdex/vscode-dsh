// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, type RenderResult } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../i18n.js'
import { SidebarAccountFooter, type SidebarAccountFooterProps } from './SidebarAccountFooter.js'

afterEach(() => {
  cleanup()
  document.documentElement.lang = ''
})

function renderFooter(
  overrides: Partial<SidebarAccountFooterProps> = {},
): RenderResult & { readonly props: SidebarAccountFooterProps } {
  const props: SidebarAccountFooterProps = {
    lifecycle: { status: 'credential-stored', attempt: null },
    lifecycleLoading: false,
    lifecycleBusy: false,
    signOutImpact: null,
    sessionExpired: false,
    details: {
      accountScopeRevision: 1,
      profile: {
        status: 'ready',
        value: {
          name: 'ottokim',
          contact: 'o***@example.test',
          avatarDataUri: 'data:image/png;base64,iVBORw0KGgo=',
        },
      },
      balance: {
        status: 'ready',
        value: {
          wallets: [{ currency: 'CNY', balance: '4' }],
          bonusWallets: [{ currency: 'CNY', balance: '1.50' }],
        },
      },
      bonus: { status: 'ready', value: null },
    },
    detailsLoading: false,
    onRefresh: vi.fn(),
    onOpenSettings: vi.fn(),
    onOpenPage: vi.fn(),
    onCheckSignOutImpact: vi.fn().mockResolvedValue(undefined),
    onStartSignIn: vi.fn(),
    onCancelSignIn: vi.fn(),
    onSignOut: vi.fn(),
    ...overrides,
  }
  document.documentElement.lang = 'zh-CN'
  return {
    props,
    ...render(
      <I18nProvider>
        <SidebarAccountFooter {...props} />
      </I18nProvider>,
    ),
  }
}

describe('SidebarAccountFooter', () => {
  it('renders single-row avatar, display name, inline balance, and upward quick menu', () => {
    const { props, container } = renderFooter()

    expect(screen.getByText('ottokim')).toBeTruthy()
    const img = container.querySelector<HTMLImageElement>('.dsh-sidebar-account__avatar-img')
    expect(img?.getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=')
    const balance = container.querySelector('.dsh-sidebar-account__balance')
    expect(balance?.textContent).toContain('4')

    fireEvent.click(screen.getByRole('button', { name: /ottokim/u }))
    expect(screen.getByRole('menu', { name: '账号菜单' })).toBeTruthy()

    fireEvent.click(screen.getByRole('menuitem', { name: '设置' }))
    expect(props.onOpenSettings).toHaveBeenCalledOnce()
    expect(screen.queryByRole('menu')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /ottokim/u }))
    fireEvent.click(screen.getByRole('menuitem', { name: '查看用量' }))
    expect(props.onOpenPage).toHaveBeenCalledWith('usage')

    fireEvent.click(screen.getByRole('button', { name: /ottokim/u }))
    fireEvent.click(screen.getByRole('menuitem', { name: '充值' }))
    expect(props.onOpenPage).toHaveBeenCalledWith('top-up')

    fireEvent.click(screen.getByRole('button', { name: /ottokim/u }))
    fireEvent.click(screen.getByRole('menuitem', { name: '刷新账号详情' }))
    expect(props.onRefresh).toHaveBeenCalledOnce()
  })

  it('falls back to display-name initial when avatarDataUri is absent or fails to load', () => {
    const { container } = renderFooter({
      details: {
        accountScopeRevision: 1,
        profile: { status: 'ready', value: { name: 'ottokim', contact: null } },
        balance: { status: 'ready', value: { wallets: [], bonusWallets: [] } },
        bonus: { status: 'unavailable' },
      },
    })

    expect(container.querySelector('.dsh-sidebar-account__avatar-img')).toBeNull()
    expect(container.querySelector('.dsh-sidebar-account__avatar-initial')?.textContent).toBe('O')
  })

  it('requires confirmation before signing out from the popup menu', async () => {
    const { props } = renderFooter()

    fireEvent.click(screen.getByRole('button', { name: /ottokim/u }))
    fireEvent.click(screen.getByRole('menuitem', { name: '退出登录' }))
    expect(props.onSignOut).not.toHaveBeenCalled()

    expect(props.onCheckSignOutImpact).toHaveBeenCalledOnce()
    await screen.findByText(/无法确认当前是否有账号任务/u)
    const confirmButtons = screen.getAllByRole('button', { name: '退出登录' })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)
    expect(props.onSignOut).toHaveBeenCalledOnce()
  })

  it('renders compact sign-in and settings controls when signed out', () => {
    const { props } = renderFooter({
      lifecycle: { status: 'signed-out', attempt: null },
      details: null,
    })

    fireEvent.click(screen.getByRole('button', { name: '登录' }))
    expect(props.onStartSignIn).toHaveBeenCalledOnce()

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(props.onOpenSettings).toHaveBeenCalledOnce()
  })

  it('keeps browser fallback and cancellation available during Desktop reauthorization', () => {
    const id = 'd80ff092-0cdd-4a34-b5fb-05503d8574d8'
    const { props } = renderFooter({
      desktop: true,
      sessionExpired: true,
      lifecycle: { status: 'credential-stored', attempt: { id, phase: 'waiting-browser' } },
    })
    fireEvent.click(screen.getByRole('button', { name: '在浏览器中打开登录页' }))
    expect(props.onStartSignIn).toHaveBeenCalledWith(id)
    fireEvent.click(screen.getByRole('button', { name: '取消登录' }))
    expect(props.onCancelSignIn).toHaveBeenCalledWith(id)
  })

  it('prevents duplicate sign-in clicks and exposes cancel while awaiting browser authorization', () => {
    const attemptId = 'd80ff092-0cdd-4a34-b5fb-05503d8574d8'
    const { props } = renderFooter({
      lifecycle: {
        status: 'signed-out',
        attempt: { id: attemptId, phase: 'waiting-browser' },
      },
      details: null,
    })

    const statusButton = screen.getByRole('button', { name: '等待浏览器授权' })
    expect(statusButton.hasAttribute('disabled')).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: '取消登录' }))
    expect(props.onCancelSignIn).toHaveBeenCalledWith(attemptId)
  })
})
