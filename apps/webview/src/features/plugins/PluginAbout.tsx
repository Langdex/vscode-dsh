import { useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

export function PluginAbout(): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const label = t('plugins.about.title')
  const close = (): void => {
    setOpen(false)
    trigger.current?.focus()
  }
  useDismissibleLayer({ open, refs: [trigger, panel], onDismiss: () => setOpen(false), onEscape: close })
  const position = useViewportMenuPosition({
    open,
    anchorRef: trigger,
    menuRef: panel,
    align: 'center',
    fitHeight: true,
  })
  useLayoutEffect(() => {
    if (open && position?.visibility === 'visible') panel.current?.focus({ preventScroll: true })
  }, [open, position?.visibility])
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="dsh-icon-button dsh-plugin-about-trigger"
        title={label}
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="info" />
      </button>
      {open &&
        createPortal(
          <div
            ref={panel}
            id={id}
            role="dialog"
            tabIndex={-1}
            aria-label={label}
            style={position}
            className="dsh-plugin-about"
          >
            <header>
              <strong>{label}</strong>
              <button
                type="button"
                className="dsh-icon-button"
                aria-label={t('common.close')}
                onClick={close}
              >
                <Icon name="close" />
              </button>
            </header>
            <dl>
              <dt>dsh-vscode-connect</dt>
              <dd>{t('plugins.about.connect')}</dd>
              <dt>Archive Manager</dt>
              <dd>{t('plugins.about.archive')}</dd>
              <dt>dsh-cost-meter</dt>
              <dd>{t('plugins.about.meter')}</dd>
              <dt>{t('plugins.builtinConfig.computerUse.title')}</dt>
              <dd>{t('plugins.about.computer')}</dd>
            </dl>
          </div>,
          document.body,
        )}
    </>
  )
}
