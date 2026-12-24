import { afterEach, describe, expect, it, vi } from 'vitest'
import { LinkedFilePreviews } from './linked-file-previews.js'

const host = vi.hoisted(() => {
  const uri = { toString: () => 'file:///page.html' }
  const document = { uri, getText: () => '<h1>Example</h1><script>alert("x")</script></iframe>' }
  const listener = { dispose: vi.fn() }
  const panel = {
    webview: { html: '' },
    reveal: vi.fn(),
    dispose: vi.fn(),
    onDidDispose: vi.fn<(callback: () => void) => void>(),
  }
  return {
    uri,
    document,
    panel,
    listener,
    execute: vi.fn(),
    create: vi.fn(() => panel),
    save: vi.fn<(callback: (doc: typeof document) => void) => typeof listener>(() => listener),
  }
})
vi.mock('vscode', () => ({
  Uri: { file: () => host.uri },
  commands: { executeCommand: host.execute },
  ViewColumn: { Active: -1 },
  window: { createWebviewPanel: host.create },
  workspace: { openTextDocument: () => Promise.resolve(host.document), onDidSaveTextDocument: host.save },
}))

describe('linked workspace file previews', () => {
  afterEach(() => vi.clearAllMocks())
  it('uses Markdown preview and falls back to source when the command is unavailable', async () => {
    const previews = new LinkedFilePreviews()
    const file = { kind: 'file', path: 'readme.MD' } as const
    expect(await previews.open(file)).toBe(true)
    expect(host.execute).toHaveBeenCalledWith('markdown.showPreview', host.uri)
    host.execute.mockRejectedValueOnce(new Error('not installed'))
    expect(await previews.open(file)).toBe(false)
  })
  it('leaves source locations and other file types to the text editor', async () => {
    const previews = new LinkedFilePreviews()
    const start = { line: 1, column: 0 }
    expect(await previews.open({ kind: 'file', path: 'page.htm', position: start })).toBe(false)
    expect(
      await previews.open({ kind: 'file', path: 'readme.md', range: { start, end: { line: 2, column: 0 } } }),
    ).toBe(false)
    expect(await previews.open({ kind: 'file', path: 'app.ts' })).toBe(false)
    expect(host.execute).not.toHaveBeenCalled()
    expect(host.create).not.toHaveBeenCalled()
  })
  it('uses the editor image preview for screenshots', async () => {
    expect(await new LinkedFilePreviews().open({ kind: 'file', path: 'preview.PNG' })).toBe(true)
    expect(host.execute).toHaveBeenCalledWith('vscode.open', host.uri, { preview: true })
  })
  it('isolates HTML, reuses the editor and releases the save listener', async () => {
    const previews = new LinkedFilePreviews()
    const file = { kind: 'file', path: 'page.html' } as const
    expect(await previews.open(file)).toBe(true)
    expect(host.create).toHaveBeenCalledWith('dsh.htmlPreview', 'page.html', -1, {
      enableScripts: false,
      enableCommandUris: false,
      localResourceRoots: [],
    })
    const { html } = host.panel.webview
    expect(html).toContain('sandbox=""')
    expect(html).toContain("default-src 'none'")
    expect(html).toContain('&lt;h1&gt;Example')
    expect(html).not.toContain('<script>')
    expect(html).toContain('&quot;x&quot;')
    expect(await previews.open(file)).toBe(true)
    expect(host.create).toHaveBeenCalledTimes(1)
    expect(host.panel.reveal).toHaveBeenCalledOnce()
    host.save.mock.calls[0]?.[0]({ ...host.document, getText: () => '<p>updated</p>' })
    expect(host.panel.webview.html).toContain('&lt;p&gt;updated')
    host.panel.onDidDispose.mock.calls[0]?.[0]()
    expect(host.listener.dispose).toHaveBeenCalledOnce()
    await previews.open(file)
    expect(host.create).toHaveBeenCalledTimes(2)
    previews.dispose()
    expect(host.panel.dispose).toHaveBeenCalledOnce()
  })
})
