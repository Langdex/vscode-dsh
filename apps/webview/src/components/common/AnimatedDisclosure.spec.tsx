// @vitest-environment jsdom

import { act, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { AnimatedDisclosure } from './AnimatedDisclosure.js'

it('keeps the expanded content until closing finishes, then shows the latest closed content', async () => {
  const { container, rerender } = render(
    <AnimatedDisclosure id="panel" open keepClosedContent>
      <p>Full reasoning</p>
    </AnimatedDisclosure>,
  )
  const panel = container.querySelector<HTMLDivElement>('#panel')!
  let finishTransition!: () => void
  const transition = new Promise<void>((resolve) => {
    finishTransition = resolve
  })
  Object.defineProperty(panel, 'getAnimations', {
    value: () => [{ finished: transition }],
  })

  rerender(
    <AnimatedDisclosure id="panel" open={false} keepClosedContent>
      <p>Preview</p>
    </AnimatedDisclosure>,
  )
  expect(panel.dataset.moving).toBe('true')
  expect(panel.hasAttribute('inert')).toBe(true)
  expect(panel.textContent).toBe('Full reasoning')

  rerender(
    <AnimatedDisclosure id="panel" open={false} keepClosedContent>
      <p>Updated preview</p>
    </AnimatedDisclosure>,
  )
  expect(panel.textContent).toBe('Full reasoning')

  await act(async () => {
    finishTransition()
    await transition
  })
  expect(panel.dataset.moving).toBe('false')
  expect(panel.textContent).toBe('Updated preview')
})
