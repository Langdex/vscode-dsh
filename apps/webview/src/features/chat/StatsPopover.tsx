import { createContext, useContext, useEffect, useId, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { Icon, type IconName } from '../../ui/Icon.js'
import type { StatisticsRow } from './StatsDetails.js'

export const StatsLineVisibility = createContext(true)

/** A quiet reading with a separate, bounded detail surface, as in DSH's StatsPills. */
export function StatsPopover(props: {
  readonly label: string
  readonly title: string
  readonly summary: string | undefined
  readonly icon: IconName
  readonly rows: readonly StatisticsRow[]
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const id = useId()
  const titleId = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const lineVisible = useContext(StatsLineVisibility)
  const open = props.open && lineVisible
  const position = useViewportMenuPosition({
    open,
    anchorRef,
    menuRef: panelRef,
    align: 'center',
    fitHeight: true,
  })
  const positionReady = position?.visibility === 'visible'
  useDismissibleLayer({
    open,
    refs: [anchorRef, panelRef],
    onDismiss: () => {
      // Restore focus before the portal is removed; an outside pointer would
      // otherwise leave focus on the document body after the dialog unmounts.
      const panel = panelRef.current
      if (panel?.contains(document.activeElement)) anchorRef.current?.focus()
      props.onOpenChange(false)
    },
    onEscape: () => {
      props.onOpenChange(false)
      anchorRef.current?.focus()
    },
  })
  useEffect(() => {
    if (!open || !positionReady) return
    const panel = panelRef.current
    const anchor = anchorRef.current
    panel?.focus()
    return () => {
      if (panel?.contains(document.activeElement)) anchor?.focus()
    }
  }, [open, positionReady])
  if (props.rows.length === 0)
    return (
      <span className="dsh-stats-pill">
        <Icon name={props.icon} />
        <span>{props.label}</span>
      </span>
    )
  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className="dsh-stats-pill"
        aria-label={`${props.title}: ${props.label}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => props.onOpenChange(!open)}
      >
        <Icon name={props.icon} />
        <span>{props.label}</span>
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={panelRef}
              id={id}
              className="dsh-stats-dialog"
              style={position}
              role="dialog"
              aria-labelledby={titleId}
              tabIndex={0}
            >
              <div className="dsh-stats-dialog__header">
                <Icon name={props.icon} />
                <strong id={titleId}>{props.title}</strong>
                {props.summary === undefined ? null : (
                  <span className="dsh-stats-dialog__summary">{props.summary}</span>
                )}
              </div>
              <dl>
                {props.rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
