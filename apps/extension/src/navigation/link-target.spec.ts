import path from 'node:path'

import { describe, expect, it, vi } from 'vitest'
import type * as PathSafety from '../backend/path-safety.js'

vi.mock('../backend/path-safety.js', async (importOriginal) => {
  const actual = await importOriginal<typeof PathSafety>()
  const { default: nodePath } = await import('node:path')
  return {
    ...actual,
    isPathWithin: (root: string, candidate: string): boolean => {
      // The UNC share in this pure resolver fixture is synthetic and is not
      // mounted in the test process, so use Windows lexical containment here.
      if (root.startsWith('\\\\') && candidate.startsWith('\\\\')) {
        const relative = nodePath.win32.relative(
          nodePath.win32.resolve(root).toLowerCase(),
          nodePath.win32.resolve(candidate).toLowerCase(),
        )
        return (
          relative === '' ||
          (relative !== '..' &&
            !relative.startsWith(`..${nodePath.win32.sep}`) &&
            !nodePath.win32.isAbsolute(relative))
        )
      }
      return actual.isPathWithin(root, candidate)
    },
  }
})

import { LINE_END_COLUMN, resolveLinkTarget, type LinkTarget } from './link-target.js'

const workspace = path.resolve('/ws/root')

function open(href: string, roots: readonly string[] = [workspace], basePath = workspace): LinkTarget {
  return resolveLinkTarget({ href, roots, basePath })
}

describe('link target resolution', () => {
  it('preserves exact selection columns and rejects malformed or escaping selection links', () => {
    expect(open('src/same%20name.ts#L14C3-L22C7')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'src/same name.ts'),
      range: { start: { line: 13, column: 2 }, end: { line: 21, column: 6 } },
    })
    for (const href of [
      'src/main.ts#L0C1-L2C1',
      'src/main.ts#L3C2-L2C3',
      'src/main.ts#L1C2-L1C1',
      'src/main.ts#L1C2-broken',
      '../outside.ts#L1C1-L2C1',
    ])
      expect(open(href).kind).toBe('rejected')
  })

  it('places the caret on a named line and selects only the range a fragment names', () => {
    // A model writes a reference as `file.ts#L14` or `file.ts#L14-L22`. The
    // first says where to look, so the reader lands on that line without the
    // whole line being painted; only the second names text to select.
    const main = path.join(workspace, 'src', 'main.ts')
    expect(open('src/main.ts#L14')).toEqual({
      kind: 'file',
      path: main,
      position: { line: 13, column: 0 },
    })
    expect(open('src/main.ts#L14-L22')).toEqual({
      kind: 'file',
      path: main,
      range: { start: { line: 13, column: 0 }, end: { line: 21, column: LINE_END_COLUMN } },
    })
    expect(open('src/main.ts#L14C3')).toEqual({
      kind: 'file',
      path: main,
      position: { line: 13, column: 2 },
    })
    expect(open('src/main.ts#L14C3-L22')).toEqual({
      kind: 'file',
      path: main,
      range: { start: { line: 13, column: 2 }, end: { line: 21, column: LINE_END_COLUMN } },
    })
    for (const href of ['src/main.ts#L0', 'src/main.ts#L3-L2', 'src/main.ts#L14C0', 'src/main.ts#L14-C3'])
      expect(open(href).kind).toBe('rejected')
  })

  it('accepts a colon locator in the file:line spelling beside the #L fragment', () => {
    // Compiler output names a line as `file.ts:14`; it addresses the same place
    // as `file.ts#L14`, with an optional column and a range after the dash.
    const main = path.join(workspace, 'src', 'main.ts')
    expect(open('src/main.ts:14')).toEqual({
      kind: 'file',
      path: main,
      position: { line: 13, column: 0 },
    })
    expect(open('src/main.ts:14:3')).toEqual({
      kind: 'file',
      path: main,
      position: { line: 13, column: 2 },
    })
    expect(open('src/main.ts:14-22')).toEqual({
      kind: 'file',
      path: main,
      range: { start: { line: 13, column: 0 }, end: { line: 21, column: LINE_END_COLUMN } },
    })
    expect(open('src/main.ts:14:3-22:7')).toEqual({
      kind: 'file',
      path: main,
      range: { start: { line: 13, column: 2 }, end: { line: 21, column: 6 } },
    })
    // A bare filename parses as a URL scheme; the colon locator still names a
    // workspace file, and a query after the locator does not hide it.
    expect(open('main.ts:14')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'main.ts'),
      position: { line: 13, column: 0 },
    })
    expect(open('src/main.ts:14?plain=1')).toEqual({
      kind: 'file',
      path: main,
      position: { line: 13, column: 0 },
    })
    const root = 'C:\\ws'
    const target = 'C:\\ws\\src\\main.ts'
    expect(resolveLinkTarget({ href: `${target}:14`, roots: [root], basePath: root })).toEqual({
      kind: 'file',
      path: target,
      position: { line: 13, column: 0 },
    })
    expect(resolveLinkTarget({ href: 'C:%5Cws%5Csrc%5Cmain.ts:14', roots: [root], basePath: root })).toEqual({
      kind: 'file',
      path: target,
      position: { line: 13, column: 0 },
    })
    expect(
      resolveLinkTarget({
        href: 'file:///ws/root/src/main.ts:14',
        roots: [workspace],
        basePath: workspace,
        fileUrlPath: `${main}:14`,
      }),
    ).toEqual({ kind: 'file', path: main, position: { line: 13, column: 0 } })
    for (const href of ['src/main.ts:0', 'src/main.ts:3-2', 'src/main.ts:14:0', 'src/main.ts:14-2:1'])
      expect(open(href).kind).toBe('rejected')
  })

  it('opens http(s) links externally and refuses any other scheme', () => {
    expect(open('https://example.test/page')).toEqual({
      kind: 'external',
      url: 'https://example.test/page',
    })
    expect(open('http://example.test/page')).toEqual({
      kind: 'external',
      url: 'http://example.test/page',
    })
    expect(open('mailto:someone@example.test')).toEqual({
      kind: 'rejected',
      message: 'Only workspace files and http(s) links can be opened.',
    })
  })

  it('rejects a target that names no file', () => {
    expect(open('')).toEqual({
      kind: 'rejected',
      message: 'This Markdown link does not contain a file target.',
    })
    expect(open('#section')).toEqual({
      kind: 'rejected',
      message: 'This Markdown link does not contain a file target.',
    })
    expect(open('/')).toEqual({ kind: 'rejected', message: 'The file link is empty.' })
  })

  it('opens a workspace-relative link under the workspace base', () => {
    expect(open('src/main.ts')).toEqual({ kind: 'file', path: path.join(workspace, 'src', 'main.ts') })
    expect(open('./src/main.ts')).toEqual({ kind: 'file', path: path.join(workspace, 'src', 'main.ts') })
  })

  it('reads a root-relative link as workspace-relative', () => {
    // Markdown documents address workspace files as `/src/main.ts`; that reading
    // has to keep working now that a rooted path can also be a host path.
    expect(open('/src/main.ts')).toEqual({ kind: 'file', path: path.join(workspace, 'src', 'main.ts') })
    expect(open('/src/main.ts#L10')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'src', 'main.ts'),
      position: { line: 9, column: 0 },
    })
  })

  it('opens a drive-absolute target the host stated', () => {
    const target = path.join(workspace, 'src', 'main.ts')
    expect(open(target)).toEqual({ kind: 'file', path: target })
    expect(open(target.replace(/\\/gu, '/'))).toEqual({ kind: 'file', path: target })
  })

  it('opens a rooted target the host stated on a host with no drive letter', () => {
    // A POSIX host states `/home/u/ws/src/main.ts`. Stripping the leading
    // separator reads it as workspace-relative and opens a path that exists
    // nowhere instead of the file the card named.
    const root = '/home/u/ws'
    expect(resolveLinkTarget({ href: `${root}/src/main.ts`, roots: [root], basePath: root })).toEqual({
      kind: 'file',
      path: path.join(path.resolve(root), 'src', 'main.ts'),
    })
  })

  it('opens a UNC target the host stated on a share', () => {
    const root = '\\\\server\\share\\ws'
    const target = `${root}\\src\\main.ts`
    expect(resolveLinkTarget({ href: target, roots: [root], basePath: root })).toEqual({
      kind: 'file',
      path: target,
    })
    expect(
      resolveLinkTarget({ href: '\\\\server\\share\\other\\main.ts', roots: [root], basePath: root }),
    ).toEqual({ kind: 'rejected', message: 'Only files inside the current workspace can be opened.' })
    expect(
      resolveLinkTarget({ href: '\\\\server\\other-share\\ws\\main.ts', roots: [root], basePath: root }),
    ).toEqual({ kind: 'rejected', message: 'Only files inside the current workspace can be opened.' })
  })

  it('does not reinterpret an outside drive-absolute target as workspace-relative', () => {
    const root = 'C:\\ws'
    expect(resolveLinkTarget({ href: 'C:\\other\\main.ts', roots: [root], basePath: root })).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
  })

  it('decodes the target before deciding what it names', () => {
    expect(open('src/my%20file.ts')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'src', 'my file.ts'),
    })
    expect(open('src/main.ts?ref=main')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'src', 'main.ts'),
    })
    expect(open('src/%zz.ts')).toEqual({ kind: 'rejected', message: 'The file link is not valid.' })
  })

  it('rejects ambiguous schemes, duplicate locators and extra columns', () => {
    for (const href of [
      'command:14',
      'custom:14',
      'src/main.ts:14#L0',
      'src/main.ts:14#L3',
      'src/main.ts:14:3:4',
    ])
      expect(open(href).kind).toBe('rejected')
    expect(open('./README:14')).toEqual({
      kind: 'file',
      path: path.join(workspace, 'README'),
      position: { line: 13, column: 0 },
    })
  })

  it('recognizes a percent-encoded Windows separator as a drive path', () => {
    // A Markdown renderer sends `C:\ws\src\main.ts` as `C:%5Cws%5Csrc%5Cmain.ts`,
    // which parses as a `c:` scheme. The decoded spelling is what makes the
    // target a path, so a link the reader can actually click is not refused as
    // an unsupported protocol.
    const root = 'C:\\ws'
    const target = 'C:\\ws\\src\\main.ts'
    expect(resolveLinkTarget({ href: target.replace(/\\/gu, '%5C'), roots: [root], basePath: root })).toEqual(
      { kind: 'file', path: target },
    )
    expect(resolveLinkTarget({ href: 'C:%5Cws%5Csrc%5Cmain.ts#L3', roots: [root], basePath: root })).toEqual({
      kind: 'file',
      path: target,
      position: { line: 2, column: 0 },
    })
    expect(resolveLinkTarget({ href: 'C:%5Cother%5Cmain.ts', roots: [root], basePath: root })).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
  })

  it('refuses every target outside the owned roots', () => {
    const outside = path.join(path.dirname(workspace), 'other', 'main.ts')
    expect(open(outside)).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
    expect(open('../outside.ts')).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
    expect(open('/../../etc/passwd')).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
  })

  it('refuses a relative link before a workspace is open', () => {
    expect(resolveLinkTarget({ href: 'src/main.ts', roots: [], basePath: undefined })).toEqual({
      kind: 'rejected',
      message: 'Open a workspace before opening a relative file link.',
    })
  })

  it('opens the path a file URL names, from the Host-parsed fs path', () => {
    const target = path.join(workspace, 'src', 'main.ts')
    expect(
      resolveLinkTarget({
        href: 'file:///ws/root/src/main.ts',
        roots: [workspace],
        basePath: workspace,
        fileUrlPath: target,
      }),
    ).toEqual({ kind: 'file', path: target })
    expect(
      resolveLinkTarget({
        href: 'file:///elsewhere/main.ts',
        roots: [workspace],
        basePath: workspace,
        fileUrlPath: path.join(path.dirname(workspace), 'elsewhere', 'main.ts'),
      }),
    ).toEqual({
      kind: 'rejected',
      message: 'Only files inside the current workspace can be opened.',
    })
  })
})
