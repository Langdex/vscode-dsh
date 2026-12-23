import { z } from 'zod'
import { AppError, type WorkspaceEnvironment, type WorkspaceDirectorySnapshot } from '@dsh-vscode/domain'
import { Rc6WorkspaceRepository } from '../../repositories/workspace-repository.js'
import type { DshTransport } from '../../contracts.js'
import { callRpc, unwrapRpcResultValue } from '../rc6/rpc.js'
import { malformedResponse } from '../alpha/remote-mux.js'
import { baseline, directory, environment, validateEnvironmentBaseline } from './environments.js'

export class EnvironmentWorkspaceRepository extends Rc6WorkspaceRepository {
  constructor(private readonly client: DshTransport) {
    super(client, { supportsSessionRestore: true })
  }
  public override async listWithArchiveState(signal?: AbortSignal): Promise<WorkspaceDirectorySnapshot> {
    const result = await super.listWithArchiveState(signal)
    return { ...result, items: result.items.map((item) => ({ ...item, membershipById: true as const })) }
  }
  async readEnvironment(workspaceId: string, signal?: AbortSignal): Promise<WorkspaceEnvironment> {
    const raw = await callRpc<unknown>(this.client, 'workspace.list', {}, signal)
    validateEnvironmentBaseline(raw)
    const value = baseline.parse(raw)
    const env = value.environments[value.items.findIndex((item) => item.workspaceId === workspaceId)]
    if (!env) throw malformedResponse('workspace/follow missing environment')
    return {
      id: env.environmentId,
      updatedAt: env.updatedAt,
      directories: env.resources.map((resource) => resource.path),
    }
  }
  async unavailableDirectories(
    directories: readonly string[],
    signal?: AbortSignal,
  ): Promise<readonly string[]> {
    const method = 'workspace/checkResources'
    const resources = directories.map((path) => ({ kind: 'dir', path }))
    const result = z
      .object({ unavailable: z.array(directory) })
      .safeParse(
        unwrapRpcResultValue<unknown>(
          await this.client.remoteRequest(method, { request: { resources } }, signal),
          method,
        ),
      )
    if (!result.success) throw malformedResponse(method)
    return result.data.unavailable.map((resource) => resource.path)
  }
  async updateEnvironment(
    workspaceId: string,
    previous: WorkspaceEnvironment,
    directories: readonly string[],
    signal?: AbortSignal,
  ): Promise<void> {
    const current = await this.readEnvironment(workspaceId, signal)
    if (
      current.id !== previous.id ||
      current.updatedAt !== previous.updatedAt ||
      JSON.stringify(current.directories) !== JSON.stringify(previous.directories)
    )
      throw new AppError({
        code: 'INVALID_CONFIGURATION',
        message: 'Workspace changed. Reopen the folder editor.',
        retryable: true,
      })
    const method = 'workspace/updateEnvironment'
    const resources = directories.map((path) => ({ kind: 'dir', path }))
    if (!resources.length || new Set(directories).size !== directories.length) throw malformedResponse(method)
    const result = z
      .object({ environment })
      .safeParse(
        unwrapRpcResultValue<unknown>(
          await this.client.remoteRequest(
            method,
            { request: { environmentId: current.id, resources } },
            signal,
          ),
          method,
        ),
      )
    if (!result.success || result.data.environment.environmentId !== current.id)
      throw malformedResponse(method)
  }
}
