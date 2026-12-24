// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { GoalsTasksStrip } from './GoalsTasksStrip.js'

afterEach(cleanup)

it('hides collapsed goal controls and restores focus when Escape dismisses them', () => {
  const { container } = render(
    <GoalsTasksStrip
      goals={[{ id: 'g1', title: 'Objective', status: 'in-progress' }]}
      todos={[]}
      onClearGoal={vi.fn()}
    />,
  )
  const trigger = screen.getByRole('button', { name: 'Expand goals and tasks' })
  const panel = container.querySelector<HTMLElement>('.dsh-goals-tasks__disclosure')!
  expect(panel.hidden).toBe(true)
  expect(trigger.getAttribute('aria-controls')).toBe(panel.id)
  expect(screen.queryAllByRole('button')).toHaveLength(1)
  fireEvent.click(trigger)
  expect(panel.hidden).toBe(false)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(panel.hidden).toBe(true)
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(trigger)
  fireEvent.pointerDown(document.body)
  expect(panel.hidden).toBe(true)
})

it('bounds the open popup to the viewport and exposes the complete active goal title', () => {
  const title = '为顶部目标浮层保留完整目标标题，提高最大高度并让内容在视口可用空间内滚动，避免两行截断。'
  const { container } = render(
    <GoalsTasksStrip goals={[{ id: 'g1', title, status: 'in-progress' }]} todos={[]} />,
  )
  const trigger = screen.getByRole('button', { name: 'Expand goals and tasks' })
  const panel = container.querySelector<HTMLElement>('.dsh-goals-tasks__disclosure')!
  fireEvent.click(trigger)
  expect(panel.hidden).toBe(false)
  expect(panel.style.getPropertyValue('--dsh-menu-available-height')).not.toBe('')
  const activeTitle = container.querySelector<HTMLElement>('.dsh-goal-bar__title')
  expect(activeTitle?.textContent).toBe(title)
  expect(activeTitle?.getAttribute('title')).toBe(title)
})
