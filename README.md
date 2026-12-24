<p align="center">
  <img src="apps/extension/resources/dsh.png" alt="" width="96" height="96">
</p>

<h1 align="center">DSH Coding For Vscode</h1>

<p align="center"><strong>在 VS Code 中使用 DeepSeek Harness</strong></p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode">扩展商城</a> ·
  <a href="#快速开始">快速开始</a> ·
  <a href="#核心功能与演示">功能演示</a> ·
  <a href="#进阶配置">进阶配置</a> ·
  <a href="https://github.com/mcdottok/vscode-dsh/releases">下载 VSIX</a> ·
  <a href="README.en.md">English</a>
</p>

**DSH Coding For Vscode** 是一款社区维护的 VS Code 扩展。不同于直接内嵌网页的方案，它为 VS Code 打造了**原生对话与审阅界面**，自然贴合编辑器主题与窄侧栏布局；支持连接 [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness) 实时接续同一会话，也可通过本机 DSH CLI 独立运行。

<p align="center">
  <a href="docs/assets/stream%20sync.gif">
    <img src="docs/assets/stream%20sync.gif" alt="VS Code 与 DSH Desktop 双端实时同步演示（GIF）" width="760">
  </a>
</p>

## 快速开始

### 1. 安装扩展

从 [VS Code 扩展商城](https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode) 搜索安装 **DSH Coding For Vscode**（`mcdottok.dsh-coding-for-vscode`），或执行：

```sh
code --install-extension mcdottok.dsh-coding-for-vscode
```

离线环境可从 [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases) 下载 `dsh-coding-for-vscode-*.vsix`，在 VS Code 扩展视图的 **…** 菜单选择 **从 VSIX 安装…**。

> [!NOTE]
> 原扩展 **DSH Coding Agent**（`mcdottok.dsh-coding-agent`）此前被商城下架，现已更名为 **DSH Coding For Vscode**（`mcdottok.dsh-coding-for-vscode`）重新上架。如曾安装旧版，请先在扩展视图中卸载旧扩展，再安装新版。VS Code 会将新 ID 视为独立扩展，可能需要重新配置连接；原有会话保留在 DSH 中不受影响。

安装完成后，在 VS Code 打开并信任项目文件夹，打开右侧 **DSH Coding** 侧栏（或点击编辑器标题栏图标在标签页中开始对话）。

### 2. 选择连接方式

在 DSH 面板打开 **设置 → 连接**，按使用场景二选一：

| 连接方式                    | 适用场景                                               | 额外依赖                                                                        |
| --------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------- |
| **DSH Desktop（双端同步）** | 在 VS Code 与 DSH Desktop 之间实时接续同一工作区与会话 | 桌面端安装 [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect) |
| **DSH CLI（独立运行）**     | 直接在 VS Code 内开发，无需打开桌面端                  | 本机安装 Node.js 与 `@deepseek-ai/dsh`                                          |

#### 方式一：连接 DSH Desktop

1. 在 DSH Desktop 插件市场搜索 **dsh-vscode-connect**（作者 **mcdottok**）并安装启用（也可在 **插件 → 添加插件** 中输入 `dsh-vscode-connect@latest`）。
2. 保持桌面端运行，在 VS Code 的连接设置选择 **DSH Desktop** 并点击 **连接桌面端**。Windows 同机环境会自动发现并连接；其他平台请展开下方「手动连接 DSH Desktop」。

#### 方式二：使用 DSH CLI

1. 确认已安装兼容版本的 Node.js（见[兼容说明](docs/dsh-contract.md)）。
2. 在连接设置选择 **DSH CLI**；如尚未安装 CLI，可点击 **在终端中安装**（或手动运行 `npm install --global @deepseek-ai/dsh`），完成后点击 **重新检测 DSH**。
3. 点击 **启动并连接**。可在 **DSH CLI 安装与版本** 中选择指定版本。

## 核心功能与演示

交付文件显示在本轮最终回复下方。受信任的本机工作区支持预览 DSH 交付或记录变更的工作区外文件，支持定位交付文件、查看只读差异。HTML 为禁用脚本的静态预览，工作区外文件不参与接受或撤回。

回复下方的变更列表以 DSH 发布的本轮清单为准。单次编辑的差异可在工具记录中查看。仅在服务不支持变更清单时，扩展才从工具和本地记录汇总。

| 功能              | 说明                                                                                                                                                  |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原生 VS Code 界面 | 专为 VS Code 打造的原生对话、工具、设置与时间线界面（非直接内嵌 DSH Web 页面），自然跟随 VS Code 主题与窄侧栏布局，可在侧栏或编辑器标签页中流畅使用。 |
| 会话接续          | 与 DSH Desktop 实时同步同一会话，在桌面端和 VS Code 之间无缝切换。                                                                                    |
| 编辑器上下文      | 一键附加代码选区、文件与图片，让 DSH 直接看到正在讨论的代码。                                                                                         |
| 工具与变更审阅    | 实时查看回复、思考过程与工具执行进度，处理提问与审批并审阅代码变更。                                                                                  |
| 模型、权限与团队  | 切换当前 DSH 运行时提供的模型与权限；支持 Agent Teams 的根会话可在模型菜单开关团队协作，并在模型页查看 DeepSeek 账号余额或添加自定义服务商。          |

完整支持范围与边界见[兼容说明](docs/dsh-contract.md)和[能力矩阵](docs/capability-matrix.md)。

### 结合代码上下文提问

选中编辑器中的代码并附加到消息，在侧栏或编辑器标签页中直接围绕选区提问和审阅修改。

<p align="center">
  <a href="docs/assets/context.gif">
    <img src="docs/assets/context.gif" alt="结合代码上下文提问演示（GIF）" width="760">
  </a>
</p>

### 会话管理与时间线导航

- **按工作区浏览与搜索**：按工作区分组查看历史会话、批量检索其他工作区标题，悬浮或键盘聚焦可查看上次活跃时间。
- **右侧时间线定位**：点击对话栏右上角时间线图标，可快速浏览整段会话的提问轮次并按需加载跳转。
- **支持永久删除**：当前连接的 DSH 启用兼容的 [Archive Manager](https://github.com/MichengAI/dsh-archive-manager) 插件后，可在会话列表中确认并永久删除普通或已归档会话。
- **费用统计**　启用 [DSH Cost Meter](https://github.com/han-1413141/dsh-cost-meter) 后，会话侧栏按插件设置显示今日费用、Token 用量、官方余额和 DeepSeek 峰谷时段。要同时查看费用和用量，请在插件中选择两者同时显示。
- **插件市场**　扩展在本机缓存公开目录，切换分类和排序时复用同一份数据。打开市场时，超过 5 分钟但未满 24 小时的缓存会先显示，再在后台刷新。扩展没有可用缓存时，会尝试只读复用本机 DSH 插件市场最近 7 天的公开目录。可随时点击刷新获取最新目录。
- **插件更新**　在「设置 → 插件」检查更新。扩展按默认 24 小时发布等待期估算可用时间，期间可先更新到符合条件的较早版本。到期后请重新检查，实际安装限制以 DSH 配置为准。

<p align="center">
  <a href="docs/assets/session-list.png">
    <img src="docs/assets/session-list.png" alt="按工作区分组的会话列表与搜索入口" width="540">
  </a>
</p>

## 进阶配置

<details>
<summary>手动连接 DSH Desktop（macOS / Linux / 远程或自动发现失败时）</summary>

1. 在桌面端打开 **设置 → 通用设置 → VS Code 连接**，确认开关已开启。
2. 点击 **复制连接地址**（地址包含凭据，请勿分享）。
3. 在 VS Code 命令面板运行 **DSH: Connect to Desktop / 连接桌面端**，粘贴连接地址。

已保存的手动地址优先于自动发现，凭据由 VS Code SecretStorage 保存。Windows 同机连接中断时，扩展会尝试自动恢复，失败后再提示更新地址。

</details>

<details>
<summary>在 Remote WSL 中使用 DSH CLI</summary>

1. 在 VS Code 的 WSL 窗口安装 **DSH Coding For Vscode**，并在同一 Linux 发行版中安装 Node.js 和 `@deepseek-ai/dsh`。在集成终端运行 `node -p process.platform` 与 `dsh --version`，确认平台为 `linux` 且 CLI 可用。
2. 在 DSH 面板选择 **DSH CLI → 重新检测 DSH → 启动并连接**。扩展在 Linux 上会优先查找 `nvm` 默认环境，再查找 `PATH`，并优先使用与 CLI 同目录的 npm。
3. 若仍未检测到，在 WSL 终端运行 `command -v dsh`，将输出填入 VS Code 的 **远程 [WSL]** 设置 `dsh.runtime.executablePath` 后重试。

</details>

<details>
<summary>在 Remote SSH 中使用 DSH CLI</summary>

1. 在本机 VS Code 安装 **Remote - SSH**，执行 **Remote-SSH: Connect to Host...** 连接 Linux 主机并打开信任远端项目文件夹（详见 [VS Code 官方连接说明](https://code.visualstudio.com/docs/remote/ssh#connect-to-a-remote-host)）。
2. 在该 SSH 窗口安装 **DSH Coding For Vscode**，确认扩展列在 **SSH: 主机名** 下。
3. 在 SSH 集成终端确认 `node --version` 与 `dsh --version` 可用（缺少时按快速开始中的 npm 命令在远端安装）。
4. 在 DSH 面板选择 **DSH CLI** 并点击 **启动并连接**。如未自动检测到，运行 `command -v dsh` 并将路径填入 **远程 [SSH: 主机名]** 设置 `dsh.runtime.executablePath`，再点击 **重新检测 DSH** 重试。

</details>

<details>
<summary>配置自定义服务商</summary>

在 **设置 → 模型 → 添加服务商 → 自定义服务商** 中填写服务商信息与 API 密钥；获取可用模型与保存服务商会共用同一栏密钥。使用环境变量或服务商原生认证时可留空。

</details>

## 开发与反馈

- 本地开发与规范见[构建说明](BUILD.md)、[贡献指南](CONTRIBUTING.md)和[开发者文档](docs/README.md)。
- 在「设置 → 常规 → 关于」选择 Bug 反馈、功能建议或插件适配需求，也可以直接[在 GitHub 选择反馈模板](https://github.com/mcdottok/vscode-dsh/issues/new/choose)。从扩展打开 Bug 表单时会预填可用的版本、系统、连接方式、布局和语言。请在提交前检查公开内容，尤其是截图和日志。
- 版本记录与计划见[更新日志](CHANGELOG.md)和[路线图](ROADMAP.md)。

## 许可与致谢

本扩展由社区独立维护，采用 [MIT 许可证](LICENSE)。感谢以下开源项目：

| 项目                                                                                    | 贡献                    |
| --------------------------------------------------------------------------------------- | ----------------------- |
| [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode) | 早期的 VS Code 扩展实现 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                     | 扩展连接的 DSH 运行时   |
