import type { BackendEndpoint } from '@dsh-vscode/domain'
import type { VersionAdapterIdentity } from '../../adapter-base.js'
import type { AlphaLoopbackApiClient, AlphaLoopbackApiClientOptions } from '../alpha/transport.js'
import { Rc304VersionAdapter } from '../rc304/adapter.js'
import { acceptsLatestCompatibilityVersion } from '../rc212/compatibility.js'
import { Rc221AutomationRepository } from '../rc221/automation-repository.js'
import { alpha401SessionProfile } from './session-wire.js'
import { EnvironmentWorkspaceRepository } from './workspace-repository.js'
import { validateEnvironmentBaseline, validateEnvironmentDelta } from './environments.js'

/** dsh-v0.4.0-alpha.1 / e018ed8b99eca2bef24dcd5299146e4e9ab002c4 */
export class Alpha401VersionAdapter extends Rc304VersionAdapter {
  protected override readonly identity: VersionAdapterIdentity = {
    id: 'dsh-0.4.0-alpha.1',
    supportedVersion: '0.4.0-alpha.1',
    protocolVersion: 'alpha401',
    compatibilityPriority: 460,
    fallback: false,
  }
  public override supportsCompatibilityVersion(version: string): boolean {
    return !version.startsWith('0.3.') && acceptsLatestCompatibilityVersion(version)
  }
  protected override createTransportOptions(endpoint: BackendEndpoint): AlphaLoopbackApiClientOptions {
    return {
      ...super.createTransportOptions(endpoint),
      historyEndpoint: 'session/events',
      sessionWireProfile: alpha401SessionProfile,
      validateEnvironmentBaseline,
      validateEnvironmentDelta,
    }
  }
  protected override workspaceDirectory(transport: AlphaLoopbackApiClient): EnvironmentWorkspaceRepository {
    return new EnvironmentWorkspaceRepository(transport)
  }
  protected override createAutomationRepository(
    transport: AlphaLoopbackApiClient,
  ): Rc221AutomationRepository {
    return new Rc221AutomationRepository(transport, 'workspaceId')
  }
}
