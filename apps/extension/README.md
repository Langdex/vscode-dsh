# 在 VS Code 中使用 DeepSeek Harness

简体中文 · [English](#english) · [GitHub](https://github.com/mcdottok/vscode-dsh)

DSH Coding 是社区维护的 [DeepSeek Harness（DSH）](https://github.com/deepseek-ai/deepseek-harness) 编程助手扩展。**专为 VS Code 打造的对话界面**跟随编辑器主题，适配窄侧栏，也能在独立标签页中打开。回复以**流式输出**的方式平滑呈现，纵享丝滑视觉效果。你可以接续 **DSH Desktop** 会话，或通过 **DSH CLI** 独立运行。

**选中代码，直接提问。** 把选区、文件或图片附加到对话中，实时查看工具执行进度，审批工具调用，再用 **VS Code 原生差异视图**逐行审阅修改。

[![在 VS Code 中选中代码并附加到 DSH 侧边栏提问](https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/context.gif)](https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/context.gif)

## 快速开始

打开受信任的项目文件夹，点击编辑器标题栏的鲸尾图标，在 **DSH Coding → 设置 → 连接** 中选择一种方式。

### 连接 DSH Desktop

1. 在桌面端插件市场安装并启用 **mcdottok** 发布的 [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect)。
2. 保持桌面端运行，在 VS Code 中选择 **DSH Desktop**，点击 **连接桌面端**。Windows 同机使用时可自动发现并连接。
3. 如需手动连接，从桌面端的 **设置 → 通用 → VS Code 连接** 复制地址，在 VS Code 命令面板运行 **DSH: Connect to Desktop / 连接桌面端** 并粘贴地址。连接凭据保存在 VS Code 的 SecretStorage 中。

### 独立运行 DSH CLI

1. 安装[受支持的 Node.js 版本](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md)。
2. 选择 **DSH CLI**。如果尚未安装，点击 **在终端中安装**，完成后点击 **重新检测 DSH**。
3. 点击 **启动并连接**。

## 在桌面端和 VS Code 之间接续对话

在两端打开同一个工作区和会话。在一端发起任务，两端都能实时看到回复，下一条消息从哪边发都可以。

[![左侧 VS Code 与右侧 DSH Desktop 同步显示回复](https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/stream%20sync.gif)](https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/stream%20sync.gif)

## 找回之前的对话

按标题搜索、按工作区浏览，或查看已归档的会话。对话较长时，点击右侧时间轴即可跳回之前的问题。

<a href="https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/session-list.png">
  <img src="https://raw.githubusercontent.com/mcdottok/vscode-dsh/main/docs/assets/session-list.png" alt="按工作区分组的会话列表，支持搜索和归档筛选" width="480">
</a>

## 文档与支持

- [完整使用指南](https://github.com/mcdottok/vscode-dsh/blob/main/README.md)涵盖模型选择、权限设置和 Agent Teams，具体功能取决于所连接的 DSH 版本。
- [版本兼容性](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md) · [功能支持情况](https://github.com/mcdottok/vscode-dsh/blob/main/docs/capability-matrix.md)
- [问题反馈](https://github.com/mcdottok/vscode-dsh/blob/main/apps/extension/SUPPORT.md) · [下载发行版](https://github.com/mcdottok/vscode-dsh/releases)

---

## English

DSH Coding is a community-maintained VS Code extension for [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness). **Built specifically for VS Code**, the chat interface follows your editor theme and fits both a narrow sidebar and a full editor tab. Enjoy **silky-smooth streaming** as each reply unfolds on screen. Continue a **DSH Desktop** session or run **DSH CLI** independently.

**Select code and ask a question.** Attach a selection, file, or image to your conversation. Track tool activity, approve tool requests, and review edits line by line in **VS Code’s native diff viewer**.

### Quick start

Open a trusted project folder and click the whale-tail icon in the editor title bar. In **DSH Coding → Settings → Connection**, choose how to run DSH.

#### Connect to DSH Desktop

1. In Desktop’s plugin marketplace, install and enable [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect) by **mcdottok**.
2. Keep Desktop running. In VS Code, choose **DSH Desktop** and select **Connect to Desktop**. On the same Windows machine, VS Code can find Desktop automatically.
3. For manual setup, copy the address from **Settings → General → VS Code connection** in Desktop. Run **DSH: Connect to Desktop** in VS Code and paste the address. VS Code stores credentials in SecretStorage.

#### Run DSH CLI independently

1. Install a [supported version of Node.js](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md).
2. Choose **DSH CLI**. If the CLI is missing, select **Install in Terminal**, then **Recheck DSH**.
3. Select **Start and connect**.

### Continue a conversation across apps

Open the same workspace and session in VS Code and DSH Desktop. Start a task in one app, watch the reply appear in both, and send your next message from either one.

### Find an earlier conversation

Search by title, browse sessions by workspace, or show archived conversations. Inside a long chat, use the timeline rail to jump back to an earlier question.

### Documentation & support

- Choose models, adjust permissions, and manage Agent Teams when your connected DSH runtime supports them. [Explore the full guide](https://github.com/mcdottok/vscode-dsh/blob/main/README.en.md)
- [Runtime compatibility](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md) & [Capability matrix](https://github.com/mcdottok/vscode-dsh/blob/main/docs/capability-matrix.md)
- [Support & issue reporting](https://github.com/mcdottok/vscode-dsh/blob/main/apps/extension/SUPPORT.md) · [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases)

### License & credits

MIT. Independently maintained by the community. Built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), with early extension roots in [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode).
