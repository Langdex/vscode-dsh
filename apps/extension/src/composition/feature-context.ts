import type * as vscode from 'vscode'
import { realpathSync } from 'node:fs'
import path from 'node:path'
import {
  AppError,
  type EditorContextOwner,
  type EditorContextResolveInput,
  type SessionDetail,
  type SessionSummary,
} from '@dsh-vscode/domain'
import type { BackendService } from '@dsh-vscode/application'
import { workspaceFolderId } from '../editor/workspace-path-guard.js'
import { isPathWithin } from '../backend/path-safety.js'
import { hasLocalWorkspaceAuthority } from '../view/session-workspace-scope.js'
import { sessionDirectoryRelation, workspaceFolderPathFromSession } from './parent-workspaces.js'

type PromptContextOwner = EditorContextOwner &
  Pick<EditorContextResolveInput, 'promptPathPrefix' | 'promptPathFor'>

export interface FeatureContextDependencies {
  readonly backendService: BackendService
  readonly featureOwner: () => EditorContextOwner
  readonly currentWorkspaceFolders: () => readonly vscode.WorkspaceFolder[]
  readonly workspaceFolderIdForSession: (session: Pick<SessionSummary, 'cwd'>) => string | undefined
  readonly currentWorkspaceFolderId: (this: void) => string | undefined
}

export interface FeatureContext {
  readonly featureContextOwner: (workspaceFolderIdValue?: string) => EditorContextOwner
  readonly currentFeatureSessionBinding: (sessionId: string) => {
    readonly sessionId: string
    readonly backendInstanceId: string
    readonly connectionGeneration: number
  }
  readonly contextOwnerForSession: (
    session: SessionDetail,
    requestedWorkspaceFolderId: string | undefined,
    hasContext: boolean,
  ) => PromptContextOwner
  readonly featureWorkspaceFolderId: (
    requestedWorkspaceFolderId: string | undefined,
    session: SessionDetail | undefined,
  ) => string
}

/**
 * Workspace-folder ownership checks for feature routes: every staged feature
 * resolves the folder it may touch from the open VS Code workspace and refuses
 * cross-folder access instead of trusting the Webview's request.
 */
export function createFeatureContext(deps: FeatureContextDependencies): FeatureContext {
  const {
    backendService,
    featureOwner,
    currentWorkspaceFolders,
    workspaceFolderIdForSession,
    currentWorkspaceFolderId,
  } = deps
  const featureContextOwner = (workspaceFolderIdValue?: string): EditorContextOwner => {
    if (
      workspaceFolderIdValue !== undefined &&
      !currentWorkspaceFolders().some((folder) => workspaceFolderId(folder) === workspaceFolderIdValue)
    )
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested editor context workspace is not open in VS Code.',
        retryable: false,
      })
    return {
      ...featureOwner(),
      ...(workspaceFolderIdValue === undefined ? {} : { workspaceFolderId: workspaceFolderIdValue }),
    }
  }
  const currentFeatureSessionBinding = (
    sessionId: string,
  ): {
    readonly sessionId: string
    readonly backendInstanceId: string
    readonly connectionGeneration: number
  } => {
    const connection = backendService.requireBackend().connection
    if (connection.backendInstanceId === undefined || connection.connectionGeneration === undefined)
      throw new AppError({
        code: 'GENERATION_MISMATCH',
        message: 'The DSH connection identity is not ready for editor context resolution.',
        retryable: true,
      })
    return {
      sessionId,
      backendInstanceId: connection.backendInstanceId,
      connectionGeneration: connection.connectionGeneration,
    }
  }
  const contextOwnerForSession = (
    session: SessionDetail,
    requestedWorkspaceFolderId: string | undefined,
    hasContext: boolean,
  ): PromptContextOwner => {
    if (!hasContext) return featureContextOwner()
    const folders = currentWorkspaceFolders()
    const sessionCwd = session.cwd
    const relation = sessionDirectoryRelation(sessionCwd, folders)
    if (sessionCwd !== undefined && relation !== undefined) {
      if (!hasLocalWorkspaceAuthority(backendService.requireBackend().connection))
        throw editorContextOutsideWorkspace()
      const projected = session.projection?.values.workingDirectory
      const cwd = typeof projected === 'string' && projected !== '' ? projected : sessionCwd
      if (relation === 'child') {
        const matches = folders.filter(
          (folder) =>
            folder.uri.scheme === 'file' &&
            (requestedWorkspaceFolderId === undefined ||
              workspaceFolderId(folder) === requestedWorkspaceFolderId) &&
            isPathWithin(folder.uri.fsPath, sessionCwd),
        )
        const folder = matches.length === 1 ? matches[0] : undefined
        if (folder === undefined || !path.isAbsolute(cwd) || !isPathWithin(folder.uri.fsPath, cwd))
          throw editorContextOutsideWorkspace()
        return {
          ...featureContextOwner(workspaceFolderId(folder)),
          promptPathFor: (relativePath) => childPromptPath(folder.uri.fsPath, cwd, relativePath),
        }
      }
      const matching = folders.flatMap((folder) => {
        const id = workspaceFolderId(folder)
        if (requestedWorkspaceFolderId !== undefined && requestedWorkspaceFolderId !== id) return []
        const sessionPrefix = workspaceFolderPathFromSession(sessionCwd, folder)
        if (sessionPrefix === undefined) return []
        const prefix = cwd === sessionCwd ? sessionPrefix : workspaceFolderPathFromSession(cwd, folder)
        return prefix === undefined ? [] : [{ id, prefix }]
      })
      const match = matching.length === 1 ? matching[0] : undefined
      if (match === undefined)
        throw new AppError({
          code: 'RESOURCE_NOT_OWNED',
          message: 'Select editor context from a single open folder inside the session directory.',
          retryable: false,
        })
      return {
        ...featureContextOwner(match.id),
        ...(match.prefix === '' ? {} : { promptPathPrefix: match.prefix }),
      }
    }
    const sessionWorkspaceFolderId = workspaceFolderIdForSession(session)
    if (
      requestedWorkspaceFolderId !== undefined &&
      sessionWorkspaceFolderId !== undefined &&
      requestedWorkspaceFolderId !== sessionWorkspaceFolderId
    )
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The editor context belongs to a different workspace folder than this session.',
        retryable: false,
      })
    const resolvedWorkspaceFolderId = requestedWorkspaceFolderId ?? sessionWorkspaceFolderId
    if (resolvedWorkspaceFolderId === undefined)
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The session workspace folder could not be resolved safely.',
        retryable: false,
      })
    if (!folders.some((folder) => workspaceFolderId(folder) === resolvedWorkspaceFolderId))
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested editor context workspace is not open in VS Code.',
        retryable: false,
      })
    return featureContextOwner(resolvedWorkspaceFolderId)
  }
  const featureWorkspaceFolderId = (
    requestedWorkspaceFolderId: string | undefined,
    session: SessionDetail | undefined,
  ): string => {
    if (sessionDirectoryRelation(session?.cwd, currentWorkspaceFolders()) !== undefined)
      throw editorContextOutsideWorkspace()
    const sessionWorkspaceFolderId = session === undefined ? undefined : workspaceFolderIdForSession(session)
    if (
      requestedWorkspaceFolderId !== undefined &&
      sessionWorkspaceFolderId !== undefined &&
      requestedWorkspaceFolderId !== sessionWorkspaceFolderId
    )
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested feature workspace does not own this session.',
        retryable: false,
      })
    const resolved = requestedWorkspaceFolderId ?? sessionWorkspaceFolderId ?? currentWorkspaceFolderId()
    if (
      resolved === undefined ||
      !currentWorkspaceFolders().some((folder) => workspaceFolderId(folder) === resolved)
    )
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested feature workspace is not open in VS Code.',
        retryable: false,
      })
    return resolved
  }
  return {
    featureContextOwner,
    currentFeatureSessionBinding,
    contextOwnerForSession,
    featureWorkspaceFolderId,
  }
}

function childPromptPath(root: string, cwd: string, relativePath: string): string {
  try {
    const directory = realpathSync.native(cwd)
    const file = realpathSync.native(path.resolve(root, relativePath))
    if (isPathWithin(root, file) && isPathWithin(root, directory))
      return path.relative(directory, file).split(path.sep).join('/')
  } catch {
    // The file or working directory is no longer available.
  }
  throw new AppError({
    code: 'RESOURCE_NOT_OWNED',
    message: 'Select a file inside the open VS Code folder that contains this session.',
    retryable: false,
  })
}

function editorContextOutsideWorkspace(): AppError {
  return new AppError({
    code: 'RESOURCE_NOT_OWNED',
    message: 'Open the session directory in VS Code to use its editor context.',
    retryable: false,
  })
}
