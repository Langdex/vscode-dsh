import * as vscode from 'vscode'
import type { WorkspaceRepository } from '@dsh-vscode/domain'
import { sameWorkspacePath } from './workspace-state.js'

/** Keep all paths and the final write confirmation in the native window. */
export async function editWorkspaceDirectories(
  repo: Pick<WorkspaceRepository, 'readEnvironment' | 'updateEnvironment' | 'unavailableDirectories'>,
  workspaceId: string,
  name: string,
  signal: AbortSignal,
  assertCurrent: () => void,
): Promise<boolean> {
  if (!repo.readEnvironment || !repo.updateEnvironment || !repo.unavailableDirectories) return false
  const env = await repo.readEnvironment(workspaceId, signal)
  const folders = [...env.directories]
  const zh = vscode.env.language.startsWith('zh')
  const text = (cn: string, en: string): string => (zh ? cn : en)
  const title = text('编辑工作区目录', 'Edit workspace folders') + ' · ' + name
  while (true) {
    assertCurrent()
    const unavailable = await repo.unavailableDirectories(folders, signal)
    assertCurrent()
    const changed = JSON.stringify(env.directories) !== JSON.stringify(folders)
    const selection = await vscode.window.showQuickPick(
      [
        ...folders.map((folder, index) => ({
          label: folder,
          description: [
            index === 0 ? text('主目录', 'Main folder') : '',
            unavailable.includes(folder) ? text('不可用', 'Unavailable') : '',
          ]
            .filter(Boolean)
            .join(' · '),
          index,
        })),
        { label: text('添加目录…', 'Add folder…'), index: -1 },
        ...(changed ? [{ label: text('保存更改', 'Save changes'), index: -2 }] : []),
      ],
      {
        title,
        placeHolder: text(
          '选择目录可移除或设为主目录，按 Esc 放弃修改',
          'Select a folder to remove or make primary. Esc discards changes.',
        ),
      },
    )
    assertCurrent()
    if (!selection) return false
    const index = selection.index
    if (index === -2) {
      const save = text('保存', 'Save')
      const confirmation = await vscode.window.showWarningMessage(
        text(
          '更新工作区目录？新会话将在首个目录启动。',
          'Update folders? New sessions will start in the first folder.',
        ),
        { modal: true, detail: folders.join('\n') },
        save,
      )
      if (confirmation !== save) continue
      assertCurrent()
      await repo.updateEnvironment(workspaceId, env, folders, signal)
      return true
    }
    if (index === -1) {
      const picked = await vscode.window.showOpenDialog({
        title,
        canSelectFiles: false,
        canSelectFolders: true,
        canSelectMany: true,
      })
      for (const uri of picked ?? []) {
        if (uri.scheme === 'file' && !folders.some((folder) => sameWorkspacePath(folder, uri.fsPath)))
          folders.push(uri.fsPath)
      }
      continue
    }
    const folder = folders[index]
    if (folder === undefined || folders.length === 1) continue
    const action = await vscode.window.showQuickPick(
      [
        ...(index !== 0 ? [{ label: text('设为主目录', 'Make primary'), primary: true }] : []),
        { label: text('从工作区移除（保留文件）', 'Remove from workspace (keep files)'), primary: false },
      ],
      { title, placeHolder: folder },
    )
    if (!action) continue
    folders.splice(index, 1)
    if (action.primary) folders.unshift(folder)
  }
}
