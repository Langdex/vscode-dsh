import { describe, expect, it } from 'vitest'
import { buildSideBySideFromHunks, buildSideBySideFromUnifiedDiff } from './historical-diff-text.js'

describe('historical side-by-side diff synthesis', () => {
  it('builds side-by-side texts from single and multiple structured hunks', () => {
    expect(buildSideBySideFromHunks([])).toBeUndefined()

    const single = buildSideBySideFromHunks([{ oldText: null, newText: 'hello\nworld\n' }])
    expect(single).toEqual({ left: '', right: 'hello\nworld' })

    const multi = buildSideBySideFromHunks([
      { oldText: 'a\nb\n', newText: 'a\nB\n' },
      { oldText: 'x\ny\n', newText: 'x\nY\n' },
    ])
    expect(multi).toEqual({
      left: 'a\nb\n⋯\nx\ny',
      right: 'a\nB\n⋯\nx\nY',
    })
  })

  it('parses unified diff hunks into aligned left/right documents', () => {
    const unified = [
      '@@ -1,3 +1,3 @@',
      ' line1',
      '-old2',
      '+new2',
      ' line3',
      '@@ -10,2 +10,3 @@',
      ' tail',
      '+added',
      '\\ No newline at end of file',
    ].join('\n')

    expect(buildSideBySideFromUnifiedDiff(unified)).toEqual({
      left: 'line1\nold2\nline3\n⋯\ntail',
      right: 'line1\nnew2\nline3\n⋯\ntail\nadded',
    })
  })

  it('parses formatted diff text fallback without hunk headers', () => {
    const formatted = ['- before', '+ after', '⋯', '- old2', '+ new2'].join('\n')
    expect(buildSideBySideFromUnifiedDiff(formatted)).toEqual({
      left: 'before\n⋯\nold2',
      right: 'after\n⋯\nnew2',
    })
  })
})
