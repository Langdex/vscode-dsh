import * as vscode from 'vscode'
import type {
  DshRestartBusySnapshot,
  DshRestartExecutionResult,
  DshRestartService,
} from '../backend/dsh-restart.js'

function isChineseLocale(): boolean {
  return (vscode.env.language || 'en').toLowerCase().startsWith('zh')
}

function summarizeBusyWork(busy: DshRestartBusySnapshot, zh: boolean): string {
  const parts: string[] = []
  if (busy.turns > 0) {
    const names = busy.sessions
      .map((item) => item.title)
      .filter((title) => title.length > 0)
      .slice(0, 3)
    const suffix = names.length > 0 ? ` (${names.join(', ')})` : ''
    parts.push(zh ? `${busy.turns} 个正在运行的会话${suffix}` : `${busy.turns} running session(s)${suffix}`)
  }
  if (busy.queued > 0) {
    parts.push(zh ? `${busy.queued} 个待处理排队消息` : `${busy.queued} queued message(s)`)
  }
  if (busy.jobs > 0) {
    const names = busy.jobNames.slice(0, 3)
    const suffix = names.length > 0 ? ` (${names.join(', ')})` : ''
    parts.push(zh ? `${busy.jobs} 个后台任务${suffix}` : `${busy.jobs} background job(s)${suffix}`)
  }
  if (busy.installing && !busy.blocked) {
    parts.push(zh ? '检测到未确认状态的插件安装记录' : 'an unverified plugin install state')
  }
  return parts.join(zh ? '、' : ', ')
}

export async function runRestartDshCommand(
  service: Pick<DshRestartService, 'status' | 'execute'>,
  reconnect: () => Promise<unknown>,
): Promise<void> {
  const zh = isChineseLocale()
  if (!vscode.workspace.isTrusted) {
    await vscode.window.showWarningMessage(
      zh ? '请先信任当前工作区，再重启 DSH。' : 'Trust this workspace before restarting DSH.',
    )
    return
  }

  const initial = await service.status()
  if (initial.availability === 'not-connected') {
    const action = zh ? '立即连接' : 'Connect'
    const choice = await vscode.window.showInformationMessage(
      zh ? '当前未连接到 DSH。' : 'DSH is not connected right now.',
      action,
    )
    if (choice === action) await reconnect()
    return
  }
  if (initial.availability === 'in-progress') {
    await vscode.window.showInformationMessage(
      zh ? 'DSH 正在重启中，请稍候。' : 'DSH is already restarting. Please wait.',
    )
    return
  }
  if (initial.availability === 'external-cli') {
    const action = zh ? '重新连接' : 'Reconnect'
    const choice = await vscode.window.showInformationMessage(
      zh
        ? '当前连接的是外部启动的 DSH CLI，扩展无法直接关闭该进程。请在原终端重启 DSH，或点击重新连接。'
        : 'Connected to an externally started DSH CLI. Restart it in its terminal, or reconnect here.',
      action,
    )
    if (choice === action) await reconnect()
    return
  }
  if (initial.availability === 'upgrade-connector') {
    await vscode.window.showWarningMessage(
      zh
        ? '当前桌面端 dsh-vscode-connect 插件版本过旧，暂不支持远程重启。请更新桌面端 dsh-vscode-connect，或手动重启 DSH Desktop。'
        : 'Your Desktop dsh-vscode-connect plugin is outdated and does not support remote restart. Update it or restart DSH Desktop manually.',
    )
    return
  }
  if (initial.availability === 'unsupported-host') {
    await vscode.window.showWarningMessage(
      zh
        ? '当前 DSH 桌面宿主不支持远程重启，请手动重启 DSH Desktop。'
        : 'This DSH Desktop host does not support remote restart. Please restart DSH Desktop manually.',
    )
    return
  }
  if (initial.busy.blocked) {
    await vscode.window.showWarningMessage(
      zh
        ? '当前正在安装或更新插件，为避免损坏插件文件，暂不允许重启 DSH。请等待安装完成后再试。'
        : 'A plugin installation or update is in progress. Wait for it to finish before restarting DSH.',
    )
    return
  }

  let force = false
  if (initial.busy.active || !initial.busy.known) {
    const forceAction = zh ? '仍要重启' : 'Restart anyway'
    const detail = initial.busy.active
      ? zh
        ? `当前有正在进行的任务：${summarizeBusyWork(initial.busy, true)}。重启会中断正在生成的回复，已完成的对话记录会保留。确定要重启 DSH 吗？`
        : `Active work detected: ${summarizeBusyWork(initial.busy, false)}. Restarting interrupts in-progress replies while completed steps stay saved. Restart DSH anyway?`
      : zh
        ? '暂时无法确认当前是否有运行中的任务。重启可能中断正在进行的回复，确定要继续吗？'
        : 'Unable to verify whether tasks are running. Restarting may interrupt active replies. Continue anyway?'
    const choice = await vscode.window.showWarningMessage(detail, { modal: true }, forceAction)
    if (choice !== forceAction) return
    force = true
  }

  const runWithProgress = (allowForce: boolean): Promise<DshRestartExecutionResult> =>
    Promise.resolve(
      vscode.window.withProgress(
        {
          location: vscode.ProgressLocation.Notification,
          title: zh ? '正在重启 DSH 并恢复连接…' : 'Restarting DSH and reconnecting…',
          cancellable: true,
        },
        async (_progress, token) => {
          const controller = new AbortController()
          const subscription = token.onCancellationRequested(() => controller.abort())
          try {
            return await service.execute({ force: allowForce }, controller.signal)
          } finally {
            subscription.dispose()
          }
        },
      ),
    )

  let result = await runWithProgress(force)
  if (!force && (result.outcome === 'confirm-busy' || result.outcome === 'confirm-unknown')) {
    const forceAction = zh ? '仍要重启' : 'Restart anyway'
    const detail =
      result.outcome === 'confirm-busy' && result.busy !== undefined
        ? zh
          ? `检测到刚启动的任务：${summarizeBusyWork(result.busy, true)}。确定仍要重启 DSH 吗？`
          : `Active work started: ${summarizeBusyWork(result.busy, false)}. Restart DSH anyway?`
        : zh
          ? '暂时无法确认当前是否有运行中的任务，确定仍要重启 DSH 吗？'
          : 'Unable to verify whether tasks are running. Restart DSH anyway?'
    const choice = await vscode.window.showWarningMessage(detail, { modal: true }, forceAction)
    if (choice !== forceAction) return
    result = await runWithProgress(true)
  }

  switch (result.outcome) {
    case 'restarted':
      await vscode.window.showInformationMessage(
        zh ? 'DSH 已重启并恢复连接。' : 'DSH restarted and reconnected.',
      )
      return
    case 'restarting-manual-reconnect':
      await vscode.window.showInformationMessage(
        zh
          ? 'DSH Desktop 正在重启。启动完成后如未自动连接，请从桌面端重新复制连接地址。'
          : 'DSH Desktop is restarting. If it does not reconnect automatically once open, copy the fresh address from Desktop.',
      )
      return
    case 'blocked-install':
      await vscode.window.showWarningMessage(
        zh
          ? '当前正在安装或更新插件，已取消重启以防损坏文件。请等待完成后重试。'
          : 'Restart was blocked because a plugin installation or update is in progress.',
      )
      return
    case 'in-progress':
      await vscode.window.showInformationMessage(
        zh ? 'DSH 正在重启中，请稍候。' : 'DSH is already restarting.',
      )
      return
    default:
      await vscode.window.showErrorMessage(
        zh
          ? '重启 DSH 失败，请检查 DSH 状态后重试或手动重启。'
          : 'Failed to restart DSH. Check DSH status and try again or restart manually.',
      )
  }
}
