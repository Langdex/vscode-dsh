import { useEffect, useId, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import type {
  DshRestartBusyView,
  DshRestartExecutionView,
  DshRestartStatusView,
} from '../../app/store/types.js'
import { ModalWrapper } from '../../components/common/PopoverCard.js'
import { useDismissibleLayer } from '../../components/common/useDismissibleLayer.js'
import type { Translate } from '../../i18n.js'

export interface RestartDshFeedback {
  readonly kind: 'status' | 'error'
  readonly message: string
}

export type RestartDshModalState =
  | { readonly kind: 'blocked-install' }
  | { readonly kind: 'confirm-busy'; readonly busy: DshRestartBusyView }
  | { readonly kind: 'confirm-unknown' }
  | {
      readonly kind: 'notice'
      readonly title: string
      readonly message: string
      readonly reconnectable?: boolean
    }

export interface RestartDshFlowInput {
  readonly open: boolean
  readonly onReadStatus?: () => Promise<DshRestartStatusView | undefined>
  readonly onExecute?: (force?: boolean) => Promise<DshRestartExecutionView | undefined>
  readonly onReconnect?: () => Promise<void>
  readonly onRestarted?: () => void
  readonly t: Translate
}

export interface RestartDshFlow {
  readonly available: boolean
  readonly busy: boolean
  readonly feedback: RestartDshFeedback | undefined
  readonly modal: RestartDshModalState | undefined
  readonly requestRestart: () => void
  readonly confirmForceRestart: () => void
  readonly triggerReconnect: () => void
  readonly dismissModal: () => void
  readonly clearFeedback: () => void
}

function summarizeBusyDetails(busy: DshRestartBusyView, t: Translate): readonly string[] {
  const lines: string[] = []
  if (busy.turns > 0) {
    const titles = busy.sessions
      .map((item) => item.title.trim())
      .filter((title) => title.length > 0)
      .slice(0, 4)
    lines.push(
      titles.length > 0
        ? t('settings.restartDsh.busyTurnsNamed', { count: busy.turns, names: titles.join('、') })
        : t('settings.restartDsh.busyTurns', { count: busy.turns }),
    )
  }
  if (busy.queued > 0) {
    lines.push(t('settings.restartDsh.busyQueued', { count: busy.queued }))
  }
  if (busy.jobs > 0) {
    const names = busy.jobNames.slice(0, 4)
    lines.push(
      names.length > 0
        ? t('settings.restartDsh.busyJobsNamed', { count: busy.jobs, names: names.join('、') })
        : t('settings.restartDsh.busyJobs', { count: busy.jobs }),
    )
  }
  if (busy.installing && !busy.blocked) {
    lines.push(t('settings.restartDsh.busyInstallUnknown'))
  }
  return lines
}

export function useRestartDshFlow({
  open,
  onReadStatus,
  onExecute,
  onReconnect,
  onRestarted,
  t,
}: RestartDshFlowInput): RestartDshFlow {
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<RestartDshFeedback | undefined>(undefined)
  const [modal, setModal] = useState<RestartDshModalState | undefined>(undefined)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const available = onReadStatus !== undefined && onExecute !== undefined

  const handleExecutionOutcome = (result: DshRestartExecutionView | undefined): void => {
    if (!mountedRef.current) return
    if (result === undefined) {
      setFeedback({ kind: 'error', message: t('settings.restartDsh.failed') })
      return
    }
    switch (result.outcome) {
      case 'restarted':
        setModal(undefined)
        setFeedback({ kind: 'status', message: t('settings.restartDsh.restarted') })
        onRestarted?.()
        return
      case 'restarting-manual-reconnect':
        setFeedback({ kind: 'status', message: t('settings.restartDsh.manualReconnect') })
        setModal({
          kind: 'notice',
          title: t('settings.restartDsh.manualReconnectTitle'),
          message: t('settings.restartDsh.manualReconnect'),
          reconnectable: onReconnect !== undefined,
        })
        return
      case 'blocked-install':
        setFeedback(undefined)
        setModal({ kind: 'blocked-install' })
        return
      case 'confirm-busy':
        setFeedback(undefined)
        setModal(
          result.busy !== undefined
            ? { kind: 'confirm-busy', busy: result.busy }
            : { kind: 'confirm-unknown' },
        )
        return
      case 'confirm-unknown':
        setFeedback(undefined)
        setModal({ kind: 'confirm-unknown' })
        return
      case 'in-progress':
        setFeedback({ kind: 'status', message: t('settings.restartDsh.inProgress') })
        return
      case 'upgrade-connector':
        setFeedback(undefined)
        setModal({
          kind: 'notice',
          title: t('settings.restartDsh.upgradeConnectorTitle'),
          message: t('settings.restartDsh.upgradeConnector'),
        })
        return
      case 'unsupported-host':
        setFeedback(undefined)
        setModal({
          kind: 'notice',
          title: t('settings.restartDsh.unsupportedTitle'),
          message: t('settings.restartDsh.unsupportedHost'),
        })
        return
      case 'external-cli':
        setFeedback(undefined)
        setModal({
          kind: 'notice',
          title: t('settings.restartDsh.externalCliTitle'),
          message: t('settings.restartDsh.externalCli'),
          reconnectable: onReconnect !== undefined,
        })
        return
      case 'not-connected':
        setFeedback(undefined)
        setModal({
          kind: 'notice',
          title: t('settings.restartDsh.notConnectedTitle'),
          message: t('settings.restartDsh.notConnected'),
          reconnectable: onReconnect !== undefined,
        })
        return
      case 'failed':
        setFeedback({ kind: 'error', message: t('settings.restartDsh.failed') })
    }
  }

  const runExecute = (force: boolean): void => {
    if (onExecute === undefined || busy) return
    setBusy(true)
    setModal(undefined)
    setFeedback({ kind: 'status', message: t('settings.restartDsh.restarting') })
    void onExecute(force)
      .then((result) => handleExecutionOutcome(result))
      .catch(() => {
        if (mountedRef.current) {
          setFeedback({ kind: 'error', message: t('settings.restartDsh.failed') })
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false)
      })
  }

  const requestRestart = (): void => {
    if (!available || busy) return
    setBusy(true)
    setFeedback(undefined)
    void onReadStatus()
      .then(async (status) => {
        if (!mountedRef.current) return
        if (status === undefined) {
          setFeedback({ kind: 'error', message: t('settings.restartDsh.failed') })
          return
        }
        if (status.availability === 'not-connected') {
          setModal({
            kind: 'notice',
            title: t('settings.restartDsh.notConnectedTitle'),
            message: t('settings.restartDsh.notConnected'),
            reconnectable: onReconnect !== undefined,
          })
          return
        }
        if (status.availability === 'in-progress') {
          setFeedback({ kind: 'status', message: t('settings.restartDsh.inProgress') })
          return
        }
        if (status.availability === 'upgrade-connector') {
          setModal({
            kind: 'notice',
            title: t('settings.restartDsh.upgradeConnectorTitle'),
            message: t('settings.restartDsh.upgradeConnector'),
          })
          return
        }
        if (status.availability === 'unsupported-host') {
          setModal({
            kind: 'notice',
            title: t('settings.restartDsh.unsupportedTitle'),
            message: t('settings.restartDsh.unsupportedHost'),
          })
          return
        }
        if (status.availability === 'external-cli') {
          setModal({
            kind: 'notice',
            title: t('settings.restartDsh.externalCliTitle'),
            message: t('settings.restartDsh.externalCli'),
            reconnectable: onReconnect !== undefined,
          })
          return
        }
        if (status.busy.blocked) {
          setModal({ kind: 'blocked-install' })
          return
        }
        if (status.busy.active) {
          setModal({ kind: 'confirm-busy', busy: status.busy })
          return
        }
        if (!status.busy.known) {
          setModal({ kind: 'confirm-unknown' })
          return
        }
        setFeedback({ kind: 'status', message: t('settings.restartDsh.restarting') })
        const result = await onExecute(false)
        handleExecutionOutcome(result)
      })
      .catch(() => {
        if (mountedRef.current) {
          setFeedback({ kind: 'error', message: t('settings.restartDsh.failed') })
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false)
      })
  }

  const triggerReconnect = (): void => {
    if (onReconnect === undefined || busy) return
    setBusy(true)
    setModal(undefined)
    setFeedback({ kind: 'status', message: t('settings.restartDsh.reconnecting') })
    void onReconnect()
      .then(() => {
        if (mountedRef.current) {
          setFeedback({ kind: 'status', message: t('settings.restartDsh.reconnected') })
          onRestarted?.()
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setFeedback({ kind: 'error', message: t('settings.restartDsh.reconnectFailed') })
        }
      })
      .finally(() => {
        if (mountedRef.current) setBusy(false)
      })
  }

  return {
    available,
    busy,
    feedback: open ? feedback : undefined,
    modal: open ? modal : undefined,
    requestRestart,
    confirmForceRestart: () => runExecute(true),
    triggerReconnect,
    dismissModal: () => {
      if (!busy) setModal(undefined)
    },
    clearFeedback: () => setFeedback(undefined),
  }
}

export interface RestartDshDialogProps {
  readonly modal: RestartDshModalState | undefined
  readonly busy: boolean
  readonly onDismiss: () => void
  readonly onConfirmForce: () => void
  readonly onReconnect: () => void
  readonly t: Translate
}

export function RestartDshDialog({
  modal,
  busy,
  onDismiss,
  onConfirmForce,
  onReconnect,
  t,
}: RestartDshDialogProps): ReactElement | null {
  const titleId = useId()
  const messageId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const open = modal !== undefined

  useDismissibleLayer({
    open,
    refs: [dialogRef],
    trapFocus: true,
    onDismiss: () => {
      if (!busy) onDismiss()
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

  if (modal === undefined) return null

  const title =
    modal.kind === 'blocked-install'
      ? t('settings.restartDsh.blockedInstallTitle')
      : modal.kind === 'confirm-busy'
        ? t('settings.restartDsh.confirmBusyTitle')
        : modal.kind === 'confirm-unknown'
          ? t('settings.restartDsh.confirmUnknownTitle')
          : modal.title

  const message =
    modal.kind === 'blocked-install'
      ? t('settings.restartDsh.blockedInstallMessage')
      : modal.kind === 'confirm-busy'
        ? t('settings.restartDsh.confirmBusyMessage')
        : modal.kind === 'confirm-unknown'
          ? t('settings.restartDsh.confirmUnknownMessage')
          : modal.message

  const detailItems = modal.kind === 'confirm-busy' ? summarizeBusyDetails(modal.busy, t) : []

  return createPortal(
    <ModalWrapper
      className="dsh-settings__model-dialog-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !busy) onDismiss()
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
          {detailItems.length > 0 ? (
            <ul className="dsh-settings__restart-busy-list">
              {detailItems.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
          {modal.kind === 'confirm-busy' ? (
            <p className="dsh-settings__note">{t('settings.restartDsh.confirmBusyFootnote')}</p>
          ) : null}
        </div>
        <footer className="dsh-settings__model-dialog-actions">
          <button
            ref={cancelRef}
            className="dsh-button dsh-button--secondary dsh-button--compact"
            type="button"
            disabled={busy}
            onClick={onDismiss}
          >
            {modal.kind === 'confirm-busy' || modal.kind === 'confirm-unknown'
              ? t('common.cancel')
              : t('settings.restartDsh.close')}
          </button>
          {modal.kind === 'confirm-busy' || modal.kind === 'confirm-unknown' ? (
            <button
              className="dsh-button dsh-button--danger dsh-button--compact"
              type="button"
              disabled={busy}
              onClick={onConfirmForce}
            >
              {t('settings.restartDsh.forceConfirm')}
            </button>
          ) : modal.kind === 'notice' && modal.reconnectable === true ? (
            <button
              className="dsh-button dsh-button--primary dsh-button--compact"
              type="button"
              disabled={busy}
              onClick={onReconnect}
            >
              {t('settings.restartDsh.reconnectAction')}
            </button>
          ) : null}
        </footer>
      </div>
    </ModalWrapper>,
    document.body,
  )
}
