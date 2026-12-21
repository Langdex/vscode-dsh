import { createHash } from 'node:crypto'
import {
  AppError,
  pluginMarketKey,
  type PluginBundleChangeResult,
  type PluginBundleUpdateResult,
  type PluginBundleVersion,
  type PluginBundleVersionList,
  type PluginManagerBundle,
  type PluginRegistry,
  type PluginUpdateOptions,
} from '@dsh-vscode/domain'
import { isDshPackageVersion } from '../../contracts.js'
import { recordOrUndefined } from '../../repositories/shared/guards.js'
import { unwrapRpcResultValue } from '../rc6/rpc.js'
import type { PluginManagerWireProfile } from '../rc172/plugin-manager-repository.js'
import { Rc221PluginBundleRepository } from '../rc221/plugin-manager-repository.js'

const UPDATE_MODES = ['registry', 'git'] as const
const VERSION_LIST_PROBLEMS = ['not-updatable', 'not-found', 'network', 'unknown'] as const
const UPDATE_STEPS = ['check', 'remove', 'install'] as const
const MAX_VERSIONS = 128

/** DSH 0.2.2-rc.2+ Plugin Manager: reads `update` mode and exposes `listVersions` & `updateBundle`. */
export class Rc222PluginBundleRepository extends Rc221PluginBundleRepository {
  protected override readonly wireProfile: PluginManagerWireProfile = {
    restartReason: true,
    alreadyInstalled: true,
    unsupportedPlatform: true,
    unexpectedPackage: true,
  }

  protected override mapBundleInfo(value: unknown): PluginManagerBundle {
    const base = super.mapBundleInfo(value)
    const data = recordOrUndefined(value)
    if (data === undefined) throw malformed('listBundles entry')
    const source = data.source
    const bundle =
      base.installed &&
      typeof source === 'string' &&
      source.length <= 4096 &&
      /^(?:github:|(?:git\+)?(?:https|ssh):\/\/)/iu.test(source)
        ? {
            ...base,
            sourceId: createHash('sha256')
              .update(pluginMarketKey({ name: base.name, installSpec: source }))
              .digest('hex'),
          }
        : base
    if (data.update !== undefined) {
      if (typeof data.update !== 'string' || !(UPDATE_MODES as readonly string[]).includes(data.update))
        throw malformed('bundle update mode')
      return { ...bundle, update: data.update as 'registry' | 'git' }
    }
    return bundle
  }

  public async listVersions(
    name: string,
    registry?: PluginRegistry,
    signal?: AbortSignal,
  ): Promise<PluginBundleVersionList> {
    if (!isBoundedNonEmpty(name, 512)) throw invalidInput()
    const validRegistry = registry === undefined ? undefined : validateRegistry(registry)
    const value = unwrapRpcResultValue<unknown>(
      await this.transport.remoteRequest(
        'pluginManager/listVersions',
        { name, ...(validRegistry === undefined ? {} : { options: { registry: validRegistry } }) },
        signal,
      ),
      'pluginManager/listVersions',
    )
    return parseVersionList(value)
  }

  public async updateBundle(
    name: string,
    version: string,
    options: PluginUpdateOptions,
    signal?: AbortSignal,
  ): Promise<PluginBundleUpdateResult> {
    if (
      !isBoundedNonEmpty(name, 512) ||
      !isBoundedNonEmpty(version, 128) ||
      !isDshPackageVersion(version) ||
      !isBoundedNonEmpty(options.requestId, 128)
    )
      throw invalidInput()
    const validRegistry = options.registry === undefined ? undefined : validateRegistry(options.registry)
    if (
      options.approvedBuilds !== undefined &&
      (options.approvedBuilds.length > 256 ||
        !options.approvedBuilds.every((entry) => isBoundedNonEmpty(entry, 512)))
    )
      throw invalidInput()

    const value = unwrapRpcResultValue<unknown>(
      await this.transport.remoteRequest(
        'pluginManager/updateBundle',
        {
          name,
          version,
          options: {
            requestId: options.requestId,
            ...(validRegistry === undefined ? {} : { registry: validRegistry }),
            ...(options.approvedBuilds === undefined ? {} : { approvedBuilds: [...options.approvedBuilds] }),
          },
        },
        signal,
      ),
      'pluginManager/updateBundle',
    )
    return this.parseUpdateResult(value, name)
  }

  private parseUpdateResult(value: unknown, bundleName: string): PluginBundleUpdateResult {
    const record = requiredRecord(value, 'updateBundle result')
    if (
      !isBoundedNonEmpty(record.from, 128) ||
      !isBoundedNonEmpty(record.to, 128) ||
      typeof record.step !== 'string' ||
      !(UPDATE_STEPS as readonly string[]).includes(record.step)
    )
      throw malformed('updateBundle result')
    const result = this.mapUpdateStepResult(record.result, bundleName)
    const restore =
      record.restore === undefined ? undefined : this.mapUpdateStepResult(record.restore, bundleName)
    return {
      from: record.from,
      to: record.to,
      step: record.step as 'check' | 'remove' | 'install',
      result,
      ...(restore === undefined ? {} : { restore }),
    }
  }

  private mapUpdateStepResult(value: unknown, bundleName: string): PluginBundleChangeResult {
    const record = requiredRecord(value, 'update change result')
    const rawStage = record.stage
    if (rawStage === 'install') {
      const target = isBoundedNonEmpty(record.target, 4_096) ? record.target : bundleName
      const mapped = this.mapInstallResult(value, target)
      return { ...mapped, name: mapped.bundle ?? bundleName }
    }
    if (rawStage === 'enable') {
      const target = isBoundedNonEmpty(record.target, 512) ? record.target : bundleName
      const mapped = this.mapChangeResult(value, 'enable', target)
      const version = optionalSemver(record.version)
      return { ...mapped, name: mapped.bundle ?? bundleName, ...(version === undefined ? {} : { version }) }
    }
    if (rawStage === 'remove') {
      const target = isBoundedNonEmpty(record.target, 512) ? record.target : bundleName
      const mapped = this.mapChangeResult(value, 'remove', target)
      return { ...mapped, name: mapped.bundle ?? bundleName }
    }
    throw malformed('update change result stage')
  }
}

function parseVersionList(value: unknown): PluginBundleVersionList {
  const record = requiredRecord(value, 'listVersions result')
  if (record.status === 'refused') {
    if (
      typeof record.problem !== 'string' ||
      !(VERSION_LIST_PROBLEMS as readonly string[]).includes(record.problem)
    )
      throw malformed('listVersions refusal')
    return {
      status: 'refused',
      problem: record.problem as 'not-updatable' | 'not-found' | 'network' | 'unknown',
    }
  }
  if (
    record.status !== 'listed' ||
    !isBoundedNonEmpty(record.installed, 128) ||
    !Array.isArray(record.versions) ||
    record.versions.length > MAX_VERSIONS ||
    typeof record.omitted !== 'number' ||
    !Number.isInteger(record.omitted) ||
    record.omitted < 0 ||
    record.omitted > 100_000
  )
    throw malformed('listVersions result')
  const registry =
    record.registry === null ? null : requiredRegistryUrl(record.registry, 'listVersions registry')
  const versions = record.versions.map((entry) => parsePluginVersion(entry))
  return {
    status: 'listed',
    installed: record.installed,
    registry,
    versions,
    omitted: record.omitted,
  }
}

function parsePluginVersion(value: unknown): PluginBundleVersion {
  const record = requiredRecord(value, 'listVersions entry')
  if (
    !isBoundedNonEmpty(record.version, 128) ||
    !isDshPackageVersion(record.version) ||
    typeof record.prerelease !== 'boolean' ||
    !Array.isArray(record.tags) ||
    record.tags.length > 32 ||
    !record.tags.every((tag): tag is string => isBoundedNonEmpty(tag, 64)) ||
    (record.publishedAt !== undefined && !isBoundedNonEmpty(record.publishedAt, 64)) ||
    (record.deprecated !== undefined &&
      (typeof record.deprecated !== 'string' || record.deprecated.length > 1_024))
  )
    throw malformed('listVersions entry')
  return {
    version: record.version,
    ...(record.publishedAt === undefined ? {} : { publishedAt: record.publishedAt }),
    tags: record.tags,
    prerelease: record.prerelease,
    ...(record.deprecated === undefined ? {} : { deprecated: record.deprecated }),
  }
}

function optionalSemver(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || value.length > 128 || !isDshPackageVersion(value))
    throw malformed('update version')
  return value
}

function requiredRegistryUrl(value: unknown, part: string): string {
  if (typeof value !== 'string' || value.length > 2_048) throw malformed(part)
  try {
    const validated = validateRegistry(value)
    if (validated === null) throw malformed(part)
    return validated
  } catch {
    throw malformed(part)
  }
}

function validateRegistry(value: PluginRegistry): PluginRegistry {
  if (value === null) return null
  if (typeof value !== 'string' || value.length > 2_048) throw invalidInput()
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw invalidInput()
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.username !== '' ||
    url.password !== '' ||
    url.search !== '' ||
    url.hash !== ''
  )
    throw invalidInput()
  return value
}

function requiredRecord(value: unknown, part: string): Record<string, unknown> {
  const record = recordOrUndefined(value)
  if (record === undefined) throw malformed(part)
  return record
}

function isBoundedNonEmpty(value: unknown, max: number): value is string {
  if (typeof value !== 'string' || value.trim() === '' || value.length > max) return false
  for (const char of value) {
    const code = char.codePointAt(0)
    if (code !== undefined && (code <= 0x1f || code === 0x7f)) return false
  }
  return true
}

function invalidInput(): AppError {
  return new AppError({
    code: 'INVALID_CONFIGURATION',
    message: 'A valid DSH plugin name, target version, and request identity are required.',
    retryable: false,
  })
}

function malformed(part: string): AppError {
  return new AppError({
    code: 'PROTOCOL_ERROR',
    message: `DSH returned a malformed rc222 Plugin Manager ${part}.`,
    retryable: false,
  })
}
