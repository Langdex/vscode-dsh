# DSH Coding For Vscode

[简体中文](https://github.com/mcdottok/vscode-dsh/blob/main/README.md) | English | [GitHub](https://github.com/mcdottok/vscode-dsh)

**DSH Coding For Vscode** is a community-maintained VS Code extension for the [DeepSeek Harness (DSH)](https://github.com/deepseek-ai/deepseek-harness) runtime. Built with a **dedicated native VS Code UI** rather than wrapping the DSH Web page in a sidebar, it lets you ask questions with editor context, follow tool execution, and review file changes right inside VS Code — either synced in real time with **DSH Desktop** or running independently via **DSH CLI**.

## Highlights

- **Native VS Code UI**: Native chat, timeline, settings, and diff review interface (not an embedded DSH Web page) that matches your VS Code theme and works cleanly in narrow sidebars or editor tabs.

- **Real-time Desktop session sync**: Open the same workspace and conversation in both DSH Desktop and VS Code, continuing seamlessly from either app.
- **Editor-aware context**: Attach selected code, files, and images directly to your prompt from the sidebar or an editor tab.
- **Live tool execution & review**: Follow streaming replies, reasoning, and tool progress, handle approvals, and inspect edits.
- **Workspace sessions & timeline**: Browse and search sessions by workspace, navigate long conversations with the timeline rail, and manage models, permissions, and Agent Teams exposed by your DSH runtime.

## Quick start

Open and trust your project folder in VS Code, open **DSH Coding** in the right sidebar (or click the whale-tail icon in the editor title bar), then pick a connection mode in **Settings → Connection**:

| Mode            | Best for                                         | Requirement                                                                             |
| --------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------- |
| **DSH Desktop** | Syncing and resuming sessions with DSH Desktop   | Install [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect) in Desktop |
| **DSH CLI**     | Standalone coding inside VS Code without Desktop | Local Node.js and `@deepseek-ai/dsh`                                                    |

### Option 1: Connect to DSH Desktop

1. In DSH Desktop's **plugin marketplace**, search for **dsh-vscode-connect** by **mcdottok**, then install and enable it (or enter `dsh-vscode-connect@latest` under **Plugins → Add plugin**). Its **VS Code connection** entry is enabled by default on new installs.
2. Keep Desktop running. In VS Code, choose **DSH Desktop** and click **Connect to Desktop**. On local Windows, discovery and connection are automatic.
3. On macOS, Linux, remote environments, or when automatic discovery is unavailable, copy the address from Desktop's **Settings → General → VS Code connection** and run **DSH: Connect to Desktop** in VS Code. Credentials are stored in VS Code SecretStorage.

### Option 2: Use DSH CLI

No Desktop app or connector plugin is required:

1. Install a supported version of Node.js (see [runtime compatibility](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md)).
2. Select **DSH CLI** in connection settings. If the CLI is not installed yet, click **Install in Terminal** (or run `npm install --global @deepseek-ai/dsh`), then click **Recheck DSH**.
3. Click **Start and connect**.

## Migrating from DSH Coding Agent

The previous extension **DSH Coding Agent** (`mcdottok.dsh-coding-agent`) was removed from the Marketplace and republished under the new ID `mcdottok.dsh-coding-for-vscode`. If you previously installed `mcdottok.dsh-coding-agent` or an earlier local build (`mcdottok.vscode-dsh`, `dsh-local.vscode-dsh`), uninstall the old extension first to avoid running two copies side by side. You may need to configure your connection once more; your DSH sessions stay safely in DSH.

## Documentation & support

- [Full README & GIF demos](https://github.com/mcdottok/vscode-dsh#readme)
- [Runtime compatibility](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md) & [Capability matrix](https://github.com/mcdottok/vscode-dsh/blob/main/docs/capability-matrix.md)
- [Support & issue reporting](https://github.com/mcdottok/vscode-dsh/blob/main/apps/extension/SUPPORT.md) · [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases)

## License & credits

MIT. Independently maintained by the community. Built on [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), with early extension roots in [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode).
