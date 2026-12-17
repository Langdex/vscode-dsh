# 实现代理操作规范

本文件是 `vscode-dsh` 扩展仓库的强制约束。长期架构、契约与流程规范位于 `docs/`，不要把单次改动流水追加到这些文档。

## 按任务阅读（按需查阅，不要求每次全读）

| 涉及范围                               | 先读 / 核对                                                                                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 分层、进程所有权、安全、凭据或消息边界 | [docs/architecture.md](docs/architecture.md)                                                                 |
| DSH 版本、RPC/事件契约与兼容范围       | [docs/dsh-contract.md](docs/dsh-contract.md) + 目标 DSH tag/commit 真实源码（勿拿旧 Host API 猜新版 Remote） |
| 能力范围、限制与完成度状态             | [docs/capability-matrix.md](docs/capability-matrix.md)                                                       |
| Webview 主题、字号、布局与可访问性     | [docs/ui.md](docs/ui.md)                                                                                     |
| 测试分层、现场验收与发布门禁           | [docs/quality.md](docs/quality.md)                                                                           |

修改前先检查 `git status --short --branch`，保留用户未提交内容、`.codegraph/` 和无关本地产物；若目标文件含 `TODO`/`unimplemented`，先读完整验收条件。

## 绝对禁止

- Webview 直接 fetch DSH，或从 Host 接收 endpoint、PID、Cookie、API key、Secret、绝对路径及原始诊断正文（会话列表悬浮提示可按需接收单个已验证的本机目录路径，仅用于显示）。
- `domain` 引入 VS Code、React、HTTP、子进程或平台 API；`dsh-adapter` 调用 `vscode.*`；上游 wire 类型向 Application/Webview 泄漏。
- 解析 TUI/ANSI，或从模型文本猜测工具、审批、Goal、Job、Workflow 等状态。
- `auto` 发现完成前启动 DSH；停止、重启、kill 或接管外部 DSH；仅凭 PID 推断进程所有权。
- 扫描任意端口范围、自动发现连接非验证 loopback 目标，或使用 shell 拼接子进程命令。远程 HTTP(S) 仅允许用户显式选择并原生授权的 `custom` 端点；凭据按完整 origin 隔离，禁止自动重定向，HTTPS 必须校验证书，远程 HTTP 必须明确确认明文风险。
- 硬编码 Provider、Model、Skill、Plugin、动态命令或第三方工具清单。
- 删除 TODO 验收条件、弱化严格类型、关闭 lint 规则、使用 `any`、跳过错误分支，或把自动测试冒充真实运行验证。
- 提交 `DSH_VSCODE_IMPLEMENTATION_PLAN.md`、`LOCAL_*.md`、真实凭据、用户路径、构建产物或 `.vsix`。

## 实现、凭据与状态约定

- **垂直切片顺序**：Domain 与仓储接口 → 用脱敏 fixture 写 Adapter 契约测试 → 目标版本 mapper/RPC/错误（新 DSH 大版本在 `packages/dsh-adapter/src/versions/<version>/` 建独立入口，版本判断不散落到 UI 或用例）→ Application、Host route 与严格协议 schema → Webview 状态、组件与可访问性测试。
- **能力完成度**：移除 `unimplemented` 须覆盖原 TODO 每项行为及适用的成功/业务错误/协议错误/超时/取消/畸形响应/资源释放测试，并更新能力矩阵；涉及真实 DSH 的核心能力缺现场证据时维持 `PARTIAL`，不得标 `DONE`。
- **凭据与脱敏**：Secret 由 Extension Host 处理。仅桌面连接地址与自定义/添加服务商表单可通过遮挡输入框向 Host 单向提交刚填写的值，表单关闭即清理，Host 不向 Webview 回传已存凭据；其余凭据使用 VS Code 原生密码框。日志按 allowlist 输出，prompt、body、response、工具输入输出、key、token、authorization、secret、password 默认脱敏。附件、导出和文件选择均由用户触发并经 Host 的 VS Code API 完成。

## 分级验证与改动面门禁

### 1. 每次改完代码（必跑，秒级）

1. 在仓库根目录执行 `pnpm exec prettier --write <本次改动且受 Prettier 支持的文件>`（只传改动文件路径，严禁全仓格式化）。
2. 按本次改动面顺带运行对应秒级跨文件静态契约及直接相关单测（避免只跑组件单测漏检）：

| 改动面                                            | 必跑快速门禁                                                                                                                   |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `apps/webview/**/*.css` 或 `packages/ui/**/*.css` | `pnpm exec vitest run apps/webview/src/styles packages/ui/src/motion-tokens.spec.ts`                                           |
| Webview 文案或 `apps/webview/src/locales/**`      | `pnpm i18n:check` + `pnpm exec vitest run apps/webview/src/i18n-keys.spec.ts`                                                  |
| 文档、`CHANGELOG.md`、能力矩阵或版本号            | `pnpm docs:check`（根目录与 `apps/extension/CHANGELOG.md` 必须同步；DSH 精确版本仅写入契约文档和发布日志）                     |
| `apps/extension/package.json`                     | `pnpm exec vitest run apps/extension/src/commands/command-manifest.spec.ts apps/extension/src/config/desktop-defaults.spec.ts` |

### 2. 用户要求 commit 前（必跑）

- 格式与空白：`git diff --check` + `pnpm exec prettier --check <本次改动文件>`（Markdown 表格交给 Prettier 对齐，不手动改空格）。
- 类型与 Lint（涉及 TS/TSX/测试时）：对改动文件运行 `pnpm exec eslint <文件>`，并运行 `pnpm typecheck`（不输出编译产物；改继承方法时检查整条继承链的参数与返回类型）。
- 变更测试（涉及行为变更时）：运行 `pnpm test:changed`（自动合并受影响测试与全部固定契约；涉及未来时间/过期/时区的测试须固定 `Date` 并在结束后恢复）。

### 3. 修复 CI 或用户明确要求全量验证

- 修复 CI 时先查看远端失败任务并复现失败文件/分组；前序步骤失败后修复须补查被跳过的门禁；不因旧错忽略与本次提交相关的失败；远端 CI 与本地检查结果分开说明，通过时一句话汇报，失败时列出失败项。
- 全量 CI（`pnpm check`）与完整构建仅在用户明确要求时运行：

```powershell
pnpm check
pnpm build
git diff --check
git status --short
```

## 协作、交付与版本

- **不主动编译/打包/安装**：默认只快速改代码并留在工作区，需要编译时提醒用户在仓库根目录运行 `.\build.cmd`；仅用户明确要求时执行编译、打包、安装或更新已安装插件。
- **按次授权提交**：改动默认留在工作区等待用户确认；仅用户明确要求后才 `commit`，按独立功能或修复拆分并写清说明，授权仅限当次改动；仅明确要求时才 `push` 或发布。
- **版本号与日志**：日常修改保留版本号，记录到双份 `CHANGELOG.md` 的「未发布」；仅确认发布或明确要求时升级版本号，并同步清单、适用锁文件与更新日志。
- **技能边界**：Superpowers 技能仅在用户明确点名时使用，不自动或间接调用。
