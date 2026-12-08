# DSH Coding For Vscode

[简体中文](https://github.com/mcdottok/vscode-dsh/blob/main/README.md) | English

DSH Coding For Vscode is a community-maintained extension for the DSH runtime. Continue a DSH Desktop session in your editor, attach selections and files, follow tool execution, and review file changes. You can also start a separate session with a local DSH CLI.

## Install and connect

In VS Code, install **DSH Coding For Vscode** (`mcdottok.dsh-coding-for-vscode`) from the [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=mcdottok.dsh-coding-for-vscode), or use **Extensions: Install from VSIX...** with a `.vsix` from [GitHub Releases](https://github.com/mcdottok/vscode-dsh/releases). Open and trust a project folder, then open **DSH Coding** in the right sidebar. Choose how to connect to DSH below.

### Option 1: Connect to Desktop and continue shared sessions

1. In the DeepSeek Harness / DSH Desktop **plugin marketplace**, search for **dsh-vscode-connect** by **mcdottok**, then install and enable it. Alternatively, open **Plugins → Add plugin** and enter `dsh-vscode-connect@latest`. Its **VS Code connection** entry is on by default for new installations. See [dsh-vscode-connect](https://github.com/mcdottok/dsh-vscode-connect) for details.
2. Keep Desktop running. On Windows, the plugins discover and connect automatically on the same machine, without copying an address or enabling browser access.
3. Select the same workspace and existing session to continue from either app.

If you previously disabled the connection entry, re-enable **Settings → General → VS Code connection** in Desktop. A saved manual connection takes precedence. On local Windows, interrupted Desktop connections automatically refresh their address and authorization before reconnecting. A saved address without pairing information can recover only when a unique local Desktop is verified. Manual recovery steps appear if automatic recovery fails.

For other platforms, remote environments, or when automatic connection is unavailable, copy the address from Desktop's **VS Code connection** entry and run **DSH: Connect to Desktop** in VS Code. Credentials are stored in VS Code SecretStorage.

### Option 2: Use DSH CLI

This option requires neither Desktop nor the connect plugin. Install Node.js (see [compatibility](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md) for runtime requirements and supported DSH versions), then run:

```sh
npm install --global @deepseek-ai/dsh
```

In the extension, open **Settings → Connection source**, select **DSH CLI**, confirm the detected DSH CLI installation or select an executable, then click **Start and connect**. Choose **Install in Terminal** to install the npm `latest` version from the missing-runtime screen or a specific version from settings. Press Enter in the terminal to run the command, then choose **Recheck DSH** when it finishes. The extension starts a separate service; use option 1 to continue an existing Desktop session.

Chat in the side bar or an editor tab. Available models, tools and advanced features depend on the connected DSH runtime. See [compatibility](https://github.com/mcdottok/vscode-dsh/blob/main/docs/dsh-contract.md) and the [capability matrix](https://github.com/mcdottok/vscode-dsh/blob/main/docs/capability-matrix.md) for scope and limitations, and [support](https://github.com/mcdottok/vscode-dsh/blob/main/apps/extension/SUPPORT.md) for reporting instructions.

## Upgrading from the local build

This extension uses the ID `mcdottok.dsh-coding-for-vscode`. If you previously installed `mcdottok.dsh-coding-agent`, `mcdottok.vscode-dsh`, or `dsh-local.vscode-dsh`, uninstall the old extension before installing this one to avoid loading both copies. VS Code treats them as separate extensions, so you may need to configure the connection again. Your DSH sessions remain in DSH.

## Feature preview

### Ask about selected code

Select code in the editor and attach it as context to discuss the implementation directly in the side bar.

### Find and resume sessions

Browse and search existing sessions by workspace, then return to a conversation to continue working on your project.

Use **DSH: Move Chat to Side Bar** to move one chat tab. The sidebar keeps its existing draft and appends the incoming text and quotes. A tab with local attachments stays open. When searching sessions, you can search additional workspace directories in batches.

Edits through VS Code save the entire file, including your existing unsaved changes, and support Undo.

### Choose how to connect

Connect to **DSH Desktop** to continue Desktop sessions, or select **DSH CLI** to let the extension start a local service.

### Start a conversation in the editor

Click the whale-tail icon in the editor title bar to open chat, choose a model and permissions, and describe your task.

## License and credits

MIT. Based on [Jabofish/deepseek-harness-vscode](https://github.com/Jabofish/deepseek-harness-vscode), powered by [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness). This project is independently maintained by the community.
