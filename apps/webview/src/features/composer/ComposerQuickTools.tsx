import type { ReactElement } from 'react'
import type { EditorContextKind } from '@dsh-vscode/domain'
import { useI18n } from '../../i18n.js'
import { EditorContextActions, hasEditorContextActions } from './EditorContextActions.js'

export function ComposerQuickTools(props: {
  readonly disabled: boolean
  readonly loading: boolean
  readonly availableKinds: readonly EditorContextKind[]
  readonly onCapture?: (kind: EditorContextKind) => Promise<void> | void
}): ReactElement | null {
  const { t } = useI18n()
  const { onCapture } = props
  const canCapture = onCapture !== undefined && hasEditorContextActions(props.availableKinds)
  if (!props.loading && !canCapture) return null
  return (
    <div
      className="dsh-composer__quick-tools"
      role="group"
      aria-label={t('composer.context')}
      aria-busy={props.loading}
    >
      {canCapture ? (
        <EditorContextActions
          disabled={props.disabled}
          availableKinds={props.availableKinds}
          onCapture={onCapture}
        />
      ) : null}
      {props.loading ? (
        <span className="dsh-sr-only" role="status">
          {t('composer.contextLoading')}
        </span>
      ) : null}
    </div>
  )
}
