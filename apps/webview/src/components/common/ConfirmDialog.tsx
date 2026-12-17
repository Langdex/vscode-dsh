import { useEffect, useId, useRef, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { ModalWrapper } from './PopoverCard.js'
import { useDismissibleLayer } from './useDismissibleLayer.js'

export interface ConfirmDialogProps {
  readonly open: boolean
  readonly title: string
  readonly message: string
  readonly detail?: string | undefined
  readonly cancelLabel: string
  readonly confirmLabel: string
  readonly tone?: 'danger' | 'primary'
  readonly busy?: boolean
  readonly onCancel: () => void
  readonly onConfirm: () => void
}

/** Shared Webview confirmation modal matching the SettingsDrawer dialog surface. */
export function ConfirmDialog({
  open,
  title,
  message,
  detail,
  cancelLabel,
  confirmLabel,
  tone = 'primary',
  busy = false,
  onCancel,
  onConfirm,
}: ConfirmDialogProps): ReactElement | null {
  const titleId = useId()
  const messageId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  useDismissibleLayer({
    open,
    refs: [dialogRef],
    trapFocus: true,
    onDismiss: () => {
      if (!busy) onCancel()
    },
  })
  useEffect(() => {
    if (!open) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    cancelRef.current?.focus()
    return () => {
      if (previous?.isConnected) previous.focus()
    }
  }, [open])

  if (!open) return null

  return createPortal(
    <ModalWrapper
      className="dsh-settings__model-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onCancel()
      }}
    >
      <div
        ref={dialogRef}
        className="dsh-modal-dialog dsh-settings__model-dialog dsh-settings__model-dialog--confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={messageId}
        tabIndex={-1}
      >
        <header className="dsh-settings__model-dialog-head">
          <h3 id={titleId}>{title}</h3>
        </header>
        <div className="dsh-settings__model-dialog-body">
          <p id={messageId}>{message}</p>
          {detail === undefined ? null : <p>{detail}</p>}
        </div>
        <footer className="dsh-settings__model-dialog-actions">
          <button
            ref={cancelRef}
            className="dsh-button dsh-button--secondary dsh-button--compact"
            type="button"
            disabled={busy}
            onClick={onCancel}
          >
            {cancelLabel}
          </button>
          <button
            className={`dsh-button ${tone === 'danger' ? 'dsh-button--danger' : 'dsh-button--primary'} dsh-button--compact`}
            type="button"
            disabled={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </footer>
      </div>
    </ModalWrapper>,
    document.body,
  )
}
