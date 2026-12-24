import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { ARTIFACT_PREFIX, isCanonicalWorkspaceRelativePath } from '@dsh-vscode/domain'

/** Local, connection-scoped references. Never resolve a renderer-supplied path against the disk. */
export class SessionArtifacts {
  private readonly byPath = new Map<string, string>()
  private readonly byRef = new Map<string, string>()
  private owner: unknown

  constructor(private readonly localOwner: () => unknown) {}

  private active(): boolean {
    const owner = this.localOwner()
    if (owner !== this.owner) {
      this.byPath.clear()
      this.byRef.clear()
      this.owner = owner
    }
    return owner !== undefined
  }

  public register(source: string): string | undefined {
    if (!this.active() || !path.isAbsolute(source) || /^[\\/]{2}/u.test(source)) return undefined
    const absolute = path.normalize(source)
    const key = this.key(absolute)
    const known = this.byPath.get(key)
    if (known !== undefined) return known
    const ref = ARTIFACT_PREFIX + randomUUID() + '/' + path.basename(absolute)
    if (!isCanonicalWorkspaceRelativePath(ref) || ref.length > 1024) return undefined
    if (this.byPath.size >= 4096) {
      const oldest = this.byPath.keys().next().value
      if (oldest !== undefined) {
        const expired = this.byPath.get(oldest)
        if (expired !== undefined) this.byRef.delete(expired)
        this.byPath.delete(oldest)
      }
    }
    this.byPath.set(key, ref)
    this.byRef.set(ref, absolute)
    return ref
  }

  public resolve(href: string, fileUrlPath?: string): string | undefined {
    if (!this.active()) return undefined
    const exact = this.byRef.get(href)
    if (exact !== undefined) return exact
    try {
      const source = fileUrlPath ?? decodeURIComponent(href.split(/[?#]/u)[0] ?? '')
      if (!path.isAbsolute(source)) return undefined
      const ref = this.byPath.get(this.key(path.normalize(source)))
      return ref === undefined ? undefined : this.byRef.get(ref)
    } catch {
      return undefined
    }
  }

  private key(value: string): string {
    return process.platform === 'win32' ? value.toLowerCase() : value
  }
}
