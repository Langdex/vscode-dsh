<p align="center">
  <img src="apps/extension/resources/dsh.png" alt="" width="96" height="96">
</p>

<h1 align="center">DSH Coding For Vscode</h1>

<p align="center"><strong>Use DeepSeek Harness in VS Code</strong></p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode">Marketplace</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#features-and-demos">Demos</a> ·
  <a href="#advanced-setup">Advanced setup</a> ·
  <a href="https://github.com/mcdottok/vscode-dsh/releases">Download VSIX</a> ·
  <a href="README.md">简体中文</a>
</p>

**DSH Coding For Vscode** is a community-maintained VS Code extension. Rather than embedding the DSH Web page inside a sidebar frame, it features a **purpose-built native VS Code chat and review UI** that follows your editor theme and narrow sidebar layout. Connect to [DeepSeek Harness Desktop](https://github.com/deepseek-ai/deepseek-harness) to continue the same session in real time across Desktop and VS Code, or run independently with a local DSH CLI.

<p align="center">
  <a href="docs/assets/stream%20sync.gif">
    <img src="docs/assets/stream%20sync.gif" alt="Real-time session sync between VS Code and DSH Desktop (GIF)" width="760">
  </a>
</p>

## Quick start

### 1. Install the extension

Install **DSH Coding For Vscode** (`mcdottok.dsh-coding-for-vscode`) from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode), or run:

```sh
code --install-extension mcdottok.dsh-coding-for-vscode
```

For offline installation, download `dsh-coding-for-vscode-*.vsix` from [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases) and choose **Install from VSIX…** from the **…** menu in the VS Code Extensions view.

> [!NOTE]
> The previous extension **DSH Coding Agent** (`mcdottok.dsh-coding-agent`) was removed from the Marketplace and has been republished under the new name **DSH Coding For Vscode** (`mcdottok.dsh-coding-for-vscode`). If you installed the old version, uninstall it first before installing the new one. VS Code treats the new ID as a separate extension, so you may need to configure your connection again. Your sessions remain safely in DSH.

After installation, open and trust your project folder in VS Code, then open **DSH Coding** in the right sidebar (or click the icon in the editor title bar to open chat in an editor tab).

### 2. Choose how to connect

Open **Settings → Connection** in the DSH panel and pick the mode that fits your workflow:

| Mode                              | Best for                                                                              | Extra requirement                                                                       |
| --------------------------------- | ------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| **DSH Desktop (shared sessions)** | Continuing the same workspace and session across VS Code and DSH Desktop in real time | Install [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect) in Desktop |
| **DSH CLI (independent service)** | Working directly in VS Code without opening Desktop                                   | Local Node.js and `@deepseek-ai/dsh`                                                    |

#### Option 1 · Connect to DSH Desktop

1. In the DSH Desktop plugin marketplace, search for **dsh-vscode-connect** by **mcdottok**, then install and enable it (or enter `dsh-vscode-connect@latest` under **Plugins → Add plugin**).
2. Keep Desktop running. In VS Code, select **DSH Desktop** and click **Connect to Desktop**. On the same Windows PC, discovery and connection run automatically; on other platforms, expand **Connect to DSH Desktop manually** below.

#### Option 2 · Use DSH CLI

1. Make sure a supported version of Node.js is installed (see [runtime compatibility](docs/dsh-contract.md)).
2. Select **DSH CLI** in connection settings. If the CLI is missing, click **Install in Terminal** (or run `npm install --global @deepseek-ai/dsh`), then click **Recheck DSH**.
3. Click **Start and connect**. You can pick a specific CLI version under **DSH CLI installation and version**.

## Features and demos

Delivered files appear below the final reply for each turn. In trusted local workspaces, you can preview files outside the workspace that DSH delivered or reported as changed, reveal deliveries in their folder, and inspect read-only diffs. HTML previews disable scripts. External changes cannot be accepted or reverted.

The change list below each reply follows the summary DSH publishes for that turn. Individual edits remain available in the tool history. The extension uses tool and local tracking data only when the server lacks turn summaries.

| Feature                        | What you can do                                                                                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Native VS Code UI              | Purpose-built chat, tool, settings, and timeline interface (not an embedded DSH Web page) that adapts to VS Code themes and narrow sidebars in both sidebars and editor tabs. |
| Shared sessions                | Keep the same conversation synced in real time between DSH Desktop and VS Code.                                                                                               |
| Editor context                 | Attach code selections, files, and images so DSH sees the exact code you are discussing.                                                                                      |
| Tools and review               | Stream replies, reasoning, and tool progress, answer prompts and approvals, and review code changes.                                                                          |
| Models, permissions, and teams | Switch models and permissions exposed by your DSH runtime, toggle Agent Teams in supported root sessions, check DeepSeek account balance, and add custom providers.           |

See [runtime compatibility](docs/dsh-contract.md) and the [capability matrix](docs/capability-matrix.md) for full scope and limitations.

### Ask with code context

Select code in the editor, attach it to your prompt, and discuss or review changes directly in the sidebar or an editor tab.

<p align="center">
  <a href="docs/assets/context.gif">
    <img src="docs/assets/context.gif" alt="Ask with code context demo (GIF)" width="760">
  </a>
</p>

### Session management and timeline navigation

- **Browse and search by workspace**: Group history by workspace, search titles across workspaces in batches, and hover or focus any row to see when it was last active.
- **Conversation timeline**: Open the timeline rail from the chat toolbar to scan turns across the whole conversation and jump straight to earlier messages.
- **Permanent deletion**: When the connected DSH host enables a compatible [Archive Manager](https://github.com/MichengAI/dsh-archive-manager) plugin, permanently delete active or archived conversations with confirmation.
- **Cost tracking** — Enable [DSH Cost Meter](https://github.com/han-1413141/dsh-cost-meter) to see daily spending, tokens, official balance and DeepSeek peak pricing in the session sidebar. Select both daily metrics in the plugin to see spending and tokens together.
- **Plugin marketplace** — The extension caches the public catalog locally for filtering and sorting. When you open the marketplace, cached results between five minutes and 24 hours old appear while the catalog refreshes in the background. If the extension has no usable cache, it can read a public DSH marketplace snapshot from the last seven days on this machine. Select Refresh to request the latest catalog at any time.
- **Plugin updates** — Check for updates in Settings → Plugins. The extension estimates availability using the default 24-hour release window and offers an earlier eligible update while you wait. Check again after the estimated time. Your DSH configuration determines actual installation limits.

<p align="center">
  <a href="docs/assets/session-list.png">
    <img src="docs/assets/session-list.png" alt="Session search and workspace groups" width="540">
  </a>
</p>

## Advanced setup

<details>
<summary>Connect to DSH Desktop manually (macOS / Linux / Remote or fallback)</summary>

1. In Desktop, open **Settings → General → VS Code connection** and verify the switch is enabled.
2. Click **Copy connection address** (keep it private because it contains credentials).
3. In the VS Code Command Palette, run **DSH: Connect to Desktop** and paste the address.

A saved manual address takes precedence over automatic discovery, and credentials are stored in VS Code SecretStorage. On local Windows, the extension attempts automatic recovery after a disconnect and prompts for a fresh address if recovery fails.

</details>

<details>
<summary>Using DSH CLI in Remote WSL</summary>

1. Install **DSH Coding For Vscode** in your VS Code WSL window and install Node.js and `@deepseek-ai/dsh` in the same Linux distribution. Run `node -p process.platform` and `dsh --version` in the integrated terminal to confirm `linux` and a valid CLI version.
2. In the DSH panel, choose **DSH CLI → Recheck DSH → Start and connect**. On Linux, the extension checks the default `nvm` environment before `PATH` and prefers the npm next to the CLI.
3. If the CLI is still not detected, run `command -v dsh` in WSL, put the path in `dsh.runtime.executablePath` under **Remote [WSL]** settings, and retry.

</details>

<details>
<summary>Using DSH CLI in Remote SSH</summary>

1. Install **Remote - SSH** in local VS Code, run **Remote-SSH: Connect to Host...** to connect to a Linux host, and open and trust the remote project folder (see the [VS Code SSH guide](https://code.visualstudio.com/docs/remote/ssh#connect-to-a-remote-host)).
2. Install **DSH Coding For Vscode** in the SSH window and confirm it appears under **SSH: hostname** in the Extensions view.
3. Verify `node --version` and `dsh --version` in the SSH integrated terminal (install Node.js and `@deepseek-ai/dsh` on the host if needed).
4. Select **DSH CLI** in the DSH panel and click **Start and connect**. If auto-detection misses the binary, run `command -v dsh`, set `dsh.runtime.executablePath` under **Remote [SSH: hostname]** settings, click **Recheck DSH**, and retry.

</details>

<details>
<summary>Configure a custom provider</summary>

Open **Settings → Models → Add provider → Custom provider** and enter your endpoint and API key. Fetching models and saving the provider share the same key field. Leave it blank when using environment variables or provider-native authentication.

</details>

## Development and feedback

- For local development, see the [build instructions](BUILD.md), [contribution guide](CONTRIBUTING.md), and [developer documentation](docs/README.md).
- To report a bug or suggest a feature, open a [GitHub Issue](https://github.com/mcdottok/vscode-dsh/issues) with your connection mode and reproduction steps.
- See the [changelog](CHANGELOG.md) and [roadmap](ROADMAP.md) for release history and planned work.

## License and credits

The community independently maintains this extension under the [MIT license](LICENSE). Thanks to the following open-source projects:

| Project                                                                                 | Contribution                                  |
| --------------------------------------------------------------------------------------- | --------------------------------------------- |
| [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode) | Early implementation of the VS Code extension |
| [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)                     | The DSH runtime the extension connects to     |
