import { Fragment, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import { useViewportMenuPosition } from '../../components/common/useViewportMenuPosition.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

const SUPPORTED_PLUGINS = [
  {
    name: 'dsh-vscode-connect',
    author: 'mcdottok',
    url: 'https://github.com/mcdottok/dsh-vscode-connect',
    descriptionKey: 'plugins.about.connect',
  },
  {
    name: 'Archive Manager',
    author: 'MichengAI',
    url: 'https://github.com/MichengAI/dsh-archive-manager',
    descriptionKey: 'plugins.about.archive',
  },
  {
    name: 'dsh-cost-meter',
    author: 'han-1413141',
    url: 'https://github.com/han-1413141/dsh-cost-meter',
    descriptionKey: 'plugins.about.meter',
  },
] as const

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
              {SUPPORTED_PLUGINS.map((plugin) => (
                <Fragment key={plugin.name}>
                  <dt className="dsh-plugin-about__term">
                    <span className="dsh-plugin-about__name">{plugin.name}</span>
                    <span className="dsh-plugin-about__author">@{plugin.author}</span>
                    <a
                      className="dsh-plugin-about__repo"
                      href={plugin.url}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t('plugins.about.openRepo', { name: plugin.name })}
                      title={t('plugins.about.openRepo', { name: plugin.name })}
                    >
                      <Icon name="github" />
                    </a>
                  </dt>
                  <dd>{t(plugin.descriptionKey)}</dd>
                </Fragment>
              ))}
            </dl>
          </div>,
          document.body,
        )}
    </>
  )
}
