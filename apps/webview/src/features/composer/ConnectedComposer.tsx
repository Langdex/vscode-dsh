import { Composer, type ComposerProps } from './Composer.js'
import type { ContextTelemetry } from './ContextMeter.js'
import { computeMessageCategoryWeights } from './context-breakdown.js'
import { billedInputTokens, cacheHitPercent } from '@dsh-vscode/timeline'
import {
  readContextPressure,
  readSessionStatsProjection,
  readTokenUsageProjection,
} from '../../app/session-metrics.js'
import {
  removeDraftQuotes,
  selectDraftKey,
  setDraft,
  useDraftQuotes,
  useDraftValue,
} from '../../app/draft-store.js'
import { memo, useCallback, type ReactElement } from 'react'
import { isInjectedUserTimelineNode } from '../chat/timeline-user-text-facts.js'
import type { AppState, AppStore } from '../../app/store.js'
import {
  sameShallowSelection,
  useAppStoreSelector,
  type AppStateSource,
} from '../../app/useAppStoreSelector.js'
import {
  selectGlobalComposerModels,
  selectSessionComposerModels,
  type ComposerModelDirectory,
} from '../../app/store/model-directory-state.js'

type ConnectedComposerProps = Omit<
  ComposerProps,
  | 'draft'
  | 'onDraftChange'
  | 'quotes'
  | 'onRemoveQuote'
  | 'onModelRetry'
  | 'readPromptHistory'
  | 'readContextTelemetry'
  | keyof ComposerModelDirectory
> & {
  readonly store: AppStateSource & Pick<AppStore, 'refreshSessionModels'>
  readonly modelScope: 'global' | 'session'
}

const selectGlobalComposer = (
  state: AppState,
): ComposerModelDirectory & { draftKey: string | undefined } => ({
  ...selectGlobalComposerModels(state),
  draftKey: selectDraftKey(state),
})

const selectSessionComposer = (state: AppState): ReturnType<typeof selectGlobalComposer> => ({
  ...selectSessionComposerModels(state),
  draftKey: selectDraftKey(state),
})

/**
 * Draft edits and model directory reads subscribe here, keeping their render
 * lifecycle inside the composer rather than the page shell.
 */
export const ConnectedComposer = memo(function ConnectedComposer({
  store,
  modelScope,
  ...props
}: ConnectedComposerProps): ReactElement {
  const { draftKey, ...directory } = useAppStoreSelector(
    store,
    modelScope === 'session' ? selectSessionComposer : selectGlobalComposer,
    sameShallowSelection,
  )
  const draft = useDraftValue(draftKey)
  const quotes = useDraftQuotes(draftKey)
  const retryModels = useCallback((): void => {
    // The picker already states the failure; a second page banner would repeat it.
    void store.refreshSessionModels().catch(() => undefined)
  }, [store])
  const readPromptHistory = useCallback((): readonly string[] => {
    // Read on demand so streaming patches don't make the composer scan the transcript.
    const { activeSessionId, timeline } = store.getState()
    if (modelScope !== 'session' || activeSessionId === undefined || timeline.sessionId !== activeSessionId)
      return []
    const prompts: string[] = []
    for (let index = timeline.nodes.length - 1; index >= 0 && prompts.length < 100; index -= 1) {
      const node = timeline.nodes[index]
      if (
        node?.kind === 'user-message' &&
        !node.id.startsWith('optimistic:') &&
        !isInjectedUserTimelineNode(node) &&
        node.markdown.trim() !== '' &&
        prompts[prompts.length - 1] !== node.markdown
      )
        prompts.push(node.markdown)
    }
    return prompts
  }, [modelScope, store])
  const readContextTelemetry = useCallback((): ContextTelemetry | undefined => {
    const { activeSessionId, projections, timeline } = store.getState()
    if (modelScope !== 'session' || activeSessionId === undefined) return undefined
    const sessionProjection = projections[activeSessionId]
    const stats = readSessionStatsProjection(sessionProjection?.sessionStats)
    const usage =
      readTokenUsageProjection(sessionProjection?.tokenUsage) ??
      (timeline.sessionId === activeSessionId ? timeline.tokenUsage : undefined)
    const pressure = readContextPressure(sessionProjection?.contextPressure)
    const hitPercent = usage === undefined ? undefined : (cacheHitPercent(usage) ?? undefined)
    const decodeTokensPerSecond =
      stats !== undefined && stats.decodeMs > 0 && stats.decodeTokens > 0
        ? stats.decodeTokens / (stats.decodeMs / 1_000)
        : undefined
    const trendPoints: number[] = []
    if (timeline.sessionId === activeSessionId) {
      for (const node of timeline.nodes) {
        if (node.kind !== 'assistant-message' || node.usage === undefined) continue
        const promptSize = billedInputTokens(node.usage)
        if (promptSize > 0) trendPoints.push(promptSize)
      }
    }
    const boundedTrend = trendPoints.length > 60 ? trendPoints.slice(-60) : trendPoints
    const messageWeights =
      timeline.sessionId === activeSessionId ? computeMessageCategoryWeights(timeline.nodes) : undefined
    const turns =
      stats?.turns ??
      (timeline.sessionId === activeSessionId
        ? timeline.nodes.filter((node) => node.kind === 'user-message').length
        : undefined)
    const steps =
      stats?.steps ??
      (timeline.sessionId === activeSessionId
        ? timeline.nodes.filter((node) => node.kind === 'assistant-message').length
        : undefined)
    if (
      turns === undefined &&
      steps === undefined &&
      hitPercent === undefined &&
      usage === undefined &&
      pressure?.pressureTokens === undefined &&
      decodeTokensPerSecond === undefined &&
      boundedTrend.length === 0 &&
      messageWeights === undefined
    )
      return undefined
    return {
      ...(turns === undefined ? {} : { turns }),
      ...(steps === undefined ? {} : { steps }),
      ...(hitPercent === undefined ? {} : { cacheHitPercent: hitPercent }),
      ...(usage === undefined ? {} : { usage }),
      ...(pressure?.pressureTokens === undefined ? {} : { pressureTokens: pressure.pressureTokens }),
      ...(decodeTokensPerSecond === undefined ? {} : { decodeTokensPerSecond }),
      ...(boundedTrend.length === 0 ? {} : { trendPoints: boundedTrend }),
      ...(messageWeights === undefined ? {} : { messageWeights }),
    }
  }, [modelScope, store])
  return (
    <Composer
      key={draftKey}
      {...props}
      {...directory}
      draft={draft}
      quotes={quotes}
      onRemoveQuote={(id) => removeDraftQuotes(draftKey, [id])}
      onDraftChange={(action) => setDraft(draftKey, action)}
      readPromptHistory={readPromptHistory}
      readContextTelemetry={readContextTelemetry}
      {...(modelScope === 'session' ? { onModelRetry: retryModels } : {})}
    />
  )
})
