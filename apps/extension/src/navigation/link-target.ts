import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import {
  isCanonicalWorkspaceRelativePath,
  isSessionRelativeEditorPath,
  isValidEditorContextPosition,
  isValidEditorContextRange,
  type EditorContextPosition,
  type EditorContextRange,
} from '@dsh-vscode/domain'

import { isPathWithin } from '../backend/path-safety.js'
import { isAbsoluteFilePath, isWindowsFilePath } from '../backend/runtime-paths.js'

export interface LinkTargetRequest {
  readonly href: string
  /** Absolute roots this Extension Host owns; nothing outside them may be opened. */
  readonly roots: readonly string[]
  /** Base for a workspace-relative target. */
  readonly basePath: string | undefined
  /**
   * The absolute path of the `file:` URL the href is, when it is one. The Host
   * parses URLs with the editor's own URI parser, so the pure resolver receives
   * the already-decoded path.
   */
  readonly fileUrlPath?: string
}

export type LinkTarget =
  | { readonly kind: 'external'; readonly url: string }
  | {
      readonly kind: 'file'
      readonly path: string
      /** A caret to place: the link named one line or one column, not text to select. */
      readonly position?: EditorContextPosition
      readonly range?: EditorContextRange
    }
  | { readonly kind: 'rejected'; readonly message: string }

const WORKSPACE_SELECTION_SCHEME = 'dsh-workspace-selection:'
/**
 * The line syntax a link may address: `#L14`, `#L14-L22`, the columned
 * `#L14C3-L22C7`, and the mixed `#L14C3-L22`. GitHub's convention lets a link
 * name whole lines, and that is how a model writes a source reference. A
 * fragment with one endpoint names where to look; only a fragment with an end
 * names text to select.
 */
const SELECTION_FRAGMENT = /^#L(\d+)(?:C(\d+))?(?:-L(\d+)(?:C(\d+))?)?$/u
/** Any fragment that names a line; one that then fails the syntax above is refused, not ignored. */
const SELECTION_MARKER = /^#L\d/u
/**
 * The same line address in the `file:line` spelling editors use for compiler
 * output: `file.ts:14`, `file.ts:14:3`, `file.ts:14-22` and
 * `file.ts:14:3-22:7`. It is read from the end of the path, so a drive letter
 * or a colon inside a directory name is not mistaken for a locator.
 */
const COLON_SELECTION = /:(\d+)(?::(\d+))?(?:-(\d+)(?::(\d+))?)?$/u
/**
 * The column the last line of a column-less range ends at: past its last
 * character, so the editor clamps that range to the end of the line.
 */
export const LINE_END_COLUMN = Number.MAX_SAFE_INTEGER

/** Rebase a saved selection for this window and bind it to its folder, independent of editor focus. */
export function projectEditorSelectionLink(
  href: string,
  cwd: string | undefined,
  roots: readonly string[],
): string | undefined {
  const sessionRelative = href.startsWith('./')
  const selection = splitSelectionLink(sessionRelative ? href.slice(2) : href, sessionRelative)
  if (selection === undefined) return undefined
  if (cwd === undefined) return sessionRelative ? undefined : href
  if (!path.isAbsolute(cwd)) return undefined

  const workspaceRoot = roots
    .filter((root) => isPathWithin(root, cwd))
    .sort((left, right) => right.length - left.length)[0]
  if (workspaceRoot !== undefined && !sessionRelative) {
    // Selections sent by a session in an open workspace already use paths relative to that workspace.
    return ownedSelectionLink(workspaceRoot, selection.relativePath, selection.fragment)
  }

  // Parent sessions store the selected file relative to the session directory.
  // Use the same canonical directory spelling as the send path, including junctions.
  const sessionDirectory = realPath(cwd)
  if (sessionDirectory === undefined) return undefined
  const candidate = path.resolve(sessionDirectory, selection.relativePath)
  for (const root of roots) {
    const directory = realPath(root)
    if (directory === undefined) continue
    if (
      sessionRelative
        ? !isPathWithin(directory, sessionDirectory)
        : !isPathWithin(sessionDirectory, directory)
    )
      continue
    const relative = path.relative(directory, candidate).split(path.sep).join('/')
    const link = ownedSelectionLink(root, relative, selection.fragment)
    if (link !== undefined) return link
  }
  return undefined
}

function realPath(value: string): string | undefined {
  try {
    return realpathSync.native(value)
  } catch {
    return undefined
  }
}

function ownedSelectionLink(root: string, relative: string, fragment: string): string | undefined {
  if (!isCanonicalWorkspaceRelativePath(relative) || !isPathWithin(root, path.resolve(root, relative)))
    return undefined
  const encoded = relative.split('/').map(encodeURIComponent).join('/')
  return `${WORKSPACE_SELECTION_SCHEME}${selectionRootId(root)}/${encoded}${fragment}`
}

function selectionRootId(root: string): string {
  return createHash('sha256').update(root).digest('hex').slice(0, 24)
}

function splitSelectionLink(
  href: string,
  sessionRelative = false,
): { readonly relativePath: string; readonly fragment: string } | undefined {
  const separator = href.indexOf('#')
  if (separator < 1) return undefined
  const fragment = href.slice(separator)
  if (!SELECTION_FRAGMENT.test(fragment)) return undefined
  try {
    const relativePath = decodeURIComponent(href.slice(0, separator))
    const validatePath = sessionRelative ? isSessionRelativeEditorPath : isCanonicalWorkspaceRelativePath
    return validatePath(relativePath) ? { relativePath, fragment } : undefined
  } catch {
    return undefined
  }
}

/**
 * Resolve one link a surface asked to open into either an external URL or a
 * file inside a workspace this Host owns.
 *
 * The target may be an absolute host path: a real DSH host states every tool
 * card, diff and read path that way, and on POSIX and UNC shares the shape
 * carries no drive letter that would give it away. Such a target has to be
 * recognized before any web-style normalization, or the leading separator that
 * makes it absolute is stripped and the file is looked up under the workspace
 * root instead of where the host said it is.
 */
export function resolveLinkTarget(request: LinkTargetRequest): LinkTarget {
  const target = request.href.trim()
  if (target.startsWith(WORKSPACE_SELECTION_SCHEME)) {
    const scoped = target.slice(WORKSPACE_SELECTION_SCHEME.length)
    const separator = scoped.indexOf('/')
    const root = request.roots.find((entry) => selectionRootId(entry) === scoped.slice(0, separator))
    if (root === undefined) return rejected('The linked workspace folder is no longer open.')
    const selection = splitSelectionLink(scoped.slice(separator + 1))
    if (selection === undefined) return rejected('The selected code range is not valid.')
    const file = path.resolve(root, selection.relativePath)
    if (!isPathWithin(root, file)) return rejected('Only files inside the current workspace can be opened.')
    return selectionTarget(file, selection.fragment)
  }
  if (target === '' || target.startsWith('#'))
    return rejected('This Markdown link does not contain a file target.')

  // A Markdown renderer percent-encodes every character a URL must escape, so a
  // Windows separator arrives here as `%5C` and `D:\ws\a.ts` parses as a `d:`
  // scheme. The decoded spelling is what says whether the target is a path.
  const separator = target.search(/[?#]/)
  const decodedPath = decodeSpelling(separator === -1 ? target : target.slice(0, separator))
  const colon = decodedPath === undefined ? undefined : splitColonSelection(decodedPath)
  let parsed: URL | undefined
  try {
    parsed = new URL(target)
  } catch {
    parsed = undefined
  }
  if (parsed?.protocol === 'http:' || parsed?.protocol === 'https:') return { kind: 'external', url: target }
  if (
    parsed?.protocol !== undefined &&
    request.fileUrlPath === undefined &&
    // A filename like main.ts:14 looks like a URL scheme. Require a file
    // extension for this ambiguous case (use ./README:14 for bare names).
    !(colon && /^[\w.-]+\.[\w-]+$/u.test(colon.path)) &&
    !isAbsoluteFilePath(decodedPath ?? target)
  )
    return rejected('Only workspace files and http(s) links can be opened.')

  const basePath = request.basePath
  if (basePath === undefined) return rejected('Open a workspace before opening a relative file link.')

  const fileUrlPath = request.fileUrlPath
  let filePath: string | undefined
  const located = fileUrlPath === undefined ? colon : splitColonSelection(fileUrlPath)
  if (located && /:\d+$/u.test(located.path)) return rejected('The selected code range is not valid.')
  if (fileUrlPath !== undefined) {
    // The editor decoded this fs path already; read the locator from it.
    filePath = path.resolve(located?.path ?? fileUrlPath)
  } else {
    if (decodedPath === undefined) return rejected('The file link is not valid.')
    filePath = workspaceFilePath(colon?.path ?? decodedPath, basePath, request.roots)
    if (filePath === undefined) return rejected('The file link is empty.')
  }
  if (!request.roots.some((root) => isOwnedPath(root, filePath)))
    return rejected('Only files inside the current workspace can be opened.')
  const colonFragment = located?.fragment
  const hash = target.includes('#') ? target.slice(target.indexOf('#')) : ''
  if (colonFragment !== undefined && SELECTION_MARKER.test(hash))
    return rejected('The file link contains two line locations.')
  const fragment = colonFragment ?? hash
  if (!SELECTION_MARKER.test(fragment)) return { kind: 'file', path: filePath }
  return selectionTarget(filePath, fragment)
}

function selectionTarget(filePath: string, fragment: string): LinkTarget {
  const match = SELECTION_FRAGMENT.exec(fragment)
  if (match === null) return rejected('The selected code range is not valid.')
  const startLine = Number(match[1]) - 1
  const startColumn = match[2] === undefined ? 0 : Number(match[2]) - 1
  if (match[3] === undefined) {
    // `file.ts#L14` says where to look, not what to select: selecting the whole
    // line would paint text the link never named.
    const position = { line: startLine, column: startColumn }
    if (!isValidEditorContextPosition(position)) return rejected('The selected code range is not valid.')
    return { kind: 'file', path: filePath, position }
  }
  const range = {
    start: { line: startLine, column: startColumn },
    end: {
      line: Number(match[3]) - 1,
      column: match[4] === undefined ? LINE_END_COLUMN : Number(match[4]) - 1,
    },
  }
  if (!isValidEditorContextRange(range)) return rejected('The selected code range is not valid.')
  return { kind: 'file', path: filePath, range }
}

/**
 * Read the colon spelling of a line address from the end of a decoded path and
 * translate it to the `#L` fragment the rest of this module validates:
 * `file.ts:14`, `file.ts:14:3`, `file.ts:14-22` and `file.ts:14:3-22:7`.
 * A colon only opens a locator when digits follow it at the end of the path,
 * so a Windows drive letter stays a drive letter.
 */
function splitColonSelection(
  decodedPath: string,
): { readonly path: string; readonly fragment: string } | undefined {
  const match = COLON_SELECTION.exec(decodedPath)
  if (match === null) return undefined
  let fragment = `#L${match[1] ?? ''}`
  if (match[2] !== undefined) fragment += `C${match[2]}`
  if (match[3] !== undefined) {
    fragment += `-L${match[3]}`
    if (match[4] !== undefined) fragment += `C${match[4]}`
  }
  return { path: decodedPath.slice(0, match.index), fragment }
}

/**
 * The path one decoded target names. An absolute reading that already names a
 * file inside a root wins: that is the reading under which a host-stated
 * absolute path is openable at all, and on a POSIX host a rooted target like
 * `/home/u/ws/src/main.ts` is exactly that. An absolute reading that names a
 * file beside the workspace is a host path no root owns, and it is refused
 * rather than re-read under the base: re-reading drops the separator that made
 * it absolute and opens a path the link never named, which on a POSIX host
 * turned a target next to the workspace into a file inside it. Everything else
 * — including the Markdown convention of a `/`-prefixed workspace-root-relative
 * link, which is how `/src/main.ts` stays openable — is read relative to the
 * workspace base, the behavior every relative and root-relative link was
 * already opened with. A drive or UNC absolute path is never root-relative:
 * if no owned root contains it, preserve that path for the final rejection.
 */
function workspaceFilePath(decoded: string, basePath: string, roots: readonly string[]): string | undefined {
  if (isAbsoluteFilePath(decoded)) {
    const absolute = resolveInOwnDialect(decoded)
    if (roots.some((root) => isOwnedPath(root, absolute))) return absolute
    if (isWindowsFilePath(decoded) || isHostStatedPath(absolute, roots)) return absolute
  }
  const relative = decoded.replace(/^[/\\]+/u, '')
  return relative === '' ? undefined : path.resolve(basePath, relative)
}

/**
 * Resolve in the dialect the target is spelled in. A Windows drive or UNC path
 * written on one machine names the same file on another, and the POSIX API
 * would fold its whole spelling into the working directory as one segment.
 */
function resolveInOwnDialect(decoded: string): string {
  return isWindowsFilePath(decoded) ? path.win32.resolve(decoded) : path.resolve(decoded)
}

/**
 * Whether an absolute reading outside every root is still a path the host
 * stated. A host states absolute paths for the files it works on — a sibling
 * checkout, a file in the folder that holds the workspace — and those sit in
 * the workspace's own directory chain, which no root owns. A target that
 * shares none of that chain is left to the root-relative convention instead.
 */
function isHostStatedPath(absolute: string, roots: readonly string[]): boolean {
  return roots.some((root) => ancestorDirectories(root).some((ancestor) => isOwnedPath(ancestor, absolute)))
}

/** Every ancestor of one root except the volume root, which owns the whole drive. */
function ancestorDirectories(root: string): readonly string[] {
  const ancestors: string[] = []
  for (let parent = path.dirname(root); parent !== path.dirname(parent); parent = path.dirname(parent))
    ancestors.push(parent)
  return ancestors
}

/**
 * Whether one owned root holds a resolved target. A Windows spelling is
 * compared with Windows semantics on a POSIX Host, where the native comparison
 * reads its separators as literal characters and its root as a sibling
 * directory; on a Windows Host the native comparison already canonicalizes the
 * spelling and stays authoritative.
 */
function isOwnedPath(root: string, candidate: string): boolean {
  if (process.platform !== 'win32' && isWindowsFilePath(root) && isWindowsFilePath(candidate))
    return isWithinWindowsPath(root, candidate)
  return isPathWithin(root, candidate)
}

/** `isPathWithin` for a Windows pair on a Host whose own API cannot read it. */
function isWithinWindowsPath(root: string, candidate: string): boolean {
  const relative = path.win32.relative(
    path.win32.resolve(root).toLowerCase(),
    path.win32.resolve(candidate).toLowerCase(),
  )
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.win32.sep}`) && !path.win32.isAbsolute(relative))
  )
}

/**
 * One spelling with its percent-escapes resolved, or undefined when an escape is
 * malformed. Callers that read a path from a target decode it first: a Markdown
 * link carries what a URL may carry, not what the file system may.
 */
function decodeSpelling(value: string): string | undefined {
  try {
    return decodeURIComponent(value)
  } catch {
    return undefined
  }
}

function rejected(message: string): LinkTarget {
  return { kind: 'rejected', message }
}
