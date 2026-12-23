import { beforeEach, describe, expect, it, vi } from 'vitest'
import { editWorkspaceDirectories } from './workspace-directories.js'
const native = vi.hoisted(() => ({
  showQuickPick: vi.fn(),
  showOpenDialog: vi.fn(),
  showWarningMessage: vi.fn(),
}))
vi.mock('vscode', () => ({ window: native, env: { language: 'en' } }))
const env = { id: 'e', updatedAt: 'now', directories: ['/one'] }
function fixture(): {
  updateEnvironment: ReturnType<typeof vi.fn>
  signal: AbortSignal
  open: () => Promise<boolean>
} {
  const updateEnvironment = vi.fn().mockResolvedValue(undefined)
  const unavailableDirectories = vi.fn().mockResolvedValue([])
  const repo = { readEnvironment: vi.fn().mockResolvedValue(env), unavailableDirectories, updateEnvironment }
  const signal = new AbortController().signal
  return {
    updateEnvironment,
    signal,
    open: () => editWorkspaceDirectories(repo, 'w', 'Project', signal, () => signal.throwIfAborted()),
  }
}
describe('native workspace folder editor', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })
  it('deduplicates local selections and saves only after explicit confirmation', async () => {
    const f = fixture()
    native.showQuickPick
      .mockResolvedValueOnce({ index: -1 })
      .mockResolvedValueOnce({ index: 1 })
      .mockResolvedValueOnce({ primary: true })
      .mockResolvedValueOnce({ index: -2 })
    native.showOpenDialog.mockResolvedValue([
      { scheme: 'file', fsPath: '/two' },
      { scheme: 'file', fsPath: '/two' },
      { scheme: 'untitled', fsPath: '/three' },
    ])
    native.showWarningMessage.mockResolvedValue('Save')
    expect(await f.open()).toBe(true)
    expect(f.updateEnvironment).toHaveBeenCalledExactlyOnceWith('w', env, ['/two', '/one'], f.signal)
  })
  it('cancels without removing any files or changing the registry', async () => {
    const f = fixture()
    native.showQuickPick
      .mockResolvedValueOnce({ index: -1 })
      .mockResolvedValueOnce({ index: 0 })
      .mockResolvedValueOnce({ primary: false })
      .mockResolvedValueOnce({ index: -2 })
      .mockResolvedValueOnce(undefined)
    native.showOpenDialog.mockResolvedValue([{ scheme: 'file', fsPath: '/two' }])
    native.showWarningMessage.mockResolvedValue(undefined)
    expect(await f.open()).toBe(false)
    expect(f.updateEnvironment).not.toHaveBeenCalled()
  })
})
