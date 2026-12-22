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
    version: '0.2.4',
    groups: [
      {
        title: { zh: '文件变更审阅', en: 'File change review' },
        highlights: {
          zh: [
            '输入框上方新增「待审阅文件变更」条，点击可直接打开 VS Code 双栏对比，支持按文件或全部接受与拒绝。',
            '自动记录写入前快照，拒绝变更时会核对文件内容，避免误覆盖后续手动编辑。',
            '每轮回复底部新增「本轮变更摘要卡」，展开即可查看增删行数、打开宽屏对比或直接定位当前文件。',
          ],
          en: [
            'Review live file edits from the collapsible Pending Changes bar above the composer, open native VS Code diffs, and accept or reject per file or all at once.',
            'Automatic pre-edit snapshots verify file state before reverting so later manual edits are not overwritten.',
            'Each reply with file edits now shows a collapsible Turn Changes card with line totals, wide diff view, inline preview, and quick file open.',
          ],
        },
      },
      {
        title: { zh: '新增', en: 'New' },
        highlights: {
          zh: [
            '支持一键「重启 DSH」并自动恢复连接，覆盖本地托管 CLI 与配合新版 dsh-vscode-connect 连接的 DSH Desktop，内置安装拦截与运行中任务确认保护。',
            '插件市场新增国内 npm 镜像公开目录源与本地缓存复用，并支持按 24 小时发布等待期估算更新可用时间。',
          ],
          en: [
            'Restart DSH with one click and reconnect automatically across extension-managed CLI and DSH Desktop (with the updated dsh-vscode-connect), protected against active installs, hot reloads, and running tasks.',
            'Plugin Marketplace adds a China npm mirror catalog source, reuses local cache across restarts, and estimates update availability around the 24-hour release hold.',
          ],
        },
      },
      {
        title: { zh: '优化', en: 'Improvements' },
        highlights: {
          zh: [
            '加快启动引导与会话列表加载，工作区、未读状态与上次会话并行恢复，历史冷标题在后台异步补全。',
            '优化插件管理布局：「检查更新」归位到已安装列表分组，「实验性插件」默认显示前 6 项并支持平滑展开，「已适配的插件」补充作者与 GitHub 链接。',
            '插件市场后台刷新不再打断分类、排序或翻页，图标缺失时自动回退显示 GitHub 作者头像或名称缩写。',
          ],
          en: [
            'Faster startup and session loading: workspaces, read status, and the previous session restore in parallel while older session titles backfill in the background.',
            'Cleaner Plugins layout: moved Check for Updates into the Installed section, folded Experimental Plugins after the first 6 items with smooth expand/collapse, and added author links to Adapted Plugins.',
            'Background marketplace refreshes no longer interrupt category, sort, or page switches, and missing icons fall back to GitHub owner avatars or initials.',
          ],
        },
      },
      {
        title: { zh: '修复', en: 'Fixes' },
        highlights: {
          zh: [
            '修复会话侧栏加载时当前工作区短暂掉入「其他工作区」的问题，并优化窄侧栏浮层抽屉遮挡引导文案的显示效果。',
            '修复插件市场备用源缺少分类和排序指标、同名仓库遮挡 npm 插件及排序菜单遮挡标签页的问题。',
            '插件操作条遇到短暂超时或断连时改为后台静默重试，不再在输入框上方弹出报错条，仅在连续失败时收口到顶部铃铛通知。',
          ],
          en: [
            'Fixed current workspaces briefly appearing under Other Workspaces during startup loading, and softened background startup text behind the floating sidebar.',
            'Fixed missing categories and sort metrics in fallback marketplace catalogs, duplicate repositories hiding npm plugins, and the sort menu overlapping tabs.',
            'Transient plugin action bar read failures now retry silently with backoff instead of showing a banner above the composer; persistent failures route to the header bell notice.',
          ],
        },
      },
    ],
  },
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
]
