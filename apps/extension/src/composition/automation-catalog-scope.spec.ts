import { describe, expect, it, vi, type Mock } from 'vitest'
import type { BackendService } from '@dsh-vscode/application'
import type { Automation, AutomationRepository, DshBackend, WorkspaceSummary } from '@dsh-vscode/domain'

vi.mock('vscode', () => ({ workspace: { isTrusted: true } }))

import { createFeatureRequestHandler } from './feature-request-handler.js'

const timestamp = '2026-12-21T09:38:14.324Z'
const record = {
  id: 'schedule-9784abc0-2ee0-4f60-bf45-e7ce36e6ab67',
  kind: 'rrule' as const,
  title: '推荐家常菜做法',
  prompt: '[redacted prompt]',
  scheduledAt: '2026-12-23T09:30:00.000Z',
  rrule: 'RRULE:FREQ=WEEKLY;BYDAY=WE,FR',
}

const currentWorkspace: WorkspaceSummary = {
  id: 'workspace-current',
  name: 'vscode-dsh',
  path: 'D:\\Git\\vscode-dsh',
  sessionIds: ['session-current'],
  createdAt: timestamp,
  updatedAt: timestamp,
  sessionCount: 1,
}
const remoteWorkspace: WorkspaceSummary = {
  id: 'workspace-remote',
  name: 'DeepSeek',
  path: 'D:\\Users\\DeepSeek',
  sessionIds: ['session-1279cd9a-4d53-42f6-a46f-90032d3d50de'],
  createdAt: timestamp,
  updatedAt: timestamp,
  sessionCount: 1,
}

const sessionTask = {
  record,
  status: 'active',
  revision: timestamp,
  target: 'session',
  sessionId: 'session-1279cd9a-4d53-42f6-a46f-90032d3d50de',
  running: false,
  lastDelivery: timestamp,
} satisfies Automation

const folderTask = {
  record: { ...record, id: 'schedule-e13b6489-03e4-49af-be6c-ee0fa2b653d3', title: '推荐花束' },
  status: 'active',
  revision: timestamp,
  target: 'new',
  running: false,
  cwd: 'D:\\Users\\DeepSeek',
} satisfies Automation & { readonly cwd: string }

interface Harness {
  readonly catalog: Mock<AutomationRepository['catalog']>
  readonly execute: Mock<AutomationRepository['execute']>
  readonly handleFeatureRequest: ReturnType<typeof createFeatureRequestHandler>['handleFeatureRequest']
  readonly listAll: Mock
  readonly listCurrentWorkspaces: Mock
}

function harness(): Harness {
  const catalog = vi.fn<AutomationRepository['catalog']>().mockResolvedValue([sessionTask, folderTask])
  const execute = vi.fn<AutomationRepository['execute']>().mockResolvedValue('changed')
  const listAll = vi.fn().mockResolvedValue([currentWorkspace, remoteWorkspace])
  const listCurrentWorkspaces = vi.fn().mockResolvedValue([currentWorkspace])
  const backend = {
    automations: { catalog, execute },
    workspaces: { list: listAll },
  } as unknown as DshBackend
  const { handleFeatureRequest } = createFeatureRequestHandler({
    backendService: { requireBackend: () => backend } as unknown as BackendService,
    listCurrentWorkspaces,
  } as never)
  return { catalog, execute, handleFeatureRequest, listAll, listCurrentWorkspaces }
}

describe('automation catalog scope', () => {
  it('lists host-wide automations whose session or folder belongs to another DSH workspace', async () => {
    const { catalog, handleFeatureRequest, listAll, listCurrentWorkspaces } = harness()
    const signal = new AbortController().signal
    const { cwd: folderPath, ...folderTaskSummary } = folderTask
    expect(folderPath).toBe('D:\\Users\\DeepSeek')

    await expect(
      handleFeatureRequest({ type: 'schedule.catalog', requestId: 'catalog', payload: {} }, signal),
    ).resolves.toEqual({
      kind: 'automation.catalog',
      items: [sessionTask, { ...folderTaskSummary, workspaceId: remoteWorkspace.id }],
      workspaces: [
        { id: currentWorkspace.id, name: currentWorkspace.name },
        { id: remoteWorkspace.id, name: remoteWorkspace.name },
      ],
    })
    expect(catalog).toHaveBeenCalledWith(signal)
    expect(listAll).toHaveBeenCalledWith(signal)
    expect(listCurrentWorkspaces).not.toHaveBeenCalled()
  })

  it('lets the current VS Code window manage an automation bound to another workspace session', async () => {
    const { catalog, execute, handleFeatureRequest } = harness()
    const signal = new AbortController().signal
    const action = { action: 'pause' as const, id: sessionTask.record.id, revision: sessionTask.revision }

    await expect(
      handleFeatureRequest({ type: 'automation.execute', requestId: 'pause', payload: action }, signal),
    ).resolves.toEqual({ kind: 'automation.result', result: 'changed' })
    expect(catalog).toHaveBeenCalledWith(signal)
    expect(execute).toHaveBeenCalledWith(action, undefined, signal)
  })
})
