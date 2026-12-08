<p align="center">
  <img src="apps/extension/resources/dsh.png" alt="" width="96" height="96">
</p>

<h1 align="center">DSH Coding For Vscode</h1>

<p align="center"><strong>在 VS Code 中使用 DeepSeek Harness</strong></p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode">扩展商城</a> ·
  <a href="https://github.com/mcdottok/vscode-dsh/releases">下载 VSIX</a> ·
  <a href="#功能演示">功能演示</a> ·
  <a href="#安装扩展">安装</a> ·
  <a href="#连接-dsh">连接</a> ·
  <a href="README.en.md">English</a>
</p>

DSH Coding For Vscode 是一款社区维护的 VS Code 扩展。你可以在编辑器里围绕当前项目提问、跟踪工具执行并审阅变更，支持在 VS Code 和 [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness) 之间接续同一个会话， 双端实时同步。

## 核心功能

| 功能         | 用法                                                                                             |
| ------------ | ------------------------------------------------------------------------------------------------ |
| 会话接续     | 在 vscode 和 DSH 中实时续接同一会话，方便阅览代码。                                              |
| 编辑器上下文 | 附加代码选区、文件和图片，让 DSH 看见你正在讨论的内容。                                          |
| 工具与审批   | 实时查看回复、思考和工具进度，处理提问与审批，审阅代码变更。                                     |
| 模型与权限   | 在对话中选择当前 DSH 运行时提供的模型和权限。支持 Agent Teams 的根会话可在模型菜单切换团队协作。 |

运行时支持范围见[兼容说明](docs/dsh-contract.md)和[能力矩阵](docs/capability-matrix.md)。

## 功能演示

### VS Code 与 DSH Desktop 双端同步

连接 DSH Desktop 后，在两端打开同一个工作区和已有会话，即可切换到另一端继续对话。

<p align="center">
  <a href="docs/assets/stream%20sync.gif">
    <img src="docs/assets/stream%20sync.gif" alt="查看双端同步演示（GIF）" width="760">
  </a>
</p>

### 结合代码上下文提问

选中编辑器中的代码，将选区附加到消息，在 DSH 侧栏中直接提问。

<p align="center">
  <a href="docs/assets/context.gif">
    <img src="docs/assets/context.gif" alt="查看代码上下文演示（GIF）" width="760">
  </a>
</p>

### 查找和接续会话

按工作区浏览和搜索已有会话，快速回到之前的对话，继续当前项目的开发。将鼠标移到会话行或用键盘聚焦时，可以查看上次活跃时间。

当前连接的 DSH 启用兼容的 [Archive Manager](https://github.com/MichengAI/dsh-archive-manager) 后，可以在会话列表中永久删除普通或已归档会话。将鼠标移到会话行或用键盘聚焦即可看到删除按钮，点击后需要确认。

回合结束后，用时显示在本轮工作过程或回复的开头，打开历史会话时也可以查看。不足一秒或只有报错的回合省略用时。

点击对话栏右上角的时间线图标，即可在右侧浏览整个会话的提问轮次。点击较早的刻度时，会自动加载相应正文并跳转。重载窗口后会恢复上次的开关状态。

<p align="center">
  <a href="docs/assets/session-list.png">
    <img src="docs/assets/session-list.png" alt="按工作区分组的会话列表与搜索入口" width="540">
  </a>
</p>

从命令面板选择「DSH: Move Chat to Side Bar」可移回一个聊天标签。侧栏会保留已有文字，接上来源标签的文字和引用。若有尚未处理的本地附件，来源标签会保持打开。搜索会话时可分批查找其他工作区的会话标题。

通过 VS Code 编辑器工具修改文件时，会保存整个文件，包括之前未保存的更改；可用撤销还原。

## 安装扩展

推荐直接从 [VS Code 扩展商城](https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode) 搜索并安装 **DSH Coding For Vscode**（扩展标识 `mcdottok.dsh-coding-for-vscode`），或通过命令行安装：

```sh
code --install-extension mcdottok.dsh-coding-for-vscode
```

如需离线安装，也可以从 [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases) 下载 `dsh-coding-for-vscode-*.vsix`，在 VS Code 扩展视图的 **…** 菜单中选择 **从 VSIX 安装…**。安装完成后打开并信任项目文件夹，在右侧打开 **DSH Coding**。

如果你此前安装过旧版 **DSH Coding Agent**（`mcdottok.dsh-coding-agent`），请先在扩展视图中卸载旧扩展，再安装 **DSH Coding For Vscode**。VS Code 将新版识别为独立扩展，可能需要重新配置连接；原有 DSH 会话保存在 DSH 中不受影响。

## 连接 DSH

扩展支持两种连接方式。在 DSH 面板中打开 **设置 → 连接**，按你的使用场景选择。

- **DSH Desktop｜双端同步**：连接正在运行的桌面端，在 VS Code 和 DSH Desktop 之间接续同一个会话。需要在桌面端安装并启用 `dsh-vscode-connect`。
- **DSH CLI｜独立运行**：由扩展使用本机安装的 DSH CLI 启动独立服务。适合直接在 VS Code 中开始开发，无需打开桌面端或安装连接插件。

#### 方式一：连接 DSH Desktop

1. 在桌面端的插件市场安装并启用 [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect)（作者 **mcdottok**）。也可以打开 **插件 → 添加插件**，输入 `dsh-vscode-connect@latest`。
2. 保持桌面端运行。在 VS Code 中选择 **DSH Desktop**，点击 **连接桌面端**，在 Windows 平台扩展会尝试自动发现桌面端并连接， 其他平台需首次手动填写连接地址。

**需要手动连接时**，打开桌面端的 **设置 → 通用设置 → VS Code 连接**。该入口默认开启，曾关闭的话先重新开启。复制连接地址，在 VS Code 命令面板运行 **DSH: Connect to Desktop / 连接桌面端**，然后粘贴地址。

已保存的手动地址优先使用，凭据由 VS Code SecretStorage 保存。Windows 同机连接中断时，扩展会尝试重连，失败后会提示更新地址。

#### 方式二：使用 DSH CLI

1. 安装 Node.js，版本要求见[兼容说明](docs/dsh-contract.md)。
2. 在连接设置中选择 **DSH CLI**。扩展会检测已安装的 CLI，也可以手动选择可执行文件。
3. 点击 **启动并连接**。

在 Linux 上，扩展优先查找 nvm 的默认 Node.js 环境，再查找 `PATH`。查询和安装版本时优先使用与 DSH CLI 同目录的 npm。

**尚未安装 CLI 时**，点击 **在终端中安装**，按 Enter 执行安装命令。完成后点击 **重新检测 DSH**，再启动连接。默认安装 npm 的 `latest` 版本，也可以在 **DSH CLI 安装与版本** 中选择指定版本。

也可以直接在终端安装：

```sh
npm install --global @deepseek-ai/dsh
```

**在 Remote WSL 中使用 CLI**

1. 在 VS Code 的 WSL 窗口安装 DSH Coding For Vscode，在同一个 Linux 发行版中安装 Node.js 和 DSH CLI。用集成终端运行 `node -p process.platform` 和 `dsh --version`，确认平台为 `linux` 且能看到 CLI 版本。
2. 在 DSH 面板选择 **DSH CLI → 重新检测 DSH → 启动并连接**。扩展先查找 WSL 中 `nvm` 的默认 Node.js 环境，再查找 Linux `PATH` 中的其他位置。若仍未检测到 CLI，在 WSL 终端运行 `command -v dsh`，将输出填入 VS Code 的 **远程 [WSL]** 设置 `dsh.runtime.executablePath`。从版本列表安装时，扩展会沿用查询使用的 Linux npm。

**在 Remote SSH 中使用 CLI**

1. 在本机 VS Code 安装微软的 **Remote - SSH** 扩展。运行 **Remote-SSH: Connect to Host...** 连接 Linux 主机，再打开并信任远端项目文件夹。首次连接可能需要等 VS Code Server 安装完成。详见 [VS Code 官方连接说明](https://code.visualstudio.com/docs/remote/ssh#connect-to-a-remote-host)。
2. 在这个 SSH 窗口安装 **DSH Coding For Vscode**，并在扩展视图确认它列在 **SSH: 主机名** 下。
3. 在 SSH 窗口的集成终端运行 `node --version`。如果找不到 Node.js，先在远端安装它，再用上面的 npm 命令安装 DSH CLI。运行 `dsh --version` 确认 CLI 可用。
4. 在 DSH 面板选择 **DSH CLI**，点击 **启动并连接**。如果扩展没检测到 CLI，在 SSH 窗口的终端运行 `command -v dsh`。如果返回了可执行文件路径，把它填入 VS Code 的 **远程 [SSH: 主机名]** 设置 `dsh.runtime.executablePath`，然后点击 **重新检测 DSH** 并重试连接。

在 **设置 → 模型** 中，已登录的 **DeepSeek 账号**会显示当前余额和可用的奖励余额。点击右上角的刷新按钮可重新查询。

### 配置自定义服务商

在 **设置 → 模型 → 添加服务商 → 自定义服务商** 中可以直接填写 API 密钥。获取可用模型和保存服务商会使用同一栏的密钥。使用环境变量或服务商原生认证时可以留空。

## 开发与反馈

- 本地开发见[构建说明](BUILD.md)、[贡献指南](CONTRIBUTING.md)和[开发者文档](docs/README.md)。
- 反馈问题请提交 [Issue](https://github.com/mcdottok/vscode-dsh/issues)，附上使用的连接方式和复现步骤。
- 版本变更与后续计划见[更新日志](CHANGELOG.md)和[路线图](ROADMAP.md)。

## 许可与致谢

本扩展由社区独立维护，采用 [MIT 许可证](LICENSE)。

感谢以下开源项目：

| 项目                                                                                    | 贡献                    |
| --------------------------------------------------------------------------------------- | ----------------------- |
| [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode) | 早期的 VS Code 扩展实现 |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                     | 扩展连接的 DSH 运行时   |
