import { useLayoutEffect, useReducer, useRef, type ReactElement, type ReactNode } from 'react'

interface DisclosureState {
  readonly open: boolean
  readonly step: number
  readonly moving: boolean
  readonly children: ReactNode
}

type DisclosureAction =
  | { readonly type: 'sync'; readonly open: boolean; readonly children: ReactNode }
  | { readonly type: 'finish'; readonly step: number }

function disclosureReducer(state: DisclosureState, action: DisclosureAction): DisclosureState {
  if (action.type === 'finish') {
    return action.step === state.step
      ? { ...state, moving: false, children: state.open ? state.children : null }
      : state
  }
  if (state.open === action.open) return { ...state, children: action.children }
  return {
    open: action.open,
    step: state.step + 1,
    moving: true,
    children: action.open ? action.children : state.children,
  }
}

/** Keep the last open content through the height transition, then dispose of its draft. */
export function SettingsDisclosure(props: {
  readonly id: string
  readonly open: boolean
  readonly children: ReactNode
  readonly onOpened?: () => void
}): ReactElement {
  const { id, open, children, onOpened } = props
  const panel = useRef<HTMLDivElement>(null)
  const [state, dispatch] = useReducer(disclosureReducer, {
    open,
    step: 0,
    moving: false,
    children: open ? children : null,
  })
  if (state.open !== open || (open && state.children !== children)) {
    dispatch({ type: 'sync', open, children })
  }
  const { step, moving } = state

  useLayoutEffect(() => {
    const element = panel.current
    if (!moving || element === null) return
    const finish = (): void => dispatch({ type: 'finish', step })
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
  }, [moving, step])

  useLayoutEffect(() => {
    if (open && !moving) onOpened?.()
  }, [moving, onOpened, open])

  return (
    <div
      ref={panel}
      id={id}
      className="dsh-disclosure dsh-settings__disclosure"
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
