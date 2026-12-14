import type { VersionAdapterIdentity } from '../../adapter-base.js'
import { LATEST_SUPPORTED_DSH_VERSION } from '../../contracts.js'
import { acceptsLatestCompatibilityVersion } from '../rc212/compatibility.js'
import { Rc301VersionAdapter } from '../rc301/adapter.js'

/** dsh-v0.3.0-rc.2 / 3c8592f5417a5cb74e52832ac656260f3a3b58ee retains the rc.1 session wire. */
export class Rc302VersionAdapter extends Rc301VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.3.0-rc.2',
    supportedVersion: '0.3.0-rc.2',
    protocolVersion: 'rc302',
    compatibilityPriority: 430,
    fallback: false,
  }

  // Only the newest registered descendant can claim future versions.
  public override supportsCompatibilityVersion(version: string): boolean {
    return (
      this.supportedVersion === LATEST_SUPPORTED_DSH_VERSION && acceptsLatestCompatibilityVersion(version)
    )
  }
}
