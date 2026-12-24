import { describe, expect, it } from 'vitest'
import {
  diagnosticsSnapshotSchema,
  hostEnvelopeSchema,
  hostMessageSchema,
  webviewRequestSchema,
} from './schemas.js'
import { featureHostEventSchema, featureRequestSchema, featureResponseSchema } from './feature-schemas.js'
import { transcriptNodeSchema } from './transcript.js'

describe('turn usage route protocol', () => {
  const assistantMessage = (turnUsage: Record<string, unknown>): Record<string, unknown> => ({
    kind: 'assistant-message',
    id: 'assistant-usage-1',
    markdown: 'Answer',
    streaming: false,
    turnCompleted: true,
    turnUsage,
  })

  it('carries ordered provider/model routes with exact Turn usage', () => {
    const parsed = transcriptNodeSchema.safeParse(
      assistantMessage({
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 20,
        cacheReadTokens: 3,
        routes: [
          { provider: 'provider-a', model: 'model-a' },
          { provider: 'provider-b', model: 'model-b' },
        ],
      }),
    )
    expect(parsed.success).toBe(true)
    if (parsed.success && parsed.data.kind === 'assistant-message')
      expect(parsed.data.turnUsage?.routes).toEqual([
        { provider: 'provider-a', model: 'model-a' },
        { provider: 'provider-b', model: 'model-b' },
      ])
  })

  it.each([
    ['empty provider', [{ provider: '', model: 'model-a' }]],
    ['empty model', [{ provider: 'provider-a', model: '' }]],
    ['non-string route', [{ provider: 1, model: 'model-a' }]],
    ['extra route field', [{ provider: 'provider-a', model: 'model-a', endpoint: 'https://secret' }]],
    ['non-array routes', { provider: 'provider-a', model: 'model-a' }],
    ['too many routes', Array.from({ length: 257 }, (_, index) => ({ provider: 'p', model: String(index) }))],
  ])('rejects %s in turn usage routes', (_name, routes) => {
    const result = transcriptNodeSchema.safeParse(
      assistantMessage({ inputTokens: 10, outputTokens: 5, totalTokens: 15, routes }),
    )
    expect(result.success).toBe(false)
  })
})

describe('generic Webview host response values', () => {
  it('carries bounded session-search completeness metadata in the generic host result', () => {
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'response',
          requestId: 'session-search-1',
          ok: true,
          payload: { items: [], searchHasMore: true },
        },
      }).success,
    ).toBe(true)
  })
})

describe('custom provider Webview protocol', () => {
  it('accepts the fixed keyboard-shortcuts host action without a dynamic command payload', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'settings.openKeyboardShortcuts',
        requestId: 'keyboard-shortcuts-1',
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'settings.openKeyboardShortcuts',
        requestId: 'keyboard-shortcuts-2',
        payload: { command: 'arbitrary.command' },
      }).success,
    ).toBe(false)
  })

  it('accepts only the non-secret provider draft and its CAS revision', () => {
    const result = webviewRequestSchema.safeParse({
      type: 'provider.custom.create',
      requestId: 'request-1',
      payload: {
        settingsNamespace: 'llm-pi-ai',
        collectionPath: ['providers'],
        providerId: 'gateway',
        displayName: 'Gateway',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:9000/v1',
        models: [{ id: 'gateway-chat', contextWindow: 128_000 }],
        expectedRevision: 7,
      },
    })

    expect(result.success).toBe(true)
  })

  it('validates modality metadata while preserving open provider model metadata', () => {
    const create = (model: Record<string, unknown>): ReturnType<typeof webviewRequestSchema.safeParse> =>
      webviewRequestSchema.safeParse({
        type: 'provider.custom.create',
        requestId: 'request-1',
        payload: {
          settingsNamespace: 'llm-pi-ai',
          collectionPath: ['providers'],
          providerId: 'gateway',
          api: 'openai-completions',
          baseUrl: 'http://127.0.0.1:9000/v1',
          models: [model],
          expectedRevision: 7,
        },
      })

    const valid = create({
      id: 'gateway-chat',
      input: ['text', 'image'],
      inputModalities: ['text', 'image'],
      providerFeatures: { cachedPrompts: true },
    })
    expect(valid.success).toBe(true)
    if (valid.success)
      expect(valid.data).toMatchObject({
        payload: {
          models: [{ input: ['text', 'image'], inputModalities: ['text', 'image'] }],
        },
      })
    expect(create({ id: 'gateway-chat', input: [] }).success).toBe(true)
    expect(create({ id: 'gateway-chat', inputModalities: ['audio'] }).success).toBe(false)
    expect(create({ id: 'gateway-chat', inputModalities: 'image' }).success).toBe(false)
    expect(create({ id: 'gateway-chat', inputModalities: [] }).success).toBe(false)
    expect(create({ id: 'gateway-chat', input: ['audio'] }).success).toBe(false)
    expect(create({ id: 'gateway-chat', input: 'image' }).success).toBe(false)
  })

  it('accepts a write-only API key for custom create and discovery', () => {
    const create = webviewRequestSchema.safeParse({
      type: 'provider.custom.create',
      requestId: 'request-1',
      payload: {
        settingsNamespace: 'llm-pi-ai',
        collectionPath: ['providers'],
        providerId: 'gateway',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:9000/v1',
        models: [{ id: 'gateway-chat' }],
        expectedRevision: 7,
        apiKey: 'fixture-key',
      },
    })
    const discover = webviewRequestSchema.safeParse({
      type: 'models.discover.custom',
      requestId: 'request-2',
      payload: {
        settingsNamespace: 'llm-pi-ai',
        providerId: 'gateway',
        baseUrl: 'http://127.0.0.1:9000/v1',
        api: 'openai-completions',
        apiKey: 'fixture-key',
      },
    })

    expect(create.success).toBe(true)
    expect(discover.success).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'models.discover',
        requestId: 'request-3',
        payload: { settingsNamespace: 'llm-pi-ai', apiKey: 'fixture-key' },
      }).success,
    ).toBe(false)
  })

  it('rejects an empty model list and a non-integral CAS revision', () => {
    const result = webviewRequestSchema.safeParse({
      type: 'provider.custom.create',
      requestId: 'request-1',
      payload: {
        settingsNamespace: 'llm-pi-ai',
        collectionPath: ['providers'],
        providerId: 'gateway',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:9000/v1',
        models: [],
        expectedRevision: 7.5,
      },
    })

    expect(result.success).toBe(false)
  })

  it('rejects credential-shaped fields even when nested in model metadata', () => {
    const result = webviewRequestSchema.safeParse({
      type: 'provider.custom.create',
      requestId: 'request-1',
      payload: {
        settingsNamespace: 'llm-pi-ai',
        collectionPath: ['providers'],
        providerId: 'gateway',
        api: 'openai-completions',
        baseUrl: 'http://127.0.0.1:9000/v1',
        models: [{ id: 'gateway-chat', metadata: { api_key: 'must-stay-in-host' } }],
        expectedRevision: 7,
      },
    })

    expect(result.success).toBe(false)
  })
})

describe('sequenced queue projection protocol', () => {
  it('accepts an optional safe projection cut and rejects malformed cuts', () => {
    const base = {
      type: 'event',
      name: 'queue.updated',
      sequence: 1,
      payload: { sessionId: 'session-1', items: [] },
    }

    expect(
      hostMessageSchema.safeParse({ ...base, payload: { ...base.payload, asOfSequence: 6 } }).success,
    ).toBe(true)
    expect(
      hostMessageSchema.safeParse({ ...base, payload: { ...base.payload, asOfSequence: -1 } }).success,
    ).toBe(false)
    expect(
      hostMessageSchema.safeParse({ ...base, payload: { ...base.payload, asOfSequence: 1.5 } }).success,
    ).toBe(false)
  })
})

describe('diagnostics Webview protocol', () => {
  it('accepts a bounded redacted snapshot request', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'diagnostics.snapshot',
        requestId: 'request-diagnostics',
      }).success,
    ).toBe(true)
  })

  it('keeps diagnostics response fields closed and bounded', () => {
    expect(
      diagnosticsSnapshotSchema.safeParse({
        extensionVersion: '0.1.9',
        state: 'failed',
        canReconnect: true,
        recentEvents: ['{"level":"error","event":"failure"}'],
      }).success,
    ).toBe(true)
    expect(
      diagnosticsSnapshotSchema.safeParse({
        extensionVersion: '0.1.9',
        state: 'failed',
        canReconnect: true,
        recentEvents: [],
        endpoint: 'http://127.0.0.1:3939',
      }).success,
    ).toBe(false)
  })
})

describe('Job follow Webview protocol', () => {
  it('requires an identity on follow start and stop requests', () => {
    const base = { sessionId: 'session-1', jobId: 'bash-1' }
    expect(
      webviewRequestSchema.safeParse({
        type: 'job.follow.start',
        requestId: 'follow-1',
        payload: { ...base, followId: 'follow-1', from: 12 },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'job.follow.stop',
        requestId: 'stop-1',
        payload: { ...base, followId: 'follow-1' },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'job.follow.stop',
        requestId: 'stop-2',
        payload: base,
      }).success,
    ).toBe(false)
    expect(
      webviewRequestSchema.safeParse({
        type: 'job.follow.start',
        requestId: 'follow-2',
        payload: { ...base, from: 12 },
      }).success,
    ).toBe(false)
  })
})

describe('Job follow Host protocol', () => {
  const job = {
    id: 'bash-1',
    kind: 'bash',
    label: 'run build',
    status: 'running',
    startedAt: 1_000,
    output: { total: 5, earliest: 0 },
  }

  it('accepts a closed Job follow output event and keeps unrelated events generic', () => {
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.updated',
          sequence: 1,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            frame: { type: 'output', chunks: [{ at: 0, text: 'hello' }], next: 5 },
          },
        },
      }).success,
    ).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.updated',
          sequence: 2,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            frame: { type: 'output', chunks: [{ at: 4, text: 'ef' }], next: 6, lossy: true },
          },
        },
      }).success,
    ).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.updated',
          sequence: 5,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            frame: {
              type: 'output',
              chunks: [
                { at: 0, text: 'a' },
                { at: 2, text: 'c', gapBefore: true },
              ],
              next: 3,
            },
          },
        },
      }).success,
    ).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.updated',
          sequence: 4,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            frame: { type: 'output', chunks: [], next: 5, lossy: true },
          },
        },
      }).success,
    ).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.updated',
          sequence: 3,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            frame: {
              type: 'output',
              chunks: [{ at: 4, text: '', gapBefore: true }],
              next: 4,
              lossy: true,
            },
          },
        },
      }).success,
    ).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        protocolVersion: 1,
        message: { type: 'event', name: 'jobs.updated', sequence: 2, payload: { sessionId: 'session-1' } },
      }).success,
    ).toBe(true)
  })

  it('rejects malformed offsets and extra fields at every Job follow boundary', () => {
    const base = {
      protocolVersion: 1,
      message: {
        type: 'event',
        name: 'job.follow.updated',
        sequence: 1,
        payload: {
          sessionId: 'session-1',
          jobId: 'bash-1',
          followId: 'follow-1',
          frame: { type: 'output', chunks: [{ at: 0, text: 'hello' }], next: 5 },
        },
      },
    }
    const malformed = [
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: { type: 'output', chunks: [{ at: 0, text: 'a' }], next: 5 },
          },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: {
              type: 'output',
              chunks: [
                { at: 0, text: 'a' },
                { at: 2, text: 'c' },
              ],
              next: 3,
              lossy: true,
            },
          },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: { type: 'output', chunks: [], next: 5 },
          },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: {
              type: 'output',
              chunks: [
                { at: 0, text: 'a' },
                { at: 2, text: 'c' },
              ],
              next: 3,
            },
          },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: { type: 'output', chunks: [{ at: 9, text: 'x' }], next: 8 },
          },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: { ...base.message.payload, injected: true },
        },
      },
      {
        ...base,
        message: {
          ...base.message,
          payload: {
            ...base.message.payload,
            frame: {
              type: 'output',
              chunks: [{ at: 0, text: 'hello', unexpected: true }],
              next: 5,
            },
          },
        },
      },
      {
        protocolVersion: 1,
        message: {
          type: 'event',
          name: 'job.follow.failed',
          sequence: 3,
          payload: {
            sessionId: 'session-1',
            jobId: 'bash-1',
            followId: 'follow-1',
            reason: 'private upstream error',
          },
        },
      },
    ]

    for (const envelope of malformed) {
      expect(hostEnvelopeSchema.safeParse(envelope).success).toBe(false)
      const message = typeof envelope === 'object' && envelope !== null ? envelope.message : undefined
      expect(hostMessageSchema.safeParse(message).success).toBe(false)
    }
  })

  it('accepts opened frames but rejects unsafe offsets and extra projected Job fields', () => {
    const event = {
      protocolVersion: 1,
      message: {
        type: 'event',
        name: 'job.follow.updated',
        sequence: 1,
        payload: {
          sessionId: 'session-1',
          jobId: 'bash-1',
          followId: 'follow-1',
          frame: { type: 'opened', job, from: 0 },
        },
      },
    }
    expect(hostEnvelopeSchema.safeParse(event).success).toBe(true)
    expect(
      hostEnvelopeSchema.safeParse({
        ...event,
        message: {
          ...event.message,
          payload: {
            ...event.message.payload,
            frame: { type: 'opened', job: { ...job, internalPath: 'private' }, from: 0 },
          },
        },
      }).success,
    ).toBe(false)
    expect(
      hostEnvelopeSchema.safeParse({
        ...event,
        message: {
          ...event.message,
          payload: {
            ...event.message.payload,
            frame: { type: 'opened', job, from: Number.MAX_SAFE_INTEGER + 1 },
          },
        },
      }).success,
    ).toBe(false)
  })
})

describe('task center Webview protocol', () => {
  const task = {
    taskId: 'session:session-1',
    sourceId: 'session-1',
    sessionId: 'session-1',
    workspaceFolderId: 'workspace-1',
    kind: 'session',
    title: 'Main session',
    status: 'running',
    needsUserAction: false,
    startedAt: 1,
    updatedAt: 2,
    childCount: 0,
    canOpen: true,
    canAnswer: false,
    canSessionCancel: true,
    ownerKind: 'unknown',
    taskRevision: 1,
  } as const

  it('accepts an explicit workspace task scope without a session id', () => {
    expect(
      featureRequestSchema.safeParse({
        type: 'tasks.list',
        requestId: 'request-tasks-workspace',
        payload: { scope: 'workspace', includeCompleted: false, limit: 200 },
      }).success,
    ).toBe(true)
  })

  it('requires bounded scope and completeness metadata on task responses', () => {
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'response-tasks',
        ok: true,
        payload: {
          kind: 'tasks',
          items: [task],
          scope: 'workspace',
          source: 'workspace-composed',
          complete: false,
          omittedSessions: 2,
        },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'response-tasks',
        ok: true,
        payload: {
          kind: 'tasks',
          items: [task],
          scope: 'workspace',
          source: 'workspace-composed',
          complete: false,
          omittedSessions: 65,
        },
      }).success,
    ).toBe(false)
  })
})

describe('goal Webview protocol', () => {
  it('accepts a positive safe maxGoalRounds on update', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'goal.update',
        requestId: 'request-goal-update',
        payload: { goalId: 'goal-1', maxGoalRounds: 9 },
      }).success,
    ).toBe(true)
  })

  it('rejects non-positive or non-integral goal round caps', () => {
    for (const maxGoalRounds of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(
        webviewRequestSchema.safeParse({
          type: 'goal.update',
          requestId: 'request-goal-invalid',
          payload: { goalId: 'goal-1', maxGoalRounds },
        }).success,
      ).toBe(false)
    }
  })
})

describe('settings write protocol', () => {
  const revision = 7

  it('requires the namespace revision shown with each single-field write', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'settings.update',
        requestId: 'settings-update-valid',
        payload: { path: 'shell.timeoutMs', value: 20_000, expectedRevision: revision },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'settings.update',
        requestId: 'settings-update-stale-shape',
        payload: { path: 'shell.timeoutMs', value: 20_000 },
      }).success,
    ).toBe(false)
    expect(
      webviewRequestSchema.safeParse({
        type: 'settings.unset',
        requestId: 'settings-unset-invalid',
        payload: { path: 'shell.timeoutMs', expectedRevision: Number.MAX_SAFE_INTEGER + 1 },
      }).success,
    ).toBe(false)
  })

  it('limits one atomic batch to one namespace revision and strict relative operations', () => {
    const valid = {
      type: 'settings.mutate',
      requestId: 'settings-mutate-valid',
      payload: {
        namespace: 'llm-deepseek',
        expectedRevision: revision,
        operations: [
          { op: 'set', path: ['baseURL'], value: 'https://example.invalid' },
          { op: 'unset', path: ['models', '0', 'contextWindow'] },
        ],
      },
    }
    expect(webviewRequestSchema.safeParse(valid).success).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        ...valid,
        requestId: 'settings-mutate-mixed',
        payload: {
          ...valid.payload,
          operations: [{ op: 'set', namespace: 'shell', path: ['timeoutMs'], value: 20_000 }],
        },
      }).success,
    ).toBe(false)
    expect(
      webviewRequestSchema.safeParse({
        ...valid,
        requestId: 'settings-mutate-empty',
        payload: { ...valid.payload, operations: [] },
      }).success,
    ).toBe(false)
  })
})

describe('subagent Webview protocol', () => {
  it('accepts opaque attachment handles on a subagent follow-up', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'subagent.send',
        requestId: 'request-subagent',
        payload: {
          sessionId: 'child',
          message: '看这张图',
          attachments: [
            { uri: 'dsh-attachment:0123456789abcdef', name: 'screen.png', mimeType: 'image/png' },
          ],
        },
      }).success,
    ).toBe(true)
  })

  it('defaults delivery to queue, accepts steer, and rejects unknown modes', () => {
    const queued = webviewRequestSchema.safeParse({
      type: 'subagent.send',
      requestId: 'request-subagent-default',
      payload: { sessionId: 'child', message: 'continue' },
    })
    expect(queued.success).toBe(true)
    if (queued.success && queued.data.type === 'subagent.send') expect(queued.data.payload.mode).toBe('queue')

    expect(
      webviewRequestSchema.safeParse({
        type: 'subagent.send',
        requestId: 'request-subagent-steer',
        payload: { sessionId: 'child', message: 'steer', mode: 'steer' },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'subagent.send',
        requestId: 'request-subagent-invalid',
        payload: { sessionId: 'child', message: 'invalid', mode: 'later' },
      }).success,
    ).toBe(false)
  })
})

describe('Schedule feature protocol', () => {
  const record = {
    id: 'schedule-1',
    kind: 'weekly',
    title: 'Weekly review',
    prompt: '[redacted prompt]',
    scheduledAt: '2026-10-02T09:00:00.000Z',
    time: '09:00:00',
    timeZone: 'Europe/Paris',
    weekdays: [1, 3, 5],
  }

  it('accepts automation snapshots and refuses paths on either side of the boundary', () => {
    const item = { record, target: 'new', status: 'paused', revision: null, running: false }
    const snapshot = (value: unknown): boolean =>
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'catalog',
        ok: true,
        payload: { kind: 'automation.catalog', items: [value], workspaces: [{ id: 'w', name: 'Example' }] },
      }).success
    expect(snapshot(item)).toBe(true)
    expect(snapshot({ ...item, cwd: '/example' })).toBe(false)
    const create = {
      action: 'create',
      workspaceId: 'w',
      title: record.title,
      prompt: record.prompt,
      timing: { kind: 'after', seconds: 60 },
      target: 'new_once',
    }
    const submit = (payload: unknown): boolean =>
      featureRequestSchema.safeParse({ type: 'automation.execute', requestId: 'create', payload }).success
    expect(submit(create)).toBe(true)
    expect(submit({ ...create, target: 'new' })).toBe(true)
    expect(submit({ ...create, target: 'session' })).toBe(false)
    const withoutTarget: Record<string, unknown> = { ...create }
    delete withoutTarget.target
    expect(submit(withoutTarget)).toBe(false)
    expect(submit({ ...create, cwd: '/example' })).toBe(false)
    const rrule = 'DTSTART;TZID=Asia/Shanghai:20261222T210500\nRRULE:FREQ=DAILY;COUNT=1'
    expect(submit({ ...create, timing: { kind: 'rrule', rrule } })).toBe(true)
    expect(submit({ ...create, timing: { kind: 'rrule', rrule: '' } })).toBe(false)
    expect(submit({ ...create, timing: { kind: 'rrule', rrule, extra: true } })).toBe(false)
    expect(snapshot({ ...item, workspaceId: 'w' })).toBe(true)
    expect(snapshot({ ...item, workspaceId: 'w', cwd: '/example' })).toBe(false)
    const edited = {
      action: 'update',
      id: 'schedule-1',
      revision: null,
      title: record.title,
      prompt: record.prompt,
      timing: { kind: 'rrule', rrule },
      target: 'session',
      sessionId: 'session-1',
      workspaceId: 'w',
    }
    expect(submit(edited)).toBe(true)
    for (const target of ['session', 'new_once', 'new']) expect(submit({ ...edited, target })).toBe(true)
    expect(submit({ ...edited, target: 'other' })).toBe(false)
    expect(submit({ ...edited, sessionId: '' })).toBe(false)
    expect(submit({ ...edited, path: '/example' })).toBe(false)
  })
  it('accepts only the pinned Schedule catalog, list, history, update, and delete requests', () => {
    const requests = [
      { type: 'schedule.catalog', payload: {} },
      { type: 'schedule.list', payload: { sessionId: 'session-1' } },
      {
        type: 'schedule.history',
        payload: { sessionId: 'session-1', id: 'schedule-1', limit: 20, before: 'message-2' },
      },
      {
        type: 'schedule.update',
        payload: {
          sessionId: 'session-1',
          id: 'schedule-1',
          expected: record,
          change: { kind: 'at', at: { date: '2026-10-03', time: '10:15:00', timeZone: 'Europe/Paris' } },
          title: 'Updated title',
        },
      },
      { type: 'schedule.delete', payload: { sessionId: 'session-1', id: 'schedule-1' } },
    ]
    for (const [index, request] of requests.entries()) {
      expect(featureRequestSchema.safeParse({ ...request, requestId: `schedule-${index}` }).success).toBe(
        true,
      )
    }
    const declared = featureRequestSchema.options.map((option) => option.shape.type.value)
    expect(declared).not.toContain('schedule.create')
  })

  it('validates timed question wait claims and complete late-answer batches', () => {
    const requests = [
      {
        type: 'user-question.wait.attach',
        payload: { sessionId: 'session-1', callId: 'call-1' },
      },
      {
        type: 'user-question.wait.release',
        payload: { sessionId: 'session-1', callId: 'call-1' },
      },
      {
        type: 'user-question.answer',
        payload: {
          sessionId: 'session-1',
          callId: 'call-1',
          answer: {
            answers: [
              { id: 'scope', selected: ['workspace'], custom: 'include the tests' },
              { id: 'deadline', selected: [] },
            ],
          },
        },
      },
    ]
    for (const [index, request] of requests.entries())
      expect(featureRequestSchema.safeParse({ ...request, requestId: `question-${index}` }).success).toBe(
        true,
      )
    expect(
      featureRequestSchema.safeParse({
        type: 'user-question.answer',
        requestId: 'question-duplicate',
        payload: {
          sessionId: 'session-1',
          callId: 'call-1',
          answer: {
            answers: [
              { id: 'scope', selected: [] },
              { id: 'scope', selected: ['all'] },
            ],
          },
        },
      }).success,
    ).toBe(false)
    expect(
      featureRequestSchema.safeParse({
        type: 'user-question.wait.attach',
        requestId: 'question-extra',
        payload: { sessionId: 'session-1', callId: 'call-1', endpoint: 'http://127.0.0.1' },
      }).success,
    ).toBe(false)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'question-wait-response',
        ok: true,
        payload: { kind: 'question.wait', remainingMs: 0 },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'question-answer-response',
        ok: true,
        payload: { kind: 'question.answer', accepted: false },
      }).success,
    ).toBe(true)
  })

  it('rejects unbounded history pages, empty updates, malformed weekly rules, and unknown fields', () => {
    expect(
      featureRequestSchema.safeParse({
        type: 'schedule.history',
        requestId: 'history-too-large',
        payload: { sessionId: 'session-1', id: 'schedule-1', limit: 101 },
      }).success,
    ).toBe(false)
    expect(
      featureRequestSchema.safeParse({
        type: 'schedule.update',
        requestId: 'update-empty',
        payload: { sessionId: 'session-1', id: 'schedule-1', expected: record },
      }).success,
    ).toBe(false)
    expect(
      featureRequestSchema.safeParse({
        type: 'schedule.update',
        requestId: 'update-bad-rule',
        payload: {
          sessionId: 'session-1',
          id: 'schedule-1',
          expected: { ...record, weekdays: [1, 1] },
          prompt: 'updated',
        },
      }).success,
    ).toBe(false)
    expect(
      featureRequestSchema.safeParse({
        type: 'schedule.delete',
        requestId: 'delete-extra',
        payload: { sessionId: 'session-1', id: 'schedule-1', prompt: 'must not transit' },
      }).success,
    ).toBe(false)
  })

  it('accepts history, update, deletion, and payload-free invalidation projections', () => {
    const receipt = {
      scheduledAt: '2026-10-01T09:00:00.000Z',
      deliveredAt: '2026-10-01T09:00:01.000Z',
      messageId: 'message-1',
    }
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'catalog-response',
        ok: true,
        payload: {
          kind: 'schedule.catalog',
          items: [{ ...record, sessionId: 'session-1', status: 'inactive', lastDelivery: receipt }],
        },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'history-response',
        ok: true,
        payload: {
          kind: 'schedule.history',
          result: {
            id: 'schedule-1',
            records: [{ ...receipt, prompt: '[redacted saved prompt]' }],
            earlierRecordsUnavailable: false,
            earlierRecordsPruned: true,
            retention: { days: 30, records: 200 },
            nextBefore: 'message-1',
          },
        },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'update-response',
        ok: true,
        payload: { kind: 'schedule.updated', result: { id: 'schedule-1', updated: true, record } },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'delete-response',
        ok: true,
        payload: {
          kind: 'schedule.deleted',
          result: { id: 'schedule-1', deleted: false, code: 'schedule_not_found' },
        },
      }).success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'auxiliary.invalidated',
        identity: {
          backendInstanceId: 'backend-1',
          connectionGeneration: 2,
          stream: 'local',
          localSeq: 4,
        },
      }).success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'auxiliary.invalidated',
        identity: {
          backendInstanceId: 'backend-1',
          connectionGeneration: 2,
          stream: 'local',
          localSeq: 4,
        },
        slots: ['raw upstream data is disallowed'],
      }).success,
    ).toBe(false)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'schedule.invalidated',
        identity: {
          backendInstanceId: 'backend-1',
          connectionGeneration: 2,
          stream: 'local',
          localSeq: 3,
        },
      }).success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'schedule.invalidated',
        identity: {
          backendInstanceId: 'backend-1',
          connectionGeneration: 2,
          stream: 'local',
          localSeq: 3,
        },
        prompt: 'raw upstream data is disallowed',
      }).success,
    ).toBe(false)
  })
})

describe('message feedback Webview protocol', () => {
  it('accepts the upstream feedback category on submit and note updates', () => {
    for (const type of ['feedback.toggle', 'feedback.note'] as const) {
      expect(
        webviewRequestSchema.safeParse({
          type,
          requestId: `request-${type}`,
          payload: {
            sessionId: 'session-1',
            messageId: 'message-1',
            rating: 'negative',
            note: 'needs work',
            category: 'instruction-following',
          },
        }).success,
      ).toBe(true)
    }
  })

  it('rejects a foreign feedback category', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'feedback.toggle',
        requestId: 'request-feedback-invalid',
        payload: {
          sessionId: 'session-1',
          messageId: 'message-1',
          rating: 'positive',
          category: 'not-a-category',
        },
      }).success,
    ).toBe(false)
  })
})

describe('RC2 Account Profile feature protocol', () => {
  it('accepts closed profile requests and rejects identity or URL input from the Webview', () => {
    const requests = [
      { type: 'account.details.read', payload: {} },
      { type: 'account.avatar.read', payload: { generation: 1 } },
      { type: 'account.signIn', payload: { openAttemptId: 'd80ff092-0cdd-4a34-b5fb-05503d8574d8' } },
      { type: 'account.bonus.ack', payload: { orderId: 'd80ff092-0cdd-4a34-b5fb-05503d8574d8' } },
      { type: 'account.page.open', payload: { page: 'top-up' } },
    ]
    for (const [index, request] of requests.entries())
      expect(
        featureRequestSchema.safeParse({ ...request, requestId: `account-request-${index}` }).success,
      ).toBe(true)
    expect(
      featureRequestSchema.safeParse({
        type: 'account.page.open',
        requestId: 'account-page-injection',
        payload: { page: 'usage', url: 'https://untrusted.example.test/' },
      }).success,
    ).toBe(false)
    expect(
      featureRequestSchema.safeParse({
        type: 'account.bonus.ack',
        requestId: 'account-ack-injection',
        payload: { orderId: 'd80ff092-0cdd-4a34-b5fb-05503d8574d8', accountId: 'host-only' },
      }).success,
    ).toBe(false)
  })

  it('accepts only account detail, acknowledgement, and page receipts with safe projections', () => {
    const details = {
      accountScopeRevision: 1,
      profile: { status: 'ready', value: { name: 'Ada', contact: 'ada@example.test' } },
      balance: { status: 'ready', value: { wallets: [], bonusWallets: [] } },
      bonus: { status: 'ready', value: null },
    }
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'account-details-response',
        ok: true,
        payload: { kind: 'account.details', snapshot: details },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'account-details-unsafe-response',
        ok: true,
        payload: {
          kind: 'account.details',
          snapshot: {
            ...details,
            profile: { status: 'ready', value: { name: 'Ada', contact: null, id: 'private' } },
          },
        },
      }).success,
    ).toBe(false)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'account-ack-response',
        ok: true,
        payload: { kind: 'account.bonus.ack', accepted: true },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'account-page-response',
        ok: true,
        payload: { kind: 'account.page.opened', page: 'usage' },
      }).success,
    ).toBe(true)
  })
})

describe('RC2 Plugin Manager feature protocol', () => {
  it('accepts safe invalidation and install phases without registry or log payloads', () => {
    const identity = {
      backendInstanceId: 'backend-1',
      connectionGeneration: 2,
      stream: 'local',
      localSeq: 3,
    }
    expect(
      featureHostEventSchema.safeParse({ type: 'feature.event', name: 'plugin.manager.changed', identity })
        .success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'plugin.install.progress',
        identity,
        requestId: 'plugin-manager-a1-1',
        phase: 'installing',
        attemptIndex: 2,
        attemptTotal: 3,
      }).success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'plugin.install.progress',
        identity,
        requestId: 'plugin-manager-a1-1',
        phase: 'applying',
      }).success,
    ).toBe(true)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'plugin.install.progress',
        identity,
        requestId: 'plugin-manager-a1-1',
        phase: 'applying',
        registry: 'https://private.example.test/',
      }).success,
    ).toBe(false)
    expect(
      featureHostEventSchema.safeParse({
        type: 'feature.event',
        name: 'plugin.install.progress',
        identity,
        requestId: 'plugin-manager-a1-1',
        phase: 'applying',
        attemptIndex: 2,
        attemptTotal: 3,
      }).success,
    ).toBe(false)
  })

  it('accepts only closed lifecycle request payloads', () => {
    const requests = [
      { type: 'plugin.bundles.list', payload: {} },
      { type: 'plugin.registries.list', payload: {} },
      { type: 'plugin.spec.inspect', payload: { spec: '@dsh-community/review-layer', registry: null } },
      {
        type: 'plugin.bundle.install',
        payload: { spec: '@dsh-community/review-layer', installRequestId: 'install-1' },
      },
      { type: 'plugin.bundle.cancelInstall', payload: { installRequestId: 'install-1' } },
      { type: 'plugin.bundle.waitForInstall', payload: { installRequestId: 'install-1' } },
      { type: 'plugin.bundle.setEnabled', payload: { name: '@dsh-community/review-layer', enabled: true } },
      { type: 'plugin.bundle.remove', payload: { name: '@dsh-community/review-layer' } },
      { type: 'plugin.entry.setEnabled', payload: { entryId: 'review:entry', enabled: false } },
    ]
    for (const [index, request] of requests.entries()) {
      expect(
        featureRequestSchema.safeParse({ ...request, requestId: `bundle-request-${index}` }).success,
      ).toBe(true)
    }
    expect(
      featureRequestSchema.safeParse({
        type: 'plugin.bundle.install',
        requestId: 'bundle-install-unsafe',
        payload: { spec: 'pkg', installRequestId: 'install-1', options: { enabled: true } },
      }).success,
    ).toBe(false)
  })

  it('accepts safe live inventories and refuses upstream-only diagnostics', () => {
    const bundle = {
      name: '@dsh-community/review-layer',
      version: '1.2.3',
      title: { en: 'Review layer', zh: '审查层' },
      enabled: false,
      installed: false,
      optional: true,
      removable: false,
      rows: [
        { rowId: 'review-row', moduleName: '@dsh-community/review-layer/review', entryId: 'review:entry' },
      ],
      overrides: [],
    }
    const response = {
      type: 'feature.response',
      requestId: 'bundle-list-response',
      ok: true,
      payload: {
        kind: 'plugin.bundles',
        available: true,
        bundles: [bundle],
        plugins: [
          {
            entryId: 'review:entry',
            moduleName: '@dsh-community/review-layer/review',
            enabled: false,
            fiberPhase: null,
          },
        ],
      },
    }
    expect(featureResponseSchema.safeParse(response).success).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        ...response,
        payload: { ...response.payload, bundles: [{ ...bundle, errorCode: 'unsupported-platform' }] },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        ...response,
        payload: {
          ...response.payload,
          bundles: [{ ...bundle, meta: { icon: 'https://invalid', error: 'private diagnostic' } }],
        },
      }).success,
    ).toBe(false)
    expect(
      featureResponseSchema.safeParse({
        ...response,
        payload: { ...response.payload, available: false },
      }).success,
    ).toBe(false)
  })

  it('validates registry choices, inspection refusals, cancellation and closed operation results', () => {
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'registry-list-response',
        ok: true,
        payload: {
          kind: 'plugin.registries',
          available: true,
          registries: {
            registry: null,
            fallbackRegistries: ['https://mirror.example.test/'],
            resolved: 'https://registry.example.test/',
          },
        },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'registry-credential-response',
        ok: true,
        payload: {
          kind: 'plugin.registries',
          available: true,
          registries: {
            registry: null,
            fallbackRegistries: ['https://user:secret@mirror.example.test/'],
            resolved: null,
          },
        },
      }).success,
    ).toBe(false)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'inspection-response',
        ok: true,
        payload: { kind: 'plugin.inspection', inspection: { status: 'refused', problem: 'not-a-bundle' } },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'install-cancel-response',
        ok: true,
        payload: { kind: 'plugin.install.cancelled', status: 'too-late' },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'install-wait-result-response',
        ok: true,
        payload: {
          kind: 'plugin.install.waited',
          result: {
            name: '@dsh-community/review-layer',
            changed: true,
            application: 'applied',
            stage: 'install',
            bundle: '@dsh-community/review-layer',
          },
        },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'install-wait-settled-response',
        ok: true,
        payload: { kind: 'plugin.install.waited', result: null },
      }).success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        type: 'feature.response',
        requestId: 'install-wait-open-response',
        ok: true,
        payload: {
          kind: 'plugin.install.waited',
          result: {
            name: 'plugin',
            changed: false,
            application: 'cancelled',
            stage: 'install',
            diagnostic: 'private',
          },
        },
      }).success,
    ).toBe(false)
    const change = {
      type: 'feature.response',
      requestId: 'bundle-change-response',
      ok: true,
      payload: {
        kind: 'plugin.bundle.changed',
        result: {
          name: '@dsh-community/review-layer',
          changed: false,
          application: 'cancelled',
          enabled: true,
          stage: 'enable',
        },
      },
    }
    expect(featureResponseSchema.safeParse(change).success).toBe(true)
    const conflict = { ...change.payload.result, application: 'failed', errorCode: 'hmr-conflict' }
    expect(
      featureResponseSchema.safeParse({ ...change, payload: { ...change.payload, result: conflict } })
        .success,
    ).toBe(true)
    expect(
      featureResponseSchema.safeParse({
        ...change,
        payload: { ...change.payload, result: { ...conflict, diagnostic: 'private' } },
      }).success,
    ).toBe(false)
    for (const hint of ['dsh-example', null, 'C:\\private\\dsh-example', '/private/dsh-example']) {
      const result = { ...change.payload.result, application: 'failed', missingLocalDependency: hint }
      expect(
        featureResponseSchema.safeParse({ ...change, payload: { ...change.payload, result } }).success,
      ).toBe(hint === null || hint === 'dsh-example')
    }
    expect(
      featureResponseSchema.safeParse({
        ...change,
        payload: {
          ...change.payload,
          result: { ...change.payload.result, diagnostic: 'must not enter Webview' },
        },
      }).success,
    ).toBe(false)
  })
})

describe('editor surface request protocol', () => {
  it('accepts the documented payloads and rejects anything the host did not ask for', () => {
    expect(
      webviewRequestSchema.safeParse({
        type: 'surface.openInEditor',
        requestId: 'surface-open-1',
        payload: { sessionId: 'session-1' },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({
        type: 'surface.openInEditor',
        requestId: 'surface-open-2',
        payload: { sessionId: 'session-1', title: 'Fix login bug' },
      }).success,
    ).toBe(true)
    expect(
      webviewRequestSchema.safeParse({ type: 'surface.moveToSidebar', requestId: 'surface-move-1' }).success,
    ).toBe(true)

    for (const rejected of [
      // An empty session id is not a handle the Host can validate.
      { type: 'surface.openInEditor', requestId: 'r1', payload: { sessionId: '' } },
      // The tab label is bounded on the wire as well as re-sanitized by the Host.
      { type: 'surface.openInEditor', requestId: 'r2', payload: { sessionId: 's1', title: 'x'.repeat(121) } },
      // The Webview never chooses its own surface identity or path.
      {
        type: 'surface.openInEditor',
        requestId: 'r3',
        payload: { sessionId: 's1', surfaceId: 'editor:s1' },
      },
      { type: 'surface.moveToSidebar', requestId: 'r4', payload: { sessionId: 's1' } },
    ])
      expect(webviewRequestSchema.safeParse(rejected).success).toBe(false)
  })
})
