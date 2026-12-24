// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { TimelineNode } from '@dsh-vscode/timeline'
import { ToolCard } from '@dsh-vscode/ui'

import { FocusedToolActivity } from './FocusedToolActivity.js'
import { ToolCallCollection } from './ToolCallCollection.js'

const translate = (key: string, params?: Readonly<Record<string, string | number>>): string => {
  if (key === 'timeline.toolSubcalls') return 'Nested tool calls'
  if (key === 'timeline.focused.preparing') return 'Preparing tools'
  if (key === 'timeline.focused.tools') return `Show ${params?.count ?? 0} tool calls`
  if (key === 'toolcard.status.running') return 'Running'
  if (key === 'toolcard.status.completed') return 'Done'
  if (key === 'toolcard.status.failed') return 'Failed'
  if (key === 'toolrow.title.bash') return 'Bash'
  return key
}

function toolNode(
  id: string,
  parentCallId?: string,
  status: 'running' | 'completed' | 'failed' = 'completed',
  presentation?: Extract<TimelineNode, { readonly kind: 'tool' }>['tool']['presentation'],
): Extract<TimelineNode, { readonly kind: 'tool' }> {
  return {
    kind: 'tool',
    id,
    tool: {
      id,
      ...(parentCallId === undefined ? {} : { parentCallId }),
      name: id === 'root' ? 'run_code' : id,
      category: 'test',
      title: id,
      status,
      inputSummary: id,
      ...(presentation === undefined ? {} : { presentation }),
      metadata: {},
    },
  }
}

describe('ToolCallCollection', () => {
  afterEach(() => cleanup())

  it('shows sandbox guidance for an expanded generic tool', () => {
    const tool = {
      ...toolNode('third-party', undefined, 'failed').tool,
      failureKind: 'windows-sandbox-access-denied' as const,
    }
    render(
      <ToolCard
        tool={tool}
        expanded
        onToggle={() => undefined}
        translate={(key) =>
          key === 'tool.sandbox.windowsAccessDenied' ? 'Sandbox permission guidance' : key
        }
      />,
    )
    expect(screen.getByText('Sandbox permission guidance')).toBeTruthy()
  })

  it('opens a focused web target without toggling its independently controlled details', () => {
    const open = vi.fn()
    const expand = vi.fn()
    const source = toolNode('web_fetch', undefined, 'completed', {
      phase: 'result',
      card: 'web',
      kind: 'fetch',
      url: 'https://example.test/page',
      statusCode: 200,
      truncated: false,
    })
    const view = render(
      <ToolCallCollection
        tools={[source]}
        expanded={new Set()}
        onExpandedChange={expand}
        translate={translate}
        onOpenLink={open}
      />,
    )
    const target = view.container.querySelector<HTMLButtonElement>('.dsh-tool-row__inline-target')!
    target.focus()
    fireEvent.click(target)
    expect(open).toHaveBeenCalledWith('https://example.test/page')
    expect(expand).not.toHaveBeenCalled()
    const toggle = view.container.querySelector<HTMLButtonElement>('.dsh-tool-row__toggle')!
    fireEvent.click(toggle)
    expect(expand).toHaveBeenCalledWith(new Set(['web_fetch']))
    expect(target.closest('button')?.parentElement?.closest('button')).toBeNull()
    expect(document.getElementById(toggle.getAttribute('aria-controls') ?? '')).not.toBeNull()
  })

  it('labels preparing tools and keeps their private arguments hidden', () => {
    const preview = toolNode('preview')
    const tools = [
      toolNode('first'),
      toolNode('second'),
      {
        ...preview,
        tool: {
          ...preview.tool,
          status: 'queued' as const,
          inputSummary: 'PRIVATE_INPUT',
          preparation: { attemptId: 'attempt-1', updateIndex: 1, description: 'Inspect metadata' },
        },
      },
    ]
    const view = render(
      <FocusedToolActivity
        transcriptView="compact"
        tools={tools}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={(key, params) =>
          key === 'toolrow.preparing' ? 'Preparing arguments' : translate(key, params)
        }
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Preparing tools' }))
    expect(view.container.querySelector('[data-state="preparing"]')?.textContent).toContain(
      'Preparing arguments',
    )
    expect(view.container.textContent).not.toContain('PRIVATE_INPUT')
    expect(view.container.querySelectorAll('[data-state=preparing]')).toHaveLength(1)
  })

  it('keeps grouped calls inert during the closing height transition', () => {
    const view = render(
      <FocusedToolActivity
        transcriptView="compact"
        tools={[toolNode('first'), toolNode('second')]}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={translate}
      />,
    )
    const summary = screen.getByRole('button', { name: 'Show 2 tool calls' })
    const panel = document.getElementById(summary.getAttribute('aria-controls') ?? '')!
    // Hold every transition open so the closing frame can be inspected.
    Object.defineProperty(panel, 'getAnimations', {
      configurable: true,
      value: () => [{ finished: new Promise(() => undefined) }],
    })

    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    const list = view.container.querySelector<HTMLElement>('.dsh-focused-tools__body')!
    expect(list.textContent).toContain('first')

    fireEvent.click(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('false')
    expect(panel.hasAttribute('inert')).toBe(true)
    expect(panel.querySelector('.dsh-focused-tools__body')?.textContent).toContain('first')
  })

  it('labels a collapsed group by the failure its latest shell row states', () => {
    render(
      <FocusedToolActivity
        transcriptView="compact"
        tools={[
          toolNode('first', undefined, 'completed'),
          toolNode('bash', undefined, 'completed', {
            phase: 'result',
            card: 'terminal',
            output: 'boom',
            exitCode: 2,
          }),
        ]}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={translate}
      />,
    )

    expect(screen.getByText('Failed')).toBeDefined()
    const summary = screen.getByRole('button', { name: /Show 2 tool calls.*Failed/u })
    expect(summary.querySelector('[data-tool-icon="warning"]')).not.toBeNull()
  })

  it('shows the action icon for matching calls and a stacked icon for mixed calls', () => {
    const view = (tools: readonly ReturnType<typeof toolNode>[]): ReactElement => (
      <FocusedToolActivity
        transcriptView="compact"
        tools={tools}
        expanded={new Set()}
        onExpandedChange={vi.fn()}
        translate={translate}
      />
    )
    const bash = toolNode('bash', undefined, 'running')
    const { rerender } = render(view([bash, toolNode('pwsh')]))
    const summary = screen.getByRole('button', { name: 'Show 2 tool calls' })
    expect(summary.querySelector('[data-tool-icon="bash"].dsh-activity-icon--active')).not.toBeNull()

    rerender(view([toolNode('read'), toolNode('edit')]))
    expect(summary.querySelector('[data-tool-icon="group"]')).not.toBeNull()
    expect(summary.querySelector('.dsh-activity-icon--active')).toBeNull()

    const page = toolNode('read_page')
    const pageCall = (id: string, inputSummary: string): ReturnType<typeof toolNode> => ({
      ...page,
      id,
      tool: { ...page.tool, id, inputSummary },
    })
    rerender(
      view([
        pageCall('page-a', 'https://example.test/news'),
        pageCall('page-b', JSON.stringify({ url: 'https://example.test/releases' })),
      ]),
    )
    expect(summary.querySelector('[data-tool-icon="page"]')).not.toBeNull()
    fireEvent.click(summary)
    const panel = document.getElementById(summary.getAttribute('aria-controls') ?? '')
    expect(panel?.querySelectorAll('.dsh-tool-card__icon [data-tool-icon="page"]')).toHaveLength(2)
  })

  it.each(['run_code', 'cua_run_code'])('summarizes completed %s calls until expanded', (name) => {
    const root = toolNode(name)
    const { container } = render(
      <ToolCallCollection
        tools={[root, toolNode('read', name), toolNode('grep', name)]}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={translate}
      />,
    )
    const summary = screen.getByRole('button', { name: /Nested tool calls/ })
    expect(summary.querySelector('[data-tool-icon]')).not.toBeNull()
    expect(summary.querySelector('.dsh-timeline__tool-group-count')?.textContent).toBe('2')
    expect(summary.querySelector('.dsh-disclosure-chevron')).not.toBeNull()
    const panel = document.getElementById(summary.getAttribute('aria-controls') ?? '')
    expect(panel?.classList.contains('dsh-disclosure')).toBe(true)
    expect(panel?.dataset.open).toBe('false')
    expect(container.querySelector('[data-subcalls]')).toBeNull()
    fireEvent.click(summary)
    expect(panel?.dataset.open).toBe('true')
    expect(panel?.querySelectorAll('[data-subcalls] [data-tool-call-id]')).toHaveLength(2)
    fireEvent.click(summary)
    expect(panel?.dataset.open).toBe('false')
    expect(panel?.querySelector('[data-subcalls]')).toBeNull()
  })

  it.each(['run_code', 'cua_run_code'])('keeps the %s summary when a child detail opens', (name) => {
    const tools = [toolNode(name), toolNode('read', name), toolNode('grep', name)]
    const view = (expanded: string[]): ReactElement => (
      <ToolCallCollection
        tools={tools}
        expanded={new Set(expanded)}
        onExpandedChange={() => undefined}
        translate={translate}
      />
    )
    const { rerender } = render(view([]))
    const summary = screen.getByRole('button', { name: /Nested tool calls/ })
    fireEvent.click(summary)
    rerender(view(['read']))
    expect(screen.getByRole('button', { name: /Nested tool calls/ })).toBe(summary)
    expect(summary.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(summary)
    expect(screen.queryByRole('group', { name: 'Nested tool calls' })).toBeNull()
    fireEvent.click(summary)
    expect(screen.getByRole('group', { name: 'Nested tool calls' })).toBeDefined()
    rerender(view([]))
    expect(summary.getAttribute('aria-expanded')).toBe('true')
  })

  it('reveals an already expanded descendant without hiding the program summary', () => {
    render(
      <ToolCallCollection
        tools={[toolNode('root'), toolNode('child', 'root'), toolNode('read', 'child')]}
        expanded={new Set(['read'])}
        onExpandedChange={() => undefined}
        translate={translate}
      />,
    )
    expect(screen.getByRole('button', { name: /Nested tool calls/ }).getAttribute('aria-expanded')).toBe(
      'true',
    )
    expect(document.querySelector('[data-tool-call-id="read"]')).not.toBeNull()
  })

  it('renders recursively nested child calls with their independent lifecycle status', () => {
    const onExpandedChange = (): void => undefined
    const { container } = render(
      <ToolCallCollection
        tools={[
          toolNode('root', undefined, 'running'),
          toolNode('child', 'root', 'completed'),
          toolNode('grandchild', 'child', 'failed'),
        ]}
        expanded={new Set()}
        onExpandedChange={onExpandedChange}
        translate={translate}
      />,
    )

    const subcalls = container.querySelector<HTMLElement>('[data-subcalls="true"]')
    expect(subcalls).not.toBeNull()
    if (subcalls === null) return
    expect(subcalls.querySelectorAll('[data-tool-call-id]').length).toBe(2)
    expect(subcalls.querySelector('[data-tool-call-id="child"]')).not.toBeNull()
    expect(subcalls.querySelector('[data-tool-call-id="grandchild"]')).not.toBeNull()
    expect(container.querySelector('[data-tool-call-id="root"] .dsh-tool-card--running')).not.toBeNull()
    expect(container.querySelector('[data-tool-call-id="child"] .dsh-tool-card--completed')).not.toBeNull()
    expect(container.querySelector('[data-tool-call-id="grandchild"] .dsh-tool-card--failed')).not.toBeNull()
  })

  it('does not hide an orphan child when the parent is outside the rendered window', () => {
    render(
      <ToolCallCollection
        tools={[toolNode('child', 'missing-parent', 'running')]}
        expanded={new Set()}
        onExpandedChange={() => undefined}
        translate={translate}
      />,
    )

    expect(document.querySelector('[data-tool-call-id="child"]')).not.toBeNull()
    expect(screen.queryByRole('group', { name: 'Nested tool calls' })).toBeNull()
  })
})

describe('tool result gallery', () => {
  afterEach(() => cleanup())
  it('loads nested tool images only after that tool is expanded', async () => {
    const image = {
      attachmentId: 'opaque-image',
      mediaType: 'image/png' as const,
      bytes: 80,
      width: 2,
      height: 1,
    }
    const child = toolNode('read_image', 'root')
    const tools = [toolNode('root'), { ...child, tool: { ...child.tool, images: [image] } }]
    const onLoadImage = vi.fn().mockResolvedValue('data:image/png;base64,iVBORw0KGgo=')
    const props = { tools, onExpandedChange: (): void => undefined, translate, onLoadImage }
    const view = render(<ToolCallCollection {...props} expanded={new Set()} />)
    expect(onLoadImage).not.toHaveBeenCalled()
    view.rerender(<ToolCallCollection {...props} expanded={new Set(['read_image'])} />)
    await screen.findByRole('button', { name: 'timeline.openImage' })
    expect(onLoadImage).toHaveBeenCalledExactlyOnceWith(image)
  })
})
