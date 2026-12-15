import { describe, expect, it } from 'vitest'

import {
  TRANSCRIPT_MAX_CHARS,
  TRANSCRIPT_MAX_NODES,
  transcriptPatchSchema,
  type TranscriptWindow,
} from '@dsh-vscode/webview-protocol'
import type { TimelineNode } from '@dsh-vscode/timeline'

import { createInitialState } from './store/initial-state.js'
import { installTranscript, installTranscriptPatch, parseTranscript } from './store/transcript-state.js'

const sessionId = 'patch-session'

function assistant(id: string, markdown: string): Extract<TimelineNode, { kind: 'assistant-message' }> {
  return { kind: 'assistant-message', id, markdown, streaming: true, sequence: 10 }
}

function window(): TranscriptWindow {
  return {
    sessionId,
    revision: 4,
    nodes: [assistant('m-1', 'Hello'), assistant('m-2', ' world')],
    eventFacts: [{ id: 'event-10', type: 'message.completed', sequence: 10, representedSequences: 1 }],
    lastSequence: 10,
    hasMore: true,
    beforeSequence: 5,
    historical: false,
    omittedNodeIds: ['omitted-1'],
  }
}

function installed(): ReturnType<typeof installTranscript> {
  const state = { ...createInitialState({}), activeSessionId: sessionId }
  return installTranscript(state, parseTranscript(window()))
}

describe('transcript patches', () => {
  it.each([true, false])(
    'does not prepend replaced reasoning after a full live update (transient: %s)',
    (transient) => {
      const prompt: TimelineNode = { kind: 'user-message', id: 'prompt', markdown: 'First prompt' }
      const reasoning = { markdown: 'Reasoning for the current prompt', streaming: false }
      const live: TimelineNode = {
        kind: 'assistant-message',
        id: 'assistant:1:2',
        markdown: '',
        reasoning,
        turn: 1,
        step: 2,
        sequence: 11,
        streaming: false,
        ...(transient ? { liveAttemptId: 'live-attempt', liveLastIndex: 1 } : {}),
      }
      const durable: TimelineNode = {
        kind: 'assistant-message',
        id: 'durable-12',
        markdown: 'Finished reply',
        reasoning,
        turn: 1,
        step: 2,
        sequence: 12,
        streaming: false,
      }
      const older = { ...assistant('older', 'Earlier reply'), streaming: false }
      const before = installTranscript(
        { ...createInitialState({}), activeSessionId: sessionId },
        { ...window(), delivery: 'live', nodes: [older, prompt, live], lastSequence: 11 },
      )
      const next = installTranscript(before, {
        ...window(),
        revision: 5,
        delivery: 'live',
        nodes: [prompt, durable],
        lastSequence: 12,
      })
      expect(next.timeline.nodes).toEqual([older, prompt, durable])
    },
  )

  it('keeps loaded history when a live patch replaces metadata without a delivery field', () => {
    const initial = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      { ...window(), delivery: 'live' },
    )
    const loaded = installTranscript(initial, {
      ...window(),
      revision: 5,
      delivery: 'prepend',
      nodes: [{ ...assistant('old', 'Old reply'), streaming: false }],
      hasMore: false,
      beforeSequence: 0,
    })
    const next = installTranscriptPatch(loaded, {
      sessionId,
      revision: 6,
      baseRevision: 5,
      changedNodes: [assistant('m-2', ' updated')],
      metadata: {
        lastSequence: 20,
        eventFacts: [],
        omittedNodeIds: [],
        hasMore: true,
        beforeSequence: 5,
        historical: false,
      },
    })
    expect(next.timeline.nodes.map((node) => node.id)).toEqual(['old', 'm-1', 'm-2'])
    expect(next.timeline.nodes.at(-1)).toMatchObject({ markdown: ' updated' })
    expect(next.transcript!.delivery).toBe('live')
    expect(next.transcript!.nodes).toHaveLength(2)
    expect(next.historyHasMore).toBe(false)
    expect(next.historyBeforeSequence).toBe(0)
  })

  it('joins durable timings with older work and keeps them across live patches', () => {
    const base = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      { ...window(), delivery: 'live', turnDurations: { 2: 407_078 } },
    )
    const loaded = installTranscript(base, {
      ...window(),
      revision: 5,
      delivery: 'prepend',
      nodes: [{ ...assistant('old', 'Earlier work'), streaming: false, turn: 2 }],
      turnDurations: { 1: 6_000 },
    })
    expect(loaded.timeline.turnDurations).toEqual({ 1: 6_000, 2: 407_078 })
    const next = installTranscriptPatch(loaded, {
      sessionId,
      revision: 6,
      baseRevision: 5,
      changedNodes: [],
      metadata: {
        lastSequence: 20,
        eventFacts: [],
        omittedNodeIds: [],
        hasMore: true,
        historical: false,
        turnDurations: { 2: null, 3: 8_000 },
      },
    })
    expect(next.timeline.turnDurations).toEqual({ 1: 6_000, 2: null, 3: 8_000 })
  })

  it('appends reasoning and body independently and rejects an incorrect reasoning baseline', () => {
    const initial: TranscriptWindow = {
      ...window(),
      nodes: [
        {
          kind: 'assistant-message',
          id: 'live',
          markdown: 'Answer',
          streaming: true,
          reasoning: { markdown: 'Think', streaming: true },
        },
      ],
    }
    const before = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      parseTranscript(initial),
    )
    const update = {
      node: {
        kind: 'assistant-message' as const,
        id: 'live',
        markdown: ' more',
        streaming: true,
        reasoning: { markdown: ' further', streaming: false },
      },
      markdownLength: 6,
      reasoningLength: 5,
    }
    const patch = { sessionId, revision: 5, baseRevision: 4, changedNodes: [], textUpdates: [update] }
    const next = installTranscriptPatch(before, patch)
    expect(next.transcript!.nodes[0]).toMatchObject({
      markdown: 'Answer more',
      reasoning: { markdown: 'Think further', streaming: false },
    })
    expect(() =>
      installTranscriptPatch(before, { ...patch, textUpdates: [{ ...update, reasoningLength: 4 }] }),
    ).toThrow('reasoning update')
    expect(before.transcript!.nodes[0]).toMatchObject({
      markdown: 'Answer',
      reasoning: { markdown: 'Think' },
    })
  })
  it('applies public text suffixes, preserves other rows, and rejects mismatched lengths', () => {
    const before = installed()
    const update = {
      node: assistant('m-2', '!'),
      markdownLength: 6,
    }
    const patch = { sessionId, revision: 5, baseRevision: 4, changedNodes: [], textUpdates: [update] }
    const next = installTranscriptPatch(before, patch)
    expect(next.transcript!.nodes[0]).toBe(before.transcript!.nodes[0])
    expect(next.transcript!.nodes[1]).toMatchObject({ markdown: ' world!' })
    expect(() =>
      installTranscriptPatch(before, { ...patch, textUpdates: [{ ...update, markdownLength: 5 }] }),
    ).toThrow('matching node')
    expect(
      transcriptPatchSchema.safeParse({ ...patch, changedNodes: [assistant('m-2', 'duplicate')] }).success,
    ).toBe(false)
  })

  it('replaces metadata atomically and clears completed-turn and legacy Todo state', () => {
    const initial = {
      ...window(),
      activeTurn: 3,
      currentTodos: [{ id: 'todo', content: 'Task', status: 'in-progress' as const }],
    }
    const before = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      parseTranscript(initial),
    )
    const next = installTranscriptPatch(before, {
      sessionId,
      revision: 5,
      baseRevision: 4,
      changedNodes: [],
      metadata: {
        lastSequence: 20,
        eventFacts: [],
        omittedNodeIds: ['m-2'],
        hasMore: false,
        historical: false,
      },
    })
    expect(next.timeline.activeTurn).toBeUndefined()
    expect(next.transcript!.currentTodos).toBeUndefined()
    expect(next.transcript!.omittedNodeIds).toEqual(['m-2'])
    expect(next.transcript!.beforeSequence).toBeUndefined()
  })

  it('enforces the exact combined character budget and node count after incremental updates', () => {
    const base = { ...window(), nodes: [assistant('large', '')] }
    const fill = TRANSCRIPT_MAX_CHARS - JSON.stringify(base).length
    const before = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      parseTranscript({ ...base, nodes: [assistant('large', 'x'.repeat(fill))] }),
    )
    expect(() =>
      installTranscriptPatch(before, {
        sessionId,
        revision: 5,
        baseRevision: 4,
        changedNodes: [],
        textUpdates: [
          {
            node: assistant('large', 'x'),
            markdownLength: fill,
          },
        ],
      }),
    ).toThrow('budget')
    const full = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      parseTranscript({
        ...window(),
        nodes: Array.from({ length: TRANSCRIPT_MAX_NODES }, (_, i) => assistant(String(i), '')),
      }),
    )
    expect(() =>
      installTranscriptPatch(full, {
        sessionId,
        revision: 5,
        baseRevision: 4,
        changedNodes: [assistant('extra', '')],
      }),
    ).toThrow('budget')
  })
  it('replaces the changed node in place and keeps every other renderer identity', () => {
    const before = installed()
    const [first, second] = before.transcript!.nodes
    const next = installTranscriptPatch(before, {
      sessionId,
      revision: 5,
      baseRevision: 4,
      changedNodes: [assistant('m-2', ' world more')],
      lastSequence: 11,
    })

    expect(next.transcript!.revision).toBe(5)
    expect(next.transcript!.nodes).toHaveLength(2)
    expect(next.transcript!.nodes[0]).toBe(first)
    expect(next.transcript!.nodes[1]).not.toBe(second)
    expect(next.transcript!.nodes[1]).toMatchObject({ id: 'm-2', markdown: ' world more' })
    expect(next.transcript!.lastSequence).toBe(11)
  })

  it('appends an unknown node id at the tail', () => {
    const before = installed()
    const next = installTranscriptPatch(before, {
      sessionId,
      revision: 5,
      baseRevision: 4,
      changedNodes: [assistant('m-3', ' again')],
    })

    expect(next.transcript!.nodes.map((node) => node.id)).toEqual(['m-1', 'm-2', 'm-3'])
  })

  it('keeps facts, omissions and page bounds that the patch does not carry', () => {
    const before = installed()
    const next = installTranscriptPatch(before, {
      sessionId,
      revision: 5,
      baseRevision: 4,
      changedNodes: [assistant('m-1', 'Hello!')],
    })

    expect(next.transcript!.eventFacts).toEqual(before.transcript!.eventFacts)
    expect(next.transcript!.omittedNodeIds).toEqual(['omitted-1'])
    expect(next.transcript!.beforeSequence).toBe(5)
    expect(next.transcript!.hasMore).toBe(true)
  })

  it('ignores a revision that is not newer than the installed window', () => {
    const before = installed()
    const next = installTranscriptPatch(before, {
      sessionId,
      revision: 4,
      baseRevision: 3,
      changedNodes: [assistant('m-1', 'stale')],
    })
    expect(next).toBe(before)
  })

  it('rejects a patch whose baseline is not the installed revision', () => {
    const before = installed()
    expect(() =>
      installTranscriptPatch(before, {
        sessionId,
        revision: 9,
        baseRevision: 2,
        changedNodes: [assistant('m-1', 'orphan')],
      }),
    ).toThrow('Transcript patch has no matching window.')
  })

  it('tracks exact character budgets across escaped text and split UTF-16 surrogate pairs', () => {
    const emoji = '👩‍💻'
    const high = emoji.slice(0, 1)
    const low = emoji.slice(1)
    const initial = installTranscript(
      { ...createInitialState({}), activeSessionId: sessionId },
      parseTranscript({
        ...window(),
        delivery: 'live',
        nodes: [assistant('m-1', `Line 1\n"quote" ${high}`)],
      }),
    )
    const next = installTranscriptPatch(initial, {
      sessionId,
      revision: 5,
      baseRevision: 4,
      changedNodes: [],
      textUpdates: [
        {
          node: assistant('m-1', `${low} and \\ backslash`),
          markdownLength: `Line 1\n"quote" ${high}`.length,
        },
      ],
    })
    expect(next.timeline.nodeChangeStart).toBe(0)
    expect(next.timeline.nodeChangeBase).toBe(initial.timeline.nodes)
    expect(next.timeline.nodes[0]).toMatchObject({
      markdown: `Line 1\n"quote" ${emoji} and \\ backslash`,
    })
  })
})
