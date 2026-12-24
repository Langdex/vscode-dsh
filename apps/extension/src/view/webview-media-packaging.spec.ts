import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Vite emits SVG imports above the inline limit as files beside webview.js. The
// packaged extension must ship those runtime files or the icon request falls
// back to a broken image. Keep this allowlist check alongside the view tests so
// a broad media exclusion cannot silently drop future emitted image types.
describe('webview runtime media packaging', () => {
  const rules = new Set(
    readFileSync(new URL('../../.vscodeignore', import.meta.url), 'utf8')
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.startsWith('!')),
  )

  it('includes Vite-emitted SVG assets in the VSIX allowlist', () => {
    expect(rules).toContain('!media/*.svg')
    expect(rules).toContain('!media/**/*.svg')
  })
})
