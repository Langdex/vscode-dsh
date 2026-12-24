import { memo, useCallback, useId, useState, type ReactElement } from 'react'
import { terminalPresentationFailed, type MessageImageReference } from '@dsh-vscode/domain'
import { projectToolCallTree, type TimelineNode, type ToolCallTreeNode } from '@dsh-vscode/timeline'
import {
  DisclosureChevron,
  ToolGroupIcon,
  ToolRendererRegistry,
  toolNameLabel,
  type ToolCodeRenderProps,
  type ToolDiffRenderProps,
  type ToolSearchRenderProps,
  type ToolTerminalRenderProps,
  type ToolWebRenderProps,
} from '@dsh-vscode/ui'
import { ContentFlow } from '../../components/common/index.js'
import type { Translate } from '../../i18n.js'
import { MessageImages } from './MessageImages.js'
import { ToolCodePreview } from './ToolCodePreview.js'
import { ToolDiffPreview } from './ToolDiffPreview.js'
import { ToolSearchPreview } from './ToolSearchPreview.js'
import { ToolTerminalPreview } from './ToolTerminalPreview.js'
import { ToolWebPreview } from './ToolWebPreview.js'
import { preserveDisclosurePosition } from '../../components/common/useScrollFollow.js'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'

export type ToolTimelineNode = Extract<TimelineNode, { readonly kind: 'tool' }>

export interface ToolCallCollectionProps {
  readonly tools: readonly ToolTimelineNode[]
  readonly expanded: ReadonlySet<string>
  readonly onExpandedChange: (expanded: ReadonlySet<string>) => void
  readonly translate: Translate
  readonly onOpenLink?: (href: string) => void
  readonly onLoadImage?: (image: MessageImageReference) => Promise<string | undefined>
}

const toolRendererRegistry = new ToolRendererRegistry()

export const ToolCallCollection = memo(function ToolCallCollection(
  props: ToolCallCollectionProps,
): ReactElement | null {
  if (props.tools.length === 0) return null
  const preparing = props.tools.filter((node) => node.tool.preparation !== undefined)
  if (preparing.length > 0)
    return (
      <>
        <ToolCallCollection
          {...props}
          tools={props.tools.filter((node) => node.tool.preparation === undefined)}
        />
        {projectToolCallTree(preparing).map((root) => (
          <div className="dsh-timeline__tool-collection" key={root.node.id}>
            {renderToolCard(root, props)}
          </div>
        ))}
      </>
    )
  const roots = projectToolCallTree(props.tools)

  return (
    <>
      {roots.map((root) => (
        <div className="dsh-timeline__tool-collection" key={root.node.id}>
          {renderToolCard(root, props)}
        </div>
      ))}
    </>
  )
}, toolCollectionEqual)

function renderToolCard(tree: ToolCallTreeNode, props: ToolCallCollectionProps): ReactElement {
  return (
    <ToolCardView
      tree={tree}
      expanded={props.expanded}
      onExpandedChange={props.onExpandedChange}
      translate={props.translate}
      {...(props.onOpenLink === undefined ? {} : { onOpenLink: props.onOpenLink })}
      {...(props.onLoadImage === undefined ? {} : { onLoadImage: props.onLoadImage })}
    />
  )
}

/** The row-level failed verdict, including Auto Review denials, for a subtree. */
function treeHasFailure(tree: ToolCallTreeNode): boolean {
  const { tool } = tree.node
  return (
    tool.status === 'failed' ||
    tool.error !== undefined ||
    tool.autoReviewDenial !== undefined ||
    terminalPresentationFailed(tool.presentation) ||
    tree.children.some(treeHasFailure)
  )
}

interface ToolCardViewProps {
  readonly tree: ToolCallTreeNode
  readonly expanded: ReadonlySet<string>
  readonly onExpandedChange: (expanded: ReadonlySet<string>) => void
  readonly translate: Translate
  readonly onOpenLink?: (href: string) => void
  readonly onLoadImage?: (image: MessageImageReference) => Promise<string | undefined>
}

const ToolCardView = memo(function ToolCardView(props: ToolCardViewProps): ReactElement {
  const { expanded: expandedKeys, tree, onExpandedChange } = props
  const node = tree.node
  const expanded = expandedKeys.has(node.id)
  const program =
    tree.children.length > 0 && (node.tool.name === 'run_code' || node.tool.name === 'cua_run_code')
  const subcallsId = useId()
  const [showChildren, setShowChildren] = useState<boolean>()
  const childTools = program ? tree.children.map((child) => child.node.tool) : []
  const collapsible = program && !treeHasFailure(tree) && treeCompleted(tree)
  // A revealed child opens the group by default, without removing its toggle.
  const childrenVisible =
    !collapsible || (showChildren ?? tree.children.some((child) => treeExpanded(child, expandedKeys)))
  const childSummary =
    childTools.length === 0
      ? ''
      : [...new Set(childTools.map((tool) => toolNameLabel(tool.name, props.translate) ?? tool.name))]
          .slice(0, 3)
          .join(' · ')
  const onToggle = useCallback((): void => {
    const next = new Set(expandedKeys)
    if (next.has(node.id)) next.delete(node.id)
    else next.add(node.id)
    onExpandedChange(next)
  }, [expandedKeys, node.id, onExpandedChange])

  return (
    <div
      className="dsh-timeline__tool-call"
      data-tool-call-id={node.id}
      onClickCapture={(event) => {
        if (!(event.target instanceof Element)) return
        const trigger = event.target.closest<HTMLElement>(
          '.dsh-tool-row__toggle, .dsh-tool-card__summary[aria-expanded]',
        )
        if (
          trigger !== null &&
          !trigger.matches(':disabled') &&
          trigger.closest('[data-tool-call-id]') === event.currentTarget
        )
          preserveDisclosurePosition(trigger)
      }}
    >
      {toolRendererRegistry.render(node.tool, {
        expanded,
        translate: props.translate,
        onToggle,
        renderCode: renderToolCode,
        renderDiff: renderToolDiff,
        renderTerminal: renderToolTerminal,
        renderSearch: renderToolSearch,
        renderWeb: renderToolWeb,
        ...(props.onOpenLink === undefined ? {} : { onOpenLink: props.onOpenLink }),
      })}
      {node.tool.images !== undefined && node.tool.images.length > 0 ? (
        <AnimatedDisclosure open={expanded}>
          <MessageImages
            images={node.tool.images}
            translate={props.translate}
            {...(props.onLoadImage === undefined ? {} : { loadImage: props.onLoadImage })}
          />
        </AnimatedDisclosure>
      ) : null}
      {collapsible ? (
        <button
          className="dsh-timeline__tool-group-summary"
          type="button"
          aria-controls={subcallsId}
          aria-expanded={childrenVisible}
          onClick={(event) => {
            preserveDisclosurePosition(event.currentTarget)
            setShowChildren(!childrenVisible)
          }}
        >
          <span className="dsh-timeline__tool-group-icon" aria-hidden="true">
            <ToolGroupIcon tools={childTools} />
          </span>
          <span className="dsh-timeline__tool-group-count">{childTools.length}</span>
          <ContentFlow as="span" variant="truncate" className="dsh-timeline__tool-group-latest">
            {props.translate('timeline.toolSubcalls')} · {childSummary}
          </ContentFlow>
          <DisclosureChevron expanded={childrenVisible} />
        </button>
      ) : null}
      {tree.children.length === 0 ? null : (
        <AnimatedDisclosure id={subcallsId} open={childrenVisible} className="dsh-tool-details-disclosure">
          <div
            className="dsh-timeline__tool-subcalls"
            data-subcalls="true"
            role="group"
            aria-label={props.translate('timeline.toolSubcalls')}
          >
            {tree.children.map((child) => (
              <ToolCardView
                key={child.node.id}
                tree={child}
                expanded={expandedKeys}
                onExpandedChange={onExpandedChange}
                translate={props.translate}
                {...(props.onOpenLink === undefined ? {} : { onOpenLink: props.onOpenLink })}
                {...(props.onLoadImage === undefined ? {} : { onLoadImage: props.onLoadImage })}
              />
            ))}
          </div>
        </AnimatedDisclosure>
      )}
    </div>
  )
}, toolCardViewEqual)

function renderToolCode(props: ToolCodeRenderProps): ReactElement {
  return <ToolCodePreview {...props} />
}

function renderToolDiff(props: ToolDiffRenderProps): ReactElement {
  return <ToolDiffPreview {...props} />
}

function renderToolTerminal(props: ToolTerminalRenderProps): ReactElement {
  return <ToolTerminalPreview {...props} />
}

function renderToolSearch(props: ToolSearchRenderProps): ReactElement {
  return <ToolSearchPreview {...props} />
}

function renderToolWeb(props: ToolWebRenderProps): ReactElement {
  return <ToolWebPreview {...props} />
}

function toolCollectionEqual(previous: ToolCallCollectionProps, next: ToolCallCollectionProps): boolean {
  if (
    previous.onExpandedChange !== next.onExpandedChange ||
    previous.onOpenLink !== next.onOpenLink ||
    previous.onLoadImage !== next.onLoadImage ||
    previous.translate !== next.translate ||
    previous.tools.length !== next.tools.length
  )
    return false
  for (let index = 0; index < previous.tools.length; index += 1)
    if (previous.tools[index] !== next.tools[index]) return false
  if (previous.expanded === next.expanded) return true
  for (const tool of next.tools)
    if (previous.expanded.has(tool.id) !== next.expanded.has(tool.id)) return false
  return true
}

function toolCardViewEqual(previous: ToolCardViewProps, next: ToolCardViewProps): boolean {
  return (
    previous.tree.node === next.tree.node &&
    previous.tree.children === next.tree.children &&
    previous.onExpandedChange === next.onExpandedChange &&
    previous.onOpenLink === next.onOpenLink &&
    previous.onLoadImage === next.onLoadImage &&
    previous.translate === next.translate &&
    expandedTreeEqual(previous.tree, previous.expanded, next.expanded)
  )
}

function treeCompleted(tree: ToolCallTreeNode): boolean {
  return tree.node.tool.status === 'completed' && tree.children.every(treeCompleted)
}

function treeExpanded(tree: ToolCallTreeNode, expanded: ReadonlySet<string>): boolean {
  return expanded.has(tree.node.id) || tree.children.some((child) => treeExpanded(child, expanded))
}

function expandedTreeEqual(
  tree: ToolCallTreeNode,
  previous: ReadonlySet<string>,
  next: ReadonlySet<string>,
): boolean {
  if (previous.has(tree.node.id) !== next.has(tree.node.id)) return false
  return tree.children.every((child) => expandedTreeEqual(child, previous, next))
}
