import type { Locale } from '../../i18n.js'

export interface RecentUpdateEntry {
  readonly version: string
  readonly groups: readonly RecentUpdateGroup[]
}

interface RecentUpdateGroup {
  readonly title: Readonly<Record<Locale, string>>
  readonly highlights: Readonly<Record<Locale, readonly string[]>>
}

/** Curated concise highlights for the latest releases shown in the What's New dialog. */
export const RECENT_UPDATES: readonly RecentUpdateEntry[] = [
  {
    version: '0.2.3',
    groups: [
      {
        title: { zh: '会话侧栏重构', en: 'Redesigned session sidebar' },
        highlights: {
          zh: [
            '宽屏时，侧栏和对话并排显示。窗口变窄后，侧栏改为悬浮显示，点左上角就能收起。',
            '新建会话、搜索和查看归档都集中在侧栏顶部。',
            '手动排序时，拖动会话或工作区就能调整顺序，松手前就能看到要放的位置。',
          ],
          en: [
            'The sidebar sits beside your conversation in wide windows and floats over it in narrow ones. Use the top-left button to hide it.',
            'Start a session, search conversations and browse archived sessions from the top of the sidebar.',
            'In manual sort mode, drag a session or workspace to reorder it. A marker shows where it will land.',
          ],
        },
      },
      {
        title: { zh: '新增', en: 'New' },
        highlights: {
          zh: [
            '插件市场上线了，可以直接搜索、安装和更新插件。',
            '在侧栏就能创建定时任务，随时暂停或立即运行。',
            '启用 DSH Cost Meter 后，可以在侧栏查看今日费用和近 26 周的用量热力图。',
            '点击对话里的 Markdown 或 HTML 文件，就能在编辑器里预览。',
          ],
          en: [
            'Find, install and update plugins in the new marketplace.',
            'Create scheduled tasks in the sidebar, pause them or run them right away.',
            'With DSH Cost Meter enabled, the sidebar shows today’s costs and a 26-week usage heatmap.',
            'Click a Markdown or HTML file in chat to preview it in the editor.',
          ],
        },
      },
      {
        title: { zh: '优化', en: 'Improvements' },
        highlights: {
          zh: [
            '点击输入框旁的百分比，就能看到哪些内容占用了上下文。',
            '上下文压缩记录改用分割线标出，点击下方的「预览摘要」即可查看。',
            '回复还在生成时，滚动长对话和大表格更流畅了。',
            '反馈表单会跟随扩展的界面语言切换中英文。',
          ],
          en: [
            'Click the percentage beside the message box to see what takes up context space.',
            'A divider marks each context compaction. Click Preview summary to read what was kept.',
            'Long conversations and large tables now scroll more smoothly as replies arrive.',
            'Feedback forms now match the extension’s language.',
          ],
        },
      },
      {
        title: { zh: '修复', en: 'Fixes' },
        highlights: {
          zh: [
            '在 VS Code 里读完消息后，DSH Desktop 也会同步标为已读。',
            '自动操作电脑时，访问应用或控制键鼠前会正常弹出授权提示。',
          ],
          en: [
            'Reading a message in VS Code now clears the unread indicator in DSH Desktop.',
            'Fixed missing permission prompts for app access and keyboard or mouse control during computer use.',
          ],
        },
      },
      {
        title: { zh: '兼容性', en: 'Compatibility' },
        highlights: {
          zh: ['支持 DSH 0.3.0-rc.3 和 0.3.0-rc.4。', '最低支持的 VS Code 版本降至 1.106.0。'],
          en: [
            'Added support for DSH 0.3.0-rc.3 and 0.3.0-rc.4.',
            'The extension now works with VS Code 1.106.0 and later.',
          ],
        },
      },
    ],
  },
  {
    version: '0.2.2',
    groups: [
      {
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
    ],
  },
  {
    version: '0.2.1',
    groups: [
      {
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
    ],
  },
]
