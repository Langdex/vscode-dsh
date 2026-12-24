import { useState, type ReactElement } from 'react'
import type { EditorContextKind } from '@dsh-vscode/domain'

import { useI18n } from '../../i18n.js'
import { Icon, type IconName } from '../../ui/Icon.js'

export interface EditorContextActionsProps {
  readonly disabled: boolean
  /** Host-projected capabilities for the active editor. */
  readonly availableKinds: readonly EditorContextKind[]
  readonly onCapture: (kind: EditorContextKind) => Promise<void> | void
  /** Pin the live automatic selection without attaching a second manual copy. */
  readonly onPinSelection?: () => Promise<void> | void
}

interface EditorContextAction {
  readonly kind: EditorContextKind
  readonly icon: IconName
  readonly labelKey: 'composer.contextSelection' | 'composer.contextDiagnostic' | 'composer.contextSymbol'
  readonly descriptionKey:
    'composer.pinSelectionContext' | 'composer.addDiagnosticContext' | 'composer.addSymbolContext'
}

const CONTEXT_ACTIONS: readonly EditorContextAction[] = [
  {
    kind: 'selection',
    icon: 'edit',
    labelKey: 'composer.contextSelection',
    descriptionKey: 'composer.pinSelectionContext',
  },
  {
    kind: 'diagnostic',
    icon: 'alert',
    labelKey: 'composer.contextDiagnostic',
    descriptionKey: 'composer.addDiagnosticContext',
  },
]

export function hasEditorContextActions(
  availableKinds: readonly EditorContextKind[],
  handlers?: {
    readonly onCapture?: (kind: EditorContextKind) => Promise<void> | void
    readonly onPinSelection?: () => Promise<void> | void
  },
): boolean {
  return CONTEXT_ACTIONS.some(
    (action) =>
      availableKinds.includes(action.kind) &&
      (action.kind === 'selection'
        ? handlers?.onPinSelection !== undefined
        : handlers?.onCapture !== undefined),
  )
}

/**
 * Editor-context shortcuts. The composer toolbar owns placement; this
 * component owns the action transaction and its local error state. The pencil
 * pins the live selection; diagnostics keep their explicit capture action.
 */
export function EditorContextActions(props: EditorContextActionsProps): ReactElement {
  const { t } = useI18n()
  const [capturing, setCapturing] = useState<EditorContextKind | undefined>()
  const [failedKind, setFailedKind] = useState<EditorContextKind | undefined>()

  const run = (kind: EditorContextKind, action: () => Promise<void> | void): void => {
    if (props.disabled || capturing !== undefined) return
    setCapturing(kind)
    setFailedKind(undefined)
    void Promise.resolve()
      .then(action)
      .catch(() => setFailedKind(kind))
      .finally(() => setCapturing(undefined))
  }

  const actions = CONTEXT_ACTIONS.filter(
    (action) =>
      props.availableKinds.includes(action.kind) &&
      (action.kind !== 'selection' || props.onPinSelection !== undefined),
  )

  return (
    <div className="dsh-composer__context-actions">
      {actions.map((action) => {
        const label = t(action.labelKey)
        const description = t(action.descriptionKey)
        const onClick = (): void => {
          if (action.kind === 'selection') {
            const pin = props.onPinSelection
            if (pin === undefined) return
            run(action.kind, () => pin())
          } else {
            run(action.kind, () => props.onCapture(action.kind))
          }
        }
        return (
          <button
            className="dsh-composer__extra-action"
            type="button"
            key={action.kind}
            aria-label={description}
            title={description}
            disabled={props.disabled || capturing !== undefined}
            aria-busy={capturing === action.kind}
            onClick={onClick}
          >
            <Icon name={capturing === action.kind ? 'refresh' : action.icon} />
            <span>{label}</span>
          </button>
        )
      })}
      {capturing === undefined ? null : (
        <span className="dsh-sr-only" role="status">
          {t(capturing === 'selection' ? 'composer.contextPinning' : 'composer.contextCapturing')}
        </span>
      )}
      {failedKind === undefined ? null : (
        <span className="dsh-composer__context-status dsh-composer__context-status--error" role="alert">
          {t(failedKind === 'selection' ? 'composer.contextPinError' : 'composer.contextCaptureError')}
        </span>
      )}
    </div>
  )
}
