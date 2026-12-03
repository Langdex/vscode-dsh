import type { ReactElement } from 'react'
import type { ToolCallView } from '@dsh-vscode/domain'

import { decodeToolValue } from './tool-presentation.js'
import { classifyTool, type ToolRowVariant } from './tool-row-model.js'
import { stringField } from './tool-row-text.js'

type ToolGlyphName = ToolRowVariant | 'page' | 'group' | 'warning'

export const pencilIconPath = 'M4 20l1-4.5L16.5 4a2 2 0 0 1 3 3L8 18.5 4 20Zm10.5-14 3 3'
export const terminalIconPath =
  'M7 4.5h10a2.5 2.5 0 0 1 2.5 2.5v10a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 17V7A2.5 2.5 0 0 1 7 4.5Zm1.5 5 2.5 2.5-2.5 2.5m5 0H16'

const toolGlyphPaths: Record<ToolGlyphName, string> = {
  bash: terminalIconPath,
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5M13.5 5l-3 14',
  read: 'M6 3.5h8l4 4v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Zm8 0v4h4M8 12h6m-6 4h6',
  edit: pencilIconPath,
  write: 'M12 20.5H6a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h8l4 4V11m-4-7.5v4h4m-1 6v7m-3.5-3.5h7',
  search: 'M16.5 10.5a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-1.7 4.3 4.7 4.7',
  web: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM3.5 12h17m-8.5-9c-4.5 4.1-4.5 13.9 0 18 4.5-4.1 4.5-13.9 0-18Z',
  page: 'M5 4.5h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-11a2 2 0 0 1 2-2ZM3 9h18M7 13h10m-10 3h6',
  skill: 'M12 6.5C9.5 4.5 6 4 3 5.5v13c3-1.5 6.5-1 9 1 2.5-2 6-2.5 9-1v-13c-3-1.5-6.5-1-9 1Zm0 0v13',
  todo: 'm3.5 7 1.5 1.5 3-3m-4.5 7 1.5 1.5 3-3m-4.5 7 1.5 1.5 3-3M11 7h9m-9 5.5h9M11 18h9',
  question:
    'M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 3v-3a2 2 0 0 1-1-2v-9a2 2 0 0 1 2-2ZM10 9a2 2 0 1 1 3.4 1.5c-.9.6-1.4 1.2-1.4 2m0 2.5h.01',
  other:
    'M18 4a4.5 4.5 0 0 0-5.5 5.7L4.6 17.6a1.9 1.9 0 0 0 2.7 2.7l7.9-7.9A4.5 4.5 0 0 0 21 7l-3 3-3-3 3-3Z',
  group:
    'M7 4.5h11a2 2 0 0 1 2 2v8m-5 5H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2Zm-7-8h5.5m-5.5 4h4',
  warning: 'm12 3.5 9.5 16H2.5L12 3.5Zm0 5.5v4.5m0 3h.01',
}

function toolGlyphName(tool: ToolCallView): ToolRowVariant | 'page' {
  const variant = classifyTool(tool.name)
  if (variant !== 'other') return variant
  switch (tool.presentation?.card) {
    case 'terminal':
      return 'bash'
    case 'diff':
      return 'edit'
    case 'read':
    case 'search':
    case 'web':
      return tool.presentation.card
    default:
      if (/^read[_-]/iu.test(tool.name.trim())) {
        const input = decodeToolValue(tool.inputSummary)
        const target = typeof input === 'string' ? input : stringField(input, 'url')
        return /^https?:\/\//iu.test(target?.trim() ?? '') ? 'page' : 'read'
      }
      return tool.category === 'execution' ? 'bash' : 'other'
  }
}

function toolIsActive(tool: ToolCallView): boolean {
  return tool.preparation !== undefined || tool.status === 'running'
}

export function ToolIcon({ tool }: { readonly tool: ToolCallView }): ReactElement {
  return <ToolGlyph name={toolGlyphName(tool)} active={toolIsActive(tool)} />
}

export function ToolGroupIcon({
  tools = [],
  failed = false,
}: {
  readonly tools?: readonly ToolCallView[]
  readonly failed?: boolean
}): ReactElement {
  if (failed) return <ToolGlyph name="warning" active={false} />
  const first = tools[0]
  const name = first === undefined ? 'group' : toolGlyphName(first)
  const mixed = tools.some((tool) => toolGlyphName(tool) !== name)
  return <ToolGlyph name={mixed ? 'group' : name} active={tools.some(toolIsActive)} />
}

function ToolGlyph(props: { readonly name: ToolGlyphName; readonly active: boolean }): ReactElement {
  return (
    <svg
      className={`dsh-tool-icon${props.active ? ' dsh-activity-icon--active' : ''}`}
      data-tool-icon={props.name}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d={toolGlyphPaths[props.name]} />
    </svg>
  )
}
