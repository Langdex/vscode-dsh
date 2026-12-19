import type { ReactElement } from 'react'
import { pencilIconPath, terminalIconPath } from '@dsh-vscode/ui'

export type IconName =
  | 'add'
  | 'bug'
  | 'alert'
  | 'analysis'
  | 'compress'
  | 'archive'
  | 'archive-restore'
  | 'arrow-down'
  | 'arrow-up'
  | 'bell'
  | 'box'
  | 'branch'
  | 'chart'
  | 'check'
  | 'chevron-down'
  | 'chevron-left'
  | 'chevron-right'
  | 'clock'
  | 'plugin-pinwheel'
  | 'automation-clock'
  | 'close'
  | 'code'
  | 'copy'
  | 'edit'
  | 'external-link'
  | 'link-off'
  | 'monitor'
  | 'eye'
  | 'eye-closed'
  | 'file'
  | 'folder'
  | 'folder-add'
  | 'folder-open'
  | 'fork'
  | 'github'
  | 'help'
  | 'info'
  | 'image'
  | 'list'
  | 'model'
  | 'new-chat'
  | 'more'
  | 'open-in-editor'
  | 'panel-left'
  | 'paperclip'
  | 'pin'
  | 'pin-off'
  | 'plan'
  | 'person'
  | 'play'
  | 'refresh'
  | 'search'
  | 'send'
  | 'settings'
  | 'session'
  | 'sparkles'
  | 'star'
  | 'status'
  | 'stop'
  | 'target'
  | 'terminal'
  | 'thumb-down'
  | 'thumb-up'
  | 'timeline'
  | 'tool'
  | 'trash'
  | 'users'

export interface IconProps {
  readonly name: IconName
  readonly className?: string
}

export function Icon({ name, className }: IconProps): ReactElement {
  const classes = className === undefined ? 'dsh-icon' : `dsh-icon ${className}`
  return (
    <svg
      className={classes}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {renderIcon(name)}
    </svg>
  )
}

function renderIcon(name: IconName): ReactElement {
  switch (name) {
    case 'link-off':
      return (
        <path d="M8 11l-4 4a3.54 3.54 0 0 0 5 5l4-4M16 13l4-4a3.54 3.54 0 0 0-5-5l-4 4M4 4l2 2M2 9h2M9 2v2M18 18l2 2M20 15h2M15 20v2" />
      )
    case 'monitor':
      return (
        <>
          <rect x="2" y="3.5" width="20" height="14" rx="2.5" />
          <path d="M12 17.5V21m-4 0h8" />
        </>
      )
    case 'info':
      return (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5m0-9h.01" />
        </>
      )
    case 'help':
      return (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="M9.5 9a2.5 2.5 0 1 1 4.1 1.9c-1.1.9-1.6 1.4-1.6 2.6M12 16.5h.01" />
        </>
      )
    case 'eye':
    case 'eye-closed':
      return (
        <>
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
          <circle cx="12" cy="12" r="2.5" />
          {name === 'eye-closed' ? <path d="m4 4 16 16" /> : null}
        </>
      )
    case 'code':
      return <path d="m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16" />
    case 'chart':
      return <path d="M3 3v18h18M8 16v-5m5 5V5m5 11V8" />
    case 'analysis':
      return (
        <>
          <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(45 12 12)" />
          <ellipse cx="12" cy="12" rx="10" ry="4.2" transform="rotate(-45 12 12)" />
          <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
        </>
      )
    case 'compress':
      return <path d="M4 4l5 5M4 9h5V4m11 0-5 5m0-5v5h5M4 20l5-5m-5 0h5v5m11 0-5-5m0 5v-5h5" />
    case 'archive':
    case 'archive-restore':
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="4" rx="1" />
          <path d="M5 8.5v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-9" />
          {name === 'archive' ? <path d="M9.5 12h5" /> : <path d="M12 16.5v-5m-2.5 2.5 2.5-2.5 2.5 2.5" />}
        </>
      )
    case 'new-chat':
      return (
        <>
          <path d="M3 21v-9a9 9 0 1 1 9 9H3Z" />
          <path d="M12 8.5v7m-3.5-3.5h7" />
        </>
      )
    case 'add':
      return (
        <>
          <path d="M12 5v14" />
          <path d="M5 12h14" />
        </>
      )
    case 'pin':
      return <path d="M8 3.5h8l-1 6 3 3v2H6v-2l3-3-1-6Zm4 11v6" />
    case 'pin-off':
      return <path d="M11 3.5h5l-1 6 3 3v1M8.7 8l.3 1.5-3 3v2h8.5m-2.5 0v6M3.5 3.5l17 17" />
    case 'bug':
      return (
        <>
          <rect x="6" y="7" width="12" height="14" rx="6" />
          <path d="M9 7V6a3 3 0 0 1 6 0v1M8 3l2 2m6-2-2 2M3 6l4 4m14-4-4 4M2 14h4m12 0h4M3 21l4-4m14 4-4-4M12 14v7" />
        </>
      )
    case 'alert':
      return (
        <>
          <path d="m12 3 9 17H3L12 3Z" />
          <path d="M12 9v4" />
          <path d="M12 17h.01" />
        </>
      )
    case 'arrow-down':
      return (
        <>
          <path d="M12 4v15" />
          <path d="m6 13 6 6 6-6" />
        </>
      )
    case 'arrow-up':
      return (
        <>
          <path d="M12 20V5" />
          <path d="m6 11 6-6 6 6" />
        </>
      )
    case 'bell':
      return (
        <>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M10 21h4" />
        </>
      )
    case 'box':
      return (
        <>
          <path d="m12 3 8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="m4.5 7.8 7.5 4.3 7.5-4.3" />
          <path d="M12 12.1V21" />
        </>
      )
    case 'branch':
      return (
        <>
          <circle cx="6" cy="5" r="2" />
          <circle cx="18" cy="5" r="2" />
          <circle cx="18" cy="19" r="2" />
          <path d="M8 5h4a6 6 0 0 1 6 6v6" />
          <path d="M6 7v10a2 2 0 0 0 2 2h8" />
        </>
      )
    case 'fork':
      return (
        <>
          <path d="M12 16.5v-4M12 12.5 6 7.8m6 4.7 6-4.7" />
          <circle cx="6" cy="5.5" r="2.2" />
          <circle cx="18" cy="5.5" r="2.2" />
          <circle cx="12" cy="18.8" r="2.2" />
        </>
      )
    case 'check':
      return <path d="m5 12 4.2 4.2L19 6.5" />
    case 'chevron-down':
      return <path d="m6 9 6 6 6-6" />
    case 'chevron-left':
      return <path d="m15 6-6 6 6 6" />
    case 'chevron-right':
      return <path d="m9 6 6 6-6 6" />
    case 'plugin-pinwheel':
      return (
        <g transform="scale(1.5)" strokeWidth="1" strokeLinecap="butt">
          <path d="M7.84 5.06C11.66 4.94 14.8 6.15 14.85 7.76C14.89 8.97 13.18 10.07 10.72 10.59M5.13 8.08C5 4.26 6.21 1.13 7.83 1.07C9.04 1.03 10.14 2.74 10.66 5.2M8.02 10.68C4.21 10.8 1.07 9.59 1.02 7.98C.98 6.77 2.69 5.67 5.15 5.15M10.75 7.9C10.87 11.71 9.66 14.85 8.05 14.9C6.83 14.94 5.74 13.23 5.22 10.77" />
        </g>
      )
    case 'automation-clock':
      return (
        <g transform="scale(1.5)" strokeWidth="1" strokeLinecap="butt">
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 4V8.5L11 10" />
        </g>
      )
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 7v5l3.5 2" />
        </>
      )
    case 'close':
      return (
        <>
          <path d="m6 6 12 12" />
          <path d="m18 6-12 12" />
        </>
      )
    case 'copy':
      return (
        <>
          <rect x="8" y="8" width="11" height="11" rx="1.5" />
          <path d="M5 15V5a2 2 0 0 1 2-2h10" />
        </>
      )
    case 'edit':
      return <path d={pencilIconPath} />
    case 'folder':
      return <path d="M3.5 6.5h6l2 2h9v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2Z" />
    case 'folder-open':
      return (
        <>
          <path d="M3.5 17.5V7a1.8 1.8 0 0 1 1.8-1.8h3.9l2.3 2.3h6a1.8 1.8 0 0 1 1.8 1.8v1.2" />
          <path d="M3.5 17.5l2.7-7h14.9l-2.5 7a2 2 0 0 1-1.9 1.5H5a1.5 1.5 0 0 1-1.5-1.5Z" />
        </>
      )
    case 'folder-add':
      return (
        <>
          <path d="M3.5 6.5h6l2 2h9v8.5a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-8.5a2 2 0 0 1 2-2Z" />
          <path d="M12 11v6M9 14h6" />
        </>
      )
    case 'file':
      return (
        <>
          <path d="M6.5 3.5h7l4 4v13h-11a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2Z" />
          <path d="M13.5 3.5v4h4" />
          <path d="M8 12h6M8 15.5h6" />
        </>
      )
    case 'image':
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <circle cx="8.5" cy="9" r="1.5" />
          <path d="m4.5 17 4.5-4.5 3 3 2.5-2.5 5 5" />
        </>
      )
    case 'timeline':
      return <path d="M11 6.5h8M5 12h14M9 17.5h10" />
    case 'list':
      return (
        <>
          <path d="M8.5 6h12M8.5 12h12M8.5 18h12" />
          <path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
        </>
      )
    case 'model':
      return (
        <>
          <circle cx="8" cy="8" r="3" />
          <circle cx="16" cy="8" r="3" />
          <circle cx="12" cy="16" r="3" />
          <path d="m10.5 9.5 1.5 3M13.5 9.5 12 13M9.5 8h5" />
        </>
      )
    case 'more':
      return (
        <>
          <circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" />
        </>
      )
    case 'open-in-editor':
      return (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M15 5v14" />
          <path d="M6.5 12h5" />
          <path d="m9.5 9.5 2.5 2.5-2.5 2.5" />
        </>
      )
    case 'panel-left':
      return (
        <>
          <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
          <path d="M9 4.5v15" />
        </>
      )
    case 'paperclip':
      return <path d="m8.5 12.5 5.8-5.8a3 3 0 0 1 4.2 4.2l-7.7 7.7a4.5 4.5 0 0 1-6.4-6.4l7.4-7.4" />
    case 'plan':
      return (
        <>
          <rect x="5" y="4" width="14" height="16" rx="2" />
          <path d="M8 8h8M8 12h5M8 16h3" />
        </>
      )
    case 'person':
      return (
        <>
          <circle cx="12" cy="8" r="3" />
          <path d="M5.5 20a6.5 6.5 0 0 1 13 0" />
        </>
      )
    case 'play':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="m10 8.5 5.5 3.5-5.5 3.5v-7Z" fill="currentColor" stroke="none" />
        </>
      )
    case 'refresh':
      return (
        <>
          <path d="M20 11a8 8 0 0 0-14.7-4L3 9" />
          <path d="M3 4v5h5" />
          <path d="M4 13a8 8 0 0 0 14.7 4L21 15" />
          <path d="M21 20v-5h-5" />
        </>
      )
    case 'search':
      return (
        <>
          <circle cx="10.5" cy="10.5" r="6" />
          <path d="m15 15 5 5" />
        </>
      )
    case 'send':
      return (
        <>
          <path d="m21 3-7.5 18-3.5-7-7-3.5L21 3Z" />
          <path d="M10 14 21 3" />
        </>
      )
    case 'settings':
      return (
        <>
          <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0L6.2 6.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2Z" />
          <circle cx="12" cy="12" r="3" />
        </>
      )
    case 'session':
      return (
        <>
          <path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-7l-4 2v-2H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z" />
          <path d="M7 9h10M7 12.5h6" />
        </>
      )
    case 'sparkles':
      return (
        <>
          <path d="m12 3 1.2 4.8L18 9l-4.8 1.2L12 15l-1.2-4.8L6 9l4.8-1.2L12 3Z" />
          <path d="m19 14 .6 2.4L22 17l-2.4.6L19 20l-.6-2.4L16 17l2.4-.6L19 14Z" />
        </>
      )
    case 'external-link':
      return (
        <>
          <path d="M14 5h5v5" />
          <path d="M10 14 19 5" />
          <path d="M19 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4" />
        </>
      )
    case 'star':
      return <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.2 1 5.9L12 17l-5.2 2.8 1-5.9-4.3-4.2 5.9-.9L12 3.5Z" />
    case 'github':
      return (
        <>
          <path d="M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" />
          <path d="M9 18c-4.5 2-5-2-7-2" />
        </>
      )
    case 'status':
      return <circle cx="12" cy="12" r="5" fill="currentColor" stroke="none" />
    case 'stop':
      return (
        <>
          <rect x="5" y="5" width="14" height="14" rx="2" />
        </>
      )
    case 'target':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="1" fill="currentColor" />
        </>
      )
    case 'terminal':
      return <path d={terminalIconPath} />
    case 'thumb-down':
      return (
        <>
          <path d="M17 14V4h2.5A1.5 1.5 0 0 1 21 5.5v7a1.5 1.5 0 0 1-1.5 1.5H17Z" />
          <path d="m17 14-3 6.5a2 2 0 0 1-3.8-1.5l.7-5H5a2 2 0 0 1-1.9-2.6l2.1-7A2 2 0 0 1 7.1 3H14a3 3 0 0 1 3 3v8Z" />
        </>
      )
    case 'thumb-up':
      return (
        <>
          <path d="M7 10v10H4.5A1.5 1.5 0 0 1 3 18.5v-7A1.5 1.5 0 0 1 4.5 10H7Z" />
          <path d="M7 10 10 3.5A2 2 0 0 1 13.8 5l-.7 5H19a2 2 0 0 1 1.9 2.6l-2.1 7A2 2 0 0 1 16.9 21H10a3 3 0 0 1-3-3v-8Z" />
        </>
      )
    case 'tool':
      return (
        <>
          <path d="m14.5 5.5 4-2 .5 4-2.2 1.4-4.8 4.8" />
          <path d="m11.8 13.2-3.7 3.7a2.1 2.1 0 1 1-3-3l3.7-3.7" />
          <path d="m12.2 6.2 5.6 5.6" />
        </>
      )
    case 'trash':
      return (
        <>
          <path d="M5 7h14" />
          <path d="M9 7V4.5h6V7M7 7l.8 13h8.4L17 7" />
          <path d="M10 10.5v6M14 10.5v6" />
        </>
      )
    case 'users':
      return (
        <>
          <circle cx="9" cy="9" r="2.5" />
          <circle cx="16.5" cy="10" r="2" />
          <path d="M4.5 19a4.5 4.5 0 0 1 9 0M14 18a3.5 3.5 0 0 1 6 1" />
        </>
      )
  }
}
