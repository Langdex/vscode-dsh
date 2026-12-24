import { describe, expect, it } from 'vitest'
import type { ChangeSetFile } from '@dsh-vscode/domain'
import type { ToolTimelineNode } from './ToolCallCollection.js'
import {
  computeNetDiffDelta,
  parseUnifiedDiffToPresentationDiffs,
  projectTurnChanges,
} from './turn-changes.js'

function toolNode(
  id: string,
  turn: number,
  diffs?: readonly { readonly path: string; readonly oldText: string | null; readonly newText: string }[],
  locations?: readonly { readonly path: string }[],
): ToolTimelineNode {
  return {
    kind: 'tool',
    id: `tool:${id}`,
    tool: {
      id,
      name: 'edit',
      title: 'edit',
      category: 'edit',
      status: 'completed',
      turn,
      metadata: { card: 'diff', kind: 'edit' },
      ...(locations === undefined ? {} : { locations }),
      ...(diffs === undefined
        ? {}
        : {
            presentation: {
              phase: 'result',
              card: 'diff',
              title: 'edit',
              diffs,
            },
          }),
    },
  }
}

function upstreamChange(overrides: Partial<ChangeSetFile>): ChangeSetFile {
  return {
    changeId: 'upstream:s1:2:0',
    sessionId: 's1',
    workspaceFolderId: 'ws-1',
    relativePath: 'src/app.ts',
    status: 'modified',
    additions: 5,
    deletions: 2,
    locations: [],
    evidence: 'filesystemObserved',
    applicationState: 'appliedObserved',
    reviewState: 'unreviewed',
    sourceIds: ['workspace/changes:10'],
    sourceInteractionIds: [],
    sourceToolCallIds: [],
    firstSeenAt: 100,
    lastSeenAt: 200,
    identity: {
      stream: 'mux',
      sessionId: 's1',
      serverSeq: 10,
      backendInstanceId: 'inst-1',
      connectionGeneration: 1,
    },
    diffAvailable: true,
    turn: 2,
    ...overrides,
  }
}

it('keeps external diffs separate from a same-name workspace file and uses whole-turn stats', () => {
  const ref = '.dsh-artifacts/11111111-1111-4111-8111-111111111111/index.html'
  const tools = [toolNode('edit', 2, [{ path: ref, oldText: 'a', newText: 'b' }])]
  const changes = [
    upstreamChange({ relativePath: 'index.html' }),
    upstreamChange({
      relativePath: ref,
      historyOnly: true,
      changeId: 'upstream:s1:2:1',
      diffAvailable: true,
      additions: 1086,
    }),
  ]
  const files = projectTurnChanges(tools, changes, 2)?.files
  expect(files).toHaveLength(2)
  expect(files?.map((file) => file.openPath)).toEqual(['index.html', ref])
  expect(files?.[1]).toMatchObject({
    openPath: ref,
    displayPath: 'index.html',
    additions: 1086,
    unsettledPending: false,
    toolDiffs: [],
    canPreviewInline: true,
  })
  expect(projectTurnChanges(tools, changes.slice(0, 1), 2)?.files).toHaveLength(1)
})

describe('turn-changes projection', () => {
  it('computes net added/removed lines without counting unchanged context lines', () => {
    const delta = computeNetDiffDelta([
      {
        oldText: 'ctx1\nctx2\noldLine\nctx3\nctx4\n',
        newText: 'ctx1\nctx2\nnewLineA\nnewLineB\nctx3\nctx4\n',
      },
    ])
    expect(delta).toEqual({ additions: 2, deletions: 1, hasStats: true })
  })

  it('returns undefined when a turn only has location-only tools and no change records', () => {
    const tools = [toolNode('t1', 1, undefined, [{ path: 'src/result.ts' }])]
    expect(projectTurnChanges(tools, [], 1)).toBeUndefined()
  })

  it('uses only workspace/changes for paths, stats and previews, even with matching tool diffs', () => {
    const tools = [
      toolNode('t1', 2, [
        {
          path: '/repo/src/app.ts',
          oldText: 'const a = 1\n',
          newText: 'const a = 2\n',
        },
      ]),
    ]
    const changes = [
      upstreamChange({ changeId: 'upstream:s1:2:0', relativePath: 'src/app.ts', additions: 4, deletions: 1 }),
      upstreamChange({
        changeId: 'upstream:s1:2:1',
        relativePath: 'generated.txt',
        additions: 10,
        deletions: 0,
        historyOnly: true,
      }),
      upstreamChange({
        changeId: 'upstream:s1:1:0',
        turn: 1,
        relativePath: 'earlier.ts',
        additions: 99,
        deletions: 0,
      }),
    ]
    const summary = projectTurnChanges(tools, changes, 2)
    expect(summary).toBeDefined()
    expect(summary?.files.map((file) => file.displayPath)).toEqual(['src/app.ts', 'generated.txt'])
    expect(summary?.totalAdditions).toBe(14)
    expect(summary?.totalDeletions).toBe(1)
    expect(summary?.hasUnsettledPending).toBe(true)
    expect(summary?.files[0]?.changeId).toBe('upstream:s1:2:0')
    expect(summary?.files[0]?.toolDiffs).toHaveLength(0)
    expect(summary?.files[1]?.changeId).toBe('upstream:s1:2:1')
    expect(summary?.files[1]?.toolDiffs).toHaveLength(0)
  })

  it('keeps temporary edits out of modern turns and only falls back on explicit legacy support', () => {
    const tools = [toolNode('edit', 1, [{ path: 'tmp.py', oldText: 'a', newText: 'b' }])]
    const local = upstreamChange({ changeId: 'local', turn: 1, sourceIds: ['edit'], relativePath: 'tmp.py' })
    expect(projectTurnChanges(tools, undefined, 1)).toBeUndefined()
    expect(projectTurnChanges(tools, [], 1)).toBeUndefined()
    expect(projectTurnChanges(tools, [local, upstreamChange({})], 1)).toBeUndefined()
    expect(projectTurnChanges(tools, [local], 1, true)?.files[0]?.toolDiffs).toHaveLength(1)
    const final = upstreamChange({ turn: 1, changeId: 'upstream:s1:1:0', relativePath: 'final.py' })
    for (const legacy of [true, false])
      expect(
        projectTurnChanges(tools, [local, final], 1, legacy)?.files.map((file) => file.openPath),
      ).toEqual(['final.py'])
  })

  it('parses unified diff hunks into ToolPresentationDiff entries', () => {
    const diffs = parseUnifiedDiffToPresentationDiffs(
      'src/app.ts',
      '@@ -1,2 +1,2 @@\n keep\n-old\n+new\n@@ -10,1 +10,2 @@\n end\n+extra',
    )
    expect(diffs).toEqual([
      { path: 'src/app.ts', oldText: 'keep\nold', newText: 'keep\nnew' },
      { path: 'src/app.ts', oldText: 'end', newText: 'end\nextra' },
    ])
  })
})
