import { DEFAULT_INSTALL_DSH_TAG, DSH_PACKAGE_NAME } from '@dsh-vscode/dsh-adapter'

export const EXTENSION_ID = 'mcdottok.dsh-coding-for-vscode'
export const EXTENSION_DISPLAY_NAME = 'DSH Coding For Vscode'
export const VIEW_ID = 'dsh.chatView'
export const VIEW_CONTAINER_ID = 'vscode-dsh'
/** Editor-area chat surface (`WebviewPanel`) view type. */
export const EDITOR_CHAT_VIEW_TYPE = 'dsh.chatPanel'
/** Host-assigned identity of the secondary-side-bar chat surface. */
export const SIDEBAR_SURFACE_ID = 'sidebar'
export const CONNECTION_COMPLETED_KEY = 'dsh.connection.completed'
export function dshInstallCommand(version: string = DEFAULT_INSTALL_DSH_TAG, npmCommand = 'npm'): string {
  return `${npmCommand} install --global "${DSH_PACKAGE_NAME}@${version}"`
}
export const INSTALL_COMMAND = dshInstallCommand()
export const DSH_DOCUMENTATION_URL = 'https://github.com/deepseek-ai/deepseek-harness'
