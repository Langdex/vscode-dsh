import { useState, type ReactElement } from 'react'

export type BuiltinPluginIconId = 'subagent' | 'web-search' | 'agent-loop' | 'shell' | 'computer-use'

const SAFE_ICON_DATA_URL = /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/u

export interface PluginIconTileProps {
  readonly src?: string | undefined
  readonly initials?: string | undefined
  readonly onImageError?: () => void
  readonly builtinId?: BuiltinPluginIconId | undefined
}

/** Uniform rounded-square icon tile matching DSH Desktop plugin list rows. */
export function PluginIconTile(props: PluginIconTileProps): ReactElement {
  const safeSrc = props.src !== undefined && SAFE_ICON_DATA_URL.test(props.src) ? props.src : undefined
  const [failedSrc, setFailedSrc] = useState<string>()
  const showImage = safeSrc !== undefined && failedSrc !== safeSrc

  return (
    <span className="dsh-plugin-icon-tile" aria-hidden="true">
      {showImage ? (
        <img
          className="dsh-plugin-icon-tile__img"
          src={safeSrc}
          alt=""
          decoding="async"
          onError={() => {
            setFailedSrc(safeSrc)
            props.onImageError?.()
          }}
        />
      ) : props.initials ? (
        <span>{props.initials}</span>
      ) : (
        renderFallbackSvg(props.builtinId)
      )}
    </span>
  )
}

function renderFallbackSvg(builtinId: BuiltinPluginIconId | undefined): ReactElement {
  switch (builtinId) {
    case 'subagent':
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <rect
            x="4"
            y="4"
            width="10.5"
            height="10.5"
            rx="3"
            fill="var(--dsh-chart-blue, var(--dsh-accent-line))"
            fillOpacity="0.92"
          />
          <rect
            x="9.5"
            y="9.5"
            width="10.5"
            height="10.5"
            rx="3"
            fill="var(--dsh-chart-green, var(--dsh-success))"
            fillOpacity="0.88"
          />
        </svg>
      )
    case 'web-search':
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <circle
            cx="10.5"
            cy="10.5"
            r="6"
            stroke="var(--dsh-chart-blue, var(--dsh-accent-line))"
            strokeWidth="2.6"
          />
          <path
            d="m15.2 15.2 4.3 4.3"
            stroke="var(--dsh-info, var(--dsh-accent-line))"
            strokeWidth="2.8"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'agent-loop':
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <circle cx="12" cy="12" r="8.5" fill="var(--dsh-chart-blue, var(--dsh-accent-line))" />
          <path
            d="M12 6.5c.8 3.2 2.3 4.7 5.5 5.5-3.2.8-4.7 2.3-5.5 5.5-.8-3.2-2.3-4.7-5.5-5.5 3.2-.8 4.7-2.3 5.5-5.5Z"
            fill="var(--dsh-bg)"
          />
        </svg>
      )
    case 'shell':
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <path
            d="m5.5 8 4.8 4-4.8 4"
            stroke="var(--dsh-chart-blue, var(--dsh-accent-line))"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12.5 16.5h6"
            stroke="var(--dsh-info, var(--dsh-accent-line))"
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </svg>
      )
    case 'computer-use':
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <path
            d="M9.5 4.2V6.5M5.8 5.8l1.6 1.6M4.2 9.5H6.5"
            stroke="var(--dsh-info, var(--dsh-accent-line))"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="m9.8 9.8 9.6 3.5-3.9 1.6-1.6 3.9-4.1-9Z"
            fill="var(--dsh-chart-blue, var(--dsh-accent-line))"
            stroke="var(--dsh-chart-blue, var(--dsh-accent-line))"
            strokeWidth="1.2"
            strokeLinejoin="round"
          />
        </svg>
      )
    default:
      return (
        <svg className="dsh-plugin-icon-tile__svg" viewBox="0 0 24 24" fill="none" focusable="false">
          <path
            d="M8.5 15.5 15.5 8.5M12 12l4.5 4.5"
            stroke="var(--dsh-chart-blue, var(--dsh-accent-line))"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <circle cx="8" cy="16" r="2.6" fill="var(--dsh-chart-blue, var(--dsh-accent-line))" />
          <circle cx="16" cy="8" r="2.6" fill="var(--dsh-info, var(--dsh-accent-line))" />
          <circle cx="16.5" cy="16.5" r="2.4" fill="var(--dsh-chart-blue, var(--dsh-accent-line))" />
          <circle
            cx="7.5"
            cy="7.5"
            r="1.7"
            fill="var(--dsh-info, var(--dsh-accent-line))"
            fillOpacity="0.85"
          />
        </svg>
      )
  }
}
