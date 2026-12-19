import type { CostMeterSummary } from '@dsh-vscode/domain'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import { projectCostMeter } from './cost-meter.js'
import { Alpha214PluginBundleRepository } from '../alpha214/plugin-manager-repository.js'
import type { PluginManagerWireProfile } from '../rc172/plugin-manager-repository.js'

/** 0.2.2 reports bundles unsupported on the running platform as a management error. */
export class Rc221PluginBundleRepository extends Alpha214PluginBundleRepository {
  protected override readonly wireProfile: PluginManagerWireProfile = {
    restartReason: true,
    alreadyInstalled: true,
    unsupportedPlatform: true,
  }

  /**
   * The upstream official on-demand catalog builds install targets from
   * getDshRuntimeVersion(). Installed bundle versions may differ from the Host.
   */
  public async readRuntimeVersion(signal?: AbortSignal): Promise<string | undefined> {
    const bundles = await this.listBundles(signal)
    const versions = new Set<string>()
    for (const bundle of bundles) {
      const target = bundle.installTarget
      if (bundle.official === true && target !== undefined) versions.add(target.version)
    }
    return versions.size === 1 ? [...versions][0] : undefined
  }

  public async readCostMeter(signal?: AbortSignal): Promise<CostMeterSummary | null> {
    const timeout = AbortSignal.timeout(5000)
    const readSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
    try {
      const plugins = await this.listPlugins(readSignal)
      if (!plugins.some((p) => p.moduleName === 'dsh-cost-meter' && p.enabled && p.fiberPhase === 'active'))
        return null
      const endpoint = 'costMeter/getLocalState'
      const result = await this.transport.remoteRequest(endpoint, {}, readSignal)
      readSignal.throwIfAborted()
      return projectCostMeter(unwrapRpcResultValue<unknown>(result, endpoint), Date.now())
    } catch {
      signal?.throwIfAborted()
      return null
    }
  }
}
