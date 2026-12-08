import type { Locale } from '../../i18n.js'

export interface RecentUpdateEntry {
  readonly version: string
  readonly title: Readonly<Record<Locale, string>>
  readonly highlights: Readonly<Record<Locale, readonly string[]>>
}

/** Curated concise highlights for the latest releases shown in the What's New dialog. */
export const RECENT_UPDATES: readonly RecentUpdateEntry[] = [
  {
    version: 'unreleased',
    title: {
      zh: '设置页统一焕新、对话阅读与子智能体增强',
      en: 'Refined Settings UI, reading polish, and subagent notices',
    },
    highlights: {
      zh: [
        '统一设置页常规、连接、模型与插件的视觉层次：平滑滑动分段控件、精简嵌套边框、顶部展示连接状态与关于入口。',
        '收紧对话顶部栏与右侧时间线刻度轨宽度，并为可滚动消息区增加上下边缘渐隐效果。',
        '支持在主会话展开查看子智能体回传结果，子会话首轮保留「收到任务消息」卡片，并适配 DSH 0.2.3-alpha.4 模型目录与纯图片发送。',
        '支持点击工作区标题折叠会话、对话内查看「已注入上下文」，以及通过 Archive Manager 永久删除会话。',
      ],
      en: [
        'Unified the General, Connection, Models, and Plugins settings tabs with sliding segmented controls, flatter model cards, inline connection status, and a collapsible About section.',
        'Tightened the conversation top chrome and timeline navigation rail while adding top and bottom scroll edge fades.',
        'Added expandable subagent task completion notices, received-task cards, DSH 0.2.3-alpha.4 catalog support, and image-only prompts.',
        'Added workspace group folding, expandable injected context inspection, and Archive Manager permanent deletion.',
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
