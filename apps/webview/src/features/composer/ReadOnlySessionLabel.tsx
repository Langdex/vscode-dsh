import type { ReactElement } from 'react'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { formatPermissionLabel } from './SessionControls.js'

export function ReadOnlySessionLabel({
  kind,
  value,
}: {
  readonly kind: 'permission' | 'model'
  readonly value: string | undefined
}): ReactElement {
  const { t } = useI18n()
  const name = kind === 'permission' ? t('controls.access') : t('model.menuModel')
  const label =
    value === undefined
      ? t(kind === 'permission' ? 'controls.unknown' : 'model.unknown')
      : kind === 'permission'
        ? formatPermissionLabel(value, t)
        : value
  return (
    <span className="dsh-session-controls__read-only" title={`${name} · ${label}`}>
      <Icon name={kind === 'permission' ? 'folder' : 'model'} />
      <span className="dsh-sr-only">{name} </span>
      <span className="dsh-session-controls__read-only-value">{label}</span>
    </span>
  )
}
