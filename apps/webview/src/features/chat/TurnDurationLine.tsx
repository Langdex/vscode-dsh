import type { ReactElement } from 'react'
import type { TimelineNodeRenderContext } from './timeline-shared.js'
import { turnDurationLabel } from './timeline-labels.js'

/**
 * Settled timing above a transcript row. A folded Turn moves the same fact into
 * its finished header instead, so only the unfoldable rows keep this line.
 */
export function TurnDurationLine(props: {
  readonly durationMs?: number | undefined
  readonly interrupted: boolean
  readonly t: TimelineNodeRenderContext['t']
}): ReactElement | null {
  const { durationMs, interrupted, t } = props
  if (durationMs === undefined && !interrupted) return null
  return (
    <div className="dsh-timeline__turn-duration">
      {durationMs === undefined ? null : turnDurationLabel(durationMs, t)}
      {durationMs !== undefined && interrupted ? <span aria-hidden="true"> · </span> : null}
      {interrupted ? <span>{t('timeline.interrupted')}</span> : null}
    </div>
  )
}
