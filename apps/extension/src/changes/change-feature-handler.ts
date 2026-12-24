import { isArtifactReference } from '@dsh-vscode/domain'
import * as vscode from 'vscode'
import {
  AppError,
  type ChangeRejectSkip,
  type ChangeSetFile,
  type DshBackend,
  type SessionDetail,
} from '@dsh-vscode/domain'
import type { ChangeUseCases, NavigationUseCases } from '@dsh-vscode/application'
import { redactMultilineText } from '@dsh-vscode/dsh-adapter'
import type { FeatureHostEvent, FeatureRequest } from '@dsh-vscode/webview-protocol'
import { WorkspacePathGuard } from '../editor/workspace-path-guard.js'
import type { ChangeSetTracker } from './change-set-tracker.js'
import type { PreWriteSnapshotStore } from './pre-write-snapshot-store.js'
import {
  buildSideBySideFromHunks,
  buildSideBySideFromUnifiedDiff,
  type SnapshotDiffContentProvider,
} from './vscode-snapshot-diff-provider.js'

type ChangeFeatureRequest = Extract<
  FeatureRequest,
  {
    readonly type:
      | 'changes.list'
      | 'changes.detail'
      | 'changes.markReviewed'
      | 'changes.acceptAll'
      | 'changes.reject'
      | 'changes.openDiff'
      | 'changes.openTurnDiff'
  }
>

interface ChangeFeatureDependencies {
  readonly changeUseCases: ChangeUseCases
  readonly changeTracker: ChangeSetTracker
  readonly preWriteSnapshots?: PreWriteSnapshotStore
  readonly snapshotDiffProvider?: SnapshotDiffContentProvider
  readonly navigationUseCases?: NavigationUseCases
  readonly openDiffDocument?: (left: vscode.Uri, right: vscode.Uri, title: string) => Promise<void>
  readonly requireBackend: () => DshBackend
  readonly requireCurrentWorkspaceSession: (sessionId: string, signal: AbortSignal) => Promise<SessionDetail>
  readonly featureWorkspaceFolderId: (
    requestedWorkspaceFolderId: string | undefined,
    session: SessionDetail | undefined,
  ) => string
  readonly isOpenWorkspaceFolderId: (workspaceFolderId: string) => boolean
}

function isUnsettledChange(change: ChangeSetFile): boolean {
  return (
    change.historyOnly !== true &&
    change.evidence !== 'failed' &&
    (change.reviewState === 'unreviewed' ||
      change.reviewState === 'viewed' ||
      change.reviewState === 'needs-attention')
  )
}

export async function handleChangeFeatureRequest(
  request: ChangeFeatureRequest,
  signal: AbortSignal,
  dependencies: ChangeFeatureDependencies,
): Promise<unknown> {
  const {
    changeUseCases,
    changeTracker,
    requireBackend,
    requireCurrentWorkspaceSession,
    featureWorkspaceFolderId,
    isOpenWorkspaceFolderId,
  } = dependencies
  if (request.type === 'changes.list') {
    const session =
      request.payload.sessionId === undefined
        ? undefined
        : await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
    const currentWorkspaceId = featureWorkspaceFolderId(request.payload.workspaceFolderId, session)
    const backend = session === undefined ? undefined : requireBackend()
    const refreshed =
      session === undefined ||
      backend?.workspaceChanges === undefined ||
      (await changeTracker.refreshAuthoritative(backend, session.id, currentWorkspaceId, signal))
    const changes = await changeUseCases.list(
      {
        workspaceFolderId: currentWorkspaceId,
        ...(request.payload.sessionId === undefined ? {} : { sessionId: request.payload.sessionId }),
        ...(request.payload.status === undefined
          ? {}
          : { status: fromFeatureChangeStatus(request.payload.status) }),
        ...(request.payload.cursor === undefined ? {} : { cursor: request.payload.cursor }),
        ...(request.payload.limit === undefined ? {} : { limit: request.payload.limit }),
      },
      signal,
    )
    return {
      kind: 'changes',
      items: changes.map(featureChangeSummary),
      ...(backend === undefined ? {} : { workspaceChangesSupported: backend.workspaceChanges !== undefined }),
      refreshFailed: !refreshed,
    }
  }
  if (request.type === 'changes.detail') {
    const detail = await changeUseCases.get(request.payload.changeId, signal)
    if (!isOpenWorkspaceFolderId(detail.workspaceFolderId))
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested change is not owned by this workspace.',
        retryable: false,
      })
    const session = await requireCurrentWorkspaceSession(detail.sessionId, signal)
    featureWorkspaceFolderId(detail.workspaceFolderId, session)
    return {
      kind: 'change.detail',
      change: featureChangeSummary(detail),
      // The diff renders inside a `<pre>`; folding its whitespace would join
      // every hunk into one line.
      ...(detail.redactedDiff === undefined
        ? {}
        : { redactedDiff: redactMultilineText(detail.redactedDiff, 262_144) }),
      truncated: detail.diffTruncated,
    }
  }
  if (request.type === 'changes.markReviewed') {
    const current = await changeUseCases.get(request.payload.changeId, signal)
    if (isArtifactReference(current.relativePath) || !isOpenWorkspaceFolderId(current.workspaceFolderId))
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested change is not owned by this workspace.',
        retryable: false,
      })
    const session = await requireCurrentWorkspaceSession(current.sessionId, signal)
    featureWorkspaceFolderId(current.workspaceFolderId, session)
    const change = await changeUseCases.markReviewed(
      request.payload.changeId,
      fromFeatureReviewState(request.payload.reviewState),
      signal,
    )
    if (
      request.payload.reviewState === 'accepted' &&
      !changeTracker.hasUnsettledForPath(change.sessionId, change.workspaceFolderId, change.relativePath)
    ) {
      dependencies.preWriteSnapshots?.clearFile(
        change.sessionId,
        change.workspaceFolderId,
        change.relativePath,
      )
    }
    return { kind: 'changes', items: [featureChangeSummary(change)] }
  }
  if (request.type === 'changes.acceptAll') {
    const session = await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
    const currentWorkspaceId = featureWorkspaceFolderId(request.payload.workspaceFolderId, session)
    const all = await changeUseCases.list(
      { workspaceFolderId: currentWorkspaceId, sessionId: session.id, limit: 200 },
      signal,
    )
    const targetIds = request.payload.changeIds === undefined ? undefined : new Set(request.payload.changeIds)
    const targets = all.filter(
      (change) => isUnsettledChange(change) && (targetIds === undefined || targetIds.has(change.changeId)),
    )
    const updated: ReturnType<typeof featureChangeSummary>[] = []
    for (const target of targets) {
      signal.throwIfAborted()
      const next = await changeUseCases.markReviewed(target.changeId, 'accepted', signal)
      if (!changeTracker.hasUnsettledForPath(next.sessionId, next.workspaceFolderId, next.relativePath)) {
        dependencies.preWriteSnapshots?.clearFile(next.sessionId, next.workspaceFolderId, next.relativePath)
      }
      updated.push(featureChangeSummary(next))
    }
    return { kind: 'changes', items: updated }
  }
  if (request.type === 'changes.reject') {
    const session = await requireCurrentWorkspaceSession(request.payload.sessionId, signal)
    const currentWorkspaceId = featureWorkspaceFolderId(request.payload.workspaceFolderId, session)
    const all = await changeUseCases.list(
      { workspaceFolderId: currentWorkspaceId, sessionId: session.id, limit: 200 },
      signal,
    )
    const targetIds = request.payload.changeIds === undefined ? undefined : new Set(request.payload.changeIds)
    const targets = all.filter(
      (change) => isUnsettledChange(change) && (targetIds === undefined || targetIds.has(change.changeId)),
    )
    const byPath = new Map<string, ChangeSetFile[]>()
    for (const target of targets) {
      const groupKey = `${target.workspaceFolderId}\u0000${target.relativePath}`
      const existing = byPath.get(groupKey)
      if (existing === undefined) byPath.set(groupKey, [target])
      else existing.push(target)
    }
    const items: ReturnType<typeof featureChangeSummary>[] = []
    const reverted: string[] = []
    const skipped: ChangeRejectSkip[] = []
    for (const group of byPath.values()) {
      signal.throwIfAborted()
      const sample = group[0]!
      if (!isOpenWorkspaceFolderId(sample.workspaceFolderId)) {
        for (const change of group) skipped.push({ changeId: change.changeId, reason: 'path-unsafe' })
        continue
      }
      if (dependencies.preWriteSnapshots === undefined) {
        for (const change of group) skipped.push({ changeId: change.changeId, reason: 'no-snapshot' })
        continue
      }
      const outcome = await dependencies.preWriteSnapshots.revertFile(
        sample.sessionId,
        sample.workspaceFolderId,
        sample.relativePath,
      )
      if (!outcome.ok) {
        for (const change of group) skipped.push({ changeId: change.changeId, reason: outcome.reason })
        continue
      }
      for (const change of group) {
        const next = await changeUseCases.markReviewed(change.changeId, 'rejected', signal)
        items.push(featureChangeSummary(next))
        reverted.push(change.changeId)
      }
    }
    return { kind: 'changes.reject.result', items, reverted, skipped }
  }
  if (request.type === 'changes.openDiff') {
    const detail = await changeUseCases.get(request.payload.changeId, signal)
    if (!isOpenWorkspaceFolderId(detail.workspaceFolderId))
      throw new AppError({
        code: 'RESOURCE_NOT_OWNED',
        message: 'The requested change is not owned by this workspace.',
        retryable: false,
      })
    const session = await requireCurrentWorkspaceSession(detail.sessionId, signal)
    featureWorkspaceFolderId(detail.workspaceFolderId, session)
    const openDiff =
      dependencies.openDiffDocument ??
      (async (left: vscode.Uri, right: vscode.Uri, diffTitle: string) => {
        await vscode.commands.executeCommand('vscode.diff', left, right, diffTitle)
      })
    const snapshot = isUnsettledChange(detail)
      ? dependencies.preWriteSnapshots?.snapshotFor(
          detail.sessionId,
          detail.workspaceFolderId,
          detail.relativePath,
        )
      : undefined
    if (
      snapshot?.state === 'ready' &&
      snapshot.content !== undefined &&
      dependencies.snapshotDiffProvider !== undefined
    ) {
      const guard = new WorkspacePathGuard(vscode.workspace)
      const resolved = guard.resolve(detail.workspaceFolderId, detail.relativePath)
      if (resolved.workspaceFolder.uri.scheme === 'file') {
        const leftUri = dependencies.snapshotDiffProvider.register(detail.relativePath, snapshot.content)
        const title = `${detail.relativePath} (Before ↔ Current)`
        await openDiff(leftUri, resolved.uri, title)
        return { kind: 'changes.diff.opened', mode: 'diff' }
      }
    }
    if (dependencies.snapshotDiffProvider !== undefined) {
      const sideBySide =
        detail.diffs !== undefined && detail.diffs.length > 0
          ? buildSideBySideFromHunks(detail.diffs)
          : detail.redactedDiff !== undefined
            ? buildSideBySideFromUnifiedDiff(detail.redactedDiff)
            : undefined
      if (sideBySide !== undefined) {
        const displayPath = isArtifactReference(detail.relativePath)
          ? detail.relativePath.slice(detail.relativePath.lastIndexOf('/') + 1)
          : detail.relativePath
        const leftUri = dependencies.snapshotDiffProvider.registerText(displayPath, sideBySide.left)
        const rightUri = dependencies.snapshotDiffProvider.registerText(displayPath, sideBySide.right)
        const turnSuffix = detail.turn === undefined ? 'Diff' : `Turn ${detail.turn} Diff`
        await openDiff(leftUri, rightUri, `${displayPath} (${turnSuffix})`)
        return { kind: 'changes.diff.opened', mode: 'diff' }
      }
    }
    if (dependencies.navigationUseCases !== undefined && !isArtifactReference(detail.relativePath)) {
      const location =
        detail.locations.find(
          (candidate) => candidate.path === detail.relativePath && candidate.line !== undefined,
        ) ?? detail.locations.find((candidate) => candidate.path === detail.relativePath)
      await dependencies.navigationUseCases.openFile(
        detail.workspaceFolderId,
        detail.relativePath,
        location?.line === undefined
          ? undefined
          : { start: { line: location.line, column: 0 }, end: { line: location.line, column: 0 } },
        signal,
        false,
      )
      return { kind: 'changes.diff.opened', mode: 'file' }
    }
    throw new AppError({
      code: 'CAPABILITY_UNAVAILABLE',
      message: 'Diff preview is unavailable for this change.',
      retryable: false,
    })
  }
  if (request.type === 'changes.openTurnDiff') {
    if (dependencies.snapshotDiffProvider === undefined)
      throw new AppError({
        code: 'CAPABILITY_UNAVAILABLE',
        message: 'Diff preview is unavailable.',
        retryable: false,
      })
    const sideBySide = buildSideBySideFromHunks(request.payload.diffs)
    if (sideBySide === undefined)
      throw new AppError({
        code: 'CAPABILITY_UNAVAILABLE',
        message: 'Diff preview is unavailable for this turn.',
        retryable: false,
      })
    const leftUri = dependencies.snapshotDiffProvider.registerText(request.payload.fileName, sideBySide.left)
    const rightUri = dependencies.snapshotDiffProvider.registerText(
      request.payload.fileName,
      sideBySide.right,
    )
    const openDiff =
      dependencies.openDiffDocument ??
      (async (left: vscode.Uri, right: vscode.Uri, diffTitle: string) => {
        await vscode.commands.executeCommand('vscode.diff', left, right, diffTitle)
      })
    await openDiff(leftUri, rightUri, request.payload.title)
    return { kind: 'changes.diff.opened', mode: 'diff' }
  }
  throw new Error('Unhandled change request')
}

export function featureChangeSummary(
  change: ChangeSetFile,
): Extract<FeatureHostEvent, { readonly name: 'changes.updated' }>['change'] {
  return {
    changeId: change.changeId,
    sessionId: change.sessionId,
    workspaceFolderId: change.workspaceFolderId,
    relativePath: change.relativePath,
    ...(change.previousRelativePath === undefined
      ? {}
      : { previousRelativePath: change.previousRelativePath }),
    status: change.status,
    ...(change.additions === undefined ? {} : { additions: change.additions }),
    ...(change.deletions === undefined ? {} : { deletions: change.deletions }),
    evidence: featureChangeEvidence(change.evidence),
    applicationState: featureChangeApplicationState(change.applicationState),
    reviewState: change.reviewState,
    sourceIds: [...change.sourceIds],
    locations: change.locations.map((location) => ({
      relativePath: location.path,
      ...(location.line === undefined ? {} : { line: location.line }),
    })),
    firstSeenAt: change.firstSeenAt,
    lastSeenAt: change.lastSeenAt,
    identity: change.identity,
    diffAvailable: change.diffAvailable,
    ...(change.turn === undefined ? {} : { turn: change.turn }),
    ...(change.snapshotState === undefined ? {} : { snapshotState: change.snapshotState }),
    ...(change.historyOnly === true ? { historyOnly: true } : {}),
  }
}

function featureChangeEvidence(
  evidence: ChangeSetFile['evidence'],
): Extract<FeatureHostEvent, { readonly name: 'changes.updated' }>['change']['evidence'] {
  switch (evidence) {
    case 'structuredProposal':
      return 'structured-proposal'
    case 'structuredToolSuccess':
      return 'structured-tool-success'
    case 'filesystemObserved':
      return 'filesystem-observed'
    case 'structuredLocationOnly':
      return 'structured-location-only'
    case 'failed':
      return 'failed'
    case 'incomplete':
      return 'incomplete'
  }
}

function featureChangeApplicationState(
  state: ChangeSetFile['applicationState'],
): Extract<FeatureHostEvent, { readonly name: 'changes.updated' }>['change']['applicationState'] {
  switch (state) {
    case 'proposed':
      return 'proposed'
    case 'appliedObserved':
      return 'applied-observed'
    case 'failed':
      return 'failed'
    case 'unknown':
      return 'unknown'
  }
}

function fromFeatureChangeStatus(
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'unknown',
): ChangeSetFile['status'] {
  return status
}

function fromFeatureReviewState(
  state: 'viewed' | 'accepted' | 'rejected' | 'needs-attention',
): ChangeSetFile['reviewState'] {
  return state
}
