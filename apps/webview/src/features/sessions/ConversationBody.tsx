import { Component, createRef, type ReactElement, type ReactNode } from 'react'
import { motionScale, subscribeToMotion } from '../../app/motion.js'

interface ConversationBodyProps {
  readonly posture: 'draft' | 'session' | undefined
  readonly children: ReactNode
  readonly statistics?: ReactNode
}

interface ConversationSnapshot {
  readonly composerTop: number | undefined
  readonly greeting: { readonly element: HTMLElement; readonly bounds: DOMRect } | undefined
}

/** Bridge the visual handoff while React swaps the draft and session controls. */
export class ConversationBody extends Component<ConversationBodyProps, object, ConversationSnapshot | null> {
  private readonly body = createRef<HTMLElement>()
  private movement: Animation | undefined
  private greetingExit: Animation | undefined
  private unsubscribe: (() => void) | undefined

  override componentDidMount(): void {
    this.unsubscribe = subscribeToMotion(() => {
      if (motionScale() === 0) this.cancelMotion()
    })
  }

  override getSnapshotBeforeUpdate(previous: ConversationBodyProps): ConversationSnapshot | null {
    if (
      previous.posture === undefined ||
      this.props.posture === undefined ||
      previous.posture === this.props.posture ||
      motionScale() === 0
    )
      return null
    const greeting =
      previous.posture === 'draft'
        ? this.body.current?.querySelector<HTMLElement>('.dsh-conversation > .dsh-new-chat')
        : undefined
    return {
      composerTop: this.composer()?.getBoundingClientRect().top,
      // React may reuse the greeting node for incoming content in this commit.
      greeting: greeting
        ? { element: greeting.cloneNode(true) as HTMLElement, bounds: greeting.getBoundingClientRect() }
        : undefined,
    }
  }

  override componentDidUpdate(
    previous: ConversationBodyProps,
    _state: object,
    snapshot: ConversationSnapshot | null,
  ): void {
    if (previous.posture === this.props.posture) return
    this.cancelMotion()
    if (snapshot === null) return
    if (snapshot.greeting !== undefined) this.fadeGreeting(snapshot.greeting)
    const composer = this.composer()
    if (snapshot.composerTop === undefined || !composer || typeof composer.animate !== 'function') return
    const offset = snapshot.composerTop - composer.getBoundingClientRect().top
    if (Math.abs(offset) < 1) return

    const style = getComputedStyle(composer)
    const duration = Number.parseFloat(style.getPropertyValue('--dsh-motion-base-slow')) * motionScale()
    if (!(duration > 0)) return
    // A relative inset keeps fixed-position composer popups anchored to the viewport.
    this.movement = composer.animate([{ top: `${offset}px` }, { top: '0px' }], {
      duration,
      easing: 'ease-in-out',
      fill: 'backwards',
    })
  }

  override componentWillUnmount(): void {
    this.unsubscribe?.()
    this.cancelMotion()
  }

  override render(): ReactElement {
    return (
      <section className="dsh-app__body" ref={this.body}>
        {this.props.children}
        <div className="dsh-conversation-stats">
          <div className="dsh-conversation-stats__clip">
            {this.props.statistics === undefined ? null : (
              <div className="dsh-composer__status">{this.props.statistics}</div>
            )}
          </div>
        </div>
      </section>
    )
  }

  private composer(): HTMLFormElement | null {
    return (
      this.body.current?.querySelector<HTMLFormElement>('.dsh-compose-area > .dsh-unified-composer') ?? null
    )
  }

  private cancelMotion(): void {
    this.movement?.cancel()
    this.movement = undefined
    this.greetingExit?.cancel()
    this.greetingExit = undefined
  }

  private fadeGreeting({ element: ghost, bounds }: NonNullable<ConversationSnapshot['greeting']>): void {
    const conversation = this.body.current?.querySelector<HTMLElement>('.dsh-conversation')
    if (!conversation || typeof conversation.animate !== 'function') return
    const duration =
      Number.parseFloat(getComputedStyle(conversation).getPropertyValue('--dsh-motion-base-standard')) *
      motionScale()
    if (!(duration > 0)) return
    // The greeting is static text and an icon. Keep a paint-only copy for the exit.
    ghost.classList.add('dsh-new-chat--leaving')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.inert = true
    const frame = conversation.getBoundingClientRect()
    ghost.style.left = `${bounds.left - frame.left + conversation.scrollLeft}px`
    ghost.style.top = `${bounds.top - frame.top + conversation.scrollTop}px`
    ghost.style.width = `${bounds.width}px`
    ghost.style.height = `${bounds.height}px`
    conversation.append(ghost)
    const exit = ghost.animate(
      [
        { opacity: 1, transform: 'translateY(0)' },
        { opacity: 0, transform: 'translateY(-16px)' },
      ],
      { duration, easing: 'ease-in-out', fill: 'both' },
    )
    this.greetingExit = exit
    const remove = (): void => {
      ghost.remove()
      if (this.greetingExit === exit) this.greetingExit = undefined
    }
    void exit.finished.then(remove, remove)
  }
}
