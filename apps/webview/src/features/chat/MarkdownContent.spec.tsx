// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { StrictMode } from 'react'
import { MarkdownContent } from './MarkdownContent.js'
import { useStreamingTextFade } from './useStreamingTextFade.js'
import {
  cachedCodeHighlight,
  getWebviewHighlighter,
  requestCodeHighlight,
  subscribeCodeHighlights,
} from './shiki.js'

describe('MarkdownContent', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  /**
   * Fetching the real Shiki bundle and one grammar is CPU-bound. Warm the shared
   * highlighter outside the assertion window so a loaded host cannot turn the
   * lazy highlight path into a timeout flake.
   */
  async function warmHighlighter(): Promise<void> {
    await (await getWebviewHighlighter()).loadLanguage('typescript')
  }

  it('reserves measured heights for settled transcript code and tables only after layout', () => {
    let measure: ResizeObserverCallback = () => undefined
    const observe = vi.fn()
    const unobserve = vi.fn()
    const disconnect = vi.fn()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: ResizeObserverCallback) {
          measure = callback
        }
        observe = observe
        unobserve = unobserve
        disconnect = disconnect
      },
    )
    const { container, unmount } = render(
      <div className="dsh-timeline">
        <MarkdownContent markdown={'~~~\nhello\n~~~\n\n| A | B |\n| --- | --- |\n| a | b |'} />
      </div>,
    )
    const blocks = [...container.querySelectorAll<HTMLElement>('.dsh-markdown__copy-region')]
    expect(blocks).toHaveLength(2)
    for (const target of blocks) {
      expect(observe).toHaveBeenCalledWith(target)
      const resize = (height: number): void =>
        measure(
          [
            {
              target,
              contentRect: new DOMRect(0, 0, 320, height),
              borderBoxSize: [],
              contentBoxSize: [],
              devicePixelContentBoxSize: [],
            },
          ],
          {} as ResizeObserver,
        )
      resize(0)
      expect(target.dataset.measuredBlock).toBeUndefined()
      resize(123.5)
      expect(target.style.getPropertyValue('--dsh-block-height')).toBe('123.5px')
      expect(target.dataset.measuredBlock).toBe('true')
      expect(unobserve).toHaveBeenCalledWith(target)
    }
    unmount()
    expect(disconnect).toHaveBeenCalled()
    expect(blocks[0]?.dataset.measuredBlock).toBeUndefined()
  })

  it('renders conversation Markdown as structured content', () => {
    const { container } = render(
      <MarkdownContent
        markdown={
          '# Release notes\n\n**Ready** with `pnpm check`.\n\n- stable\n- readable\n\n[Docs](https://example.com)'
        }
      />,
    )

    expect(screen.getByRole('heading', { name: 'Release notes' })).toBeDefined()
    expect(screen.getByText('Ready')).toBeDefined()
    expect(screen.getByText('pnpm check')).toBeDefined()
    expect(screen.getByRole('list')).toBeDefined()
    const link = screen.getByRole('link', { name: 'Docs' })
    expect(link.getAttribute('href')).toBeNull()
    expect(link.getAttribute('data-dsh-link')).toBe('https://example.com')
    expect(container.querySelector('pre')).toBeNull()
  })

  it('lets a pending assistant text batch finish revealing after completion', () => {
    vi.stubGlobal('CSS', undefined)
    const clock = vi.spyOn(performance, 'now').mockReturnValue(0)
    let nextFrame: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
      nextFrame = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', (): void => {
      nextFrame = undefined
    })
    const runFrame = (time: number): void => {
      const callback = nextFrame
      nextFrame = undefined
      act(() => callback?.(time))
    }

    const fullReply = '答👩‍💻一二三四五'
    const { container, rerender } = render(<MarkdownContent markdown="答" streaming smoothStreaming />)
    const paragraph = container.querySelector('p')
    const beforeAppend = performance.now()
    rerender(<MarkdownContent markdown={fullReply} streaming smoothStreaming />)
    expect(container.querySelector('p')?.textContent).toBe('答')

    runFrame(beforeAppend + 6)
    expect(container.querySelector('p')).toBe(paragraph)
    expect(container.querySelector('p')?.textContent).toMatch(/^答👩‍💻/u)
    expect(container.querySelector('p')?.textContent).not.toBe(fullReply)

    const partial = paragraph?.textContent
    clock.mockReturnValue(10)
    rerender(<MarkdownContent markdown={fullReply} smoothStreaming />)
    expect(container.querySelector('p')?.textContent).toBe(partial)
    runFrame(80)
    expect(paragraph?.textContent).toBe(fullReply)
    expect(container.querySelector('p')).toBe(paragraph)
    expect(nextFrame).toBeUndefined()
  })

  it('shows each rich streaming batch without scheduling intermediate Markdown renders', () => {
    const requestFrame = vi.fn(() => 1)
    vi.stubGlobal('requestAnimationFrame', requestFrame)
    vi.stubGlobal('CSS', undefined)
    const initial = 'Here is $x^2$.'
    const { container, rerender } = render(<MarkdownContent markdown={initial} streaming smoothStreaming />)

    const next = `${initial}\n\nNow **compare** $x^3$ with the first value.`
    rerender(<MarkdownContent markdown={next} streaming smoothStreaming />)

    expect(container.querySelectorAll('.katex')).toHaveLength(2)
    expect(screen.getByText('compare').tagName).toBe('STRONG')
    expect(requestFrame).not.toHaveBeenCalled()

    const complete = `${next}\n\n$$x^2$$`
    rerender(<MarkdownContent markdown={complete} smoothStreaming />)
    expect(container.querySelectorAll('.katex')).toHaveLength(3)
    expect(container.querySelectorAll('.katex-display')).toHaveLength(1)
  })

  it('fades only appended prose and lets each batch finish on its original clock', () => {
    const registry = new Map<string, Set<AbstractRange>>()
    vi.stubGlobal('CSS', { highlights: registry })
    vi.stubGlobal('Highlight', Set)
    let nextFrame: FrameRequestCallback | undefined
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback): number => {
      nextFrame = callback
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', (): void => {
      nextFrame = undefined
    })
    const container = document.createElement('div')
    const contentRef = { current: container }
    const existingText = '已显示。'.repeat(48)
    container.innerHTML = `<p>${existingText}</p>`
    const clock = vi.spyOn(performance, 'now').mockReturnValue(100)
    const { rerender } = renderHook(
      ({ revision, streaming }) => useStreamingTextFade(contentRef, revision, streaming, true),
      { initialProps: { revision: 'original', streaming: true } },
    )
    const highlightedText = (stage: number): string[] =>
      Array.from(registry.get(`dsh-stream-fade-${stage}`) ?? [], (range) =>
        (range.startContainer.textContent ?? '').slice(range.startOffset, range.endOffset),
      )
    const initialTail = existingText.slice(-160)
    expect(highlightedText(0)).toEqual([initialTail])
    nextFrame?.(117)
    expect(highlightedText(0)).toEqual([])
    expect(highlightedText(1)).toEqual([initialTail])
    nextFrame?.(134)
    expect(highlightedText(1)).toEqual([])
    expect(highlightedText(2)).toEqual([initialTail])

    clock.mockReturnValue(625)
    container.innerHTML = `<p>${existingText} <strong>First</strong> batch.</p>`
    rerender({ revision: 'first', streaming: true })
    expect(highlightedText(0)).toEqual([' ', 'First', ' batch.'])

    clock.mockReturnValue(700)
    container.innerHTML = `<p>${existingText} <strong>First</strong> batch. Second <code>skip()</code>.</p>`
    rerender({ revision: 'second', streaming: true })
    expect(highlightedText(4)).toEqual([' ', 'First', ' batch.'])
    expect(highlightedText(0)).toEqual([' Second ', '.'])

    clock.mockReturnValue(720)
    container.innerHTML = `<p>${existingText} <strong>First</strong> batch. Second <code>skip()</code>. Done.</p>`
    rerender({ revision: 'complete', streaming: false })
    expect(highlightedText(1)).toEqual([' Second ', '.'])
    expect(highlightedText(0)).toEqual([' Done.'])

    clock.mockReturnValue(735)
    container.innerHTML = `<p>${existingText} <strong>First</strong> batch. Second <code>skip()</code>.<em> Done.</em></p>`
    rerender({ revision: 'remapped', streaming: false })
    expect(highlightedText(2)).toEqual([' Second ', '.'])
    expect(highlightedText(0)).toEqual([' Done.'])

    nextFrame?.(1130)
    expect(highlightedText(25)).toEqual([' Second ', '.'])
    expect(highlightedText(24)).toEqual([' Done.'])
    nextFrame?.(1210)
    expect(highlightedText(29)).toEqual([' Done.'])
    nextFrame?.(1220)
    expect([...registry.values()].every((highlight) => highlight.size === 0)).toBe(true)

    clock.mockReturnValue(1300)
    rerender({ revision: 'new stream', streaming: true })
    const completedParagraph = container.innerHTML
    clock.mockReturnValue(1900)
    container.innerHTML = `<div data-dsh-markdown-frozen>${completedParagraph}</div><div data-dsh-markdown-tail><p>新</p></div>`
    rerender({ revision: 'new paragraph', streaming: true })
    expect(highlightedText(0)).toEqual(['新'])

    clock.mockReturnValue(2500)
    const tail = container.querySelector('[data-dsh-markdown-tail]')
    if (tail === null) throw new Error('Missing streaming paragraph')
    tail.innerHTML = '<p>新段</p>'
    rerender({ revision: 'next packet', streaming: true })
    expect(highlightedText(0)).toEqual(['段'])
  })

  it('requires an explicit gesture before delegating a Markdown link', () => {
    const onOpenLink = vi.fn()
    render(<MarkdownContent markdown={'[Docs](https://example.com)'} onOpenLink={onOpenLink} />)

    const link = screen.getByRole('link', { name: 'Docs' })
    expect(onOpenLink).not.toHaveBeenCalled()
    fireEvent.click(link)
    expect(onOpenLink).toHaveBeenCalledOnce()
    expect(onOpenLink).toHaveBeenCalledWith('https://example.com')
  })

  it('does not allow raw HTML or remote image tags from model output', () => {
    const { container } = render(
      <MarkdownContent markdown={'<script>alert(1)</script>\n\n![secret](https://example.com/secret.png)'} />,
    )

    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.textContent).toContain('<script>alert(1)</script>')
  })

  it('treats soft-wrapped model output as paragraph text', () => {
    const { container } = render(
      <MarkdownContent markdown={'这是一行被模型软换行的内容\n这里应该继续属于同一段。'} />,
    )

    const paragraph = container.querySelector('p')
    expect(paragraph?.querySelector('br')).toBeNull()
    expect(paragraph?.textContent).toContain('这里应该继续属于同一段。')
  })

  it('keeps the newlines a user typed as line breaks in their own text', () => {
    const { container } = render(
      <MarkdownContent markdown={'1、第一行\n2、第二行\n3、第三行'} preserveLineBreaks />,
    )

    const paragraph = container.querySelector('p')
    expect(paragraph?.querySelectorAll('br')).toHaveLength(2)
    expect(paragraph?.textContent).toContain('2、第二行')
  })

  it('adds compact copy controls to fenced code and tables', async () => {
    await warmHighlighter()
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const { container } = render(
      <MarkdownContent
        markdown={[
          '```ts',
          'const value = 1',
          '```',
          '',
          '| Field | Value |',
          '| --- | --- |',
          '| one | two |',
        ].join('\n')}
      />,
    )

    // Highlighting replaces the initial HTML and its copy portals.
    await waitFor(() => expect(container.querySelector('pre.shiki')).not.toBeNull())
    const buttons = await screen.findAllByRole('button', { name: 'Copy' })
    expect(buttons).toHaveLength(2)
    fireEvent.click(buttons[0]!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('const value = 1\n'))
    const tableButton = container.querySelector<HTMLButtonElement>('.dsh-markdown__copy-region--table button')
    expect(tableButton).not.toBeNull()
    fireEvent.click(tableButton!)
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('Field\tValue\none\ttwo'))
  })

  it('keeps the copy action fixed while wide tables scroll horizontally', async () => {
    const { container } = render(
      <MarkdownContent
        markdown={[
          '| A | B | C | D |',
          '| --- | --- | --- | --- |',
          '| 1 | 2 | 3 | 4 |',
          '',
          '> | A | B | C | D |',
          '> | --- | --- | --- | --- |',
          '> | 1 | 2 | 3 | 4 |',
        ].join('\n')}
      />,
    )

    await waitFor(() => {
      expect(container.querySelectorAll('.dsh-markdown__copy-region--table-wide')).toHaveLength(1)
      expect(container.querySelectorAll('.dsh-markdown__copy-region--table-fill')).toHaveLength(1)
    })
    const wide = container.querySelector<HTMLElement>('.dsh-markdown__copy-region--table-wide')
    expect(wide).not.toBeNull()
    const scrollPort = wide?.querySelector<HTMLElement>('.dsh-markdown__table-scroll')
    const copyButton = wide?.querySelector<HTMLButtonElement>('.dsh-markdown__copy-button')
    expect(scrollPort?.getAttribute('tabindex')).toBe('0')
    expect(scrollPort?.querySelector('table')).not.toBeNull()
    expect(copyButton).not.toBeNull()
    expect(scrollPort?.contains(copyButton ?? null)).toBe(false)
    expect(wide?.contains(copyButton ?? null)).toBe(true)
    const filled = container.querySelector('.dsh-markdown__copy-region--table-fill')
    const filledScrollPort = filled?.querySelector('.dsh-markdown__table-scroll')
    expect(filledScrollPort?.getAttribute('tabindex')).toBe('0')
    expect(filledScrollPort?.getAttribute('role')).toBe('region')
    expect(filledScrollPort?.contains(filled?.querySelector('button') ?? null)).toBe(false)
  })

  it('labels highlighted code and tables without placing metadata inside copied content', async () => {
    await warmHighlighter()
    const { container } = render(
      <MarkdownContent
        markdown={
          '```ts\nconst value = 1\nconst next = 2\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n| 3 | 4 |'
        }
      />,
    )
    const toolbar = await screen.findByRole('group', { name: 'Code block: typescript' })
    expect(toolbar.textContent).toContain('Lines: 2')
    const code = screen.getByRole('region', { name: 'Code block: typescript' })
    expect(code.getAttribute('tabindex')).toBe('0')
    expect(code.textContent).toBe('const value = 1\nconst next = 2\n')
    expect(screen.getByRole('group', { name: 'Table' }).textContent).toContain('Rows: 2 · Columns: 2')
    expect(container.querySelectorAll('.dsh-markdown__block-toolbar')).toHaveLength(2)
  })

  it('keeps unknown language labels bounded and treats markup-like fence metadata as text', async () => {
    render(
      <MarkdownContent markdown={'```custom-dsl\nvalue\n```\n\n```<img-onerror=alert(1)>\nplain\n```'} />,
    )
    expect(await screen.findByRole('group', { name: 'Code block: custom-dsl' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'Code block: Text' })).toBeDefined()
    expect(document.querySelector('img')).toBeNull()
  })

  it('releases copy portals on streaming changes and Strict Mode unmount without nested-root warnings', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      const view = render(
        <StrictMode>
          <MarkdownContent markdown={'```\nfirst\n```'} />
        </StrictMode>,
      )
      expect(await screen.findByRole('group', { name: 'Code block: Text' })).toBeDefined()
      view.rerender(
        <StrictMode>
          <MarkdownContent markdown={'```\nsecond\n```'} streaming />
        </StrictMode>,
      )
      await waitFor(() => expect(screen.queryByRole('group', { name: 'Code block: Text' })).toBeNull())
      view.rerender(
        <StrictMode>
          <MarkdownContent markdown={'```\nsecond\n```'} />
        </StrictMode>,
      )
      expect(await screen.findByRole('group', { name: 'Code block: Text' })).toBeDefined()
      view.unmount()
      expect(document.querySelector('.dsh-markdown__copy-mount')).toBeNull()
      expect(error.mock.calls.flat().join(' ')).not.toMatch(/synchronously unmount|Maximum update depth/u)
    } finally {
      error.mockRestore()
    }
  })

  it('turns unique produced-file mentions into safe open actions', async () => {
    await warmHighlighter()
    const onOpenLink = vi.fn()
    const { container } = render(
      <MarkdownContent
        markdown={'Created `report.html` and `style.css`; the second name is ambiguous.'}
        producedFiles={['site/report.html', 'a/style.css', 'b/style.css']}
        onOpenLink={onOpenLink}
      />,
    )

    const link = await screen.findByRole('button', { name: 'Open site/report.html' })
    expect(link.textContent).toBe('report.html')
    expect(link.getAttribute('title')).toBe('site/report.html')
    expect(link.classList.contains('dsh-inline-reference')).toBe(true)
    expect(screen.getByText('style.css')).toBeDefined()
    expect(screen.queryByRole('button', { name: /style\.css/u })).toBeNull()
    fireEvent.click(link)
    expect(onOpenLink).toHaveBeenCalledWith('site/report.html')
    expect(container.querySelectorAll('.dsh-inline-reference')).toHaveLength(1)

    // Completion in another message invalidates the shared highlight store.
    // This message's HTML stays identical, so its file actions must survive.
    const unrelatedCode = 'const producedMentionRefresh = 1'
    await act(async () => {
      await new Promise<void>((resolve) => {
        if (cachedCodeHighlight('typescript', unrelatedCode) !== undefined) {
          resolve()
          return
        }
        const unsubscribe = subscribeCodeHighlights(() => {
          if (cachedCodeHighlight('typescript', unrelatedCode) === undefined) return
          unsubscribe()
          resolve()
        })
        requestCodeHighlight('typescript', unrelatedCode)
      })
    })
    expect(container.querySelectorAll('.dsh-inline-reference')).toHaveLength(1)
    expect(link.isConnected).toBe(true)
    fireEvent.click(link)
    expect(onOpenLink).toHaveBeenCalledTimes(2)
  })

  it('renders inline and display dollar math through KaTeX', async () => {
    const { container } = render(
      <MarkdownContent markdown={'Inline $a^2+b^2=c^2$\n\n$$\\int_0^1 x^2 dx$$'} />,
    )

    await waitFor(() => expect(container.querySelectorAll('.katex')).toHaveLength(2))
    expect(container.querySelector('.katex-display')).not.toBeNull()
    expect(container.textContent).toContain('a')
  })

  it('lazily highlights a fenced language with light and dark variants', async () => {
    await warmHighlighter()
    const { container } = render(
      <MarkdownContent markdown={'```typescript\nconst answer: number = 42\n```'} />,
    )

    await waitFor(() => expect(container.querySelector('pre.shiki')).not.toBeNull(), { timeout: 5_000 })
    expect(container.textContent).toContain('const answer')
    expect(container.querySelectorAll('.shiki .line').length).toBeGreaterThan(0)
    const highlighted = container.querySelector('pre.shiki')
    expect(highlighted?.className).toContain('github-light-default')
    expect(highlighted?.className).toContain('github-dark-default')
    expect(highlighted?.getAttribute('style')).toBeNull()
    expect(highlighted?.querySelector('[style*="light-dark("]')).not.toBeNull()
  })

  it('renders correctly labeled HTML and Python fences with token colors', async () => {
    const highlighter = await getWebviewHighlighter()
    await Promise.all([highlighter.loadLanguage('html'), highlighter.loadLanguage('python')])
    const { container } = render(
      <MarkdownContent
        markdown={[
          '```html',
          '<!DOCTYPE html>',
          '<html><body>Hello</body></html>',
          '```',
          '',
          '```python',
          'def animate():',
          '    return True',
          '```',
        ].join('\n')}
      />,
    )

    await waitFor(() => expect(container.querySelectorAll('pre.shiki')).toHaveLength(2), {
      timeout: 5_000,
    })
    expect(container.querySelectorAll('pre.shiki [style*="light-dark("]').length).toBeGreaterThan(0)
  })

  it('highlights Rust and PHP fences in the chat', async () => {
    const highlighter = await getWebviewHighlighter()
    await Promise.all([highlighter.loadLanguage('rust'), highlighter.loadLanguage('php')])
    const { container } = render(
      <MarkdownContent
        markdown={[
          '```rust',
          'fn main() { println!("Hello, world!"); }',
          '```',
          '',
          '```php',
          '<?php echo "Hello, world!"; ?>',
          '```',
        ].join('\n')}
      />,
    )

    await waitFor(() => expect(container.querySelectorAll('pre.shiki')).toHaveLength(2), {
      timeout: 5_000,
    })
    for (const block of container.querySelectorAll('pre.shiki')) {
      expect(block.querySelector('[style*="light-dark("]')).not.toBeNull()
    }
  })

  it('defers copy controls until a streaming message reaches its terminal render', async () => {
    const markdown = ['```', 'const value = 1', '```'].join('\n')
    const view = render(<MarkdownContent markdown={markdown} streaming />)

    const region = view.container.querySelector('.dsh-markdown__copy-region')
    expect(region).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull()

    view.rerender(<MarkdownContent markdown={markdown} />)
    expect(await screen.findByRole('button', { name: 'Copy' })).toBeDefined()
    expect(view.container.querySelector('.dsh-markdown__copy-region')).toBe(region)
  })

  it('highlights a closed fence while the message is still streaming', async () => {
    await warmHighlighter()
    const view = render(
      <MarkdownContent streaming markdown={'Intro\n\n```typescript\nconst first = 1\n```\n\nStill writ'} />,
    )

    await waitFor(
      () =>
        expect(view.container.querySelector('[data-dsh-markdown-frozen="true"] pre.shiki')).not.toBeNull(),
      { timeout: 5_000 },
    )
    expect(view.container.querySelector('[data-dsh-markdown-tail="true"]')?.textContent).toContain(
      'Still writ',
    )
  })

  it('keeps completed lines highlighted while the rest of the fence is still written', async () => {
    await warmHighlighter()
    const view = render(<MarkdownContent streaming markdown={'# Title\n\n```typescript\nconst first = 1'} />)
    expect(view.container.querySelector('pre.shiki')).toBeNull()

    view.rerender(<MarkdownContent streaming markdown={'# Title\n\n```typescript\nconst first = 1\n'} />)
    await waitFor(() => expect(view.container.querySelector('pre.shiki')).not.toBeNull(), {
      timeout: 5_000,
    })
    expect(view.container.querySelector('pre.shiki')?.textContent).toBe('const first = 1\n')

    // The in-progress line is shown immediately and must not drop the colors
    // of the lines that are already complete.
    view.rerender(
      <MarkdownContent streaming markdown={'# Title\n\n```typescript\nconst first = 1\nlet second = '} />,
    )
    const block = view.container.querySelector('pre.shiki')
    expect(block?.textContent).toBe('const first = 1\nlet second = ')
    expect(block?.querySelector('.line')?.textContent).toBe('const first = 1')
  })

  it('keeps completed paragraph nodes through streaming and final text delivery', () => {
    const { container, rerender } = render(
      <MarkdownContent streaming markdown={'First paragraph.\n\nSecond paragraph is still growing'} />,
    )

    expect(container.querySelector('[data-dsh-markdown-frozen="true"]')?.textContent).toContain(
      'First paragraph.',
    )
    expect(container.querySelector('[data-dsh-markdown-tail="true"]')?.textContent).toContain(
      'Second paragraph',
    )
    const frozenParagraph = container.querySelector('[data-dsh-markdown-frozen="true"] p')

    rerender(
      <MarkdownContent streaming markdown={'First paragraph.\n\nSecond paragraph is still growing now'} />,
    )
    expect(container.querySelector('[data-dsh-markdown-frozen="true"]')?.textContent).toContain(
      'First paragraph.',
    )
    expect(container.querySelector('[data-dsh-markdown-tail="true"]')?.textContent).toContain('growing now')
    expect(container.querySelector('[data-dsh-markdown-frozen="true"] p')).toBe(frozenParagraph)

    const twoParagraphs = 'First paragraph.\n\nSecond paragraph is complete.'
    rerender(<MarkdownContent streaming markdown={`${twoParagraphs}\n\nThird paragraph is still growing`} />)
    const completed = container.querySelectorAll('[data-dsh-markdown-frozen="true"] p')
    expect(completed).toHaveLength(2)
    expect(completed[0]).toBe(frozenParagraph)

    rerender(<MarkdownContent markdown={`${twoParagraphs}\n\nThird paragraph is complete.`} />)
    expect(container.querySelector('p')).toBe(frozenParagraph)
    expect(container.querySelectorAll('p')[1]).toBe(completed[1])
    expect(container.querySelectorAll('p')[2]?.textContent).toBe('Third paragraph is complete.')
  })

  it('uses the complete Markdown structure when a list crosses the streaming split without rebuilding earlier blocks', () => {
    const markdown = '## Summary\n\n- First item\n\n- Second item'
    const { container, rerender } = render(<MarkdownContent streaming markdown={markdown} />)
    const heading = container.querySelector('h2')
    expect(heading?.textContent).toBe('Summary')

    rerender(<MarkdownContent markdown={markdown} />)
    expect(container.querySelector('h2')).toBe(heading)
    expect(container.querySelectorAll('ul')).toHaveLength(1)
    expect(container.querySelectorAll('ul > li')).toHaveLength(2)
  })

  it('resolves a reference in an earlier paragraph once the definition arrives', () => {
    const markdown = 'See [the guide][docs].\n\nContinuation.'
    const { rerender } = render(<MarkdownContent markdown={markdown} streaming />)
    expect(screen.queryByRole('link', { name: 'the guide' })).toBeNull()

    rerender(<MarkdownContent markdown={`${markdown}\n\n[docs]: https://example.com/`} />)
    expect(screen.getByRole('link', { name: 'the guide' }).getAttribute('data-dsh-link')).toBe(
      'https://example.com/',
    )
  })

  it('eventually catches up long streaming Markdown after deferred renders', async () => {
    const initial = 'word '.repeat(1_000).trim()
    const view = render(<MarkdownContent streaming markdown={initial} />)

    view.rerender(<MarkdownContent streaming markdown={`${initial} latest`} />)

    await waitFor(() => expect(view.container.textContent).toContain('latest'))
  })

  it('preserves table and completed row DOM nodes while streaming new rows and cells', async () => {
    const header = '| ID | Module | Latency | Notes |\n| --- | --- | ---: | --- |\n'
    const row1 = '| 1 | `core.ts` | 1.2 | **ok** |\n'
    const row2Partial = '| 2 | `ui.ts` | 0.8 | partial'
    const row2Mid = `${row2Partial} text`
    const row2Full = `${row2Mid} [docs](https://example.com) |\n`
    const row3 = '| 3 | `stream.ts` | 0.1 | done |'

    const { container, rerender } = render(
      <MarkdownContent streaming markdown={`${header}${row1}${row2Partial}`} />,
    )

    const table = container.querySelector('table')
    const thead = container.querySelector('thead')
    const initialRows = container.querySelectorAll<HTMLTableRowElement>('tbody tr')
    const firstRow = initialRows[0]
    const secondRow = initialRows[1]
    expect(table).not.toBeNull()
    expect(container.querySelector('.dsh-markdown__copy-region--table-wide')).not.toBeNull()
    expect(firstRow?.cells[2]?.style.textAlign).toBe('right')
    expect(secondRow?.cells[3]?.textContent).toBe('partial')
    const activeCellTextNode = secondRow?.cells[3]?.firstChild

    // Intra-row cell update mutates the existing Text node in place without replacing the table, rows, or node.
    rerender(<MarkdownContent streaming markdown={`${header}${row1}${row2Mid}`} />)
    expect(container.querySelector('table')).toBe(table)
    expect(container.querySelector('thead')).toBe(thead)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]).toBe(firstRow)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[1]).toBe(secondRow)
    expect(secondRow?.cells[3]?.firstChild).toBe(activeCellTextNode)
    expect(secondRow?.cells[3]?.textContent).toBe('partial text')

    // Completing row 2 promotes it in place and appends row 3 without rebuilding prior rows.
    rerender(<MarkdownContent streaming markdown={`${header}${row1}${row2Full}${row3}`} />)
    expect(container.querySelector('table')).toBe(table)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')).toHaveLength(3)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]).toBe(firstRow)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[1]).toBe(secondRow)
    expect(secondRow?.querySelector('[data-dsh-link="https://example.com"]')).not.toBeNull()

    // Terminal render preserves the mounted table and attaches the copy toolbar.
    rerender(<MarkdownContent markdown={`${header}${row1}${row2Full}${row3}`} />)
    expect(container.querySelector('table')).toBe(table)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]).toBe(firstRow)
    expect(await screen.findByRole('group', { name: 'Table' })).toBeDefined()
    expect(screen.getByRole('group', { name: 'Table' }).textContent).toContain('Rows: 3 · Columns: 4')
  })

  it('updates a streaming code fence in place on intra-line deltas without rebuilding pre', async () => {
    await warmHighlighter()
    const base = 'Intro\n\n```typescript\nconst first = 1\n'
    const { container, rerender } = render(<MarkdownContent streaming markdown={base} />)

    await waitFor(() => expect(container.querySelector('pre.shiki')).not.toBeNull(), { timeout: 5_000 })
    const pre = container.querySelector('pre.shiki')
    const firstLine = pre?.querySelector('.line')

    rerender(<MarkdownContent streaming markdown={`${base}let second = 2`} />)
    expect(container.querySelector('pre.shiki')).toBe(pre)
    expect(container.querySelector('pre.shiki .line')).toBe(firstLine)
    expect(pre?.textContent).toBe('const first = 1\nlet second = 2')

    rerender(<MarkdownContent streaming markdown={`${base}let second = 200`} />)
    expect(container.querySelector('pre.shiki')).toBe(pre)
    expect(pre?.textContent).toBe('const first = 1\nlet second = 200')
  })

  it('preserves completed list item DOM nodes across partial markers and falls back cleanly on nesting', () => {
    const start = '### Steps\n\n- First item\n- Second'
    const { container, rerender } = render(<MarkdownContent streaming markdown={start} />)
    const list = container.querySelector('ul')
    const firstItem = container.querySelectorAll('ul > li')[0]
    expect(firstItem?.textContent).toBe('First item')

    // Partial "-" marker on the next line must not tear down the list fast path.
    rerender(<MarkdownContent streaming markdown={'### Steps\n\n- First item\n- Second item\n-'} />)
    expect(container.querySelector('ul')).toBe(list)
    expect(container.querySelectorAll('ul > li')[0]).toBe(firstItem)

    rerender(
      <MarkdownContent streaming markdown={'### Steps\n\n- First item\n- Second item\n- Third item'} />,
    )
    expect(container.querySelector('ul')).toBe(list)
    expect(container.querySelectorAll('ul > li')[0]).toBe(firstItem)
    expect(container.querySelectorAll('ul > li')).toHaveLength(3)

    // Nested indentation falls back seamlessly to full Markdown parsing.
    rerender(
      <MarkdownContent
        streaming
        markdown={'### Steps\n\n- First item\n- Second item\n- Third item\n  - Nested child'}
      />,
    )
    expect(container.querySelectorAll('ul ul > li')).toHaveLength(1)
    expect(container.querySelector('ul ul > li')?.textContent).toBe('Nested child')
  })

  it('keeps earlier frozen headings and tables intact when later blocks and highlights settle', async () => {
    await warmHighlighter()
    const section1 = '## Overview\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n'
    const section2Code = '```typescript\nconst settled = 42\n```\n\n'
    const { container, rerender } = render(
      <MarkdownContent streaming markdown={`${section1}Paragraph growing`} />,
    )

    const heading = container.querySelector('[data-dsh-markdown-frozen="true"] h2')
    const table = container.querySelector('[data-dsh-markdown-frozen="true"] table')
    expect(heading?.textContent).toBe('Overview')
    expect(table).not.toBeNull()

    rerender(
      <MarkdownContent streaming markdown={`${section1}Paragraph done.\n\n${section2Code}Trailing note`} />,
    )
    await waitFor(
      () => expect(container.querySelector('[data-dsh-markdown-frozen="true"] pre.shiki')).not.toBeNull(),
      { timeout: 5_000 },
    )
    expect(container.querySelector('[data-dsh-markdown-frozen="true"] h2')).toBe(heading)
    expect(container.querySelector('[data-dsh-markdown-frozen="true"] table')).toBe(table)
  })

  it('uses the incremental table path without a preceding blank line and avoids empty pipe-row flashes', () => {
    const leadIn = '对比如下：\n| A | B |\n| --- | --- |\n'
    const row1 = '| 1 | one |\n'
    const { container, rerender } = render(<MarkdownContent streaming markdown={`${leadIn}${row1}|`} />)

    const table = container.querySelector('table')
    const firstRow = container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]
    expect(table).not.toBeNull()
    // Bare "|" on a new line must not flash an empty <tr> before text arrives.
    expect(container.querySelectorAll('tbody tr')).toHaveLength(1)
    expect(container.querySelector('[data-dsh-markdown-frozen="true"] p')?.textContent).toBe('对比如下：')

    rerender(<MarkdownContent streaming markdown={`${leadIn}${row1}| 2 | two |`} />)
    expect(container.querySelector('table')).toBe(table)
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]).toBe(firstRow)
  })

  it('reconciles blockquoted fallback tables in place without rebuilding prior rows', () => {
    const base = '> | A | B |\n> | --- | --- |\n> | 1 | one |'
    const { container, rerender } = render(<MarkdownContent streaming markdown={base} />)
    const table = container.querySelector('table')
    const firstRow = container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]
    expect(table).not.toBeNull()

    rerender(<MarkdownContent streaming markdown={`${base}\n> | 2 | two |`} />)
    expect(container.querySelector('table')).toBe(table)
    expect(container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]).toBe(firstRow)
    expect(container.querySelectorAll('tbody tr')).toHaveLength(2)
  })

  it('uses compositor row entrance attributes on streaming tables instead of CSS.highlights ranges', () => {
    const registry = new Map<string, Set<AbstractRange>>()
    vi.stubGlobal('CSS', { highlights: registry })
    vi.stubGlobal('Highlight', Set)

    const header = '| Col | Val |\n| --- | --- |\n'
    const { container, rerender } = render(
      <MarkdownContent streaming smoothStreaming markdown={`${header}| r1 | first`} />,
    )
    const firstRow = container.querySelectorAll<HTMLTableRowElement>('tbody tr')[0]
    expect(firstRow?.getAttribute('data-stream-row')).toBe('true')
    expect(registry.size).toBe(0)

    rerender(
      <MarkdownContent streaming smoothStreaming markdown={`${header}| r1 | first |\n| r2 | second`} />,
    )
    const rows = container.querySelectorAll<HTMLTableRowElement>('tbody tr')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toBe(firstRow)
    expect(rows[1]?.getAttribute('data-stream-row')).toBe('true')
    expect(registry.size).toBe(0)
  })
})
