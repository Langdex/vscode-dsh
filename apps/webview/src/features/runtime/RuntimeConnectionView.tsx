import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import type { ConnectionLogEntry, ExtensionSettingsSummary } from '@dsh-vscode/domain'
import { AnimatedDisclosure, DisclosureChevron } from '@dsh-vscode/ui'
import type { WebviewBackendState } from '../../app/store.js'
import { useI18n } from '../../i18n.js'
import { Icon } from '../../ui/Icon.js'

export interface RuntimeConnectionViewProps {
  readonly onGuidanceChange?: (visible: boolean) => void
  readonly state: WebviewBackendState
  readonly output?: readonly ConnectionLogEntry[]
  readonly loadingSessionCatalog?: boolean
  readonly initializing?: boolean
  readonly draftPending?: boolean
  readonly onRetry?: () => void
  readonly onOpenSettings?: (source?: 'desktop') => void
  readonly onShowDiagnosticsOutput?: () => Promise<void>
  readonly onConnectDesktop?: () => Promise<void>
  readonly onStartCli?: () => Promise<void>
  readonly onReadSettings?: () => Promise<ExtensionSettingsSummary | undefined>
}

export function RuntimeConnectionView(props: RuntimeConnectionViewProps): ReactElement {
  const { t } = useI18n()
  const { onReadSettings, onConnectDesktop } = props
  const [loadedSettings, setLoadedSettings] = useState<{
    readonly reader: typeof onReadSettings
    readonly value: ExtensionSettingsSummary | undefined
  }>()
  const settings = loadedSettings?.reader === onReadSettings ? loadedSettings?.value : undefined
  useEffect(() => {
    let current = true
    void onReadSettings?.()
      .then((value) => {
        if (current) setLoadedSettings({ reader: onReadSettings, value })
      })
      .catch(() => {
        if (current) setLoadedSettings({ reader: onReadSettings, value: undefined })
      })
    return () => {
      current = false
    }
  }, [onReadSettings])
  const catalogLoading = props.loadingSessionCatalog === true && props.state.kind === 'connected'
  const idle = props.state.kind === 'idle'
  const initializing = idle && props.initializing === true
  const terminalFailure = ['failed', 'port-conflict', 'runtime-missing'].includes(props.state.kind)
  const pending =
    initializing || catalogLoading || (!terminalFailure && !idle && props.state.kind !== 'connected')
  const [attempt, setAttempt] = useState(0)
  const phase =
    props.state.kind === 'connecting' || props.state.kind === 'discovering' ? props.state.phase : undefined
  const step = useMemo(
    () => (pending ? { kind: props.state.kind, phase, catalogLoading, attempt } : undefined),
    [pending, props.state.kind, phase, catalogLoading, attempt],
  )
  const [expiredStep, setExpiredStep] = useState<typeof step>()
  useEffect(() => {
    if (step === undefined) return
    const timer = window.setTimeout(() => setExpiredStep(step), 30_000)
    return () => window.clearTimeout(timer)
  }, [step])
  const timedOut = step !== undefined && step === expiredStep
  const failure = terminalFailure || timedOut
  const latestAttempt =
    props.output?.findLastIndex((entry) => entry.phase === 'connect' && entry.status === 'started') ?? -1
  const attemptOutput = latestAttempt < 0 ? [] : (props.output?.slice(latestAttempt) ?? [])
  const mode = idle
    ? (settings?.connection.mode ?? attemptOutput[0]?.mode)
    : (attemptOutput[0]?.mode ?? settings?.connection.mode)
  const local = mode === 'new-isolated'
  const startCli =
    idle && !initializing && settings?.connection.awaitingCliStart === true ? props.onStartCli : undefined
  const desktop =
    mode === 'custom' ||
    mode === 'attach-only' ||
    (mode === 'auto' && settings?.connection.mode === 'auto' && settings.runtime.autoStart === false)
  const helpKey = local
    ? 'runtime.posture.localHelp'
    : desktop
      ? 'runtime.posture.desktopHelp'
      : 'runtime.posture.help'
  const sourceLabel = local
    ? t('settings.connectionLocal')
    : desktop
      ? t('settings.connectionDesktop')
      : undefined
  const failureCode =
    props.state.kind === 'failed'
      ? attemptOutput.findLast((entry) => entry.phase === 'connect' && entry.status === 'failed')?.code
      : undefined
  const savedAddressFailure = attemptOutput[0]?.mode === 'custom' && failureCode === 'BACKEND_UNREACHABLE'
  const desktopUnavailable = desktop && failureCode === 'NO_RUNNING_INSTANCE'
  const compactRecovery = savedAddressFailure || desktopUnavailable
  const findingDesktop = desktop && props.state.kind === 'discovering' && !timedOut
  const updateAddress = savedAddressFailure && onConnectDesktop !== undefined
  const showConnectionActions = props.state.kind !== 'connected' || timedOut
  const loading = pending && !timedOut
  const retryable =
    timedOut ||
    (idle && !initializing && startCli === undefined) ||
    ((props.state.kind === 'failed' || props.state.kind === 'port-conflict') && props.state.retryable)
  let title = connectionTitle(props.state, catalogLoading, t)
  let subtitleKey = 'runtime.posture.wait'
  if (failure || idle) subtitleKey = props.draftPending && !desktop ? 'runtime.posture.draftHelp' : helpKey
  if (savedAddressFailure) {
    title = t('runtime.posture.savedAddressTitle')
    subtitleKey = 'runtime.posture.desktopHelp'
  } else if (desktopUnavailable) {
    title = t('runtime.posture.desktopUnavailableTitle')
  } else if (failure) {
    title = t(
      timedOut
        ? 'runtime.posture.timeoutTitle'
        : props.draftPending
          ? 'runtime.posture.draftDisconnected'
          : 'runtime.connectionProgress.failureTitle',
    )
  } else if (initializing) {
    title = t('runtime.posture.preparingTitle')
    subtitleKey = 'runtime.posture.preparingHelp'
  } else if (findingDesktop) {
    title = t('runtime.posture.findingDesktopTitle')
    subtitleKey = 'runtime.posture.desktopHelp'
  } else if (idle && (local || desktop)) {
    title = t(local ? 'runtime.posture.localIdleTitle' : 'runtime.posture.desktopIdleTitle')
    if (startCli !== undefined) subtitleKey = 'runtime.posture.remoteCliIdleHelp'
  }
  const message = compactRecovery
    ? undefined
    : timedOut
      ? t('runtime.posture.timeoutHelp')
      : props.state.kind === 'failed' || props.state.kind === 'port-conflict'
        ? props.state.message
        : undefined
  const [outputFailed, setOutputFailed] = useState(false)
  const [connectionBusy, setConnectionBusy] = useState(false)
  const [connectionActionError, setConnectionActionError] = useState<string | undefined>()
  const runConnectionAction = (action: () => Promise<void>, failureMessage: string): void => {
    if (connectionBusy) return
    setConnectionBusy(true)
    setConnectionActionError(undefined)
    void action()
      .catch(() => setConnectionActionError(failureMessage))
      .finally(() => setConnectionBusy(false))
  }
  const [expanded, setExpanded] = useState(false)
  const [showRecovery, setShowRecovery] = useState(false)
  const pane = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    if (follow.current && pane.current !== null) pane.current.scrollTop = pane.current.scrollHeight
  }, [props.output, expanded])
  const checkingSettings = onReadSettings !== undefined && loadedSettings?.reader !== onReadSettings
  const guiding =
    compactRecovery && !showRecovery && (checkingSettings || settings?.connection.firstConnection === true)
  const { onGuidanceChange } = props
  useLayoutEffect(() => {
    if (!guiding || !onGuidanceChange) return
    onGuidanceChange(true)
    return () => onGuidanceChange(false)
  }, [guiding, onGuidanceChange])
  if (guiding && props.onStartCli && props.onOpenSettings) {
    const { onStartCli, onOpenSettings } = props
    if (checkingSettings) {
      return (
        <section className="dsh-runtime-connection dsh-runtime-connection--refined" aria-busy={true}>
          <div className="dsh-runtime-connection__header">
            <span className="dsh-runtime-connection__emblem" data-loading={true} aria-hidden="true">
              <Icon name="refresh" />
            </span>
            <p className="dsh-runtime-connection__subtitle" role="status">
              {t('runtime.posture.preparingTitle')}
            </p>
          </div>
        </section>
      )
    }
    if (settings?.connection.firstConnection) {
      return (
        <section
          className="dsh-runtime-connection dsh-runtime-connection--refined"
          aria-labelledby="runtime-welcome"
        >
          <div className="dsh-runtime-connection__header">
            <h2 id="runtime-welcome">{t('runtime.welcome.title')}</h2>
            <p className="dsh-runtime-connection__subtitle">{t('runtime.welcome.subtitle')}</p>
          </div>
          <button
            type="button"
            className="dsh-runtime-choice"
            disabled={connectionBusy}
            onClick={() => onOpenSettings('desktop')}
          >
            <Icon name="monitor" />
            <span>
              {t('runtime.welcome.desktop')}
              <small>{t('runtime.welcome.desktopHelp')}</small>
            </span>
          </button>
          <button
            type="button"
            className="dsh-runtime-choice"
            disabled={connectionBusy}
            onClick={() => runConnectionAction(onStartCli, t('settings.connectionApplyFailed'))}
          >
            <Icon name="terminal" />
            <span>
              {t(connectionBusy ? 'runtime.status.starting' : 'runtime.welcome.cli')}
              <small>
                {t(
                  settings.connection.customEndpointConfigured
                    ? 'runtime.welcome.cliSwitch'
                    : 'runtime.welcome.cliHelp',
                )}
              </small>
            </span>
          </button>
          {connectionActionError && <p role="alert">{connectionActionError}</p>}
          <button
            type="button"
            className="dsh-button dsh-button--ghost"
            disabled={connectionBusy}
            onClick={() => setShowRecovery(true)}
          >
            {t('runtime.welcome.recovery')}
          </button>
        </section>
      )
    }
  }
  return (
    <section
      className="dsh-runtime-connection dsh-runtime-connection--refined"
      aria-labelledby="runtime-connection-title"
      aria-busy={loading}
    >
      <div className="dsh-runtime-connection__header">
        <span
          className="dsh-runtime-connection__emblem"
          data-loading={loading}
          data-disconnected={compactRecovery}
          role={loading ? 'progressbar' : undefined}
          aria-labelledby={loading ? 'runtime-connection-title' : undefined}
          aria-hidden={loading ? undefined : true}
        >
          <Icon name={loading ? 'refresh' : compactRecovery ? 'link-off' : 'open-in-editor'} />
        </span>
        <h2 id="runtime-connection-title" aria-live="polite">
          {title}
        </h2>
        {sourceLabel === undefined || props.state.kind === 'connected' ? null : (
          <p className="dsh-runtime-connection__hint">
            {t('runtime.posture.currentSource', { source: sourceLabel })}
          </p>
        )}
        {updateAddress ? (
          <ul id="runtime-connection-subtitle" className="dsh-runtime-connection__guidance">
            <li>
              <strong>{t('runtime.posture.checkDesktop')}</strong>
              {t('runtime.posture.desktopHelp')}
            </li>
            <li>
              <strong>{t('runtime.posture.firstManual')}</strong>
              {t('runtime.posture.savedAddressHelp')}
            </li>
            <li>
              <strong>{t('runtime.posture.alreadyConfigured')}</strong>
              {t('runtime.posture.savedAddressRetry')}
            </li>
          </ul>
        ) : (
          <p id="runtime-connection-subtitle" className="dsh-runtime-connection__subtitle">
            {t(subtitleKey)}
          </p>
        )}
      </div>
      <div className="dsh-runtime-connection__actions">
        {startCli === undefined ? null : (
          <button
            className="dsh-button dsh-button--primary"
            type="button"
            aria-describedby="runtime-connection-subtitle"
            disabled={connectionBusy}
            onClick={() => runConnectionAction(startCli, t('settings.connectionApplyFailed'))}
          >
            <Icon name="terminal" />
            {t(connectionBusy ? 'runtime.status.starting' : 'settings.connectionLocalApply')}
          </button>
        )}
        {showConnectionActions && props.onOpenSettings !== undefined ? (
          <button
            className={`dsh-button ${startCli === undefined ? 'dsh-button--primary' : 'dsh-button--secondary'}`}
            type="button"
            disabled={connectionBusy}
            onClick={() => props.onOpenSettings?.()}
          >
            <Icon name="open-in-editor" />
            {t('runtime.chooseConnection')}
          </button>
        ) : null}
        {showConnectionActions &&
        onConnectDesktop !== undefined &&
        (updateAddress || (startCli === undefined && props.onOpenSettings === undefined)) ? (
          <button
            className={`dsh-button ${updateAddress ? 'dsh-button--secondary' : 'dsh-button--primary'}`}
            type="button"
            disabled={connectionBusy}
            onClick={() => runConnectionAction(onConnectDesktop, t('runtime.desktopFailed'))}
          >
            {t(updateAddress ? 'runtime.updateConnectionAddress' : 'runtime.connectDesktop')}
          </button>
        ) : null}
        {!retryable || props.onRetry === undefined ? null : (
          <button
            className="dsh-button dsh-button--secondary"
            type="button"
            disabled={connectionBusy}
            onClick={() => {
              setAttempt((value) => value + 1)
              props.onRetry?.()
            }}
          >
            <Icon name="refresh" />
            {t('runtime.retry')}
          </button>
        )}
      </div>
      {connectionActionError === undefined ? null : (
        <p className="dsh-runtime-connection__error" role="alert">
          {connectionActionError}
        </p>
      )}
      {message === undefined ? null : (
        <p className="dsh-runtime-connection__error" role="alert">
          {message}
        </p>
      )}
      <div className="dsh-runtime-connection__diagnostics">
        <button
          className="dsh-runtime-connection__details-trigger"
          type="button"
          aria-expanded={expanded}
          aria-controls="runtime-connection-output"
          onClick={() => setExpanded((value) => !value)}
        >
          <Icon name="terminal" />
          {t('runtime.posture.diagnostics')}
          <DisclosureChevron expanded={expanded} />
        </button>
        <AnimatedDisclosure id="runtime-connection-output" open={expanded}>
          <div className="dsh-runtime-connection__details">
            <div
              className="dsh-runtime-connection__output"
              data-expanded="true"
              role="log"
              aria-label={t('runtime.connectionLog.title')}
              aria-live="off"
              tabIndex={0}
              ref={pane}
              onScroll={(event) => {
                const element = event.currentTarget
                follow.current = element.scrollHeight - element.scrollTop - element.clientHeight < 24
              }}
            >
              {props.output?.length ? (
                props.output.map((entry) => (
                  <p className="dsh-runtime-connection__line" key={entry.id} data-status={entry.status}>
                    <time dateTime={entry.time}>{new Date(entry.time).toTimeString().slice(0, 8)}</time>{' '}
                    <span>{connectionLine(entry, t)}</span>
                  </p>
                ))
              ) : (
                <p>{title}</p>
              )}
            </div>
            {props.onShowDiagnosticsOutput === undefined ? null : (
              <button
                className="dsh-button dsh-button--ghost"
                type="button"
                onClick={() => {
                  void props.onShowDiagnosticsOutput?.().catch(() => setOutputFailed(true))
                }}
              >
                <Icon name="terminal" />
                {t('runtime.connectionLog.openOutput')}
              </button>
            )}
            {!outputFailed ? null : (
              <p className="dsh-runtime-connection__error" role="alert">
                {t('runtime.connectionLog.outputFailed')}
              </p>
            )}
          </div>
        </AnimatedDisclosure>
      </div>
    </section>
  )
}

function connectionLine(
  entry: ConnectionLogEntry,
  t: (key: string, params?: Readonly<Record<string, string | number>>) => string,
): string {
  const phase = t(`runtime.connectionLog.phase.${entry.phase}`)
  const facts = [t(`runtime.connectionLog.status.${entry.status}`, { phase })]
  if (entry.mode !== undefined) facts.push(entry.mode)
  if (entry.attempt !== undefined) facts.push(t('runtime.connectionLog.attempt', { count: entry.attempt }))
  if (entry.count !== undefined) facts.push(t('runtime.connectionLog.count', { count: entry.count }))
  if (entry.candidateSource !== undefined)
    facts.push(t(`runtime.connectionLog.source.${entry.candidateSource}`))
  if (entry.hostVersion !== undefined) facts.push('DSH ' + entry.hostVersion)
  if (entry.ownership !== undefined) facts.push(t(`runtime.connectionLog.ownership.${entry.ownership}`))
  if (entry.code !== undefined) facts.push(entry.code)
  return facts.join(' · ')
}

function connectionTitle(
  state: WebviewBackendState,
  catalogLoading: boolean,
  t: (key: string) => string,
): string {
  if (catalogLoading) return t('runtime.connectionProgress.sessionsTitle')
  if ((state.kind === 'discovering' || state.kind === 'connecting') && state.phase !== undefined)
    return t(`runtime.connectionProgress.phase.${state.phase}.title`)
  switch (state.kind) {
    case 'idle':
      return t('runtime.connectionProgress.idleTitle')
    case 'discovering':
      return t('runtime.connectionProgress.discoveringTitle')
    case 'locating-runtime':
      return t('runtime.connectionProgress.locatingTitle')
    case 'starting':
      return t('runtime.connectionProgress.startingTitle')
    case 'connecting':
      return t('runtime.connectionProgress.connectingTitle')
    case 'stopping':
      return t('runtime.connectionProgress.stoppingTitle')
    case 'failed':
    case 'port-conflict':
      return t('runtime.connectionProgress.failureTitle')
    case 'runtime-missing':
      return t('runtime.title')
    case 'connected':
      return t('runtime.connectionProgress.readyTitle')
  }
}
