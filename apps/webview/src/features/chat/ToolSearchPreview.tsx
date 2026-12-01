import { useState, useId, type ReactElement, type ReactNode } from 'react'
import type { ToolSearchRenderProps } from '@dsh-vscode/ui'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import { CopyButton } from './CopyButton.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

const DEFAULT_MAX_LINES = 16

type SearchView = ToolSearchRenderProps['view']

type SearchRow =
  | {
      readonly type: 'file'
      readonly path: string
      readonly count: number
      readonly index: number
      readonly collapsed: boolean
    }
  | {
      readonly type: 'match'
      readonly lineNumber: number
      readonly line: string
      readonly key: string
      readonly fileIndex: number
    }
  | { readonly type: 'path'; readonly path: string }

type FileRow = Extract<SearchRow, { readonly type: 'file' }>

/**
 * Webview renderer for the two structured DSH search result shapes. It keeps
 * file attribution when the result fold cuts through a match group, and the
 * copy action always includes the complete retained result rather than only
 * the currently visible rows.
 */
export function ToolSearchPreview(props: ToolSearchRenderProps): ReactElement {
  const { t: defaultTranslate } = useI18n()
  const translate = props.translate ?? defaultTranslate
  const [expanded, setExpanded] = useState(false)
  const foldId = useId()
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(() => new Set())
  const rows = toRows(props.view, collapsed)
  const shown = shownCount(props.view)
  const empty = rows.length === 0
  // Keep the head and tail boundaries fixed so a file keeps its header and
  // focus when its matches collapse, including headers restored at the tail.
  const hasFold = rows.length > DEFAULT_MAX_LINES
  const headLines = Math.ceil(DEFAULT_MAX_LINES / 2)
  const tailLines = DEFAULT_MAX_LINES - headLines
  const head = hasFold ? rows.slice(0, headLines) : rows
  const naturalTail = hasFold ? rows.slice(-tailLines) : []
  const hidden = hasFold
    ? rows.slice(headLines, -tailLines).filter((row) => row.type !== 'match' || !collapsed.has(row.fileIndex))
        .length
    : 0
  const tailLead = naturalTail[0]
  const tailHeader =
    tailLead?.type === 'match' && !head.some((row) => row.type === 'file' && row.index === tailLead.fileIndex)
      ? rows.find((row): row is FileRow => row.type === 'file' && row.index === tailLead.fileIndex)
      : undefined
  const tail = tailHeader === undefined ? naturalTail : naturalTail.slice(1)

  const toggleFile = (index: number): void => {
    setCollapsed((previous) => {
      const next = new Set(previous)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  return (
    <div className="dsh-tool-search-preview" data-search={props.view.shape}>
      <div className="dsh-tool-search-preview__header">
        <span className="dsh-tool-search-preview__summary">{summaryText(props.view, shown, translate)}</span>
        {empty ? null : (
          <CopyButton
            text={copyText(props.view)}
            className="dsh-tool-search-preview__copy"
            translate={translate}
          />
        )}
      </div>
      {empty ? (
        <div className="dsh-tool-search-preview__empty">{translate('toolrow.presentation.noResults')}</div>
      ) : (
        <div className="dsh-tool-search-preview__body" tabIndex={0}>
          {renderRows(head, collapsed, toggleFile)}
          {hidden > 0 ? (
            <button
              type="button"
              className="dsh-tool-search-preview__fold"
              aria-expanded={expanded}
              aria-controls={foldId}
              aria-label={
                expanded
                  ? translate('toolrow.presentation.collapseSearchLines')
                  : translate('toolrow.presentation.expandSearchLines', { count: hidden })
              }
              onClick={(event) => {
                preserveDisclosurePosition(event.currentTarget)
                setExpanded((value) => !value)
              }}
            >
              {expanded
                ? translate('toolrow.presentation.collapseSearchLines')
                : translate('toolrow.presentation.expandSearchLines', { count: hidden })}
            </button>
          ) : null}
          {hidden > 0 ? (
            <AnimatedDisclosure id={foldId} open={expanded} className="dsh-tool-preview-fold">
              {expanded
                ? renderRows(rows.slice(headLines, rows.length - tail.length), collapsed, toggleFile)
                : null}
            </AnimatedDisclosure>
          ) : null}
          {renderRows(
            tailHeader === undefined || expanded ? tail : [tailHeader, ...tail],
            collapsed,
            toggleFile,
          )}
        </div>
      )}
      {props.recovery === undefined ? null : (
        <div className="dsh-tool-search-preview__recovery">{props.recovery}</div>
      )}
    </div>
  )
}

function renderRows(
  rows: readonly SearchRow[],
  collapsed: ReadonlySet<number>,
  toggleFile: (index: number) => void,
): ReactElement[] {
  const blocks: ReactElement[] = []
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index]
    if (row === undefined) continue
    if (row.type !== 'file') {
      if (row.type !== 'match' || !collapsed.has(row.fileIndex))
        blocks.push(<div key={rowKey(row)}>{renderRow(row)}</div>)
      continue
    }
    const matches: ReactElement[] = []
    for (let next = rows[index + 1]; next?.type === 'match'; next = rows[index + 1]) {
      matches.push(<div key={rowKey(next)}>{renderRow(next)}</div>)
      index += 1
    }
    blocks.push(
      <SearchFileDisclosure key={rowKey(row)} row={row} onToggle={toggleFile}>
        {matches}
      </SearchFileDisclosure>,
    )
  }
  return blocks
}

function renderRow(row: Exclude<SearchRow, FileRow>): ReactElement {
  if (row.type === 'path') return <div className="dsh-tool-search-preview__line">{row.path}</div>
  return (
    <div className="dsh-tool-search-preview__line">
      <span className="dsh-tool-search-preview__line-number">{row.lineNumber}: </span>
      {row.line}
    </div>
  )
}

function SearchFileDisclosure({
  row,
  onToggle,
  children,
}: {
  readonly row: FileRow
  readonly onToggle: (index: number) => void
  readonly children: ReactNode
}): ReactElement {
  const contentId = useId()
  return (
    <div>
      <button
        type="button"
        className="dsh-tool-search-preview__file-header"
        aria-expanded={!row.collapsed}
        aria-controls={contentId}
        onClick={(event) => {
          preserveDisclosurePosition(event.currentTarget)
          onToggle(row.index)
        }}
      >
        <Icon name={row.collapsed ? 'chevron-right' : 'chevron-down'} />
        <span className="dsh-tool-search-preview__file-path" title={row.path}>
          {row.path}
        </span>
        <span className="dsh-tool-search-preview__file-count">{row.count}</span>
      </button>
      <AnimatedDisclosure id={contentId} open={!row.collapsed} className="dsh-tool-preview-fold">
        {children}
      </AnimatedDisclosure>
    </div>
  )
}

function toRows(view: SearchView, collapsed: ReadonlySet<number>): SearchRow[] {
  if (view.shape === 'paths') return view.paths.map((path) => ({ type: 'path', path }))
  const rows: SearchRow[] = []
  view.files.forEach((file, fileIndex) => {
    const isCollapsed = collapsed.has(fileIndex)
    rows.push({
      type: 'file',
      path: file.path,
      count: file.matches.length,
      index: fileIndex,
      collapsed: isCollapsed,
    })
    file.matches.forEach((match, matchIndex) => {
      rows.push({
        type: 'match',
        lineNumber: match.lineNumber,
        line: match.line,
        key: `${fileIndex}:${match.lineNumber}:${matchIndex}`,
        fileIndex,
      })
    })
  })
  return rows
}

function shownCount(view: SearchView): number {
  return view.shape === 'paths'
    ? view.paths.length
    : view.files.reduce((sum, file) => sum + file.matches.length, 0)
}

function summaryText(
  view: SearchView,
  shown: number,
  translate: NonNullable<ToolSearchRenderProps['translate']>,
): string {
  if (view.shape === 'paths')
    return translate(
      view.truncated ? 'toolrow.presentation.searchPathsSummary' : 'toolrow.presentation.searchPathsCount',
      {
        shown,
        total: view.total,
      },
    )
  return translate(
    view.truncated ? 'toolrow.presentation.searchMatchesSummary' : 'toolrow.presentation.searchMatchesCount',
    {
      shown,
      total: view.total,
      files: view.files.length,
    },
  )
}

function copyText(view: SearchView): string {
  if (view.shape === 'paths') return view.paths.join('\n')
  return view.files
    .map((file) =>
      [file.path, ...file.matches.map((match) => `${match.lineNumber}: ${match.line}`)].join('\n'),
    )
    .join('\n\n')
}

function rowKey(row: SearchRow): string {
  if (row.type === 'match') return `match:${row.key}`
  if (row.type === 'file') return `file:${row.index}`
  return `path:${row.path}`
}
