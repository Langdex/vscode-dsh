// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { QueuedInput } from '@dsh-vscode/domain'
import type { TranscriptWindow } from '@dsh-vscode/webview-protocol'

import { I18nProvider } from '../../i18n.js'
import { QueuePanel } from './QueuePanel.js'
import { Timeline } from '../chat/Timeline.js'

function queueAndTranscript(
  items: readonly QueuedInput[],
  nodes: TranscriptWindow['nodes'] = [],
  onRemove: (id: string) => void | Promise<void> = vi.fn(),
  delayNewItems = false,
): React.ReactElement {
  const transcript: TranscriptWindow = {
    sessionId: 'session-1',
    revision: 1,
    nodes,
    eventFacts: [],
    lastSequence: 1,
    hasMore: false,
    historical: false,
    omittedNodeIds: [],
  }
  return (
    <I18nProvider>
      <Timeline sessionId="session-1" nodes={nodes} streaming={false} />
      <QueuePanel
        items={items}
        transcript={transcript}
        delayNewItems={delayNewItems}
        running={true}
        onEdit={vi.fn()}
        onRemove={onRemove}
        onModeChange={vi.fn()}
      />
    </I18nProvider>
  )
}

function queuedInput(id: string, text = id): QueuedInput {
  return {
    id,
    sessionId: 'session-1',
    text,
    attachments: [],
    textOnly: true,
    mode: 'queue',
    createdAt: '2026-08-31T00:00:00.000Z',
  }
}

function renderQueue(
  items: readonly QueuedInput[],
  running = false,
  onModeChange: (id: string, mode: QueuedInput['mode']) => void = vi.fn(),
  onEdit: (id: string, text: string) => void | Promise<void> = vi.fn(),
): ReturnType<typeof render> {
  return render(
    <I18nProvider>
      <QueuePanel
        items={items}
        running={running}
        onEdit={onEdit}
        onRemove={vi.fn()}
        onModeChange={onModeChange}
      />
    </I18nProvider>,
  )
}

describe('QueuePanel', () => {
  afterEach(() => cleanup())

  it('hides only the correlated direct send, preserving an identical queued message', () => {
    const direct = { ...queuedInput('direct-message', 'same text'), rpcId: 'direct-request' }
    const queued = { ...queuedInput('queued-message', 'same text'), rpcId: 'other-request' }
    const props = {
      running: false,
      directRequestIds: ['direct-request'],
      transcript: {
        sessionId: 'session-1',
        revision: 1,
        nodes: [],
        eventFacts: [],
        lastSequence: 1,
        hasMore: false,
        historical: false,
        omittedNodeIds: [],
      },
      onEdit: vi.fn(),
      onRemove: vi.fn(),
      onModeChange: vi.fn(),
    }
    const view = render(
      <I18nProvider>
        <QueuePanel {...props} items={[direct]} />
      </I18nProvider>,
    )
    expect(screen.queryByRole('region', { name: 'Queued prompts' })).toBeNull()
    view.rerender(
      <I18nProvider>
        <QueuePanel {...props} items={[direct, queued]} />
      </I18nProvider>,
    )
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    view.rerender(
      <I18nProvider>
        <QueuePanel {...props} items={[]} />
      </I18nProvider>,
    )
    expect(screen.queryByRole('region', { name: 'Queued prompts' })).toBeNull()
  })

  it('keeps a deleted row inert until its closing animation finishes', async () => {
    const first = queuedInput('first')
    const second = queuedInput('second')
    const onRemove = vi.fn()
    const view = render(queueAndTranscript([first, second], [], onRemove))
    const disclosure = screen.getByDisplayValue('first').closest('.dsh-disclosure')
    expect(disclosure).not.toBeNull()
    let finishAnimation: () => void = () => undefined
    const finished = new Promise<void>((resolve) => {
      finishAnimation = resolve
    })
    Object.defineProperty(disclosure, 'getAnimations', {
      value: () => [{ finished }],
    })

    fireEvent.click(screen.getByRole('button', { name: 'Remove queued prompt 1' }))
    expect(onRemove).toHaveBeenCalledWith(first.id)
    view.rerender(queueAndTranscript([second], [], onRemove))

    expect(disclosure?.hasAttribute('inert')).toBe(true)
    expect(screen.getByDisplayValue('first')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 1' })).toBe(
      screen.getByDisplayValue('second'),
    )
    await act(async () => {
      finishAnimation()
      await finished
    })
    expect(screen.queryByDisplayValue('first')).toBeNull()
  })

  it('does not show a temporary card while the transcript is still waiting', () => {
    const item = queuedInput('queued-message', 'Queued user message')
    const remove = vi.fn()
    const view = render(queueAndTranscript([item], [], remove))
    expect(screen.getByDisplayValue(item.text)).toBeTruthy()

    view.rerender(queueAndTranscript([], [], remove))
    expect(view.container.querySelector('.dsh-queue')).toBeNull()

    view.rerender(
      queueAndTranscript([], [{ kind: 'user-message', id: item.id, markdown: item.text }], remove),
    )
    expect(view.container.querySelector('.dsh-queue')).toBeNull()
    expect(screen.getAllByText(item.text)).toHaveLength(1)
    expect(remove).not.toHaveBeenCalled()
  })

  it('uses message IDs rather than matching repeated text, and handles transcript-first delivery', () => {
    const item = queuedInput('next-message', 'Repeated instruction')
    const older: TranscriptWindow['nodes'] = [
      { kind: 'user-message', id: 'previous-message', markdown: item.text },
    ]
    const view = render(queueAndTranscript([item], older))
    expect(screen.getByDisplayValue(item.text)).toBeTruthy()
    view.rerender(
      queueAndTranscript([item], [...older, { kind: 'user-message', id: item.id, markdown: item.text }]),
    )
    expect(screen.queryByRole('region', { name: 'Queued prompts' })).toBeNull()
    view.rerender(
      queueAndTranscript([], [...older, { kind: 'user-message', id: item.id, markdown: item.text }]),
    )
    expect(screen.queryByRole('region', { name: 'Queued prompts' })).toBeNull()
  })

  it('skips short-lived child queue entries and reveals each lasting entry on its own timer', async () => {
    vi.useFakeTimers()
    try {
      const quick = queuedInput('quick', 'Quick child message')
      const waiting = queuedInput('waiting', 'Waiting child message')
      const later = queuedInput('later', 'Later child message')
      const remove = vi.fn()
      const message = { kind: 'user-message', id: quick.id, markdown: quick.text } as const
      const view = render(queueAndTranscript([quick, waiting], [], remove, true))
      expect(view.container.querySelector('.dsh-queue')).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(750))
      view.rerender(queueAndTranscript([waiting, later], [message], remove, true))
      expect(view.container.querySelector('.dsh-queue')).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(249))
      expect(view.container.querySelector('.dsh-queue')).toBeNull()

      await act(() => vi.advanceTimersByTimeAsync(1))
      expect(screen.getByDisplayValue(waiting.text)).toBeTruthy()
      expect(screen.queryByDisplayValue(quick.text)).toBeNull()
      expect(screen.queryByDisplayValue(later.text)).toBeNull()
      expect(screen.getAllByText(quick.text)).toHaveLength(1)

      await act(() => vi.advanceTimersByTimeAsync(750))
      expect(screen.getByDisplayValue(later.text)).toBeTruthy()
      fireEvent.click(screen.getByRole('button', { name: 'Remove queued prompt 2' }))
      expect(remove).toHaveBeenCalledWith(later.id)
    } finally {
      vi.useRealTimers()
    }
  })

  it('keeps the queue row after a rejected removal until its queue snapshot changes', async () => {
    const item = queuedInput('pending', 'Keep after failed removal')
    const remove = vi.fn().mockRejectedValue(new Error('Removal failed'))
    const view = render(queueAndTranscript([item], [], remove))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Remove queued prompt 1' }))
      await Promise.resolve()
    })
    expect(remove).toHaveBeenCalledWith(item.id)
    expect(screen.getByDisplayValue(item.text)).toBeTruthy()
    view.rerender(queueAndTranscript([], [], remove))
    expect(view.container.querySelector('.dsh-queue')).toBeNull()
  })

  it('preserves multiline edits, treats Enter as a new line, and commits the exact text on Ctrl+Enter', () => {
    const edit = vi.fn()
    renderQueue([queuedInput('multiline', 'Original\nmessage')], true, vi.fn(), edit)
    const editor = screen.getByRole('textbox')
    fireEvent.change(editor, { target: { value: 'First line\nSecond line\nThird line' } })
    expect(fireEvent.keyDown(editor, { key: 'Enter' })).toBe(true)
    expect(edit).not.toHaveBeenCalled()
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    expect(edit).toHaveBeenCalledWith('multiline', 'First line\nSecond line\nThird line')
    fireEvent.blur(editor)
    expect(edit).toHaveBeenCalledTimes(1)
  })

  it('keeps a pending prompt visible while the session is idle', () => {
    renderQueue([queuedInput('q1', 'first')])

    expect(screen.getByRole('region', { name: 'Queued prompts' })).toBeTruthy()
    expect(screen.getByDisplayValue('first')).toBeTruthy()
  })

  it('keeps the same queued text visible across running/idle transitions until its authoritative removal', () => {
    const renderPanel = (running: boolean, items: readonly QueuedInput[]): React.ReactElement => (
      <I18nProvider>
        <QueuePanel
          items={items}
          running={running}
          onEdit={vi.fn()}
          onRemove={vi.fn()}
          onModeChange={vi.fn()}
        />
      </I18nProvider>
    )
    const items = [queuedInput('q1', 'keep this instruction')]
    const view = render(renderPanel(true, items))
    const row = screen.getByDisplayValue('keep this instruction')
    view.rerender(renderPanel(false, items))
    expect(screen.getByDisplayValue('keep this instruction')).toBe(row)
    view.rerender(renderPanel(true, [...items, queuedInput('q2', 'next instruction')]))
    expect(screen.getByDisplayValue('keep this instruction')).toBe(row)
    expect(screen.getByDisplayValue('next instruction')).toBeTruthy()
    view.rerender(renderPanel(false, []))
    expect(screen.queryByRole('region', { name: 'Queued prompts' })).toBeNull()
  })

  it('renders one pending prompt as a compact row while the session is running', () => {
    renderQueue([queuedInput('q1', 'first')], true)

    expect(screen.getByRole('region', { name: 'Queued prompts' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 1' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Queued prompts/u })).toBeNull()
  })

  it('shows queued images and prevents an edit that the pinned host cannot preserve', () => {
    const item: QueuedInput = {
      ...queuedInput('q-image', 'describe this'),
      textOnly: false,
      images: [
        {
          attachmentId: 'image-1',
          mediaType: 'image/png',
          bytes: 4,
          width: 2,
          height: 2,
        },
      ],
    }
    renderQueue([item], true)

    expect(screen.getByLabelText('Attached images')).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 1' }).hasAttribute('readonly')).toBe(true)
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 1' }).getAttribute('title')).toContain(
      'cannot be edited',
    )
  })

  it('shows queued files and keeps their row out of the text-only edit path', () => {
    renderQueue([{ ...queuedInput('q-file', 'read this'), textOnly: false, files: ['spec.md'] }], true)

    // A text-only replacement would drop the file, so the row reports what it
    // carries and refuses retyping instead of silently losing it.
    expect(screen.getByText('spec.md')).toBeTruthy()
    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    expect(editor.hasAttribute('readonly')).toBe(true)
    expect(editor.getAttribute('title')).toContain('cannot be edited')
  })

  it('sends the edited text of a text-only queued prompt', () => {
    const onEdit = vi.fn()
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    expect(editor.hasAttribute('readonly')).toBe(false)
    fireEvent.change(editor, { target: { value: 'second' } })
    fireEvent.blur(editor)

    expect(onEdit).toHaveBeenCalledWith('q1', 'second')
  })

  it('refreshes an untouched editor when a newer queue projection changes the prompt', () => {
    const onEdit = vi.fn()
    const view = renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)
    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })

    view.rerender(
      <I18nProvider>
        <QueuePanel
          items={[queuedInput('q1', 'changed elsewhere')]}
          running
          onEdit={onEdit}
          onRemove={vi.fn()}
          onModeChange={vi.fn()}
        />
      </I18nProvider>,
    )

    expect(screen.getByDisplayValue('changed elsewhere')).toBe(editor)
    fireEvent.blur(editor)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('promotes a queued prompt to steer', () => {
    const onModeChange = vi.fn()
    renderQueue([queuedInput('q1', 'first')], true, onModeChange)

    expect(screen.getByText('Queued')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Mode for queued prompt 1/u }))

    expect(onModeChange).toHaveBeenCalledWith('q1', 'steer')
  })

  it('does not offer Steer when the session is idle', () => {
    renderQueue([queuedInput('q1', 'first'), queuedInput('q2', 'second')])

    const trigger = screen.getByRole('button', { name: /Mode for queued prompt 1/u })
    expect(trigger.hasAttribute('disabled')).toBe(true)
  })

  it('does not offer a delivery mode the Host cannot apply to a steering prompt', () => {
    const onModeChange = vi.fn()
    renderQueue([{ ...queuedInput('q-steer', 'first'), mode: 'steer' }], true, onModeChange)

    expect(screen.getByText('Steering')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Mode for queued prompt 1/u })).toBeNull()
    expect(onModeChange).not.toHaveBeenCalled()
  })

  it('shows a multi-prompt backlog by default and collapses only on a user action', () => {
    renderQueue([queuedInput('q1', 'first'), queuedInput('q2', 'second')])

    const toggle = screen.getByRole('button', { name: /Queued prompts/u })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByDisplayValue('first')).toBeTruthy()
    expect(screen.getByDisplayValue('second')).toBeTruthy()

    fireEvent.click(toggle)

    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('textbox', { name: 'Edit queued prompt 1' })).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 1' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: 'Edit queued prompt 2' })).toBeTruthy()
  })
  it('commits an edited queued prompt on Ctrl+Enter and does not resend it on blur', () => {
    const onEdit = vi.fn()
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: 'second' } })
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })

    expect(onEdit).toHaveBeenCalledTimes(1)
    expect(onEdit).toHaveBeenCalledWith('q1', 'second')
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledTimes(1)
  })

  it('keeps an Enter that confirms an IME composition from committing the row', () => {
    const onEdit = vi.fn()
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: '第二' } })
    fireEvent.keyDown(editor, { key: 'Enter', isComposing: true })

    expect(onEdit).not.toHaveBeenCalled()
  })

  it('reverts an uncommitted edit on Escape and never sends it on blur', () => {
    const onEdit = vi.fn()
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: 'draft' } })
    fireEvent.keyDown(editor, { key: 'Escape' })

    expect(screen.getByDisplayValue('first')).toBe(editor)
    fireEvent.blur(editor)
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('restores the queued prompt when the Host rejects an edit and lets the user retry', async () => {
    let rejectEdit: ((reason: unknown) => void) | undefined
    const onEdit = vi.fn(
      (_id: string, _text: string) =>
        new Promise<void>((_resolve, reject) => {
          rejectEdit = reject
        }),
    )
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: 'second' } })
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledWith('q1', 'second')

    // DSH kept the previous prompt: the row must not read as saved.
    await act(async () => {
      rejectEdit?.(new Error('edit rejected'))
      await Promise.resolve()
    })
    expect(screen.getByDisplayValue('first')).toBe(editor)
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledTimes(1)

    // Retyping from the restored text reaches the Host again.
    fireEvent.change(editor, { target: { value: 'retry' } })
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledTimes(2)
    expect(onEdit).toHaveBeenLastCalledWith('q1', 'retry')
  })

  it('keeps a newer draft when an earlier queue edit is rejected', async () => {
    let rejectFirst: ((reason: unknown) => void) | undefined
    const onEdit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectFirst = reject
        }),
    )
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: 'submitted' } })
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    fireEvent.change(editor, { target: { value: 'new draft' } })
    await act(async () => {
      rejectFirst?.(new Error('edit rejected'))
      await Promise.resolve()
    })

    expect(screen.getByDisplayValue('new draft')).toBe(editor)
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledTimes(2)
    expect(onEdit).toHaveBeenLastCalledWith('q1', 'new draft')
  })

  it('ignores an older rejection after a later queue edit was submitted', async () => {
    const rejectEdits: Array<(reason: unknown) => void> = []
    const onEdit = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectEdits.push(reject)
        }),
    )
    renderQueue([queuedInput('q1', 'first')], true, vi.fn(), onEdit)

    const editor = screen.getByRole('textbox', { name: 'Edit queued prompt 1' })
    fireEvent.change(editor, { target: { value: 'first edit' } })
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    fireEvent.change(editor, { target: { value: 'second edit' } })
    fireEvent.keyDown(editor, { key: 'Enter', ctrlKey: true })
    await act(async () => {
      rejectEdits[0]?.(new Error('older edit rejected'))
      await Promise.resolve()
    })

    expect(screen.getByDisplayValue('second edit')).toBe(editor)
    fireEvent.blur(editor)
    expect(onEdit).toHaveBeenCalledTimes(2)
  })
})
