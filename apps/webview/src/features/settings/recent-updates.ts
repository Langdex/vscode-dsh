import type { Locale } from '../../i18n.js'

export interface RecentUpdateEntry {
  readonly version: string
  readonly title: Readonly<Record<Locale, string>>
  readonly highlights: Readonly<Record<Locale, readonly string[]>>
}

/** Curated concise highlights for the latest releases shown in the What's New dialog. */
export const RECENT_UPDATES: readonly RecentUpdateEntry[] = [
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
  {
    version: '0.1.91',
    title: {
      zh: '聊天体验、模型设置与远程连接',
      en: 'Chat polish, model settings, and remote connections',
    },
    highlights: {
      zh: [
        '新增右侧对话时间线快捷导航与悬停预览，长会话可按索引直接跳转。',
        '支持选中对话文字加入输入框引用，优化上下文压缩结果行与流式正文渐显。',
        '加号菜单整合「目标」「计划」和附件入口，支持在模型菜单开启智能体团队协作。',
        '优化启动后的桌面端自动发现与扩展更新检查时机，提升侧栏交互流畅度。',
      ],
      en: [
        'Added the conversation timeline navigation rail with hover previews and indexed jumping for long sessions.',
        'Added quote-from-selection into the composer, cleaner context compaction summaries, and smoother streaming reveal.',
        'Consolidated Goals, Plans, and attachment actions into the plus menu, with Agent Teams toggle in the model picker.',
        'Deferred desktop discovery and update checks until the chat view opens for a faster startup.',
      ],
    },
  },
  {
    version: '0.1.90',
    title: {
      zh: '桌面连接、对话顺序与 Agent Teams',
      en: 'Desktop connection, turn ordering, and Agent Teams',
    },
    highlights: {
      zh: [
        '聚焦对话严格按原始顺序展示正文、思考与工具调用，折叠过程时正文保持可见。',
        '根会话支持在模型菜单中开关智能体团队协作，并同步 DSH 持久化状态。',
        '加快 Windows 本机桌面端不可用时的反馈速度，优化 Remote WSL 下的 DSH CLI 与 npm 检测。',
      ],
      en: [
        'Preserved the original order of text, reasoning, and tool calls in focused view so answers stay visible when work logs collapse.',
        'Added an Agent Teams toggle in the model menu for root sessions, synced with DSH state.',
        'Improved Windows desktop fallback speed and Remote WSL DSH CLI and npm discovery.',
      ],
    },
  },
]
