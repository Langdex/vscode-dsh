import type {
  BackendCandidate,
  BackendCapabilities,
  BackendEndpoint,
  PresetRepository,
} from '@dsh-vscode/domain'
import type { Rc6SessionRepositoryOptions } from '../../repositories/session-repository.js'
import type { Rc6WorkspaceRepository } from '../../repositories/workspace-repository.js'
import { Rc301SessionRepository } from './session-repository.js'
import type { VersionAdapterIdentity } from '../../adapter-base.js'
import { Rc172PresetRepository } from '../rc172/preset-repository.js'
import type { AlphaLoopbackApiClient, AlphaLoopbackApiClientOptions } from '../alpha/transport.js'
import { Alpha234VersionAdapter } from '../alpha234/adapter.js'

/** dsh-v0.3.0-rc.1 retains the models/catalog and session/follow contracts. */
export class Rc301VersionAdapter extends Alpha234VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.3.0-rc.1',
    supportedVersion: '0.3.0-rc.1',
    protocolVersion: 'rc301',
    compatibilityPriority: 420,
    fallback: false,
  }

  protected override createSessionRepository(
    transport: AlphaLoopbackApiClient,
    workspaces: Rc6WorkspaceRepository,
    options: Rc6SessionRepositoryOptions,
  ): Rc301SessionRepository {
    return new Rc301SessionRepository(transport, workspaces, this.options.samePath, options)
  }

  protected override createPresetRepository(transport: AlphaLoopbackApiClient): PresetRepository {
    return new Rc172PresetRepository(transport, ['chat'])
  }

  protected override createTransportOptions(endpoint: BackendEndpoint): AlphaLoopbackApiClientOptions {
    const options = super.createTransportOptions(endpoint)
    return {
      ...options,
      normalizeErrorCode: (code, details) =>
        code === 'workspace/sessions-active'
          ? 'workspace-session-active'
          : (options.normalizeErrorCode?.(code, details) ?? code),
    }
  }

  public override async probe(
    candidate: BackendCandidate,
    signal?: AbortSignal,
  ): Promise<BackendCapabilities | undefined> {
    const capabilities = await super.probe(candidate, signal)
    if (capabilities === undefined) return undefined
    return { ...capabilities, workspaceArchiveAll: capabilities.compatibilityMode === 'exact' }
  }
}
