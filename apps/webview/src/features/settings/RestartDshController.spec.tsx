// @vitest-environment jsdom
import type { ReactElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setActiveLocale, translate } from '../../i18n.js'
import { RestartDshDialog, useRestartDshFlow, type RestartDshFlowInput } from './RestartDshController.js'
import type { DshRestartExecutionView, DshRestartStatusView } from '../../app/store/types.js'

function Harness(props: Omit<RestartDshFlowInput, 'open' | 't'>): ReactElement {
  const flow = useRestartDshFlow({ open: true, t: translate, ...props })
  return (
    <div>
      <button type="button" disabled={flow.busy} onClick={flow.requestRestart}>
        Trigger Restart
      </button>
      {flow.feedback ? <p data-testid="feedback">{flow.feedback.message}</p> : null}
      <RestartDshDialog
        modal={flow.modal}
        busy={flow.busy}
        onDismiss={flow.dismissModal}
        onConfirmForce={flow.confirmForceRestart}
        onReconnect={flow.triggerReconnect}
        t={translate}
      />
    </div>
  )
}

const IDLE_STATUS: DshRestartStatusView = {
  target: 'managed-cli',
  availability: 'ready',
  expectedRecovery: 'automatic',
  busy: {
    known: true,
    blocked: false,
    active: false,
    installing: false,
    installState: 'idle',
    turns: 0,
    queued: 0,
    jobs: 0,
    sessions: [],
    jobNames: [],
  },
}

describe('RestartDshController', () => {
  beforeEach(() => {
    setActiveLocale('en')
  })
  afterEach(() => {
    cleanup()
  })

  it('restarts immediately when idle and notifies onRestarted', async () => {
    const onReadStatus = vi.fn(() => Promise.resolve(IDLE_STATUS))
    const onExecute = vi.fn((): Promise<DshRestartExecutionView> =>
      Promise.resolve({ outcome: 'restarted', target: 'managed-cli' }),
    )
    const onRestarted = vi.fn()
    render(<Harness onReadStatus={onReadStatus} onExecute={onExecute} onRestarted={onRestarted} />)

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restart' }))

    await waitFor(() => {
      expect(onExecute).toHaveBeenCalledWith(false)
      expect(onRestarted).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('feedback').textContent).toBe('DSH restarted and reconnected.')
    })
  })

  it('hard-blocks during active plugin install with no force button', async () => {
    const onReadStatus = vi.fn((): Promise<DshRestartStatusView> =>
      Promise.resolve({
        ...IDLE_STATUS,
        busy: {
          ...IDLE_STATUS.busy,
          blocked: true,
          active: true,
          installing: true,
          installState: 'running',
        },
      }),
    )
    const onExecute = vi.fn((): Promise<DshRestartExecutionView> =>
      Promise.resolve({ outcome: 'restarted', target: 'managed-cli' }),
    )
    render(<Harness onReadStatus={onReadStatus} onExecute={onExecute} />)

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restart' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('Cannot restart DSH right now')).toBeDefined()
    expect(within(dialog).queryByRole('button', { name: 'Restart anyway' })).toBeNull()
    expect(onExecute).not.toHaveBeenCalled()
  })

  it('prompts confirmation with active session and job names, then executes force=true on confirm', async () => {
    const onReadStatus = vi.fn((): Promise<DshRestartStatusView> =>
      Promise.resolve({
        ...IDLE_STATUS,
        target: 'desktop',
        busy: {
          known: true,
          blocked: false,
          active: true,
          installing: false,
          installState: 'idle',
          turns: 1,
          queued: 2,
          jobs: 1,
          sessions: [{ id: 's1', title: 'Fix login' }],
          jobNames: ['Build app'],
        },
      }),
    )
    const onExecute = vi.fn((): Promise<DshRestartExecutionView> =>
      Promise.resolve({ outcome: 'restarted', target: 'desktop' }),
    )
    render(<Harness onReadStatus={onReadStatus} onExecute={onExecute} />)

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restart' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('Fix login')
    expect(dialog.textContent).toContain('Build app')
    expect(dialog.textContent).toContain('2 session(s) with queued messages')
    expect(onExecute).not.toHaveBeenCalled()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart anyway' }))

    await waitFor(() => {
      expect(onExecute).toHaveBeenCalledWith(true)
      expect(screen.getByTestId('feedback').textContent).toBe('DSH restarted and reconnected.')
    })
  })

  it('handles server-side TOCTOU conflict by opening confirmation modal', async () => {
    const onReadStatus = vi.fn(() => Promise.resolve(IDLE_STATUS))
    const onExecute = vi
      .fn<NonNullable<RestartDshFlowInput['onExecute']>>()
      .mockResolvedValueOnce({
        outcome: 'confirm-busy',
        target: 'desktop',
        busy: {
          ...IDLE_STATUS.busy,
          active: true,
          turns: 1,
          sessions: [{ id: 's2', title: 'New turn' }],
        },
      })
      .mockResolvedValueOnce({ outcome: 'restarted', target: 'desktop' })

    render(<Harness onReadStatus={onReadStatus} onExecute={onExecute} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restart' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toContain('New turn')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Restart anyway' }))

    await waitFor(() => {
      expect(onExecute).toHaveBeenNthCalledWith(1, false)
      expect(onExecute).toHaveBeenNthCalledWith(2, true)
    })
  })

  it('offers Reconnect when connected to an external CLI', async () => {
    const onReadStatus = vi.fn((): Promise<DshRestartStatusView> =>
      Promise.resolve({
        ...IDLE_STATUS,
        target: 'external-cli',
        availability: 'external-cli',
        expectedRecovery: 'manual',
      }),
    )
    const onExecute = vi.fn()
    const onReconnect = vi.fn(() => Promise.resolve())

    render(<Harness onReadStatus={onReadStatus} onExecute={onExecute} onReconnect={onReconnect} />)
    fireEvent.click(screen.getByRole('button', { name: 'Trigger Restart' }))

    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText('External DSH CLI detected')).toBeDefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Reconnect' }))

    await waitFor(() => {
      expect(onReconnect).toHaveBeenCalledTimes(1)
    })
  })
})
