// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DiscoveredModel, ModelDescriptor } from '@dsh-vscode/domain'
import { PROTOCOL_VERSION } from '@dsh-vscode/webview-protocol'
import { ProtocolClient } from '../../app/protocol-client.js'
import { I18nProvider, setActiveLocale } from '../../i18n.js'

import { ModelListEditor } from './ModelListEditor.js'

/** The dismissal listeners register in a passive effect; let them flush so a
 * press cannot race the registration. */
async function flushPendingEffects(): Promise<void> {
  await act(() => Promise.resolve())
}

function renderEditor(onDiscover = vi.fn().mockResolvedValue([{ id: 'model-new' }])): void {
  render(
    <ModelListEditor
      models={[]}
      writable
      saving={false}
      discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
      onSave={vi.fn().mockResolvedValue(undefined)}
      onDiscover={onDiscover}
    />,
  )
}

describe('ModelListEditor state notifications', () => {
  afterEach(() => cleanup())

  it('sets image and text inputs only on newly added rows when requested', () => {
    const onChange = vi.fn()
    render(
      <ModelListEditor
        models={[{ id: 'old' }]}
        newModelInput={['text', 'image']}
        discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
        writable
        saving={false}
        onChange={onChange}
        onSave={vi.fn()}
        onDiscover={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add model' }))
    expect(onChange).toHaveBeenLastCalledWith([{ id: 'old' }, { id: '', inputModalities: ['text', 'image'] }])
  })
  it('does not notify the parent during render and reports edits from the event handler', () => {
    const onChange = vi.fn()
    render(
      <ModelListEditor
        models={[{ id: 'model-a' }]}
        writable
        saving={false}
        discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
        onChange={onChange}
        onSave={vi.fn().mockResolvedValue(undefined)}
        onDiscover={vi.fn().mockResolvedValue([])}
      />,
    )

    expect(onChange).not.toHaveBeenCalled()
    fireEvent.change(screen.getAllByRole('textbox')[0]!, { target: { value: 'model-b' } })

    expect(onChange).toHaveBeenCalledWith([{ id: 'model-b' }])
  })

  it('keeps a new model ID input focused while typing and when an earlier row is removed', () => {
    renderEditor()
    const add = screen.getByRole('button', { name: 'Add model' })
    fireEvent.click(add)
    fireEvent.click(add)

    const input = screen.getAllByRole<HTMLInputElement>('textbox', { name: 'Model ID' })[1]!
    input.focus()
    for (const value of ['m', 'mo', 'mod']) {
      fireEvent.change(input, { target: { value } })
      expect(document.activeElement).toBe(input)
    }

    fireEvent.click(screen.getByRole('button', { name: 'Remove model 1' }))
    expect(screen.getByRole('textbox', { name: 'Model ID' })).toBe(input)
    expect(document.activeElement).toBe(input)
    expect(input.value).toBe('mod')
  })

  it('closes the discovered-models dialog on Escape', async () => {
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: 'Get available models' }))
    await screen.findByRole('dialog', { name: 'Available models' })
    await flushPendingEffects()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(screen.queryByRole('dialog', { name: 'Available models' })).toBeNull()
  })

  it('shows a Chinese prompt for a missing provider key and keeps the discovery button available', async () => {
    const oldLang = document.documentElement.lang
    document.documentElement.lang = 'zh-CN'
    const client = new ProtocolClient({
      postMessage: () => undefined,
      getState: () => undefined,
      setState: () => undefined,
    })
    const discoveryInput = { settingsNamespace: 'llm-pi-ai', providerId: 'example' }
    try {
      render(
        <I18nProvider>
          <ModelListEditor
            models={[]}
            writable
            saving={false}
            discoveryInput={discoveryInput}
            onSave={vi.fn().mockResolvedValue(undefined)}
            onDiscover={(input) =>
              client.request<readonly DiscoveredModel[]>({
                type: 'models.discover',
                requestId: 'discovery-1',
                payload: input,
              })
            }
          />
        </I18nProvider>,
      )
      const trigger = screen.getByRole<HTMLButtonElement>('button', { name: '获取可用模型' })
      fireEvent.click(trigger)
      client.handle({
        protocolVersion: PROTOCOL_VERSION,
        message: {
          type: 'response',
          requestId: 'discovery-1',
          ok: false,
          error: {
            code: 'MODEL_DISCOVERY_MISSING_KEY',
            message: 'Unable to discover models.',
            retryable: false,
          },
        },
      })

      expect((await screen.findByRole('alert')).textContent).toBe(
        '此服务商缺少 API 密钥。请先配置密钥，再获取模型。',
      )
      expect(trigger.disabled).toBe(false)
    } finally {
      client.dispose()
      document.documentElement.lang = oldLang
      setActiveLocale(oldLang.startsWith('zh') ? 'zh' : 'en')
    }
  })

  it('keeps the discovered-models dialog when the Escape is consumed inside it', async () => {
    renderEditor()

    fireEvent.click(screen.getByRole('button', { name: 'Get available models' }))
    const dialog = await screen.findByRole('dialog', { name: 'Available models' })
    await flushPendingEffects()
    dialog.addEventListener('keydown', (event) => event.preventDefault())

    fireEvent.keyDown(dialog, { key: 'Escape' })

    expect(screen.getByRole('dialog', { name: 'Available models' })).toBeDefined()
  })

  it('takes focus into the discovered-models dialog and gives it back to the trigger', async () => {
    // The dialog is `aria-modal`, so the keyboard must not stay on the trigger
    // behind it; closing returns focus to the button that opened it.
    renderEditor()
    const trigger = screen.getByRole('button', { name: 'Get available models' })
    trigger.focus()
    fireEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'Available models' })

    expect(dialog.contains(document.activeElement)).toBe(true)

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog', { name: 'Available models' })).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })

  it('persists explicit input types and removes DeepSeek image budgets when Image is disabled', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <ModelListEditor
        models={[
          {
            id: 'vision-model',
            inputModalities: ['text', 'image'],
            imagePixelBudget: 1_000_000,
            imageMaxBytes: 8_000_000,
          },
        ]}
        writable
        saving={false}
        discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
        onSave={onSave}
        onDiscover={vi.fn().mockResolvedValue([])}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Advanced model settings' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Image' }).checked).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save model list' }))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([{ id: 'vision-model', inputModalities: ['text'] }]),
    )
  })

  it('shows inherited catalog inputs without saving an explicit override', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const catalogModels: readonly ModelDescriptor[] = [
      {
        id: 'vision-model',
        providerId: 'deepseek',
        label: 'Vision model',
        inputModalities: ['text', 'image'],
        supportsReasoning: false,
      },
    ]
    render(
      <ModelListEditor
        models={[{ id: 'vision-model' }]}
        catalogModels={catalogModels}
        providerDefaultInput={['text']}
        writable
        saving={false}
        discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
        onSave={onSave}
        onDiscover={vi.fn().mockResolvedValue([])}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Advanced model settings' }))
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Image' }).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Save model list' }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith([{ id: 'vision-model' }]))
  })

  it('does not let the user clear the last explicitly selected input type', () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <ModelListEditor
        models={[{ id: 'text-model', inputModalities: ['text'] }]}
        writable
        saving={false}
        discoveryInput={{ settingsNamespace: 'llm-deepseek', providerId: 'deepseek' }}
        onSave={onSave}
        onDiscover={vi.fn().mockResolvedValue([])}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Advanced model settings' }))
    const text = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Text' })
    const image = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Image' })
    expect(text.checked).toBe(true)
    expect(text.disabled).toBe(true)
    fireEvent.click(image)
    expect(screen.queryByRole('button', { name: 'Use inherited' })).toBeNull()
    expect(text.disabled).toBe(false)
    fireEvent.click(text)
    expect(image.checked).toBe(true)
    expect(image.disabled).toBe(true)
    expect(onSave).not.toHaveBeenCalled()
  })

  it('copies disclosed discovery modalities into the provider-specific setting field', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onDiscover = vi
      .fn()
      .mockResolvedValue([{ id: 'vision-model', label: 'Vision model', inputModalities: ['text', 'image'] }])
    render(
      <ModelListEditor
        models={[]}
        inputField="input"
        writable
        saving={false}
        discoveryInput={{ settingsNamespace: 'llm-pi-ai', providerId: 'openai' }}
        onSave={onSave}
        onDiscover={onDiscover}
      />,
    )

    fireEvent.click(screen.getByRole('button', { name: 'Get available models' }))
    const dialog = await screen.findByRole('dialog', { name: 'Available models' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add selected' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save model list' }))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        { id: 'vision-model', name: 'Vision model', input: ['text', 'image'] },
      ]),
    )
  })
})
