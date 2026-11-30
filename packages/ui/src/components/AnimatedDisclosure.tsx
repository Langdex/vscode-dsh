import { useLayoutEffect, useReducer, useRef, type ReactElement, type ReactNode } from 'react'

interface DisclosureState {
  readonly open: boolean
  readonly step: number
  readonly moving: boolean
  readonly children: ReactNode
}

type DisclosureAction =
  | { readonly type: 'sync'; readonly open: boolean; readonly children: ReactNode }
  | { readonly type: 'finish'; readonly step: number; readonly keepClosedContent: boolean }

function disclosureReducer(state: DisclosureState, action: DisclosureAction): DisclosureState {
  if (action.type === 'finish') {
    if (action.step !== state.step) return state
    return {
      ...state,
      moving: false,
      children: state.open || action.keepClosedContent ? state.children : null,
    }
  }
  if (state.open === action.open) return { ...state, children: action.children }
  return {
    open: action.open,
    step: state.step + 1,
    moving: true,
    children: action.open ? action.children : state.children,
  }
}

/**
 * Keep the closing content through the height transition without leaving it
 * interactive. Collapsed content is dropped once the transition ends unless
 * `keepClosedContent` is set, which suits panels that show a collapsed preview.
 */
export function AnimatedDisclosure(props: {
  readonly id?: string
  readonly open: boolean
  readonly className?: string | undefined
  readonly children: ReactNode
  readonly keepClosedContent?: boolean | undefined
  readonly onOpened?: (() => void) | undefined
  readonly onClosed?: (() => void) | undefined
}): ReactElement {
  const { id, open, className, children, onOpened, onClosed } = props
  const keepClosedContent = props.keepClosedContent === true
  const panel = useRef<HTMLDivElement>(null)
  const [state, dispatch] = useReducer(disclosureReducer, {
    open,
    step: 0,
    moving: false,
    children: open || keepClosedContent ? children : null,
  })
  const canUpdateChildren = open || (keepClosedContent && !state.moving)
  if (state.open !== open || (canUpdateChildren && state.children !== children)) {
    dispatch({ type: 'sync', open, children })
  }
  const { step, moving } = state

  useLayoutEffect(() => {
    const element = panel.current
    if (!moving || element === null) return
    const finish = (): void => dispatch({ type: 'finish', step, keepClosedContent })
    const animations = element.getAnimations?.()
    if (animations !== undefined) {
      if (animations.length === 0) {
        finish()
        return
      }
      let observing = true
      void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
        if (observing) finish()
      })
      return () => {
        observing = false
      }
    }
    const duration = window.getComputedStyle(element).transitionDuration
    const milliseconds = Number.parseFloat(duration) * (duration.endsWith('ms') ? 1 : 1000)
    if (!(milliseconds > 0)) {
      finish()
      return
    }
    const timeout = window.setTimeout(finish, milliseconds)
    return () => window.clearTimeout(timeout)
  }, [keepClosedContent, moving, step])

  useLayoutEffect(() => {
    if (open && !moving) onOpened?.()
  }, [moving, onOpened, open])

  useLayoutEffect(() => {
    if (!open && !moving && step > 0) onClosed?.()
  }, [moving, onClosed, open, step])

  return (
    <div
      ref={panel}
      id={id}
      className={`dsh-disclosure${className === undefined ? '' : ` ${className}`}`}
      data-open={open}
      data-moving={moving}
      aria-hidden={!open || undefined}
      inert={!open}
    >
      <div key={open ? step : step - 1} className="dsh-disclosure__inner">
        {state.children}
      </div>
    </div>
  )
}
