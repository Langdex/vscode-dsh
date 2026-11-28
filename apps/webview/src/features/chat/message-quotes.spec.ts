import { describe, expect, it } from 'vitest'
import { composeQuotedPrompt, splitMessageQuotes } from './message-quotes.js'

describe('message quotes', () => {
  it('round-trips separate excerpts, blank lines, and Markdown characters', () => {
    const text = composeQuotedPrompt(
      [{ text: 'Line one\r\n\r\n> Indented' }, { text: '@src/example.ts' }],
      'Explain both',
    )
    expect(text).toBe('> Line one\n> \n> > Indented\n\n> @src/example.ts\n\nExplain both')
    expect(splitMessageQuotes(text)).toEqual([
      { kind: 'quote', text: 'Line one\n\n> Indented' },
      { kind: 'quote', text: '@src/example.ts' },
      { kind: 'text', text: 'Explain both' },
    ])
  })

  it('leaves blockquote-looking code unchanged', () => {
    const text = '```shell\n> output.log\n```'
    expect(splitMessageQuotes(text)).toEqual([{ kind: 'text', text }])
  })
})
