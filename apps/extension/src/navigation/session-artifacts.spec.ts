import path from 'node:path'
import { expect, it } from 'vitest'
import { sanitizePublicValue } from '../view/public-value.js'
import { SessionArtifacts } from './session-artifacts.js'

it('exposes only exact local deliveries and result diffs, including encoded links with spaces', () => {
  let owner: object | undefined = {}
  const artifacts = new SessionArtifacts(() => owner)
  const root = path.resolve('project')
  const source = path.resolve('other project', 'index.html')
  const project = (value: unknown): unknown => sanitizePublicValue(value, undefined, [root], root, artifacts)
  const delivery = { kind: 'deliverables', files: [{ path: source }, { path: 'inside.md' }] }
  expect(project({ files: [{ path: source }] })).toEqual({ files: [] })
  expect(artifacts.resolve(source)).toBeUndefined()
  const result = project(delivery)
  expect(JSON.stringify(result)).not.toContain('other project')
  const ref = artifacts.register(source)
  expect(result).toEqual({ kind: 'deliverables', files: [{ path: ref }, { path: 'inside.md' }] })
  const presentation = {
    card: 'diff',
    phase: 'result',
    diffs: [{ path: source, oldText: null, newText: 'ok' }],
  }
  const tool = { kind: 'tool', tool: { status: 'completed', presentation } }
  expect(project({ nodes: [delivery, tool] })).toMatchObject({
    nodes: [result, { tool: { presentation: { diffs: [{ path: ref, newText: 'ok' }] } } }],
  })
  expect(project({ metadata: delivery })).toMatchObject({ metadata: { files: [{ path: 'inside.md' }] } })
  expect(project({ kind: 'tool', tool: { status: 'failed', presentation } })).toMatchObject({
    tool: { presentation: { diffs: [] } },
  })
  expect(artifacts.resolve(ref ?? '')).toBe(source)
  expect(artifacts.resolve(source.replaceAll(' ', '%20'))).toBe(source)
  expect(artifacts.resolve(source + '.js')).toBeUndefined()
  expect(artifacts.resolve(ref + '/../other')).toBeUndefined()
  owner = {}
  expect(artifacts.resolve(source)).toBeUndefined()
  owner = undefined
  expect(project(delivery)).toMatchObject({ files: [{ path: 'inside.md' }] })
})
