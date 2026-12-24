import { readStylesheet } from '../../../../scripts/read-stylesheet.mjs'
import { describe, expect, it } from 'vitest'

const composer = readStylesheet(new URL('./layout/03-composer-controls.css', import.meta.url))
const focused = readStylesheet(new URL('./focused-workbench.css', import.meta.url))
const timeline = readStylesheet(new URL('./app/04-tool-timeline.css', import.meta.url))

/** Read the declarations of one exact, single-line selector. */
function declarations(styles: string, selector: string): string {
  const source = styles.replace(/\/\*[\s\S]*?\*\//gu, '')
  const header = `${selector} {`
  const start = source.indexOf(header)
  expect(start, selector).toBeGreaterThanOrEqual(0)
  const bodyStart = start + header.length
  const bodyEnd = source.indexOf('}', bodyStart)
  expect(bodyEnd, selector).toBeGreaterThan(bodyStart)
  return source.slice(bodyStart, bodyEnd)
}

describe('selection file icon styles', () => {
  it('keeps the decorative icon at the shared icon size without shrinking inside the chip button', () => {
    const icon = declarations(composer, '.dsh-composer__context-preview .dsh-file-icon')
    expect(icon).toMatch(/display:\s*inline-flex/u)
    expect(icon).toMatch(/position:\s*relative/u)
    expect(icon).toMatch(/width:\s*var\(--dsh-icon-size\)/u)
    expect(icon).toMatch(/height:\s*var\(--dsh-icon-size\)/u)
    expect(icon).toMatch(/flex:\s*0 0 auto/u)
  })

  it('stacks the color image and its currentColor foreground mask in the same box', () => {
    const layer = declarations(composer, '.dsh-file-icon__layer')
    expect(layer).toMatch(/position:\s*absolute/u)
    expect(layer).toMatch(/inset:\s*0/u)
    expect(layer).toMatch(/width:\s*100%/u)
    expect(layer).toMatch(/height:\s*100%/u)
    expect(layer).toMatch(/pointer-events:\s*none/u)
    const foreground = declarations(composer, '.dsh-file-icon__foreground')
    expect(foreground).toMatch(/background-color:\s*currentColor/u)
    expect(foreground).toMatch(/mask-image:\s*var\(--dsh-file-icon-mask\)/u)
    expect(foreground).toMatch(/mask-position:\s*center/u)
    expect(foreground).toMatch(/mask-size:\s*contain/u)
  })

  it('keeps sent message context file icons at the shared 14px slot without shrinking', () => {
    const selectors = [
      '.dsh-code-context > .dsh-file-icon',
      '.dsh-message-context > summary > .dsh-file-icon',
      '.dsh-timeline__attachment > .dsh-file-icon',
    ]
    const icon = declarations(timeline, selectors.join(',\n'))
    expect(icon).toMatch(/display:\s*inline-flex/u)
    expect(icon).toMatch(/position:\s*relative/u)
    expect(icon).toMatch(/width:\s*14px/u)
    expect(icon).toMatch(/height:\s*14px/u)
    expect(icon).toMatch(/flex:\s*none/u)
  })

  it('matches the smaller focused composer icon size', () => {
    const icon = declarations(
      focused,
      ".dsh-app[data-conversation-layout='focused'] .dsh-composer__context-chip .dsh-file-icon",
    )
    expect(icon).toMatch(/width:\s*12px/u)
    expect(icon).toMatch(/height:\s*12px/u)
  })
})
