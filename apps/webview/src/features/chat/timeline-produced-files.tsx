import { isArtifactReference } from '@dsh-vscode/domain'
import type { ReactElement } from 'react'
import type { Translate } from '../../i18n.js'
import { Icon, type IconName } from '../../ui/Icon.js'
import type { ToolTimelineNode } from './ToolCallCollection.js'
import type { DisplayTimelineNode } from './timeline-shared.js'

function deliveryIcon(name: string): IconName {
  if (/\.(png|jpe?g|gif|svg|webp|avif|bmp|ico)$/i.test(name)) return 'image'
  if (/\.html?$/i.test(name)) return 'monitor'
  if (/\.([cm]?[jt]sx?|css|json|py|rs|go|java|cpp|sh|yaml|yml)$/i.test(name)) return 'code'
  return 'file'
}

export function renderDeliverables(
  node: Extract<DisplayTimelineNode, { readonly kind: 'deliverables' }>,
  onOpenLink: ((href: string) => void) | undefined,
  onShowInFolder: ((href: string) => void) | undefined,
  t: Translate,
): ReactElement {
  return (
    <section className="dsh-timeline__presented-card" aria-label={t('timeline.deliverables')}>
      <ul className="dsh-timeline__presented-files" data-presented-files-row="true">
        {node.files.map((file, index) => {
          const label = producedFileLabel(file.path)
          const pathTitle = isArtifactReference(file.path)
            ? label + ' · ' + t('changes.turn.external')
            : file.path
          const title = file.description?.trim() ? pathTitle + '\n' + file.description : pathTitle
          const icon = deliveryIcon(label)
          const FileName = onOpenLink ? 'button' : 'span'
          return (
            <li className="dsh-timeline__presented-file" key={`${file.path}:${index}`}>
              <FileName
                className="dsh-timeline__presented-file-name"
                title={title}
                {...(onOpenLink && {
                  type: 'button' as const,
                  'aria-label': t('timeline.openPresented', { name: label }),
                  onClick: () => onOpenLink(file.path),
                })}
              >
                <Icon name={icon} className={`dsh-delivery-icon--${icon}`} />
                <span>{label}</span>
              </FileName>
              {file.description?.trim() && <span className="dsh-sr-only">{file.description}</span>}
              {onShowInFolder === undefined ? null : (
                <button
                  className="dsh-timeline__presented-file-reveal"
                  type="button"
                  title={t('timeline.showInFolder')}
                  aria-label={t('timeline.revealPresented', { name: label })}
                  onClick={() => onShowInFolder(file.path)}
                >
                  <Icon name="folder" />
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export function producedFilePaths(tools: readonly ToolTimelineNode[]): readonly string[] {
  const cached = producedFilePathsCache.get(tools)
  if (cached !== undefined) return cached

  const paths: string[] = []
  const seen = new Set<string>()
  for (const node of tools) {
    const tool = node.tool
    if (tool.status !== 'completed' || !isMutationTool(tool)) continue
    for (const location of tool.locations ?? []) {
      if (seen.has(location.path)) continue
      seen.add(location.path)
      paths.push(location.path)
      if (paths.length >= 6) {
        producedFilePathsCache.set(tools, paths)
        return paths
      }
    }
  }
  const result = paths.length === 0 ? EMPTY_PRODUCED_FILE_PATHS : paths
  producedFilePathsCache.set(tools, result)
  return result
}

// Timeline snapshots are immutable, so the tool-array identity safely scopes
// this projection cache without retaining completed conversations forever.
const producedFilePathsCache = new WeakMap<readonly ToolTimelineNode[], readonly string[]>()
const EMPTY_PRODUCED_FILE_PATHS: readonly string[] = []

function isMutationTool(tool: ToolTimelineNode['tool']): boolean {
  const metadata = tool.metadata
  return (
    tool.category === 'diff' ||
    tool.category === 'edit' ||
    metadata.card === 'diff' ||
    metadata.kind === 'edit'
  )
}

export function producedFileLabel(path: string): string {
  const normalized = path.replace(/[\\/]+$/u, '')
  const slash = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'))
  return slash >= 0 && slash + 1 < normalized.length ? normalized.slice(slash + 1) : normalized
}
