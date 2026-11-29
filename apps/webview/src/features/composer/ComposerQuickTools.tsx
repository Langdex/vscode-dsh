import type { ReactElement } from 'react'
import type { EditorContextKind } from '@dsh-vscode/domain'
import { useI18n } from '../../i18n.js'
import { EditorContextActions } from './EditorContextActions.js'

/** The current file stays visible; other context actions appear on hover or focus. */
export function ComposerQuickTools(props: {
  readonly disabled: boolean
  readonly loading: boolean
  readonly availableKinds: readonly EditorContextKind[]
  readonly onCapture?: (kind: EditorContextKind) => Promise<void> | void
}): ReactElement | null {
  const { t } = useI18n()
  if (!props.loading && (props.onCapture === undefined || props.availableKinds.length === 0)) return null
  return (
    <div
      className="dsh-composer__quick-tools"
      role="group"
      aria-label={t('composer.context')}
      aria-busy={props.loading}
    >
      {props.onCapture === undefined || props.availableKinds.length === 0 ? null : (
        <EditorContextActions
          disabled={props.disabled}
          availableKinds={props.availableKinds}
          onCapture={props.onCapture}
        />
      )}
      {props.loading ? (
        <span className="dsh-sr-only" role="status">
          {t('composer.contextLoading')}
        </span>
      ) : null}
    </div>
  )
}
