import path from 'node:path'
import * as vscode from 'vscode'
import type { LinkTarget } from './link-target.js'

type FileLink = Extract<LinkTarget, { kind: 'file' }>

// Never install a generated page as the extension's own document. Keep its
// styles inside a separate origin and deny scripts, forms and resource loads.
function previewHtml(source: string): string {
  const escaped = source
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
  return `<!doctype html>
<html><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self' about:; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'">
<style>html,body,iframe{margin:0;padding:0;border:0;width:100%;height:100%;display:block;background:white}body{overflow:hidden}</style>
</head><body><iframe sandbox="" referrerpolicy="no-referrer" title="HTML" srcdoc="${escaped}"></iframe></body></html>`
}

/** Only called after workspace or registered artifact resolution. A line or range always means source. */
export class LinkedFilePreviews implements vscode.Disposable {
  private readonly panels = new Map<string, vscode.WebviewPanel>()
  private disposed = false

  public async open(file: FileLink): Promise<boolean> {
    if (this.disposed || file.range !== undefined || file.position !== undefined) return false
    const ext = path.extname(file.path).toLowerCase()
    if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.avif'].includes(ext)) {
      await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(file.path), { preview: true })
      return true
    }
    if (!['.md', '.markdown', '.mdown', '.mkd', '.html', '.htm'].includes(ext)) return false
    const uri = vscode.Uri.file(file.path)
    try {
      if (ext !== '.html' && ext !== '.htm') {
        await vscode.commands.executeCommand('markdown.showPreview', uri)
        return true
      }
      const document = await vscode.workspace.openTextDocument(uri)
      if (this.disposed) return false
      const key = uri.toString()
      const html = previewHtml(document.getText())
      const existing = this.panels.get(key)
      if (existing) {
        existing.webview.html = html
        existing.reveal()
        return true
      }
      const panel = vscode.window.createWebviewPanel(
        'dsh.htmlPreview',
        path.basename(file.path),
        vscode.ViewColumn.Active,
        {
          enableScripts: false,
          enableCommandUris: false,
          localResourceRoots: [],
        },
      )
      this.panels.set(key, panel)
      const listener = vscode.workspace.onDidSaveTextDocument((saved) => {
        if (saved.uri.toString() === key) panel.webview.html = previewHtml(saved.getText())
      })
      panel.onDidDispose(() => {
        listener.dispose()
        this.panels.delete(key)
      })
      panel.webview.html = html
      return true
    } catch {
      // Editors without the built-in Markdown extension can still show source.
      return false
    }
  }

  public dispose(): void {
    this.disposed = true
    for (const panel of this.panels.values()) panel.dispose()
    this.panels.clear()
  }
}
