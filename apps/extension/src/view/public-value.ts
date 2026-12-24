import path from 'node:path'
import type { SessionArtifacts } from '../navigation/session-artifacts.js'

import type { WorkspaceSummary } from '@dsh-vscode/domain'
import { isCanonicalWorkspaceRelativePath } from '@dsh-vscode/domain'

import { isPathWithin } from '../backend/path-safety.js'
import { projectEditorSelectionLink } from '../navigation/link-target.js'
import { publicEditorCompanionTool } from './editor-companion-public.js'

/**
 * Project a workspace summary across the Host/Webview boundary.
 *
 * The Extension Host keeps the absolute path for membership checks, but the
 * renderer only needs the opaque workspace id and its display metadata.
 */
export function publicWorkspaceSummary(value: WorkspaceSummary): Omit<WorkspaceSummary, 'path'> {
  const { path, ...summary } = value
  void path
  return summary
}

/**
 * Convert a DSH present-tool source path into a renderer-safe workspace path.
 * The source may be absolute or relative to the viewed Session cwd, but only
 * a canonical path inside one of the currently owned workspace roots crosses
 * the Host/Webview boundary.
 */
export function publicWorkspaceRelativePath(
  sourcePath: string,
  sessionCwd: string | undefined,
  roots: readonly string[],
): string | undefined {
  const source = sourcePath.trim()
  if (source === '' || roots.length === 0) return undefined
  const base = sessionCwd ?? (roots.length === 1 ? roots[0] : undefined)
  const absolute = isAbsoluteHostPath(source)
    ? path.resolve(source)
    : base === undefined
      ? undefined
      : path.resolve(base, source)
  if (absolute === undefined) return undefined
  for (const root of roots) {
    if (!isPathWithin(root, absolute)) continue
    const relative = path.relative(root, absolute).split(path.sep).join('/')
    return isCanonicalWorkspaceRelativePath(relative) ? relative : undefined
  }
  return undefined
}

/** Remove fields that are never needed by the renderer from public payloads. */
export function sanitizePublicValue(
  value: unknown,
  parentKey?: string,
  roots: readonly string[] = [],
  sessionCwd?: string,
  artifacts?: SessionArtifacts,
  artifactRows = false,
): unknown {
  if (Array.isArray(value))
    return value.flatMap((entry: unknown) => {
      if (
        parentKey === 'paths' &&
        typeof entry === 'string' &&
        (isAbsoluteHostPath(entry) || sessionCwd !== undefined)
      ) {
        const relative = publicWorkspaceRelativePath(entry, sessionCwd, roots)
        return relative === undefined ? [] : [relative]
      }
      if (
        typeof entry === 'object' &&
        entry !== null &&
        'path' in entry &&
        typeof entry.path === 'string' &&
        // A pinned session's relative path can resolve outside the current window.
        // Drop the entire row rather than leave a file without its required path.
        (isAbsoluteHostPath(entry.path) || sessionCwd !== undefined) &&
        publicWorkspaceRelativePath(entry.path, sessionCwd, roots) === undefined
      ) {
        if (!artifactRows || artifacts === undefined) return []
        const absolute = path.isAbsolute(entry.path)
          ? entry.path
          : sessionCwd !== undefined && path.isAbsolute(sessionCwd)
            ? path.resolve(sessionCwd, entry.path)
            : undefined
        const ref = absolute === undefined ? undefined : artifacts.register(absolute)
        if (ref === undefined) return []
        const row = sanitizePublicValue(entry, parentKey, roots, sessionCwd)
        return [{ ...(row as Record<string, unknown>), path: ref }]
      }
      return [sanitizePublicValue(entry, parentKey, roots, sessionCwd, artifacts)]
    })
  if (typeof value !== 'object' || value === null) return value
  const source = value as Record<string, unknown>
  const editorTool = publicEditorCompanionTool(source)
  if (editorTool !== undefined) return editorTool
  const publicSource = publicWindowsSandboxFailure(source) ?? source
  const result: Record<string, unknown> = {}
  for (const [key, entry] of Object.entries(publicSource)) {
    if (isSensitivePublicField(parentKey, key, entry, publicSource)) continue
    if (key === 'sourceLink' && typeof entry === 'string') {
      const link = projectEditorSelectionLink(entry, sessionCwd, roots)
      if (link !== undefined) result[key] = link
      continue
    }
    if (
      publicSource.type === 'session.projection' &&
      publicSource.key === 'workingDirectory' &&
      key === 'value'
    ) {
      result[key] = null
      continue
    }
    if (
      (key === 'path' || key === 'filePath') &&
      typeof entry === 'string' &&
      (isAbsoluteHostPath(entry) || sessionCwd !== undefined)
    ) {
      const relative = publicWorkspaceRelativePath(entry, sessionCwd, roots)
      if (relative !== undefined) result[key] = relative
      continue
    }
    const allowArtifactRows =
      ((parentKey === undefined || parentKey === 'nodes') &&
        publicSource.kind === 'deliverables' &&
        key === 'files') ||
      (parentKey === 'presentation' &&
        publicSource.card === 'diff' &&
        publicSource.phase === 'result' &&
        key === 'diffs')
    // Never register paths found in nested tool metadata, arguments or generic event payloads.
    const forwardArtifacts =
      allowArtifactRows ||
      (parentKey === undefined && key === 'nodes') ||
      (publicSource.kind === 'tool' && key === 'tool' && publicSource.tool !== undefined) ||
      (parentKey === 'tool' && publicSource.status === 'completed' && key === 'presentation')
    result[key] = sanitizePublicValue(
      entry,
      key,
      roots,
      sessionCwd,
      forwardArtifacts ? artifacts : undefined,
      allowArtifactRows,
    )
  }
  return result
}

/**
 * DSH fails closed before spawning the command when its Windows sandbox cannot
 * grant a writable directory. The adapter classifies the structured failure
 * before transcript clipping; keep the original diagnostic on the Host side.
 */
function publicWindowsSandboxFailure(source: Record<string, unknown>): Record<string, unknown> | undefined {
  if (
    source.status !== 'failed' ||
    typeof source.id !== 'string' ||
    typeof source.name !== 'string' ||
    source.failureKind !== 'windows-sandbox-access-denied'
  )
    return undefined
  const { error, outputSummary, presentation, metadata, ...publicTool } = source
  void error
  void outputSummary
  void presentation
  void metadata
  return { ...publicTool, outputSummary: '', metadata: {} }
}

function isSensitivePublicField(
  parentKey: string | undefined,
  key: string,
  value: unknown,
  parent: Record<string, unknown>,
): boolean {
  const normalizedParent = parentKey?.toLocaleLowerCase()
  const normalizedKey = key.toLocaleLowerCase()

  // Provider catalog rows use `secret: boolean` as field metadata. Preserve
  // that structural flag while continuing to redact secret-bearing values.
  if (normalizedKey === 'secret' && typeof value === 'boolean') return false

  // The `commandLine` deny-list entry exists for process-discovery data, which
  // is Host-only. An approval request uses the same field name for the command
  // the user is about to authorize, which the approval card must render or the
  // decision is blind.
  if (normalizedKey === 'commandline' && isPermissionRequest(parent)) return false

  // These counters are intentionally public UI telemetry. The previous broad
  // `/token|input|output/` filter silently removed the DSH token meter and
  // tool summaries before they reached the Webview.
  if (normalizedParent === 'usage' || normalizedParent === 'tokenusage')
    return !SAFE_USAGE_FIELDS.has(normalizedKey) && isExactSensitiveField(normalizedKey)
  if (normalizedParent === 'contextpressure')
    return !SAFE_CONTEXT_FIELDS.has(normalizedKey) && isExactSensitiveField(normalizedKey)

  return isExactSensitiveField(normalizedKey)
}

/** Structural match for the only approval request shape the product renders. */
function isPermissionRequest(value: Record<string, unknown>): boolean {
  return (
    Array.isArray(value.options) && typeof value.sessionId === 'string' && typeof value.title === 'string'
  )
}

const SAFE_USAGE_FIELDS = new Set([
  'inputtokens',
  'uncachedinputtokens',
  'outputtokens',
  'cachereadtokens',
  'cachewritetokens',
  'reasoningtokens',
])

const SAFE_CONTEXT_FIELDS = new Set(['pressuretokens', 'projectedtokens', 'contextwindow'])

function isExactSensitiveField(key: string): boolean {
  return SENSITIVE_PUBLIC_FIELDS.has(key)
}

const SENSITIVE_PUBLIC_FIELDS = new Set([
  'endpoint',
  'baseurl',
  'apikey',
  'api_key',
  'accesstoken',
  'access_token',
  'refreshtoken',
  'refresh_token',
  'authorization',
  'password',
  'secret',
  'secretkey',
  'privatekey',
  'token',
  'pid',
  'processid',
  'process_id',
  'executable',
  'executablepath',
  'executable_path',
  'managedport',
  'managed_port',
  'attachports',
  'attach_ports',
  'serverurl',
  'server_url',
  'commandline',
  'stack',
  'body',
  'response',
  // Session cwd and host home are useful to the privileged Host only. In
  // particular, do not let a tool presentation reintroduce an absolute cwd.
  'cwd',
  'workingdirectory',
  'installtarget',
  'home',
])

function isAbsoluteHostPath(value: string): boolean {
  return path.isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value) || value.startsWith('\\\\')
}
