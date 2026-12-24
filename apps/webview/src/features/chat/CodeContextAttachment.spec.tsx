// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { MessageAttachment } from '@dsh-vscode/domain'
import type { Translate } from '../../i18n.js'
import { CodeContextAttachment } from './CodeContextAttachment.js'

const BUNDLED_SVG = /^(?:data:image\/svg\+xml|[^\s]*\.svg(?:\?[^\s]*)?$)/u
const translate: Translate = (key) => key

function renderAttachment(
  attachment: MessageAttachment,
  onOpenLink: (href: string, onFailure?: () => void) => void = vi.fn(),
): ReturnType<typeof render> {
  return render(
    <CodeContextAttachment attachment={attachment} onOpenLink={onOpenLink} translate={translate} />,
  )
}

describe('CodeContextAttachment', () => {
  afterEach(() => cleanup())

  it.each<readonly [string, string, string, string | undefined]>([
    ['CHANGELOG.md:19-19', 'time_cop', 'CHANGELOG.md', 'L19'],
    ['src/AutomationEditor.tsx:14-22', 'react', 'src/AutomationEditor.tsx', 'L14–22'],
    ['build.cmd:1-1', 'windows', 'build.cmd', 'L1'],
    ['src/main.ts', 'typescript', 'src/main.ts', undefined],
  ])('shows the file type icon for a sent context %s', (name, iconName, fileName, lineLabel) => {
    renderAttachment({ name, sourceLink: `${fileName}#L1C1-L1C1`, previewText: 'captured' })
    const button = screen.getByRole('button')
    const icon = button.querySelector<HTMLElement>(`[data-file-icon="${iconName}"]`)
    expect(icon).not.toBeNull()
    expect(icon?.getAttribute('aria-hidden')).toBe('true')
    expect(icon?.querySelector('img')?.getAttribute('alt')).toBe('')
    expect(icon?.querySelector('img')?.getAttribute('src')).toMatch(BUNDLED_SVG)
    expect(button.querySelector('.dsh-code-context__name')?.textContent).toBe(fileName)
    expect(button.querySelector('.dsh-code-context__lines')?.textContent).toBe(lineLabel)
    expect(button.querySelectorAll(':scope > .dsh-icon')).toHaveLength(1)
  })

  it('keeps the file type icon when a sent selection falls back to its captured text', () => {
    const onOpenLink = vi.fn((_href: string, onFailure?: () => void) => {
      onFailure?.()
    })
    const { container } = renderAttachment(
      {
        name: 'src/AutomationEditor.tsx:14-22',
        sourceLink: 'src/AutomationEditor.tsx#L14C1-L22C1',
        previewText: 'const captured = true',
      },
      onOpenLink,
    )

    fireEvent.click(screen.getByRole('button', { name: 'src/AutomationEditor.tsx#14–22' }))
    expect(onOpenLink).toHaveBeenCalledTimes(1)
    const details = container.querySelector<HTMLDetailsElement>('.dsh-message-context')
    expect(details?.open).toBe(true)
    const summary = details?.querySelector('summary')
    expect(summary?.querySelector('[data-file-icon="react"]')).not.toBeNull()
    expect(summary?.querySelector('.dsh-code-context__name')?.textContent).toBe('src/AutomationEditor.tsx')
    expect(summary?.querySelector('.dsh-code-context__lines')?.textContent).toBe('L14–22')
    expect(details?.querySelector('pre')?.textContent).toBe('const captured = true')
  })

  it.each(['notes.unknown:1-1', '[file]', 'plain'])(
    'keeps the generic code icon for an unsupported sent context %s',
    (name) => {
      const { container } = renderAttachment({
        name,
        sourceLink: `${name}.txt#L1C1-L1C1`,
        previewText: 'captured',
      })
      expect(container.querySelector('[data-file-icon]')).toBeNull()
      expect(container.querySelectorAll('.dsh-code-context > .dsh-icon')).toHaveLength(2)
    },
  )
})
