import type { Locale } from '../../i18n.js'

export interface RecentUpdateEntry {
  readonly version: string
  readonly title: Readonly<Record<Locale, string>>
  readonly highlights: Readonly<Record<Locale, readonly string[]>>
}

/** Curated concise highlights for the latest releases shown in the What's New dialog. */
export const RECENT_UPDATES: readonly RecentUpdateEntry[] = [
  {
    version: '0.2.2',
    title: {
      zh: 'DSH 0.3.0-rc.2 适配、兼容模式与会话管理优化',
      en: 'DSH 0.3.0-rc.2 support, compatibility mode, and session management',
    },
    highlights: {
      zh: [
        '支持 DSH 0.3.0-rc.2。遇到更新版本时，自动用最新已适配的协议进行只读检查，通过后以兼容模式连接。',
        '未分组的本机旧对话可直接归档和恢复。空的「未分组」自动隐藏，选好目标工作区即可移动会话。',
        '最后一条消息的操作栏始终可见，悬停时间即可查看完整日期和时间。压缩摘要预览移到统计信息旁。',
        '点击单行文件链接只定位光标，链接明确指定范围时才选中对应内容。',
      ],
      en: [
        'Added support for DSH 0.3.0-rc.2. For newer releases, the extension tries the latest supported protocol and connects in compatibility mode if read-only checks pass.',
        'Archive or restore older ungrouped local sessions without opening them. The Ungrouped section hides when empty, and choosing a destination workspace moves the session immediately.',
        'The latest message keeps its actions visible. Hover over a timestamp for the full date and time, and preview compaction summaries next to the statistics.',
        'Single-line file links now place the cursor without selecting text. Links with explicit ranges still select the specified text.',
      ],
    },
  },
  {
    version: '0.2.1',
    title: {
      zh: 'DSH 0.3.0-rc.1 适配、工作区管理与对话体验升级',
      en: 'DSH 0.3.0-rc.1 support, workspace management, and chat polish',
    },
    highlights: {
      zh: [
        '全面适配 DSH 0.3.0-rc.1：支持内置「聊天模式」、旧对话迁移升级、工作区一键归档全部会话，以及连接设置中的本机 Node.js 兼容检测。',
        '重构工作区与会话列表：新增未分组对话、固定其他本机项目、工作区操作菜单、会话置顶与已读/未读状态同步，并支持切换会话保留草稿附件。',
        '统一聚焦布局并独立提供「思考过程」折叠/摘要/详细设置；新增上下文压缩摘要预览弹窗、模型重试轨迹直达与 PTC 嵌套子调用摘要动画。',
        '优化斜杠命令、`@` 引用与「+」菜单的图标、高亮和键盘补全体验，修复重载窗口未滚动到底部的问题，并移除旧版 GitHub 自动检测更新功能（改由扩展商城统一更新）。',
      ],
      en: [
        'Added DSH 0.3.0-rc.1 support including the built-in Chat mode, legacy session upgrades, archive-all-sessions for workspaces, and local Node.js compatibility checks.',
        'Upgraded workspace and session management with ungrouped sessions, pinning unrelated local projects, workspace action menus, session pinning, read/unread syncing, and retained draft attachments across switches.',
        'Unified the focused layout with independent folded/summary/detailed reasoning preferences; added context compaction summary previews, retry trajectory jumps, and animated PTC nested subcall summaries.',
        'Refined slash command, @ reference, and plus menus with icons, match highlights, and Enter/Tab completion; fixed reload scroll-to-bottom alignment and removed legacy GitHub update checks in favor of Marketplace updates.',
      ],
    },
  },
  {
    version: '0.2.0',
    title: {
      zh: '重上架扩展商城、设置页焕新与对话阅读优化',
      en: 'Marketplace republish, Settings polish, and chat reading upgrades',
    },
    highlights: {
      zh: [
        '扩展更名为 DSH Coding For Vscode（mcdottok.dsh-coding-for-vscode）并正式回归 VS Code 扩展商城。',
        '统一设置页常规、连接、模型与插件的视觉层次：平滑滑动分段控件、精简嵌套边框、顶部连接状态，以及全新可折叠「关于」区块与「近期更新」弹窗。',
        '收紧对话顶部栏与右侧时间线刻度轨宽度，并为可滚动消息区增加上下边缘渐隐效果。',
        '支持主会话展开查看子智能体回传结果、工作区标题折叠、「已注入上下文」查看、Archive Manager 永久删除与 DSH 0.2.3-alpha.4 模型目录适配。',
      ],
      en: [
        'Renamed to DSH Coding For Vscode (mcdottok.dsh-coding-for-vscode) and republished on the VS Code Marketplace.',
        'Unified the General, Connection, Models, and Plugins settings tabs with sliding segmented controls, flatter model cards, inline connection status, and a collapsible About section with What’s New.',
        'Tightened the conversation top chrome and timeline navigation rail while adding top and bottom scroll edge fades.',
        'Added expandable subagent task completion notices, workspace group folding, injected context inspection, Archive Manager permanent deletion, and DSH 0.2.3-alpha.4 catalog support.',
      ],
    },
  },
]
