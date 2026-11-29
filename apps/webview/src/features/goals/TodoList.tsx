import { memo, useId, useMemo, useState, type ReactElement } from 'react'
import type { TodoView } from '@dsh-vscode/domain'
import { ContentFlow } from '../../components/common/ContentFlow.js'
import { useI18n, type Translate } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

export interface TodoListProps {
  readonly todos: readonly TodoView[]
}

/** Current task progress in the conversation toolbar. */
export const TodoList = memo(function TodoList({ todos }: TodoListProps): ReactElement | null {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const listId = useId()
  const { completed, current } = useMemo(() => summarizeTodos(todos), [todos])
  if (todos.length === 0) return null
  return (
    <section
      className="dsh-todo-list"
      aria-label={t('todo.aria')}
      onClick={(event) => {
        // Clicking the surrounding padding is equivalent to clicking the header.
        if (event.target === event.currentTarget) setOpen((currentOpen) => !currentOpen)
      }}
    >
      <button
        className="dsh-todo-list__toggle"
        type="button"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={open ? t('todo.collapse') : t('todo.expand')}
        onClick={() => setOpen((currentOpen) => !currentOpen)}
      >
        <span className="dsh-todo-list__heading">
          <Icon name="list" />
          <strong>{t('todo.title')}</strong>
        </span>
        <span className="dsh-todo-list__progress" role="status">
          {t('todo.progress', { completed, total: todos.length })}
        </span>
        <span className="dsh-todo-list__chevron" aria-hidden="true">
          <Icon name="chevron-down" />
        </span>
        {open || current === undefined ? null : (
          <span className={`dsh-todo-list__item dsh-todo-list__item--${current.status}`}>
            <TodoStateIcon status={current.status} />
            <ContentFlow as="span" variant="truncate" title={current.content}>
              {current.content}
            </ContentFlow>
            <span className="dsh-todo-list__status">{t(`todo.status.${current.status}`)}</span>
          </span>
        )}
      </button>
      <div className="dsh-disclosure dsh-todo-list__disclosure" data-open={open} id={listId}>
        <div className="dsh-disclosure__inner">
          <TodoItems todos={todos} t={t} hidden={!open} />
        </div>
      </div>
    </section>
  )
})

export function TodoItems(props: {
  readonly todos: readonly TodoView[]
  readonly t: Translate
  readonly hidden?: boolean
}): ReactElement {
  return (
    <ol className="dsh-todo-list__items" aria-hidden={props.hidden}>
      {props.todos.map((todo) => (
        <li className={`dsh-todo-list__item dsh-todo-list__item--${todo.status}`} key={todo.id}>
          <TodoStateIcon status={todo.status} />
          <ContentFlow as="span" className="dsh-todo-list__content" variant="preserve-breaks">
            {todo.content}
          </ContentFlow>
          <span className="dsh-todo-list__status">{props.t(`todo.status.${todo.status}`)}</span>
        </li>
      ))}
    </ol>
  )
}

interface TodoSummary {
  readonly completed: number
  readonly current: TodoView | undefined
}

function summarizeTodos(todos: readonly TodoView[]): TodoSummary {
  let completed = 0
  let firstInProgress: TodoView | undefined
  let firstPending: TodoView | undefined

  for (const todo of todos) {
    if (todo.status === 'completed') {
      completed += 1
    } else if (todo.status === 'in-progress') {
      firstInProgress ??= todo
    } else {
      firstPending ??= todo
    }
  }

  return {
    completed,
    current: firstInProgress ?? firstPending,
  }
}

function TodoStateIcon({ status }: { readonly status: TodoView['status'] }): ReactElement {
  return (
    <span className={`dsh-todo-list__state-icon dsh-todo-list__state-icon--${status}`} aria-hidden="true">
      {status === 'completed' ? (
        <Icon name="check" />
      ) : status === 'in-progress' ? (
        <Icon name="play" />
      ) : (
        <span className="dsh-todo-list__pending-dot" />
      )}
    </span>
  )
}
