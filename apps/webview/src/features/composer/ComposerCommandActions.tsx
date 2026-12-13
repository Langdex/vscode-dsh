import { useCallback, useId, useMemo, useRef, useState, type ReactElement } from 'react'
import type { DynamicCommand } from '@dsh-vscode/domain'

import { AnimatedDisclosure } from '../../components/common/AnimatedDisclosure.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'
import { commandIconName, fuzzyMatchIndices, renderHighlightedName } from '../commands/CommandPalette.js'

export interface ComposerCommandActionsProps {
  readonly commands: readonly DynamicCommand[]
  readonly disabled: boolean
  readonly onPick: (command: DynamicCommand) => void
}

/** A compact, data-driven command directory for the composer's plus menu. */
export function ComposerCommandActions(props: ComposerCommandActionsProps): ReactElement | null {
  const { t } = useI18n()
  const contentId = useId()
  const filterRef = useRef<HTMLLabelElement>(null)
  const revealFilter = useCallback((): void => {
    filterRef.current?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const normalizedQuery = query.trim().replace(/^\//u, '').toLocaleLowerCase()
  const commands = useMemo(
    () =>
      props.commands.filter((command) => {
        if (normalizedQuery === '') return true
        return `${command.name} ${command.description}`.toLocaleLowerCase().includes(normalizedQuery)
      }),
    [normalizedQuery, props.commands],
  )

  if (props.commands.length === 0) return null

  return (
    <div className="dsh-composer__command-actions">
      <button
        className="dsh-composer__command-summary"
        type="button"
        aria-expanded={open}
        aria-controls={contentId}
        onClick={() => setOpen((current) => !current)}
      >
        <Icon name="terminal" />
        <span>{t('composer.commands')}</span>
        <Icon name="chevron-down" />
      </button>
      <AnimatedDisclosure id={contentId} open={open} onOpened={revealFilter}>
        <label ref={filterRef} className="dsh-composer__command-filter">
          <Icon name="search" />
          <span className="dsh-sr-only">{t('composer.searchCommands')}</span>
          <input
            type="search"
            value={query}
            placeholder={t('composer.searchCommands')}
            disabled={props.disabled}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </label>
        {commands.length === 0 ? (
          <span className="dsh-composer__command-empty" role="status">
            {t('composer.noCommands')}
          </span>
        ) : (
          <ul className="dsh-composer__command-list" role="menu" aria-label={t('composer.commands')}>
            {commands.map((command) => (
              <li key={command.name}>
                <button
                  className="dsh-composer__command-item"
                  type="button"
                  role="menuitem"
                  disabled={props.disabled}
                  onClick={() => props.onPick(command)}
                >
                  <span className="dsh-command-palette__icon" aria-hidden="true">
                    <Icon name={commandIconName(command)} />
                  </span>
                  <strong>
                    <span className="dsh-command-palette__slash">/</span>
                    {renderHighlightedName(command.name, fuzzyMatchIndices(command.name, normalizedQuery))}
                  </strong>
                  <span>{command.description}</span>
                  {command.input === undefined ? null : (
                    <small title={command.input.hint}>{command.input.hint}</small>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </AnimatedDisclosure>
    </div>
  )
}
