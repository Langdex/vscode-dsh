import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import type {
  BackendEndpoint,
  BackendState,
  DshBackend,
  SessionSummary,
  TaskSummary,
} from '@dsh-vscode/domain'

export interface DshRestartBusySession {
  readonly id: string
  readonly title: string
}

export interface DshRestartBusySnapshot {
  readonly known: boolean
  readonly blocked: boolean
  readonly active: boolean
  readonly installing: boolean
  readonly installState: 'idle' | 'running' | 'unknown'
  readonly turns: number
  readonly queued: number
  readonly jobs: number
  readonly sessions: readonly DshRestartBusySession[]
  readonly jobNames: readonly string[]
}

export type DshRestartTarget = 'managed-cli' | 'desktop' | 'external-cli' | 'not-connected'

export type DshRestartAvailability =
  'ready' | 'in-progress' | 'upgrade-connector' | 'unsupported-host' | 'external-cli' | 'not-connected'

export interface DshRestartStatus {
  readonly target: DshRestartTarget
  readonly availability: DshRestartAvailability
  readonly expectedRecovery: 'automatic' | 'manual'
  readonly busy: DshRestartBusySnapshot
}

export interface DshRestartExecutionResult {
  readonly outcome:
    | 'restarted'
    | 'restarting-manual-reconnect'
    | 'blocked-install'
    | 'confirm-busy'
    | 'confirm-unknown'
    | 'in-progress'
    | 'upgrade-connector'
    | 'unsupported-host'
    | 'external-cli'
    | 'not-connected'
    | 'failed'
  readonly target: DshRestartTarget
  readonly busy?: DshRestartBusySnapshot
  readonly code?: string
}

export interface DesktopRestartTransport {
  readDesktopRestartStatus(
    endpoint: BackendEndpoint,
    signal?: AbortSignal,
  ): Promise<
    | { readonly kind: 'available'; readonly body: unknown }
    | { readonly kind: 'unsupported-connector' }
    | { readonly kind: 'not-desktop' }
    | { readonly kind: 'unavailable'; readonly code: string }
  >
  requestDesktopRestart(
    endpoint: BackendEndpoint,
    force: boolean,
    signal?: AbortSignal,
  ): Promise<
    | { readonly kind: 'accepted'; readonly body: unknown }
    | { readonly kind: 'rejected'; readonly status: number; readonly body: unknown }
    | { readonly kind: 'unsupported-connector' }
    | { readonly kind: 'failed'; readonly code: string }
  >
  isLoopbackApiAlive(endpoint: BackendEndpoint, signal?: AbortSignal): Promise<boolean>
}

export interface DshRestartServiceDependencies {
  readonly getConnectionState: () => BackendState
  readonly getBackend: () => DshBackend | undefined
  readonly hasActiveLocalPluginInstall: () => boolean
  readonly listActiveTasks: (signal?: AbortSignal) => Promise<readonly TaskSummary[]> | readonly TaskSummary[]
  readonly desktopTransport?: DesktopRestartTransport
  readonly invalidateRuntime: () => void
  readonly disconnectBeforeRestart: () => Promise<void>
  readonly reconnectAfterManagedRestart: (signal?: AbortSignal) => Promise<unknown>
  readonly reconnectAfterDesktopRestart: (signal?: AbortSignal) => Promise<unknown>
  readonly onRestartActiveChange?: (active: boolean) => void
  readonly dshHome?: () => string
  readonly existsSync?: typeof existsSync
  readonly readFileSync?: typeof readFileSync
  readonly probePid?: (pid: number, grouped: boolean) => 'alive' | 'dead' | 'unknown'
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  readonly shutdownGraceDelayMs?: number
  readonly oldEndpointCloseTimeoutMs?: number
}

const MAX_LIST_ITEMS = 5
const MAX_LABEL_CHARS = 80

const EMPTY_BUSY: DshRestartBusySnapshot = {
  known: true,
  blocked: false,
  active: false,
  installing: false,
  installState: 'idle',
  turns: 0,
  queued: 0,
  jobs: 0,
  sessions: [],
  jobNames: [],
}

function sanitizeLabel(value: unknown): string {
  if (typeof value !== 'string') return ''
  let cleaned = ''
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    cleaned += code < 0x20 || code === 0x7f ? ' ' : ch
  }
  return cleaned.replace(/\s+/gu, ' ').trim().slice(0, MAX_LABEL_CHARS)
}

function defaultProbePid(pid: number, grouped: boolean): 'alive' | 'dead' | 'unknown' {
  if (!Number.isSafeInteger(pid) || pid <= 0) return 'dead'
  const targets = grouped && process.platform !== 'win32' ? [-pid, pid] : [pid]
  let sawUnknown = false
  for (const target of targets) {
    try {
      process.kill(target, 0)
      return 'alive'
    } catch (error) {
      const code = error instanceof Error && 'code' in error ? String(error.code) : undefined
      if (code === 'ESRCH') continue
      sawUnknown = true
    }
  }
  return sawUnknown ? 'unknown' : 'dead'
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer)
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException('Cancelled.', 'AbortError'))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

function parseBusySnapshot(raw: unknown): DshRestartBusySnapshot | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const installState =
    record.installState === 'running' || record.installState === 'unknown' ? record.installState : 'idle'
  const sessions: DshRestartBusySession[] = []
  if (Array.isArray(record.sessions)) {
    for (const item of record.sessions) {
      if (sessions.length >= MAX_LIST_ITEMS) break
      if (typeof item !== 'object' || item === null) continue
      const entry = item as Record<string, unknown>
      sessions.push({
        id: typeof entry.id === 'string' ? entry.id.slice(0, 128) : '',
        title: sanitizeLabel(entry.title),
      })
    }
  }
  const jobNames: string[] = []
  if (Array.isArray(record.jobNames)) {
    for (const item of record.jobNames) {
      if (jobNames.length >= MAX_LIST_ITEMS) break
      const label = sanitizeLabel(item)
      if (label && !jobNames.includes(label)) jobNames.push(label)
    }
  }
  const turns =
    typeof record.turns === 'number' && Number.isInteger(record.turns) && record.turns >= 0 ? record.turns : 0
  const queued =
    typeof record.queued === 'number' && Number.isInteger(record.queued) && record.queued >= 0
      ? record.queued
      : 0
  const jobs =
    typeof record.jobs === 'number' && Number.isInteger(record.jobs) && record.jobs >= 0 ? record.jobs : 0
  const blocked = record.blocked === true || installState === 'running'
  const installing = record.installing === true || blocked || installState === 'unknown'
  const active = record.active === true || blocked || installing || turns > 0 || queued > 0 || jobs > 0
  const known = record.known === true
  return {
    known,
    blocked,
    active,
    installing,
    installState,
    turns,
    queued,
    jobs,
    sessions,
    jobNames,
  }
}

function withLocalInstallBlock(
  busy: DshRestartBusySnapshot,
  localInstalling: boolean,
): DshRestartBusySnapshot {
  if (!localInstalling) return busy
  return {
    ...busy,
    blocked: true,
    active: true,
    installing: true,
    installState: 'running',
  }
}

export class DshRestartService {
  private inProgress = false

  public constructor(private readonly deps: DshRestartServiceDependencies) {}

  public isRestartInProgress(): boolean {
    return this.inProgress
  }

  public async status(signal?: AbortSignal): Promise<DshRestartStatus> {
    signal?.throwIfAborted()
    const state = this.deps.getConnectionState()
    if (state.kind !== 'connected') {
      return {
        target: 'not-connected',
        availability: this.inProgress ? 'in-progress' : 'not-connected',
        expectedRecovery: 'automatic',
        busy: EMPTY_BUSY,
      }
    }

    const connected = state.backend
    if (connected.ownership === 'managed') {
      const busy = await this.inspectManagedBusy(signal)
      return {
        target: 'managed-cli',
        availability: this.inProgress ? 'in-progress' : 'ready',
        expectedRecovery: 'automatic',
        busy,
      }
    }

    const explicitlyDesktop =
      connected.connectionSource === 'desktop' || connected.localDesktopPairing === true

    if (this.deps.desktopTransport !== undefined) {
      const probed = await this.deps.desktopTransport.readDesktopRestartStatus(connected.endpoint, signal)
      if (probed.kind === 'available') {
        const record =
          typeof probed.body === 'object' && probed.body !== null
            ? (probed.body as Record<string, unknown>)
            : {}
        const supported = record.supported === true
        const hostInProgress = record.inProgress === true
        const expectedRecovery = record.expectedRecovery === 'manual' ? 'manual' : 'automatic'
        const hostBusy = parseBusySnapshot(record.busy) ?? { ...EMPTY_BUSY, known: false }
        const busy = withLocalInstallBlock(hostBusy, this.deps.hasActiveLocalPluginInstall())
        return {
          target: 'desktop',
          availability:
            this.inProgress || hostInProgress ? 'in-progress' : supported ? 'ready' : 'unsupported-host',
          expectedRecovery,
          busy,
        }
      }
      if (probed.kind === 'unsupported-connector') {
        return {
          target: 'desktop',
          availability: 'upgrade-connector',
          expectedRecovery: 'automatic',
          busy: withLocalInstallBlock(EMPTY_BUSY, this.deps.hasActiveLocalPluginInstall()),
        }
      }
      if (explicitlyDesktop) {
        return {
          target: 'desktop',
          availability: probed.kind === 'not-desktop' ? 'upgrade-connector' : 'unsupported-host',
          expectedRecovery: 'automatic',
          busy: withLocalInstallBlock(EMPTY_BUSY, this.deps.hasActiveLocalPluginInstall()),
        }
      }
    } else if (explicitlyDesktop) {
      return {
        target: 'desktop',
        availability: 'unsupported-host',
        expectedRecovery: 'automatic',
        busy: withLocalInstallBlock(EMPTY_BUSY, this.deps.hasActiveLocalPluginInstall()),
      }
    }

    return {
      target: 'external-cli',
      availability: 'external-cli',
      expectedRecovery: 'manual',
      busy: withLocalInstallBlock(EMPTY_BUSY, this.deps.hasActiveLocalPluginInstall()),
    }
  }

  public async execute(
    options: { readonly force?: boolean } = {},
    signal?: AbortSignal,
  ): Promise<DshRestartExecutionResult> {
    signal?.throwIfAborted()
    const force = options.force === true
    if (this.inProgress) {
      return { outcome: 'in-progress', target: this.currentTargetHint() }
    }

    const current = await this.status(signal)
    if (current.availability === 'not-connected') {
      return { outcome: 'not-connected', target: current.target }
    }
    if (current.availability === 'in-progress') {
      return { outcome: 'in-progress', target: current.target, busy: current.busy }
    }
    if (current.availability === 'upgrade-connector') {
      return { outcome: 'upgrade-connector', target: current.target }
    }
    if (current.availability === 'unsupported-host') {
      return { outcome: 'unsupported-host', target: current.target }
    }
    if (current.availability === 'external-cli') {
      return { outcome: 'external-cli', target: current.target }
    }

    // Hard block: live plugin install is never bypassable even with force=true.
    if (current.busy.blocked) {
      return { outcome: 'blocked-install', target: current.target, busy: current.busy }
    }
    if (!force && current.busy.active) {
      return { outcome: 'confirm-busy', target: current.target, busy: current.busy }
    }
    if (!force && !current.busy.known) {
      return { outcome: 'confirm-unknown', target: current.target, busy: current.busy }
    }

    if (current.target === 'managed-cli') {
      return this.executeManagedRestart(force, signal)
    }
    return this.executeDesktopRestart(force, signal)
  }

  private currentTargetHint(): DshRestartTarget {
    const state = this.deps.getConnectionState()
    if (state.kind !== 'connected') return 'not-connected'
    if (state.backend.ownership === 'managed') return 'managed-cli'
    if (state.backend.connectionSource === 'desktop' || state.backend.localDesktopPairing === true) {
      return 'desktop'
    }
    return 'external-cli'
  }

  private async executeManagedRestart(
    force: boolean,
    signal?: AbortSignal,
  ): Promise<DshRestartExecutionResult> {
    // Re-evaluate busy state right before stopping to close TOCTOU windows.
    const busy = await this.inspectManagedBusy(signal)
    if (busy.blocked) return { outcome: 'blocked-install', target: 'managed-cli', busy }
    if (!force && busy.active) return { outcome: 'confirm-busy', target: 'managed-cli', busy }
    if (!force && !busy.known) return { outcome: 'confirm-unknown', target: 'managed-cli', busy }

    this.setRestartActive(true)
    try {
      this.deps.invalidateRuntime()
      await this.deps.reconnectAfterManagedRestart(signal)
      return { outcome: 'restarted', target: 'managed-cli' }
    } catch (error) {
      signal?.throwIfAborted()
      return {
        outcome: 'failed',
        target: 'managed-cli',
        code: error instanceof Error && 'code' in error ? String(error.code) : 'RESTART_FAILED',
      }
    } finally {
      this.setRestartActive(false)
    }
  }

  private async executeDesktopRestart(
    force: boolean,
    signal?: AbortSignal,
  ): Promise<DshRestartExecutionResult> {
    const state = this.deps.getConnectionState()
    if (state.kind !== 'connected' || this.deps.desktopTransport === undefined) {
      return { outcome: 'not-connected', target: 'not-connected' }
    }
    if (this.deps.hasActiveLocalPluginInstall()) {
      return {
        outcome: 'blocked-install',
        target: 'desktop',
        busy: withLocalInstallBlock(EMPTY_BUSY, true),
      }
    }

    const endpoint = state.backend.endpoint
    this.setRestartActive(true)
    try {
      const response = await this.deps.desktopTransport.requestDesktopRestart(endpoint, force, signal)
      if (response.kind === 'unsupported-connector') {
        return { outcome: 'upgrade-connector', target: 'desktop' }
      }
      if (response.kind === 'failed') {
        return { outcome: 'failed', target: 'desktop', code: response.code }
      }
      if (response.kind === 'rejected') {
        const record =
          typeof response.body === 'object' && response.body !== null
            ? (response.body as Record<string, unknown>)
            : {}
        const code = typeof record.code === 'string' ? record.code : 'RESTART_REJECTED'
        const busy = withLocalInstallBlock(
          parseBusySnapshot(record.busy) ?? { ...EMPTY_BUSY, known: false },
          this.deps.hasActiveLocalPluginInstall(),
        )
        if (code === 'PLUGIN_INSTALL_IN_PROGRESS' || busy.blocked) {
          return { outcome: 'blocked-install', target: 'desktop', busy, code }
        }
        if (code === 'RESTART_IN_PROGRESS') {
          return { outcome: 'in-progress', target: 'desktop', busy, code }
        }
        if (code === 'RESTART_UNSUPPORTED_HOST') {
          return { outcome: 'unsupported-host', target: 'desktop', code }
        }
        if (code === 'BUSY_UNKNOWN') {
          return { outcome: 'confirm-unknown', target: 'desktop', busy, code }
        }
        return { outcome: 'confirm-busy', target: 'desktop', busy, code }
      }

      const body =
        typeof response.body === 'object' && response.body !== null
          ? (response.body as Record<string, unknown>)
          : {}
      const expectedRecovery = body.expectedRecovery === 'manual' ? 'manual' : 'automatic'

      // Tear down the client cleanly before the Desktop Electron process exits.
      await this.deps.disconnectBeforeRestart().catch(() => undefined)
      signal?.throwIfAborted()

      const sleepFn = this.deps.sleep ?? defaultSleep
      const initialDelay = this.deps.shutdownGraceDelayMs ?? 1_800
      if (expectedRecovery === 'manual') {
        return { outcome: 'restarting-manual-reconnect', target: 'desktop' }
      }

      // Wait until the dying Desktop listener closes before trying to reconnect
      // so we never re-attach to the shutting-down process.
      await sleepFn(initialDelay, signal)
      await this.waitForOldEndpointClose(endpoint, signal)
      await this.deps.reconnectAfterDesktopRestart(signal)
      return { outcome: 'restarted', target: 'desktop' }
    } catch (error) {
      signal?.throwIfAborted()
      return {
        outcome: 'failed',
        target: 'desktop',
        code: error instanceof Error && 'code' in error ? String(error.code) : 'RESTART_FAILED',
      }
    } finally {
      this.setRestartActive(false)
    }
  }

  private async waitForOldEndpointClose(endpoint: BackendEndpoint, signal?: AbortSignal): Promise<void> {
    if (this.deps.desktopTransport === undefined) return
    const sleepFn = this.deps.sleep ?? defaultSleep
    const timeoutMs = this.deps.oldEndpointCloseTimeoutMs ?? 12_000
    const deadline = Date.now() + timeoutMs
    while (Date.now() < deadline) {
      signal?.throwIfAborted()
      const alive = await this.deps.desktopTransport.isLoopbackApiAlive(endpoint, signal)
      if (!alive) return
      await sleepFn(400, signal)
    }
  }

  private setRestartActive(active: boolean): void {
    this.inProgress = active
    this.deps.onRestartActiveChange?.(active)
  }

  private inspectManagedProfileInstall(): {
    readonly installing: boolean
    readonly blocked: boolean
    readonly installState: 'idle' | 'running' | 'unknown'
  } {
    if (this.deps.hasActiveLocalPluginInstall()) {
      return { installing: true, blocked: true, installState: 'running' }
    }
    const home = this.deps.dshHome?.() ?? (process.env.DSH_HOME?.trim() || path.join(homedir(), '.dsh'))
    const recordPath = path.join(home, 'profiles', 'web', '.plugin-manager', 'run.json')
    const exists = this.deps.existsSync ?? existsSync
    const readFile = this.deps.readFileSync ?? readFileSync
    const probePid = this.deps.probePid ?? defaultProbePid
    try {
      if (!exists(recordPath)) return { installing: false, blocked: false, installState: 'idle' }
    } catch {
      return { installing: false, blocked: false, installState: 'idle' }
    }
    let pid: number | null = null
    let grouped: boolean
    try {
      const parsed = JSON.parse(readFile(recordPath, 'utf8')) as Record<string, unknown>
      if (typeof parsed.pid === 'number' && Number.isSafeInteger(parsed.pid) && parsed.pid > 0) {
        pid = parsed.pid
      }
      grouped = parsed.grouped === true
    } catch {
      return { installing: true, blocked: false, installState: 'unknown' }
    }
    if (pid === null) return { installing: true, blocked: false, installState: 'unknown' }
    const state = probePid(pid, grouped)
    if (state === 'dead') return { installing: false, blocked: false, installState: 'idle' }
    return { installing: true, blocked: true, installState: 'running' }
  }

  private async inspectManagedBusy(signal?: AbortSignal): Promise<DshRestartBusySnapshot> {
    const install = this.inspectManagedProfileInstall()
    const sessions: DshRestartBusySession[] = []
    const seenSessionIds = new Set<string>()
    const jobNames: string[] = []
    let turns = 0
    let jobs = 0
    let known = true

    const backend = this.deps.getBackend()
    if (backend === undefined) {
      known = false
    } else {
      try {
        const readSignal = signal
          ? AbortSignal.any([signal, AbortSignal.timeout(3_000)])
          : AbortSignal.timeout(3_000)
        const page = await backend.sessions.list({ archived: false, limit: 200 }, readSignal)
        const items: readonly SessionSummary[] = page.items
        for (const session of items) {
          if (session.status !== 'running') continue
          turns += 1
          if (sessions.length < MAX_LIST_ITEMS && !seenSessionIds.has(session.id)) {
            seenSessionIds.add(session.id)
            sessions.push({
              id: session.id.slice(0, 128),
              title: sanitizeLabel(session.title),
            })
          }
        }
      } catch {
        signal?.throwIfAborted()
        known = false
      }
    }

    try {
      const taskSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(3_000)])
        : AbortSignal.timeout(3_000)
      const activeTasks = await this.deps.listActiveTasks(taskSignal)
      for (const task of activeTasks) {
        if (task.status !== 'running' && task.status !== 'needs-input') continue
        if (task.kind === 'job') {
          jobs += 1
          const label = sanitizeLabel(task.title)
          if (label && jobNames.length < MAX_LIST_ITEMS && !jobNames.includes(label)) {
            jobNames.push(label)
          }
          continue
        }
        if (task.kind === 'session' || task.kind === 'subagent') {
          const sid = task.sessionId
          if (sid !== undefined && !seenSessionIds.has(sid)) {
            seenSessionIds.add(sid)
            turns += 1
            if (sessions.length < MAX_LIST_ITEMS) {
              sessions.push({
                id: sid.slice(0, 128),
                title: sanitizeLabel(task.title),
              })
            }
          }
        }
      }
    } catch {
      known = false
    }

    const active = install.blocked || install.installing || turns > 0 || jobs > 0
    return {
      known,
      blocked: install.blocked,
      active,
      installing: install.installing,
      installState: install.installState,
      turns,
      queued: 0,
      jobs,
      sessions,
      jobNames,
    }
  }
}
