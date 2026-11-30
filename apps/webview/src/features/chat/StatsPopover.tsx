import { createContext, useContext, useEffect, useId, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { useI18n } from '../../i18n.js'
import { Icon, type IconName } from '../../ui/Icon.js'

export const StatsLineVisibility = createContext(true)

/** A quiet reading with a separate, bounded detail surface, as in DSH's StatsPills. */
export function StatsPopover(props: {
  readonly label: string
  readonly icon: IconName
  readonly rows: readonly { readonly label: string; readonly value: string }[]
  readonly open: boolean
  readonly onOpenChange: (open: boolean) => void
}): ReactElement {
  const { t } = useI18n()
  const id = useId()
  const anchorRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const lineVisible = useContext(StatsLineVisibility)
  const open = props.open && lineVisible
  const position = useViewportMenuPosition({
    open,
    anchorRef,
    menuRef: panelRef,
  })
  const positionReady = position?.visibility === 'visible'
  useDismissibleLayer({
    open,
    refs: [anchorRef, panelRef],
    onDismiss: () => props.onOpenChange(false),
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
        aria-label={`${t('stats.details')}: ${props.label}`}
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
              aria-label={t('stats.details')}
              tabIndex={0}
            >
              <strong>{t('stats.details')}</strong>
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
