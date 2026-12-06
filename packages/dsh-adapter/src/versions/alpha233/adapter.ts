import type { BackendCandidate, BackendCapabilities, BackendEndpoint } from '@dsh-vscode/domain'
import type { VersionAdapterIdentity } from '../../adapter-base.js'
import type { AlphaLoopbackApiClientOptions } from '../alpha/transport.js'
import { Rc225VersionAdapter } from '../rc225/adapter.js'

/** dsh-v0.2.3-alpha.3 / 841f76d3c51966375ebed9b25512ebce4ac02079. */
export class Alpha233VersionAdapter extends Rc225VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.2.3-alpha.3',
    supportedVersion: '0.2.3-alpha.3',
    protocolVersion: 'alpha233',
    compatibilityPriority: 405,
    fallback: false,
  }

  protected override createTransportOptions(endpoint: BackendEndpoint): AlphaLoopbackApiClientOptions {
    return { ...super.createTransportOptions(endpoint), subagentModelSelection: true }
  }

  public override async probe(
    candidate: BackendCandidate,
    signal?: AbortSignal,
  ): Promise<BackendCapabilities | undefined> {
    const capabilities = await super.probe(candidate, signal)
    if (capabilities === undefined) return undefined
    return { ...capabilities, subagentModelSelection: true, subagentImagePrompts: true }
  }
}
