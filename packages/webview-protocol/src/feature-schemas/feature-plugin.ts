import { z } from 'zod'
import { safeLabel } from './feature-shared.js'

export const pluginBundleTextSchema = z.union([
  z.string().max(4_096),
  z
    .object({ en: z.string().max(4_096) })
    .catchall(z.string().max(4_096))
    .superRefine((value, context) => {
      const entries = Object.entries(value)
      if (entries.length > 16 || !entries.every(([locale]) => /^[A-Za-z0-9-]{1,32}$/u.test(locale)))
        context.addIssue({ code: 'custom', message: 'Localized bundle text has invalid locale keys.' })
    }),
])
export const pluginIconDataUrlSchema = z
  .string()
  .max(262_144)
  .regex(/^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/u)

export const pluginMetadataSchema = z
  .object({
    title: pluginBundleTextSchema.optional(),
    description: pluginBundleTextSchema.optional(),
    icon: pluginIconDataUrlSchema.optional(),
  })
  .strict()
export const pluginRegistryUrlSchema = z
  .string()
  .max(2_048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value)
      return (
        (url.protocol === 'http:' || url.protocol === 'https:') &&
        url.username === '' &&
        url.password === '' &&
        url.search === '' &&
        url.hash === ''
      )
    } catch {
      return false
    }
  }, 'Registry URLs cannot contain credentials or query data.')
export const pluginRegistrySchema = z.union([z.literal(null), pluginRegistryUrlSchema])
export const pluginBundleErrorCodeSchema = z.enum([
  'management-required',
  'unaddressable',
  'unknown-plugin',
  'invalid-spec',
  'already-installed',
  'ambiguous-install',
  'not-bundle',
  'not-removable',
  'stop-profile',
  'bundle-in-use',
  'stale-approval',
  'incompatible-version',
  'unsupported-platform',
  'unexpected-package',
  'hmr-conflict',
  'operation-error',
])
export const managedPluginEntrySchema = z
  .object({
    entryId: safeLabel,
    moduleName: safeLabel,
    meta: pluginMetadataSchema.optional(),
    enabled: z.boolean(),
    fiberPhase: z.enum(['pending', 'loading', 'active', 'failed', 'unloading']).nullable(),
    readOnlyReason: z.enum(['management-required', 'unaddressable']).optional(),
  })
  .strict()
export const pluginBundleRowSchema = z
  .object({
    rowId: safeLabel,
    moduleName: safeLabel,
    meta: pluginMetadataSchema.optional(),
    entryId: safeLabel.optional(),
  })
  .strict()
export const managedPluginBundleSchema = z
  .object({
    name: safeLabel,
    version: z.string().max(128).optional(),
    title: pluginBundleTextSchema.optional(),
    description: pluginBundleTextSchema.optional(),
    icon: pluginIconDataUrlSchema.optional(),
    enabled: z.boolean(),
    installed: z.boolean(),
    sourceId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    official: z.boolean().optional(),
    availability: z.enum(['installation', 'profile', 'missing']).optional(),
    installable: z.boolean().optional(),
    targetVersion: z.string().min(1).max(128).optional(),
    optional: z.boolean(),
    removable: z.boolean(),
    update: z.enum(['registry', 'git']).optional(),
    readOnlyReason: z.enum(['management-required', 'unaddressable']).optional(),
    errorCode: pluginBundleErrorCodeSchema.optional(),
    rows: z.array(pluginBundleRowSchema).max(2_000),
    overrides: z.array(safeLabel).max(2_000),
  })
  .strict()
export const pluginBundleChangeResultSchema = z
  .object({
    name: safeLabel,
    changed: z.boolean(),
    application: z.enum(['applied', 'restart-required', 'overridden', 'failed', 'cancelled']),
    restartReason: z
      .enum(['no-hmr', 'package-moved', 'host-module', 'unmanaged-plugin', 'module-comparison'])
      .optional(),
    enabled: z.boolean().optional(),
    stage: z.enum(['install', 'enable', 'remove']).optional(),
    errorCode: pluginBundleErrorCodeSchema.optional(),
    missingLocalDependency: z
      .string()
      .regex(/^dsh-[a-z0-9][a-z0-9._-]{0,209}$/u)
      .nullable()
      .optional(),
    failureKind: z
      .enum([
        'pnpm-missing',
        'timeout',
        'not-found',
        'no-matching-version',
        'network',
        'disk-full',
        'permission',
        'build-blocked',
        'integrity',
        'unknown',
      ])
      .optional(),
    failedAt: z.enum(['registry', 'spec-host']).optional(),
    bundle: safeLabel.optional(),
    version: z
      .string()
      .min(1)
      .max(128)
      .regex(
        /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|[0-9A-Za-z-]*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u,
      )
      .optional(),
    pendingBuilds: z.array(safeLabel).max(256).optional(),
  })
  .strict()
export const pluginInspectionSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('accepted'),
      kind: z.enum(['registry', 'path', 'git', 'tarball']),
      name: safeLabel.optional(),
      version: z.string().max(128).optional(),
      description: z.string().max(4_096).optional(),
      bundle: z.boolean().nullable(),
      registry: pluginRegistrySchema,
      host: z.string().max(255).optional(),
    })
    .strict(),
  z
    .object({
      status: z.literal('refused'),
      problem: z.enum([
        'invalid-spec',
        'already-installed',
        'not-found',
        'not-a-package',
        'not-a-bundle',
        'network',
        'unknown',
      ]),
      registries: z.array(pluginRegistrySchema).max(64).optional(),
    })
    .strict(),
])
export const pluginRegistriesSchema = z
  .object({
    registry: pluginRegistrySchema,
    fallbackRegistries: z.array(pluginRegistryUrlSchema).max(64),
    resolved: pluginRegistrySchema,
  })
  .strict()

export const pluginBundleVersionSchema = z
  .object({
    version: z.string().min(1).max(128),
    publishedAt: z.string().min(1).max(64).optional(),
    tags: z.array(z.string().min(1).max(64)).max(32),
    prerelease: z.boolean(),
    deprecated: z.string().max(1_024).optional(),
  })
  .strict()

export const pluginBundleVersionListSchema = z.discriminatedUnion('status', [
  z
    .object({
      status: z.literal('listed'),
      installed: z.string().min(1).max(128),
      registry: pluginRegistrySchema,
      versions: z.array(pluginBundleVersionSchema).max(128),
      omitted: z.number().int().min(0).max(100_000),
    })
    .strict(),
  z
    .object({
      status: z.literal('refused'),
      problem: z.enum(['not-updatable', 'not-found', 'network', 'unknown']),
    })
    .strict(),
])

export const pluginBundleUpdateResultSchema = z
  .object({
    from: z.string().max(128),
    to: z.string().min(1).max(128),
    step: z.enum(['check', 'remove', 'install']),
    result: pluginBundleChangeResultSchema,
    restore: pluginBundleChangeResultSchema.optional(),
  })
  .strict()

export const pluginMarketSortSchema = z.enum(['popular', 'stars', 'updated', 'name'])

export const pluginMarketCategorySchema = z
  .object({
    id: safeLabel,
    label: pluginBundleTextSchema,
    count: z.number().int().min(0).max(1_000_000),
  })
  .strict()

const safeHttpsUrlSchema = z
  .string()
  .max(2_048)
  .url()
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'https:' && url.username === '' && url.password === ''
    } catch {
      return false
    }
  }, 'Marketplace links must use HTTPS without embedded credentials.')

export const pluginMarketItemSchema = z
  .object({
    avatarId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    iconId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    name: safeLabel,
    title: pluginBundleTextSchema,
    description: pluginBundleTextSchema.optional(),
    version: z.string().max(128).optional(),
    author: z.string().max(128).optional(),
    category: safeLabel.optional(),
    labels: z.array(z.string().min(1).max(64)).max(8),
    downloads: z.number().int().min(0).max(1_000_000_000).optional(),
    stars: z.number().int().min(0).max(100_000_000).optional(),
    updatedAt: z.string().max(64).optional(),
    installSpec: z.string().min(1).max(512),
    sourceId: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    homepageUrl: safeHttpsUrlSchema.optional(),
  })
  .strict()

export const pluginMarketSearchResultSchema = z
  .object({
    available: z.boolean(),
    total: z.number().int().min(0).max(1_000_000),
    refreshing: z.boolean().optional(),
    totalCatalog: z.number().int().min(0).max(1_000_000),
    categories: z.array(pluginMarketCategorySchema).max(64),
    items: z.array(pluginMarketItemSchema).max(100),
    nextOffset: z.number().int().min(0).max(1_000_000).optional(),
    fetchedAt: z.string().max(64).optional(),
    error: z.enum(['network', 'unavailable']).optional(),
  })
  .strict()
