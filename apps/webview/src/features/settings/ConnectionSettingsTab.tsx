import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react'
import { SettingCard } from '../../components/common/SettingCard.js'
import { SelectMenu } from '../../components/common/SelectMenu.js'
import { Icon } from '../../ui/Icon.js'
import { runtimeEnvironment } from '../../vscode-api.js'
import { SettingsDisclosure } from './SettingsDisclosure.js'
import { connectionModeLabel, dshUpdateFailureMessage } from './update-labels.js'

import type { GeneralSettingsTabProps } from './GeneralSettingsTab.js'

const CLI_NOT_DETECTED = {
  'ssh-remote': 'settings.dshUpdateNotDetectedRemoteSsh',
  wsl: 'settings.dshUpdateNotDetectedWsl',
  default: 'settings.dshUpdateNotDetected',
} as const

export function ConnectionSettingsTab(input: GeneralSettingsTabProps): ReactElement {
  const {
    props,
    t,
    settingsState,
    connectionChoice,
    setConnectionChoice,
    connectionEndpoint,
    setConnectionEndpoint,
    connectionBusy,
    connectionError,
    setConnectionError,
    connectionNotice,
    setConnectionNotice,
    applyConnection,
    dshUpdateBusy,
    checkDshUpdates,
    installDshVersion,
    dshUpdateError,
    availableDshVersions,
    effectiveSelectedDshVersion,
    selectedDshVersionAlreadyInstalled,
    setSelectedDshVersion,
    restartDshAvailable,
    restartDshBusy,
    restartDshFeedback,
    onRequestRestartDsh,
  } = input
  const { onCheckDshUpdates, onInstallDshVersion, dshUpdate, preferLocalRuntimeUpdate } = props
  const runtimeUpdateRef = useRef<HTMLElement | null>(null)
  const companion = useConnectionDisclosure()
  const revealCompanion = useRef(false)
  const scrollToCompanion = (): void => {
    if (!revealCompanion.current) return
    revealCompanion.current = false
    companion.ref.current?.scrollIntoView?.({ block: 'nearest' })
  }
  const scrolledToRuntimeUpdateRef = useRef(false)
  useEffect(() => {
    if (
      preferLocalRuntimeUpdate !== true ||
      connectionChoice !== 'auto' ||
      scrolledToRuntimeUpdateRef.current
    )
      return
    const section = runtimeUpdateRef.current
    if (section === null) return
    scrolledToRuntimeUpdateRef.current = true
    if (typeof section.scrollIntoView === 'function') {
      section.scrollIntoView({ block: 'nearest' })
    }
  }, [connectionChoice, preferLocalRuntimeUpdate])
  const incompatibleDshVersion =
    dshUpdate?.nodeWarningFor === undefined
      ? undefined
      : [effectiveSelectedDshVersion, dshUpdate.currentVersion].find((candidate) =>
          versionAtLeast(candidate, dshUpdate.nodeWarningFor!),
        )
  return (
    <div
      className="dsh-settings__body dsh-settings__connection-panel"
      id="dsh-settings-panel-connection"
      role="tabpanel"
      aria-labelledby="dsh-settings-tab-connection"
      aria-label={t('settings.connectionAria')}
    >
      {settingsState === undefined ? (
        <p className="dsh-settings__empty" role="status">
          {t('settings.loading')}
        </p>
      ) : settingsState.value === undefined ? (
        <p className="dsh-settings__empty" role="status">
          {t('settings.unavailable')}
        </p>
      ) : (
        (() => {
          const settings = settingsState.value
          return (
            <>
              <ConnectionDisclosure
                className="dsh-settings__environment"
                label={t('settings.environmentDetails')}
                trailing={
                  <span className="dsh-settings__connection-status" data-connected={props.connected}>
                    <span className="dsh-settings__connection-status-dot" aria-hidden="true" />
                    <span>
                      {t('runtime.connectedVia', {
                        status: t(props.connected ? 'runtime.status.connected' : 'runtime.status.idle'),
                        source: connectionModeLabel(settings.connection.mode, t),
                      })}
                    </span>
                  </span>
                }
              >
                <dl className="dsh-settings__facts">
                  <dt>{t('settings.extensionVersion')}</dt>
                  <dd>{settings.extensionVersion}</dd>
                  <dt>{t('settings.connectionMode')}</dt>
                  <dd>{connectionModeLabel(settings.connection.mode, t)}</dd>
                  <dt>{t('settings.runtime')}</dt>
                  <dd>
                    {t(
                      settings.runtime.customExecutableConfigured
                        ? 'settings.runtimeCustom'
                        : 'settings.runtimeDiscovered',
                    )}
                  </dd>
                  <dt>{t('settings.dshVersion')}</dt>
                  <dd>
                    {props.connectedDshVersion ??
                      t(props.connected ? 'settings.versionUnavailable' : 'settings.notConnected')}
                  </dd>
                  <dt>{t('settings.permissionPreset')}</dt>
                  <dd>{settings.security.defaultPermissionPreset}</dd>
                  <dt>{t('settings.defaultAgent')}</dt>
                  <dd>
                    {[settings.defaultAgent.model.providerId, settings.defaultAgent.model.modelId]
                      .filter(Boolean)
                      .join('/') || t('settings.automatic')}
                  </dd>
                </dl>
              </ConnectionDisclosure>
              <SettingCard ariaLabel={t('settings.connectionTitle')} title={t('settings.connectionTitle')}>
                <div
                  className="dsh-settings__connection-options"
                  role="radiogroup"
                  aria-label={t('settings.connectionMode')}
                >
                  <label
                    className={`dsh-settings__connection-option${
                      connectionChoice === 'custom' ? ' dsh-settings__connection-option--active' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="dsh-connection-mode"
                      value="custom"
                      checked={connectionChoice === 'custom'}
                      onChange={() => {
                        setConnectionChoice('custom')
                        setConnectionError(undefined)
                        setConnectionNotice(undefined)
                      }}
                    />
                    <span>
                      <strong>{t('settings.connectionDesktop')}</strong>
                      <small>{t('settings.connectionCustomHint')}</small>
                    </span>
                  </label>
                  <label
                    className={`dsh-settings__connection-option${
                      connectionChoice === 'auto' ? ' dsh-settings__connection-option--active' : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="dsh-connection-mode"
                      value="auto"
                      checked={connectionChoice === 'auto'}
                      onChange={() => {
                        setConnectionChoice('auto')
                        setConnectionEndpoint('')
                        setConnectionError(undefined)
                        setConnectionNotice(undefined)
                      }}
                    />
                    <span>
                      <strong>{t('settings.connectionLocal')}</strong>
                      <small>{t('settings.connectionAutoHint')}</small>
                    </span>
                  </label>
                </div>
                <div className="dsh-settings__connection-details">
                  <div className="dsh-settings__connection-notices">
                    {connectionChoice === 'custom' ? (
                      <>
                        <p className="dsh-settings__connection-notice">
                          {t('settings.connectionDesktopRequirement')}{' '}
                          <button
                            type="button"
                            className="dsh-settings__companion-link"
                            aria-controls={companion.id}
                            aria-expanded={companion.open}
                            onClick={() => {
                              revealCompanion.current = true
                              if (companion.open) scrollToCompanion()
                              else companion.setOpen(true)
                            }}
                          >
                            <strong>dsh-vscode-connect</strong>
                          </button>{' '}
                          <a
                            className="dsh-settings__companion-repo"
                            href="https://github.com/mcdottok/dsh-vscode-connect"
                            target="_blank"
                            rel="noopener noreferrer"
                            aria-label="dsh-vscode-connect · GitHub"
                            title="dsh-vscode-connect · GitHub"
                          >
                            <Icon name="github" />
                            <span aria-hidden="true">↗</span>
                          </a>
                        </p>
                        <p className="dsh-settings__connection-notice">
                          {t('settings.connectionDesktopHelp')}
                        </p>
                      </>
                    ) : null}
                    {connectionChoice === 'auto' ? (
                      <>
                        <p className="dsh-settings__connection-notice">
                          {t('settings.connectionLocalSummary')}
                        </p>
                        <p className="dsh-settings__connection-notice" role="note">
                          {t('settings.connectionSessionNotice')}
                        </p>
                      </>
                    ) : null}
                    {connectionChoice === 'unchanged' ? (
                      <p className="dsh-settings__connection-notice">
                        {t('settings.connectionUnchangedHint')}
                      </p>
                    ) : null}
                  </div>
                  <div className="dsh-settings__connection-actions">
                    <button
                      className="dsh-button dsh-button--secondary dsh-settings__connection-submit"
                      type="button"
                      disabled={connectionBusy || connectionChoice === 'unchanged'}
                      onClick={applyConnection}
                    >
                      {connectionBusy
                        ? t('settings.connectionApplying')
                        : t(
                            connectionChoice === 'custom'
                              ? 'settings.connectionDesktopApply'
                              : 'settings.connectionLocalApply',
                          )}
                    </button>
                    {props.connected && restartDshAvailable ? (
                      <button
                        className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__restart-button"
                        type="button"
                        disabled={connectionBusy || restartDshBusy}
                        onClick={onRequestRestartDsh}
                      >
                        <Icon name="refresh" />
                        <span>
                          {restartDshBusy
                            ? t('settings.restartDsh.restartingShort')
                            : t('settings.restartDsh.action')}
                        </span>
                      </button>
                    ) : null}
                  </div>
                  {restartDshFeedback === undefined ? null : (
                    <p
                      className={
                        restartDshFeedback.kind === 'error'
                          ? 'dsh-settings__error'
                          : 'dsh-settings__connection-notice'
                      }
                      role={restartDshFeedback.kind === 'error' ? 'alert' : 'status'}
                    >
                      {restartDshFeedback.message}
                    </p>
                  )}
                  {connectionError !== undefined && connectionChoice === 'custom' ? (
                    <div className="dsh-settings__desktop-alert" role="alert">
                      <Icon name="alert" />
                      <div>
                        <strong>{t('settings.desktopConnectionFailed')}</strong>
                        <div>{connectionError}</div>
                      </div>
                    </div>
                  ) : null}
                  {connectionChoice === 'custom' ? (
                    <ConnectionDisclosure
                      className="dsh-settings__connection-manual"
                      label={t('settings.connectionManualAddress')}
                    >
                      <label className="dsh-settings__connection-endpoint">
                        <span>{t('settings.connectionEndpoint')}</span>
                        <input
                          type="password"
                          autoComplete="off"
                          spellCheck={false}
                          maxLength={8192}
                          disabled={connectionBusy}
                          value={connectionEndpoint}
                          placeholder={
                            settings.connection.desktopEndpointConfigured ||
                            settings.connection.customEndpointConfigured
                              ? t('settings.connectionEndpointConfigured')
                              : t('settings.connectionEndpointPlaceholder')
                          }
                          onChange={(event) => {
                            setConnectionEndpoint(event.target.value)
                            setConnectionError(undefined)
                            setConnectionNotice(undefined)
                          }}
                        />
                      </label>
                    </ConnectionDisclosure>
                  ) : null}
                  {connectionError === undefined || connectionChoice === 'custom' ? null : (
                    <p className="dsh-settings__error" role="alert">
                      {connectionError}
                    </p>
                  )}
                  {connectionNotice === undefined ? null : (
                    <p className="dsh-settings__connection-notice" role="status">
                      {connectionNotice}
                    </p>
                  )}
                </div>
                {connectionChoice === 'custom' ? (
                  <ConnectionDisclosure
                    className="dsh-settings__connect-about"
                    disclosure={companion}
                    onOpened={scrollToCompanion}
                    label={t('settings.connectionCompanionAbout')}
                  >
                    <p>{t('settings.connectionCompanionDescription')}</p>
                    <ul>
                      <li>
                        {t('settings.connectionCompanionAdd')}
                        <code>dsh-vscode-connect@latest</code>
                      </li>
                      <li>
                        {t('settings.connectionCompanionCommand')}
                        <code>dsh plugin --profile web add dsh-vscode-connect@latest</code>
                      </li>
                      <li>
                        {t('settings.connectionCompanionMarket')} <strong>dsh-vscode-connect</strong>{' '}
                        {t('settings.connectionCompanionAuthor')}
                      </li>
                    </ul>
                  </ConnectionDisclosure>
                ) : null}
              </SettingCard>
            </>
          )
        })()
      )}
      {connectionChoice === 'auto' && onCheckDshUpdates !== undefined && onInstallDshVersion !== undefined ? (
        <section
          ref={runtimeUpdateRef}
          className="dsh-settings__runtime-update"
          aria-label={t('settings.dshUpdateTitle')}
        >
          <div className="dsh-settings__runtime-update-head">
            <h3>{t('settings.dshUpdateTitle')}</h3>
            <button
              className="dsh-button dsh-button--secondary dsh-button--compact dsh-settings__runtime-update-check"
              type="button"
              disabled={dshUpdateBusy !== undefined}
              onClick={checkDshUpdates}
            >
              {dshUpdateBusy === 'check' ? t('settings.dshUpdateChecking') : t('settings.dshUpdateCheck')}
            </button>
          </div>
          {dshUpdate === undefined ? null : (
            <dl className="dsh-settings__runtime-update-facts">
              <dt>{t('settings.dshUpdateCurrent')}</dt>
              <dd>{dshUpdate.currentVersion ?? t(CLI_NOT_DETECTED[runtimeEnvironment()])}</dd>
              {dshUpdate.nodeVersion && (
                <>
                  <dt>Node.js</dt>
                  <dd>{dshUpdate.nodeVersion}</dd>
                </>
              )}
              {dshUpdate.globalVersion !== undefined &&
              dshUpdate.globalVersion !== dshUpdate.currentVersion ? (
                <>
                  <dt>{t('settings.dshUpdateGlobal')}</dt>
                  <dd>{dshUpdate.globalVersion}</dd>
                </>
              ) : null}
              {dshUpdate.latestVersion !== undefined ? (
                <>
                  <dt>{t('settings.dshUpdateLatest')}</dt>
                  <dd>{dshUpdate.latestVersion}</dd>
                </>
              ) : null}
            </dl>
          )}
          {dshUpdate === undefined ? (
            <p className="dsh-settings__empty">{t('settings.dshUpdateLoading')}</p>
          ) : null}
          <div role="status">
            {incompatibleDshVersion !== undefined ? (
              <p className="dsh-settings__error">
                {t('settings.nodeRequirement', { version: incompatibleDshVersion })}
              </p>
            ) : null}
            {dshUpdate?.status === 'unavailable' ? (
              <>
                <p className="dsh-settings__error">{dshUpdateFailureMessage(dshUpdate.failure, t)}</p>
                {dshUpdate.currentVersion === undefined ? null : (
                  <p className="dsh-settings__note">{t('settings.dshUpdateCanConnect')}</p>
                )}
              </>
            ) : dshUpdate?.updateAvailable ? (
              <p className="dsh-settings__runtime-update-notice dsh-settings__runtime-update-notice--available">
                <Icon name="arrow-up" />
                <span>{t('settings.dshUpdateAvailable', { version: dshUpdate.latestVersion ?? '—' })}</span>
              </p>
            ) : null}
          </div>
          {dshUpdate?.status === 'ready' ? (
            <>
              {selectedDshVersionAlreadyInstalled && effectiveSelectedDshVersion !== undefined ? (
                <p className="dsh-settings__runtime-update-notice" role="status">
                  {t('settings.dshUpdateAlreadyInstalled', {
                    version: effectiveSelectedDshVersion,
                  })}
                </p>
              ) : null}
              <div className="dsh-settings__runtime-update-controls">
                <span>{t('settings.dshUpdateVersion')}</span>
                <SelectMenu
                  className="dsh-settings__runtime-update-version"
                  icon="box"
                  density="regular"
                  displayLabel
                  label={effectiveSelectedDshVersion ?? t('settings.dshUpdateUnavailable')}
                  ariaLabel={t('settings.dshUpdateVersion')}
                  title={t('settings.dshUpdateVersion')}
                  value={effectiveSelectedDshVersion ?? ''}
                  disabled={dshUpdateBusy !== undefined}
                  options={availableDshVersions.map((version) => ({
                    value: version,
                    label: version,
                  }))}
                  placement="below"
                  onChange={setSelectedDshVersion}
                />
                <button
                  className="dsh-button dsh-button--primary dsh-button--compact"
                  type="button"
                  disabled={
                    dshUpdateBusy !== undefined ||
                    effectiveSelectedDshVersion === undefined ||
                    selectedDshVersionAlreadyInstalled ||
                    availableDshVersions.length === 0
                  }
                  onClick={installDshVersion}
                >
                  {selectedDshVersionAlreadyInstalled
                    ? t('settings.dshUpdateInstalled')
                    : dshUpdateBusy === 'install'
                      ? t('settings.dshUpdateInstalling')
                      : t('settings.dshUpdateInstall')}
                </button>
              </div>
              <p className="dsh-settings__note">{t('settings.connectionLocalInstallHint')}</p>
              {dshUpdate.restartRequired ? (
                <div className="dsh-settings__restart-inline" role="status">
                  <p className="dsh-settings__note">{t('settings.dshUpdateRestart')}</p>
                  {restartDshAvailable ? (
                    <button
                      className="dsh-button dsh-button--secondary dsh-button--compact"
                      type="button"
                      disabled={restartDshBusy}
                      onClick={onRequestRestartDsh}
                    >
                      <Icon name="refresh" />
                      <span>
                        {restartDshBusy
                          ? t('settings.restartDsh.restartingShort')
                          : t('settings.restartDsh.action')}
                      </span>
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : null}
          {dshUpdateError === undefined ? null : (
            <p className="dsh-settings__error" role="alert">
              {dshUpdateError}
            </p>
          )}
        </section>
      ) : null}
    </div>
  )
}

interface ConnectionDisclosureState {
  readonly id: string
  readonly ref: React.RefObject<HTMLDivElement | null>
  readonly open: boolean
  readonly setOpen: React.Dispatch<React.SetStateAction<boolean>>
}

function useConnectionDisclosure(): ConnectionDisclosureState {
  const id = useId()
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  return { id, ref, open, setOpen }
}

function ConnectionDisclosure(props: {
  readonly disclosure?: ConnectionDisclosureState
  readonly onOpened?: () => void
  readonly className: string
  readonly label: string
  readonly trailing?: ReactNode
  readonly children: ReactNode
}): ReactElement {
  const local = useConnectionDisclosure()
  const { id, ref, open, setOpen } = props.disclosure ?? local
  const toggle = (
    <button
      className="dsh-settings__connection-disclosure-toggle"
      type="button"
      aria-expanded={open}
      aria-controls={id}
      onClick={() => setOpen((current) => !current)}
    >
      <Icon name="chevron-down" />
      {props.label}
    </button>
  )
  return (
    <div className={props.className} ref={ref}>
      {props.trailing === undefined ? (
        toggle
      ) : (
        <div className="dsh-settings__connection-disclosure-head">
          {toggle}
          {props.trailing}
        </div>
      )}
      <SettingsDisclosure id={id} open={open} onOpened={props.onOpened}>
        {props.children}
      </SettingsDisclosure>
    </div>
  )
}

function versionAtLeast(candidate: string | undefined, minimum: string): boolean {
  if (candidate === undefined) return false
  const left = parseSemver(candidate)
  const right = parseSemver(minimum)
  if (left === undefined || right === undefined) return candidate === minimum
  if (left.major !== right.major) return left.major > right.major
  if (left.minor !== right.minor) return left.minor > right.minor
  if (left.patch !== right.patch) return left.patch > right.patch
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return true
  if (left.prerelease.length === 0) return true
  if (right.prerelease.length === 0) return false
  const count = Math.max(left.prerelease.length, right.prerelease.length)
  for (let index = 0; index < count; index += 1) {
    const l = left.prerelease[index]
    const r = right.prerelease[index]
    if (l === undefined) return false
    if (r === undefined) return true
    if (l === r) continue
    const ln = /^\d+$/u.test(l) ? Number(l) : undefined
    const rn = /^\d+$/u.test(r) ? Number(r) : undefined
    if (ln !== undefined && rn !== undefined) return ln > rn
    if (ln !== undefined) return false
    if (rn !== undefined) return true
    return l > r
  }
  return true
}

function parseSemver(value: string):
  | {
      readonly major: number
      readonly minor: number
      readonly patch: number
      readonly prerelease: readonly string[]
    }
  | undefined {
  const match = value
    .trim()
    .match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/u)
  if (match === null) return undefined
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] === undefined ? [] : match[4].split('.'),
  }
}
