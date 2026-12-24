import { describe, expect, it, vi } from 'vitest'
import {
  TRANSCRIPT_LINK_HREF_KEY,
  TRANSCRIPT_LINK_MENU_SECTION,
  TRANSCRIPT_LINK_NAME_KEY,
} from '@dsh-vscode/webview-protocol'
import { createTranscriptLinkCopyCommands } from './transcript-link-copy.js'

function menuContext(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    webviewSection: TRANSCRIPT_LINK_MENU_SECTION,
    [TRANSCRIPT_LINK_NAME_KEY]: 'DSH 文档',
    [TRANSCRIPT_LINK_HREF_KEY]: 'https://example.com/docs?lang=zh#start',
    ...overrides,
  }
}

describe('transcript link copy commands', () => {
  it('copies the visible name of the selected hyperlink', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const handlers = createTranscriptLinkCopyCommands({ writeText })
    await expect(
      handlers['dsh.copyLinkName'](menuContext({ [TRANSCRIPT_LINK_NAME_KEY]: '  DSH 文档  ' })),
    ).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('DSH 文档')
  })

  it('copies the exact target of the selected hyperlink', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const handlers = createTranscriptLinkCopyCommands({ writeText })
    await expect(handlers['dsh.copyLinkHref'](menuContext())).resolves.toBe(true)
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('https://example.com/docs?lang=zh#start')
  })

  it.each<readonly [string, unknown]>([
    ['no argument', undefined],
    ['null', null],
    ['an array', []],
    ['another webview section', menuContext({ webviewSection: 'image' })],
    ['a missing section', menuContext({ webviewSection: undefined })],
    ['a non-string name', menuContext({ [TRANSCRIPT_LINK_NAME_KEY]: 42 })],
    ['a non-string target', menuContext({ [TRANSCRIPT_LINK_HREF_KEY]: ['https://example.com'] })],
    ['a whitespace-only name', menuContext({ [TRANSCRIPT_LINK_NAME_KEY]: ' \n ' })],
    ['a whitespace-only target', menuContext({ [TRANSCRIPT_LINK_HREF_KEY]: '  ' })],
    ['an empty target', menuContext({ [TRANSCRIPT_LINK_HREF_KEY]: '' })],
  ])('leaves the clipboard untouched for %s', async (_label, context) => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    const handlers = createTranscriptLinkCopyCommands({ writeText })
    const args = context === undefined ? [] : [context]
    await expect(handlers['dsh.copyLinkName'](...args)).resolves.toBe(false)
    await expect(handlers['dsh.copyLinkHref'](...args)).resolves.toBe(false)
    expect(writeText).not.toHaveBeenCalled()
  })

  it('surfaces a clipboard write failure instead of claiming success', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('clipboard unavailable'))
    const handlers = createTranscriptLinkCopyCommands({ writeText })
    await expect(handlers['dsh.copyLinkHref'](menuContext())).rejects.toThrow('clipboard unavailable')
  })
})
