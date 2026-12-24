/**
 * Keys read by VS Code's native `webview/context` menu. The Webview writes
 * them into `data-vscode-context` only while a transcript hyperlink is
 * selected; the extension copies one of the two strings from that object.
 */
export const TRANSCRIPT_LINK_MENU_SECTION = 'dshTranscriptLink'
export const TRANSCRIPT_LINK_NAME_KEY = 'dshTranscriptLinkName'
export const TRANSCRIPT_LINK_HREF_KEY = 'dshTranscriptLinkHref'
