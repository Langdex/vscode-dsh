// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ReactElement } from 'react'
import { SettingsTabs } from './settings-tabs.js'

const panels = {
  connection: <div>Connection content</div>,
  general: <div>General content</div>,
  models: <div>Models content</div>,
  presets: <div>Presets content</div>,
  plugins: <div>Plugins content</div>,
}
afterEach(() => {
  cleanup()
  sessionStorage.clear()
})
describe('settings section continuity', () => {
  it('reopens the last selected section', () => {
    const focused = (): ReactElement => <SettingsTabs panels={panels} />
    const first = render(focused())
    fireEvent.click(screen.getByRole('tab', { name: 'Plugins' }))
    first.unmount()
    const second = render(focused())
    expect(screen.getByText('Plugins content')).toBeDefined()
    second.unmount()
  })
  it('ignores a section that is no longer in the navigation', () => {
    sessionStorage.setItem('dsh-webview-settings-section', 'removed')
    render(<SettingsTabs panels={panels} />)
    expect(screen.getByText('General content')).toBeDefined()
  })
})
