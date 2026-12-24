import type { TokenUsage, TokenUsageRoute } from '@dsh-vscode/domain'

import type { TurnTokenUsage, TurnUsageTracking } from './nodes.js'

export function completeTurnUsage(tracking: TurnUsageTracking | undefined): TurnTokenUsage | undefined {
  if (
    tracking === undefined ||
    !tracking.turnStarted ||
    tracking.invalid ||
    tracking.active !== undefined ||
    tracking.attempts.length === 0
  )
    return undefined
  const attempts = tracking.attempts.map(normalizeUsageAttempt)
  if (attempts.some((attempt) => attempt === undefined)) return undefined
  const completeAttempts = attempts as readonly NormalizedUsageAttempt[]
  const inputTokens = safeTokenSum(completeAttempts.map((item) => item.inputTokens))
  const outputTokens = safeTokenSum(completeAttempts.map((item) => item.outputTokens))
  const totalTokens = safeTokenSum(completeAttempts.map((item) => item.totalTokens))
  if (inputTokens === undefined || outputTokens === undefined || totalTokens === undefined) return undefined
  const cacheReadTokens = safeOptionalTokenSum(completeAttempts.map((item) => item.cacheReadTokens))
  const cacheWriteTokens = safeOptionalTokenSum(completeAttempts.map((item) => item.cacheWriteTokens))
  const reasoningTokens = safeOptionalTokenSum(completeAttempts.map((item) => item.reasoningTokens))
  const routes = attributedRoutes(completeAttempts)
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(routes === undefined ? {} : { routes }),
  }
}

/** A Turn names its routes only when every contributing attempt names one. */
function attributedRoutes(
  attempts: readonly NormalizedUsageAttempt[],
): readonly TokenUsageRoute[] | undefined {
  if (attempts.some((attempt) => attempt.route === undefined)) return undefined
  const routes = new Map<string, TokenUsageRoute>()
  for (const attempt of attempts) {
    const route = attempt.route
    if (route === undefined) return undefined
    const key = `${route.provider}\u0000${route.model}`
    if (!routes.has(key)) routes.set(key, route)
  }
  return routes.size === 0 ? undefined : [...routes.values()]
}

interface NormalizedUsageAttempt {
  readonly inputTokens: number
  readonly outputTokens: number
  readonly totalTokens: number
  readonly cacheReadTokens?: number
  readonly cacheWriteTokens?: number
  readonly reasoningTokens?: number
  readonly route?: TokenUsageRoute
}

function normalizeUsageAttempt(
  usage: TokenUsage & { readonly route?: TokenUsageRoute },
): NormalizedUsageAttempt | undefined {
  const {
    inputTokens,
    outputTokens,
    totalTokens,
    cacheReadTokens,
    cacheWriteTokens,
    reasoningTokens,
    route,
  } = usage
  if (!isTokenCount(inputTokens) || !isTokenCount(outputTokens)) return undefined
  if (cacheReadTokens !== undefined && !isTokenCount(cacheReadTokens)) return undefined
  if (cacheWriteTokens !== undefined && !isTokenCount(cacheWriteTokens)) return undefined
  if (reasoningTokens !== undefined && (!isTokenCount(reasoningTokens) || reasoningTokens > outputTokens))
    return undefined
  const knownPrompt = safeTokenSum([
    inputTokens,
    ...(cacheReadTokens === undefined ? [] : [cacheReadTokens]),
    ...(cacheWriteTokens === undefined ? [] : [cacheWriteTokens]),
  ])
  if (knownPrompt === undefined) return undefined
  let exactTotal: number
  if (totalTokens !== undefined) {
    if (!isTokenCount(totalTokens)) return undefined
    const exactPrompt = totalTokens - outputTokens
    if (!isTokenCount(exactPrompt) || exactPrompt < knownPrompt) return undefined
    if (cacheReadTokens !== undefined && cacheWriteTokens !== undefined && exactPrompt !== knownPrompt)
      return undefined
    exactTotal = totalTokens
  } else {
    if (cacheReadTokens === undefined || cacheWriteTokens === undefined) return undefined
    const derivedTotal = safeTokenSum([knownPrompt, outputTokens])
    if (derivedTotal === undefined) return undefined
    exactTotal = derivedTotal
  }
  const normalizedRoute = normalizeRoute(route)
  return {
    inputTokens,
    outputTokens,
    totalTokens: exactTotal,
    ...(cacheReadTokens === undefined ? {} : { cacheReadTokens }),
    ...(cacheWriteTokens === undefined ? {} : { cacheWriteTokens }),
    ...(reasoningTokens === undefined ? {} : { reasoningTokens }),
    ...(normalizedRoute === undefined ? {} : { route: normalizedRoute }),
  }
}

function normalizeRoute(route: TokenUsageRoute | undefined): TokenUsageRoute | undefined {
  if (route === undefined) return undefined
  const { provider, model } = route
  if (
    typeof provider !== 'string' ||
    provider.trim() === '' ||
    typeof model !== 'string' ||
    model.trim() === ''
  )
    return undefined
  return { provider, model }
}

function isTokenCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

function safeTokenSum(values: readonly number[]): number | undefined {
  let total = 0
  for (const value of values) {
    if (!Number.isSafeInteger(value) || value < 0) return undefined
    total += value
    if (!Number.isSafeInteger(total)) return undefined
  }
  return total
}

function safeOptionalTokenSum(values: readonly (number | undefined)[]): number | undefined {
  if (values.some((value) => value === undefined)) return undefined
  return safeTokenSum(values as readonly number[])
}
