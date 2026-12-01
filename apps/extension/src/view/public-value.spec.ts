import { describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { rc6Mapper } from '@dsh-vscode/dsh-adapter'
import { transcriptNodeSchema } from '@dsh-vscode/webview-protocol'

import { resolveLinkTarget } from '../navigation/link-target.js'
import { publicWorkspaceRelativePath, publicWorkspaceSummary, sanitizePublicValue } from './public-value.js'

describe('public Webview value projection', () => {
  it('opens saved parent-session selections from their actual folder and retains the preview outside it', () => {
    const cwd = mkdtempSync(path.join(tmpdir(), 'dsh-selection-link-'))
    try {
      const child = path.join(cwd, 'app #1')
      const sibling = path.join(cwd, 'other')
      mkdirSync(child)
      mkdirSync(sibling)
      const roots = [sibling, child]
      const attachment = { name: 'CHANGELOG.md:21-27', previewText: 'captured code' }
      const projected = sanitizePublicValue(
        { ...attachment, sourceLink: 'app%20%231/CHANGELOG.md#L21C1-L27C8' },
        'attachments',
        roots,
        cwd,
      ) as { sourceLink: string }
      expect(projected.sourceLink).not.toContain('app%20%231')
      expect(resolveLinkTarget({ href: projected.sourceLink, basePath: sibling, roots })).toEqual({
        kind: 'file',
        path: path.join(child, 'CHANGELOG.md'),
        range: { start: { line: 20, column: 0 }, end: { line: 26, column: 7 } },
      })
      expect(
        resolveLinkTarget({ href: projected.sourceLink, basePath: sibling, roots: [sibling] }).kind,
      ).toBe('rejected')
      const escaped = projected.sourceLink.replace('CHANGELOG.md', '%2e%2e/other/CHANGELOG.md')
      expect(resolveLinkTarget({ href: escaped, basePath: sibling, roots }).kind).toBe('rejected')
      expect(
        sanitizePublicValue(
          { ...attachment, sourceLink: 'CHANGELOG.md#L21C1-L27C8' },
          'attachments',
          roots,
          cwd,
        ),
      ).toEqual(attachment)
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })

  it('classifies a DSH sandbox grant failure for live events and history without exposing its diagnostic', () => {
    const privatePath = 'C:\\Users\\private-user\\project'
    const diagnostic = `Error: SetNamedSecurityInfoW failed (Win32 5): grantWrite(${privatePath})`
    const event = rc6Mapper.event('tool/result', {
      sessionId: 'session-1',
      data: {
        callId: 'call-1',
        message: { isError: true, content: [{ type: 'text', text: diagnostic }] },
      },
    })
    if (event.type !== 'tool.updated') throw new Error('Expected tool result')
    expect(event.tool.failureKind).toBe('windows-sandbox-access-denied')
    const tool = {
      ...event.tool,
      metadata: { diagnostic },
      presentation: { phase: 'result', card: 'generic', content: [diagnostic] },
    }
    const live = sanitizePublicValue({ ...event, tool }) as { tool: Record<string, unknown> }
    const history = sanitizePublicValue({ kind: 'tool', id: 'call-1', tool })
    expect(live.tool).toMatchObject({
      status: 'failed',
      failureKind: 'windows-sandbox-access-denied',
      outputSummary: '',
      metadata: {},
    })
    expect(live.tool).not.toHaveProperty('error')
    expect(live.tool).not.toHaveProperty('presentation')
    expect(JSON.stringify([live, history])).not.toContain(privatePath)
    expect(JSON.stringify([live, history])).not.toContain('SetNamedSecurityInfoW')
    expect(transcriptNodeSchema.safeParse(history).success).toBe(true)
  })

  it('leaves successful output and unrelated failures unchanged', () => {
    const diagnostic = 'SetNamedSecurityInfoW failed (Win32 5): grantWrite(C:\\fixture)'
    const base = { id: 'call', name: 'dynamic', category: 'tool', title: 'Tool', metadata: {} }
    for (const tool of [
      { ...base, status: 'completed', outputSummary: diagnostic },
      { ...base, status: 'failed', error: 'SetNamedSecurityInfoW failed (Win32 6): grantWrite(C:\\fixture)' },
      { ...base, status: 'failed', error: 'Another failure: ' + diagnostic },
      { ...base, status: 'cancelled', error: diagnostic },
    ]) {
      expect(sanitizePublicValue(tool)).toEqual(tool)
    }
    for (const [text, isError] of [
      [diagnostic, false],
      ['SetNamedSecurityInfoW failed (Win32 6): grantWrite(C:\\fixture)', true],
      ['Another failure: ' + diagnostic, true],
    ] as const) {
      const event = rc6Mapper.event('tool/result', {
        sessionId: 'session-1',
        data: { callId: 'call', message: { isError, content: [{ type: 'text', text }] } },
      })
      if (event.type !== 'tool.updated') throw new Error('Expected tool result')
      expect(event.tool.failureKind).toBeUndefined()
    }
  })

  it('projects operation-time paths within owned roots and hides directory projections and install targets', () => {
    const root = path.resolve('fixture-project')
    const operationPath = path.join(root, 'next', 'file.ts')
    const outside = path.resolve('fixture-outside', 'secret.ts')
    const payload = {
      projection: { values: { workingDirectory: path.join(root, 'next'), title: 'Fixture' } },
      tool: { locations: [{ path: operationPath }, { path: outside }], presentation: { cwd: root } },
      installTarget: { spec: outside, version: '0.2.1-alpha.2' },
    }
    const result = sanitizePublicValue(payload, undefined, [root])
    expect(result).toEqual({
      projection: { values: { title: 'Fixture' } },
      tool: { locations: [{ path: 'next/file.ts' }], presentation: {} },
    })
    expect(
      sanitizePublicValue({ type: 'session.projection', key: 'workingDirectory', value: root, sequence: 4 }),
    ).toEqual({ type: 'session.projection', key: 'workingDirectory', value: null, sequence: 4 })
    expect(JSON.stringify(result)).not.toContain(root)
  })

  it('retains the bounded session-search signal for the Webview', () => {
    expect(sanitizePublicValue({ items: [], searchHasMore: true })).toEqual({
      items: [],
      searchHasMore: true,
    })
  })

  it('removes workspace paths while retaining opaque membership ids', () => {
    expect(
      publicWorkspaceSummary({
        id: 'workspace-1',
        name: 'Project',
        path: 'C:\\Users\\alice\\project',
        sessionIds: ['session-1'],
        createdAt: '2026-09-06T00:00:00.000Z',
        updatedAt: '2026-09-06T00:00:00.000Z',
        sessionCount: 1,
      }),
    ).toEqual({
      id: 'workspace-1',
      name: 'Project',
      sessionIds: ['session-1'],
      createdAt: '2026-09-06T00:00:00.000Z',
      updatedAt: '2026-09-06T00:00:00.000Z',
      sessionCount: 1,
    })
  })

  it('removes cwd and host home from nested payloads without deleting product fields', () => {
    expect(
      sanitizePublicValue({
        cwd: 'C:\\Users\\alice\\project',
        home: 'C:\\Users\\alice',
        projection: { key: 'goal', value: { prompt: 'visible product text' } },
        usage: { inputTokens: 12, outputTokens: 8 },
      }),
    ).toEqual({
      projection: { key: 'goal', value: { prompt: 'visible product text' } },
      usage: { inputTokens: 12, outputTokens: 8 },
    })
  })

  it('keeps an approval command preview while still removing a process command line', () => {
    expect(
      sanitizePublicValue({
        type: 'permission.requested',
        request: {
          id: 'approval-1',
          sessionId: 'session-1',
          title: 'Run command',
          description: 'DSH requested permission to continue.',
          displayReason: { en: 'Allow the command?', zh: '允许执行此命令吗？' },
          commandLine: 'rm -rf build',
          risk: 'medium',
          options: [{ id: 'allowed-once', label: 'Allow once', kind: 'allow-once' }],
        },
      }),
    ).toEqual({
      type: 'permission.requested',
      request: {
        id: 'approval-1',
        sessionId: 'session-1',
        title: 'Run command',
        description: 'DSH requested permission to continue.',
        displayReason: { en: 'Allow the command?', zh: '允许执行此命令吗？' },
        commandLine: 'rm -rf build',
        risk: 'medium',
        options: [{ id: 'allowed-once', label: 'Allow once', kind: 'allow-once' }],
      },
    })
    // A discovered DSH process command line is Host-only discovery data.
    expect(sanitizePublicValue({ runner: { commandLine: 'dsh --token=secret', pid: 42 } })).toEqual({
      runner: {},
    })
  })

  it('crosses the boundary with a derived running command while cwd stays Host-only', () => {
    // A host without a view envelope leaves the running command to the adapter,
    // which reads it off the call's own arguments. The renderer needs that
    // command (an approval is decided by it), while the resolved working
    // directory stays on the privileged side.
    const event = rc6Mapper.event('tool/call', {
      sessionId: 'session-1',
      data: {
        callId: 'call-bash',
        name: 'bash',
        arguments: JSON.stringify({
          command: 'pnpm check',
          description: 'Run the repository checks',
          workdir: 'C:\\Users\\alice\\project',
        }),
      },
    })
    const publicEvent = sanitizePublicValue(event) as { tool: { presentation: unknown } }
    expect(publicEvent.tool.presentation).toEqual({
      phase: 'call',
      card: 'terminal',
      title: 'pnpm check',
      description: 'Run the repository checks',
    })
    expect(JSON.stringify(publicEvent.tool.presentation)).not.toContain('alice')
  })

  it('projects absolute or traversing delivered paths only when they stay in an owned root', () => {
    const root = process.platform === 'win32' ? 'C:\\workspace' : '/workspace'
    expect(publicWorkspaceRelativePath('artifacts/report.txt', root, [root])).toBe('artifacts/report.txt')
    expect(
      publicWorkspaceRelativePath(
        process.platform === 'win32'
          ? 'C:\\workspace\\artifacts\\report.txt'
          : '/workspace/artifacts/report.txt',
        root,
        [root],
      ),
    ).toBe('artifacts/report.txt')
    expect(publicWorkspaceRelativePath('../outside.txt', root, [root])).toBeUndefined()
    expect(
      publicWorkspaceRelativePath(process.platform === 'win32' ? 'C:\\outside.txt' : '/outside.txt', root, [
        root,
      ]),
    ).toBeUndefined()
    const inside = process.platform === 'win32' ? 'C:\\workspace\\file.ts' : '/workspace/file.ts'
    const outside = process.platform === 'win32' ? 'C:\\private\\file.ts' : '/private/file.ts'
    expect(sanitizePublicValue({ paths: [inside, outside] }, undefined, [root])).toEqual({
      paths: ['file.ts'],
    })
  })
})
