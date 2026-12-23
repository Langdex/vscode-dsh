import { describe, expect, it } from 'vitest'
import type { DisplayTimelineNode } from './timeline-shared.js'
import { createFocusedTimelineProjector } from './focused-timeline-projection.js'

const message = (
  id: string,
  turn: number,
  completed = true,
): Extract<DisplayTimelineNode, { readonly kind: 'assistant-message' }> => ({
  kind: 'assistant-message',
  id,
  markdown: id,
  streaming: !completed,
  turn,
  turnCompleted: completed,
})

const injection = (
  id: string,
  turn: number | undefined,
  entries = 1,
): Extract<DisplayTimelineNode, { readonly kind: 'context-injection-group' }> => ({
  kind: 'context-injection-group',
  id,
  ...(turn === undefined ? {} : { turn }),
  entries: Array.from({ length: entries }, (_, index) => ({
    id: `${id}:entry:${index}`,
    labels: ['AGENTS.md'],
    preview: 'Project rules',
  })),
})

describe('focused Turn presentation', () => {
  it('leaves DSH events between the steps that produced them', () => {
    const event = { kind: 'event-group', id: 'events', events: [], textSize: 4 } as const
    const project = createFocusedTimelineProjector()
    const a = message('one', 1),
      b = message('two', 1)
    expect(project([a, event, b]).map((row) => row.kind)).toEqual([
      'focused-turn',
      'event-group',
      'focused-turn',
    ])
    expect(project([a, b])).toHaveLength(1)
  })
  it('retains a single compaction through empty, live and settled replies', () => {
    const project = createFocusedTimelineProjector()
    const record: DisplayTimelineNode = {
      kind: 'compaction',
      id: 'c',
      compaction: { id: 'c', phase: 'end', replacedCount: 1, estimatedTokens: 100 },
    }
    const empty = { ...message('a', 1, false), markdown: '' }
    for (const reply of [
      empty,
      { ...empty, interrupted: true as const, streaming: false },
      message('a', 1, false),
      message('a', 1),
    ]) {
      const rows = project([reply, record])
      expect(
        rows
          .flatMap((row) => (row.kind === 'focused-turn' ? [...row.nodes] : [row]))
          .filter((row) => row === record),
      ).toHaveLength(1)
    }
  })
  it('keeps the live body outside work without declaring the turn complete', () => {
    const project = createFocusedTimelineProjector()
    const before = { ...message('progress', 1), turnCompleted: false }
    const live = { ...message('live', 1, false), step: 2 }
    const [streaming] = project([before, live])
    expect(streaming?.kind === 'focused-turn' && streaming.answer).toBe(live)
    expect(streaming?.kind === 'focused-turn' && streaming.foldable).toBe(false)
    const settled = { ...live, streaming: false }
    const [waiting] = project([before, settled])
    expect(waiting?.kind === 'focused-turn' && waiting.answer).toBe(settled)
    expect(waiting?.kind === 'focused-turn' && waiting.foldable).toBe(false)
    const [working] = project([
      before,
      settled,
      {
        kind: 'tool',
        id: 'next',
        tool: {
          id: 'next',
          name: 'read',
          title: 'Read next',
          category: 'read',
          turn: 1,
          step: 3,
          status: 'running',
          metadata: {},
        },
      },
    ])
    expect(working?.kind === 'focused-turn' && working.answer).toBeUndefined()
  })
  it('uses the completed transcript tail rather than requiring intermediate steps to close the Turn', () => {
    // closeTurn marks only the final visible reply turnCompleted; settled
    // commentary and reasoning deliberately keep turnCompleted: false.
    const earlier: DisplayTimelineNode = {
      ...message('commentary', 1),
      turnCompleted: false,
    }
    const answer = message('answer', 1)
    const project = createFocusedTimelineProjector()
    const [completed] = project([earlier, answer])
    expect(completed?.kind === 'focused-turn' && completed.foldable).toBe(true)
    expect(completed?.kind === 'focused-turn' && completed.answer).toBe(answer)

    const [stillOpen] = project([message('earlier-completed', 1), { ...answer, turnCompleted: false }])
    expect(stillOpen?.kind === 'focused-turn' && stillOpen.foldable).toBe(false)
  })

  it('selects only the last finalized tool-free reply and preserves original identities', () => {
    const earlier = Object.freeze(message('commentary', 1))
    const answer = Object.freeze(message('answer', 1))
    const source = Object.freeze([earlier, answer])
    const [group] = createFocusedTimelineProjector()(source)
    expect(group?.kind).toBe('focused-turn')
    if (group?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(group.foldable).toBe(true)
    expect(group.answer).toBe(answer)
    expect(group.nodes).toEqual(source)
    expect(group.sourceIds).toEqual(['commentary', 'answer'])
  })

  it('keeps the context injected during a Turn inside that Turn row', () => {
    const first = { ...message('first', 1), turnCompleted: false }
    const injected = injection('context', 1)
    const answer = message('answer', 1)
    const rows = createFocusedTimelineProjector()([first, injected, answer])
    expect(rows).toHaveLength(1)
    const [row] = rows
    if (row?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(row.nodes).toEqual([first, injected, answer])
    expect(row.sourceIds).toEqual(['first', 'context:entry:0', 'answer'])
    expect(row.answer).toBe(answer)
    expect(row.foldable).toBe(true)
  })

  it('absorbs a step with no Turn coordinate so the finished Turn still folds', () => {
    const first = { ...message('first', 1), turnCompleted: false }
    const untracked = {
      kind: 'tool',
      id: 'untracked',
      tool: {
        id: 'untracked',
        name: 'run_code',
        category: 'execution',
        title: 'Run code',
        status: 'completed',
        metadata: {},
      },
    } as unknown as DisplayTimelineNode
    const answer = message('answer', 1)
    const rows = createFocusedTimelineProjector()([first, untracked, answer])
    expect(rows).toHaveLength(1)
    if (rows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(rows[0].foldable).toBe(true)
    expect(rows[0].answer).toBe(answer)
    expect(rows[0].nodes).toContain(untracked)
    // A running Turn absorbs it too: the step stays hidden behind the live
    // header until the reader opens the process.
    const running = createFocusedTimelineProjector()([{ ...first, streaming: true }, untracked])
    expect(running.map((row) => row.kind)).toEqual(['focused-turn'])
    if (running[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(running[0].nodes).toContain(untracked)
  })

  it('absorbs context into the Turn row that owns it, finished or still running', () => {
    const before = { ...message('before', 1), turnCompleted: false }
    const after = message('after', 1)
    for (const orphan of [injection('unturned', undefined), injection('empty', 1, 0)]) {
      const rows = createFocusedTimelineProjector()([before, orphan, after])
      expect(rows).toHaveLength(1)
      if (rows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
      expect(rows[0].nodes).toContain(orphan)
      // A running Turn owns the context beside it too: at the start of a
      // conversation the injection must not stand above the working step.
      const running = createFocusedTimelineProjector()([before, orphan])
      expect(running.map((row) => row.kind)).toEqual(['focused-turn'])
      if (running[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
      expect(running[0].nodes).toContain(orphan)
    }
    // Context injected before the Turn's first step joins that Turn's row.
    const leading = injection('leading', 1)
    const first = { ...message('first', 1), turnCompleted: false }
    const rows = createFocusedTimelineProjector()([leading, first])
    expect(rows.map((row) => row.kind)).toEqual(['focused-turn'])
    if (rows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(rows[0].nodes).toEqual([leading, first])
  })

  it('keeps a running Turn on one row across the steps between its tools', () => {
    const first = { ...message('first', 1), turnCompleted: false }
    const second = { ...message('second', 1), turnCompleted: false, step: 2 }
    const untracked = {
      kind: 'tool',
      id: 'untracked',
      tool: {
        id: 'untracked',
        name: 'run_code',
        category: 'execution',
        title: 'Run code',
        status: 'completed',
        metadata: {},
      },
    } as unknown as DisplayTimelineNode
    const rows = createFocusedTimelineProjector()([first, untracked, second])
    expect(rows).toHaveLength(1)
    if (rows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(rows[0].live).toBe(true)
    expect(rows[0].nodes).toEqual([first, untracked, second])
  })

  it('keeps context injected mid-Turn inside the running Turn row', () => {
    const first = { ...message('first', 1), turnCompleted: false }
    const injected = injection('context', 1)
    const second = { ...message('second', 1), turnCompleted: false, step: 2 }
    const rows = createFocusedTimelineProjector()([first, injected, second])
    expect(rows.map((row) => row.kind)).toEqual(['focused-turn'])
    if (rows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(rows[0].nodes).toEqual([first, injected, second])
    expect(rows[0].foldable).toBe(false)
  })

  it('folds compaction records into the finished Turn that provoked them', () => {
    const compaction = (id: string): DisplayTimelineNode => ({
      kind: 'compaction',
      id,
      compaction: { id, phase: 'end', replacedCount: 1, estimatedTokens: 3_700 },
    })
    const record = compaction('c1')
    const first = message('first', 1)
    const second = message('second', 2)
    const rows = createFocusedTimelineProjector()([first, record, second])
    expect(rows.map((row) => row.kind)).toEqual(['focused-turn', 'focused-turn'])
    if (rows[0]?.kind !== 'focused-turn' || rows[1]?.kind !== 'focused-turn')
      throw new Error('Expected focused turns')
    expect(rows[0].nodes).toContain(record)
    expect(rows[1].nodes).not.toContain(record)
    // A record between two Turns follows the preceding one, never both.
    const reused = createFocusedTimelineProjector()([first, record, second])
    expect(reused.map((row) => row.kind)).toEqual(['focused-turn', 'focused-turn'])
    // A trailing compaction still folds into the Turn it followed.
    expect(createFocusedTimelineProjector()([first, record]).map((row) => row.kind)).toEqual(['focused-turn'])
    // A record with no Turn before it joins the Turn that absorbed it instead of
    // standing on its own.
    const leading = createFocusedTimelineProjector()([record, first])
    expect(leading.map((row) => row.kind)).toEqual(['focused-turn'])
    if (leading[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(leading[0].nodes).toContain(record)
    // A running Turn absorbs its record too, so the live thinking header stays
    // the only line while the process streams.
    const live = message('live', 3, false)
    const trailing = compaction('c2')
    const streaming = createFocusedTimelineProjector()([live, trailing])
    expect(streaming.map((row) => row.kind)).toEqual(['focused-turn'])
    if (streaming[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(streaming[0].nodes).toContain(live)
    expect(streaming[0].nodes).toContain(trailing)
    // A mid-turn compaction between two steps of the same Turn stays with that Turn.
    const step1 = { ...message('step1', 4), turnCompleted: false, step: 1 }
    const step2 = { ...message('step2', 4), step: 2 }
    const mid = compaction('c3')
    const midRows = createFocusedTimelineProjector()([step1, mid, step2])
    expect(midRows.map((row) => row.kind)).toEqual(['focused-turn'])
    if (midRows[0]?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(midRows[0].nodes).toContain(mid)
  })

  it('keeps live, interrupted, failed and tool-ending process open', () => {
    for (const source of [
      [message('live', 1, false)],
      [{ ...message('interrupted', 1), interrupted: true } as DisplayTimelineNode],
      [
        message('failed', 1),
        {
          kind: 'turn-terminal',
          id: 'failure',
          turn: 1,
          sequence: 4,
          reason: 'error',
        } as DisplayTimelineNode,
      ],
    ]) {
      const [group] = createFocusedTimelineProjector()(source)
      expect(group?.kind === 'focused-turn' && group.foldable).toBe(false)
    }
    const [group] = createFocusedTimelineProjector()([
      message('commentary', 1),
      {
        kind: 'tool',
        id: 'call',
        tool: {
          id: 'call',
          name: 'dynamic',
          title: 'Dynamic tool',
          category: 'other',
          turn: 1,
          status: 'completed',
          metadata: {},
        },
      },
    ])
    expect(group?.kind === 'focused-turn' && group.answer).toBeUndefined()
  })

  it('does not fold unknown coordinates or cross human input, notices and turn boundaries', () => {
    const unknown: DisplayTimelineNode = {
      kind: 'assistant-message',
      id: 'legacy',
      markdown: 'legacy',
      streaming: false,
    }
    const input: DisplayTimelineNode = { kind: 'user-message', id: 'steer', markdown: 'change direction' }
    const notice: DisplayTimelineNode = { kind: 'notice', id: 'warn', level: 'warning', text: 'Warning' }
    const rows = createFocusedTimelineProjector()([
      unknown,
      message('before', 1),
      input,
      message('after', 1),
      notice,
      message('new', 2),
    ])
    expect(rows.map((row) => row.kind)).toEqual([
      'assistant-message',
      'focused-turn',
      'user-message',
      'focused-turn',
      'notice',
      'focused-turn',
    ])
    expect(rows[0]).toBe(unknown)
    expect(rows[2]).toBe(input)
    expect(rows[4]).toBe(notice)
  })

  it('retains unchanged rows on tail updates and reprojects replaced or prepended history', () => {
    const project = createFocusedTimelineProjector()
    const first: DisplayTimelineNode[] = [
      message('old', 1),
      { kind: 'user-message', id: 'user', markdown: 'next' },
      message('tail', 2, false),
    ]
    const before = project(first)
    expect(project(first)).toBe(before)
    const after = project([...first.slice(0, -1), message('tail', 2)])
    expect(after[0]).toBe(before[0])
    const prepended = project([message('earlier', 0), ...first])
    expect(prepended.length).toBe(4)
    expect(project([message('replacement', 9)])[0]?.id).toBe('focused-turn:replacement')
  })

  it('updates a visible streaming reply without rebuilding its work summary', () => {
    const project = createFocusedTimelineProjector()
    const prefix: DisplayTimelineNode[] = [
      message('old', 1),
      { kind: 'user-message', id: 'user', markdown: 'next' },
    ]
    const live = { ...message('tail', 2, false), reasoning: { markdown: 'done', streaming: false } }
    const initial = project([...prefix, live], prefix)
    const prior = initial.at(-1)
    if (prior?.kind !== 'focused-turn') throw new Error('Expected focused turn')

    const longer = { ...live, markdown: 'tail grows', reasoning: { ...live.reasoning } }
    const updated = project([...prefix, longer], prefix)
    const current = updated.at(-1)
    if (current?.kind !== 'focused-turn') throw new Error('Expected focused turn')
    expect(updated[0]).toBe(initial[0])
    expect(current.answer).toBe(longer)
    expect(current.processSummary).toBe(prior.processSummary)
    expect(current.sourceIds).toBe(prior.sourceIds)

    const finished = { ...longer, streaming: false, turnCompleted: true }
    const completed = project([...prefix, finished], prefix).at(-1)
    expect(completed?.kind === 'focused-turn' && completed.foldable).toBe(true)
    expect(completed?.kind === 'focused-turn' && completed.answer).toBe(finished)
  })

  it('keeps one Turn in one row without losing a single source message', () => {
    const source = Array.from({ length: 1_000 }, (_, index) => message(`message-${index}`, 1))
    const rows = createFocusedTimelineProjector()(source)
    expect(rows).toHaveLength(1)
    const [group] = rows
    expect(group?.kind === 'focused-turn' && group.sourceIds).toEqual(source.map((node) => node.id))
    expect(group?.kind === 'focused-turn' && group.nodes).toHaveLength(1_000)
    expect(group?.kind === 'focused-turn' && group.id).toBe('focused-turn:message-0')
  })

  it('keeps submitted plans outside a folded process', () => {
    const plan: DisplayTimelineNode = {
      kind: 'tool',
      id: 'plan',
      tool: {
        id: 'plan',
        name: 'dynamic-plan',
        title: 'Plan',
        category: 'other',
        turn: 1,
        status: 'completed',
        metadata: {},
        submittedPlan: { title: 'Review plan', markdown: 'Decide this' },
      },
    }
    expect(createFocusedTimelineProjector()([message('before', 1), plan, message('answer', 1)])[1]).toBe(plan)
  })

  it('keeps the whole Turn row open while it is active, failed or interrupted by human input', () => {
    const history = Array.from({ length: 60 }, (_, index) => message(`step-${index}`, 1))
    const project = createFocusedTimelineProjector()
    const completed = project(history)
    expect(completed).toHaveLength(1)
    expect(completed.every((row) => row.kind === 'focused-turn' && row.foldable)).toBe(true)
    for (const source of [
      [...history, message('live', 1, false)],
      [
        ...history,
        { kind: 'turn-terminal' as const, id: 'error', turn: 1, sequence: 90, reason: 'error' as const },
      ],
      [
        ...history,
        { kind: 'user-message' as const, id: 'steer', markdown: 'Change direction' },
        message('next', 1),
      ],
    ])
      expect(
        project(source)
          .filter((row) => row.kind === 'focused-turn')
          .every((row) => !row.foldable),
      ).toBe(true)
  })

  it('reprojects the single Turn row when a completed reply is replaced in place', () => {
    const project = createFocusedTimelineProjector()
    const history = Array.from({ length: 60 }, (_, index) => message(`step-${index}`, 1))
    const before = project(history)
    const after = project([...history.slice(0, -1), message('changed-answer', 1)])
    expect(before).toHaveLength(1)
    expect(after).toHaveLength(1)
    expect(after[0]).not.toBe(before[0])
    const last = after.at(-1)
    expect(last?.kind === 'focused-turn' && last.foldable).toBe(true)
    expect(last?.kind === 'focused-turn' && last.answer?.id).toBe('changed-answer')
  })

  it('does not report the process complete without the tool step coordinates', () => {
    const call: DisplayTimelineNode = {
      kind: 'tool',
      id: 'tool',
      tool: {
        id: 'tool',
        name: 'dynamic',
        title: 'Tool',
        category: 'other',
        turn: 1,
        status: 'completed',
        metadata: {},
      },
    }
    const [row] = createFocusedTimelineProjector()([message('commentary', 1), call, message('reply', 1)])
    expect(row?.kind === 'focused-turn' && row.foldable).toBe(false)
  })
})
