import {
  parseSlashCommand,
  type AgentConfiguration,
  type PromptAttachment,
  type RunningInputMode,
} from '@dsh-vscode/domain'

import { isMovetoCommandLine, normalizeClientCommandText } from '../client-commands.js'
import { translate } from '../../i18n.js'
import type { ProtocolClient } from '../protocol-client.js'
import { requestId } from './ids.js'
import type { ActiveSubagent, AppState, AppStore, StateSetter } from './types.js'

export interface SessionActionDependencies {
  readonly client: ProtocolClient
  readonly getState: () => AppState
  readonly setState: StateSetter
  readonly executeCommandRequest: (
    sessionId: string,
    command: string,
    attachments?: readonly PromptAttachment[],
    signal?: AbortSignal,
  ) => Promise<'executed' | 'unknown'>
  readonly sendUserTurn: (
    sessionId: string,
    text: string,
    attachments: readonly PromptAttachment[],
    mode: RunningInputMode,
    subagent: ActiveSubagent | undefined,
    signal?: AbortSignal,
  ) => Promise<void>
  /**
   * Client-owned `/moveto` dispatch. Present so a line the composer did not
   * claim still cannot reach DSH as a prompt.
   */
  readonly runMovetoCommand: (line: string) => Promise<unknown>
  readonly refreshSessionModelDirectoryForSession: (sessionId: string) => Promise<void>
  readonly rememberComposerConfiguration: (configuration: AgentConfiguration) => void
  readonly rememberOpenFileId: (openFileId: string) => void
  readonly nextConfigurationGeneration: () => number
  readonly isConfigurationGenerationCurrent: (generation: number) => boolean
}

export interface SessionActions {
  configureSession(sessionId: string, configuration: AgentConfiguration): Promise<void>
  selectSubagentModel: AppStore['selectSubagentModel']
  setAgentTeamMode(sessionId: string, enabled: boolean): Promise<void>
  executeCommand(
    sessionId: string,
    command: string,
    attachments?: readonly PromptAttachment[],
    signal?: AbortSignal,
  ): Promise<boolean>
  sendPrompt(
    sessionId: string,
    text: string,
    attachments: readonly PromptAttachment[],
    mode: RunningInputMode,
    signal?: AbortSignal,
  ): Promise<void>
  cancelSession(sessionId: string): Promise<void>
  rememberOpenFile(candidateId: string): void
}

export function createSessionActions(dependencies: SessionActionDependencies): SessionActions {
  const {
    client,
    runMovetoCommand,
    getState,
    setState,
    executeCommandRequest,
    sendUserTurn,
    refreshSessionModelDirectoryForSession,
    rememberComposerConfiguration,
    rememberOpenFileId,
    nextConfigurationGeneration,
    isConfigurationGenerationCurrent,
  } = dependencies

  const activeSubagentFor = (sessionId: string): ActiveSubagent | undefined => {
    const state = getState()
    return state.activeSessionId === sessionId && state.activeSubagent?.entry.id === sessionId
      ? state.activeSubagent
      : undefined
  }

  const configureSession = async (sessionId: string, configuration: AgentConfiguration): Promise<void> => {
    const generation = nextConfigurationGeneration()
    const previousProvider = getState().configuration?.model.providerId
    await client.request<unknown>({
      type: 'session.configure',
      requestId: requestId(),
      payload: { sessionId, configuration },
    })
    if (!isConfigurationGenerationCurrent(generation)) return
    rememberComposerConfiguration(configuration)
    setState((current) => (current.activeSessionId === sessionId ? { ...current, configuration } : current))
    // Only the provider decides whether an adapter serves the selection, so
    // only its change can move `routable`. Re-read after the write: a stale
    // `false` would keep the composer inert for a selection the host now
    // serves, and a stale `true` would unlock one it no longer does.
    if (previousProvider === configuration.model.providerId) return
    await refreshSessionModelDirectoryForSession(sessionId)
  }

  const executeCommand = async (
    sessionId: string,
    command: string,
    attachments: readonly PromptAttachment[] = [],
    signal?: AbortSignal,
  ): Promise<boolean> => {
    if ((await executeCommandRequest(sessionId, command, attachments, signal)) === 'executed') return true
    // The palette hands the picked line to the command surface; a skill row
    // has no command behind it, so the same line is submitted as the prompt
    // gesture it spells.
    await sendUserTurn(sessionId, command, attachments, 'queue', undefined, signal)
    return true
  }

  const sendPrompt = async (
    sessionId: string,
    text: string,
    attachments: readonly PromptAttachment[],
    mode: RunningInputMode,
    signal?: AbortSignal,
  ): Promise<void> => {
    const subagent = activeSubagentFor(sessionId)
    // Client-owned commands are never spelled as a prompt, whatever route the
    // text took to get here. `/<moveto>:<target>` is rewritten first so the
    // short form is claimed exactly like the spaced form.
    const clientText = normalizeClientCommandText(text)
    if (subagent === undefined && isMovetoCommandLine(clientText)) {
      await runMovetoCommand(clientText)
      return
    }
    if (subagent === undefined && parseSlashCommand(clientText) !== undefined) {
      // Slash commands are control-plane operations.  Sending them through
      // session.prompt turns /plan, /permission, /compact, and every plugin
      // command into a visible model request.  The official WebUI routes
      // the complete line through commands.execute instead, and that route
      // accepts the composer's image attachments.  Editor-context chips are
      // not part of the command payload; they stay attached to the composer
      // for the next message, exactly as they do on the Composer's own
      // command path.  A line DSH answers as unknown is not a command at all
      // and is submitted below as the prompt gesture it spells.
      if ((await executeCommandRequest(sessionId, clientText, attachments, signal)) === 'executed') return
    }
    await sendUserTurn(sessionId, clientText, attachments, mode, subagent, signal)
  }

  const cancelSession = async (sessionId: string): Promise<void> => {
    const subagent = activeSubagentFor(sessionId)
    if (subagent !== undefined && subagent.entry.mode !== 'continuable')
      throw new Error(translate('app.error.subagentInterrupt'))
    await client.request<unknown>(
      subagent === undefined
        ? { type: 'session.cancel', requestId: requestId(), payload: { sessionId } }
        : { type: 'subagent.interrupt', requestId: requestId(), payload: { sessionId } },
    )
  }

  const rememberOpenFile = (candidateId: string): void => {
    const normalized = candidateId.trim()
    if (normalized === '') return
    setState((current) => ({ ...current, preferredOpenFileId: normalized }))
    rememberOpenFileId(normalized)
  }

  const setAgentTeamMode = async (sessionId: string, enabled: boolean): Promise<void> => {
    await client.request<unknown>({
      type: 'session.setAgentTeamMode',
      requestId: requestId(),
      payload: { sessionId, enabled },
    })
  }

  const selectSubagentModel: AppStore['selectSubagentModel'] = async (sessionId, model) => {
    if (
      getState().subagentModelSelection !== true ||
      activeSubagentFor(sessionId)?.entry.mode !== 'continuable'
    )
      throw new Error(translate('app.error.subagentReadOnly'))
    await client.request<unknown>({
      type: 'subagent.selectModel',
      requestId: requestId(),
      payload: { sessionId, model },
    })
    await refreshSessionModelDirectoryForSession(sessionId)
  }

  return {
    configureSession,
    selectSubagentModel,
    setAgentTeamMode,
    executeCommand,
    sendPrompt,
    cancelSession,
    rememberOpenFile,
  }
}
