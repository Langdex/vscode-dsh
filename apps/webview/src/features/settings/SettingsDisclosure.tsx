import type { ReactElement, ReactNode } from 'react'
import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'

/** Settings' disclosure retains the established class hooks and draft reset behavior. */
export function SettingsDisclosure(props: {
  readonly id: string
  readonly open: boolean
  readonly children: ReactNode
  readonly onOpened?: (() => void) | undefined
}): ReactElement {
  return (
    <AnimatedDisclosure
      id={props.id}
      open={props.open}
      className="dsh-settings__disclosure"
      onOpened={props.onOpened}
    >
      {props.children}
    </AnimatedDisclosure>
  )
}
