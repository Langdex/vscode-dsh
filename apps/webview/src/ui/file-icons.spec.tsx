// @vitest-environment jsdom

import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'

import { FileIcon, fileIconForPath } from './file-icons.js'

/** Vite may inline a small SVG as a data URI or emit it as a file URL. */
const BUNDLED_SVG = /^(?:data:image\/svg\+xml|[^\s]*\.svg(?:\?[^\s]*)?$)/u

describe('fileIconForPath', () => {
  afterEach(() => cleanup())

  it.each<readonly [string, string]>([
    ['src/main.ts', 'typescript'],
    ['src/types/index.d.ts', 'typescript'],
    ['src/AutomationEditor.tsx', 'react'],
    ['src/Legacy.JSX', 'react'],
    ['CHANGELOG.md', 'time_cop'],
    ['docs/changelog.md', 'time_cop'],
    ['build.cmd', 'windows'],
    ['scripts/RUN.BAT', 'windows'],
    ['scripts/deploy.ps1', 'powershell'],
    ['README.md', 'info'],
    ['LICENSE', 'license'],
    ['package.json', 'npm'],
    ['package-lock.json', 'npm'],
    ['yarn.lock', 'yarn'],
    ['tsconfig.json', 'tsconfig'],
    ['.vscode/settings.json', 'settings'],
    ['Dockerfile', 'docker'],
    ['Makefile', 'makefile'],
    ['src\\nested\\main.rs', 'rust'],
    ['.gitignore', 'gitignore'],
    ['.env.local', 'config'],
    ['query/schema.graphql', 'graphql'],
    ['styles/App.module.scss', 'sass'],
    ['diagram.svg', 'svg'],
  ])('maps %s to the bundled %s icon', (filePath, iconName) => {
    const icon = fileIconForPath(filePath)
    expect(icon?.name).toBe(iconName)
    expect(icon?.base).toMatch(BUNDLED_SVG)
  })

  it('keeps the foreground mask only for icons that need a second layer', () => {
    const rust = fileIconForPath('src/main.rs')
    expect(rust?.foregroundMask).toBeDefined()
    expect(rust?.foregroundMask).toMatch(BUNDLED_SVG)

    const json = fileIconForPath('config.json')
    expect(json?.name).toBe('json')
    expect(json?.foregroundMask).toBeUndefined()
  })

  it.each(['src/notes.unknown', 'src.v2/Makefile.bak', 'folder.with.dots/file', '.foo', '', 'src/', 'src\\'])(
    'returns no icon for unsupported file %s',
    (filePath) => {
      expect(fileIconForPath(filePath)).toBeUndefined()
    },
  )

  it('renders a decorative image layer with an empty alt text', () => {
    const { container } = render(<FileIcon filePath="AutomationEditor.tsx" />)
    const icon = container.querySelector<HTMLElement>('[data-file-icon="react"]')
    expect(icon).not.toBeNull()
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    const image = icon?.querySelector('img')
    expect(image?.getAttribute('alt')).toBe('')
    expect(image?.getAttribute('src')).toMatch(BUNDLED_SVG)
    expect(image?.getAttribute('draggable')).toBe('false')
    expect(icon?.querySelector('.dsh-file-icon__foreground')).toBeNull()
  })

  it('overlays the foreground mask for a neutral icon', () => {
    const { container } = render(<FileIcon filePath="src/main.rs" />)
    const icon = container.querySelector<HTMLElement>('[data-file-icon="rust"]')
    expect(icon?.querySelectorAll('.dsh-file-icon__layer').length).toBe(2)
    const foreground = icon?.querySelector<HTMLElement>('.dsh-file-icon__foreground')
    expect(foreground?.style.getPropertyValue('--dsh-file-icon-mask')).toMatch(
      /rust\.svg|data:image\/svg\+xml/u,
    )
  })

  it('renders nothing for an unsupported or empty path', () => {
    const { container } = render(
      <>
        <FileIcon filePath="src/notes.unknown" />
        <FileIcon filePath="" />
      </>,
    )
    expect(container.childNodes.length).toBe(0)
  })
})
