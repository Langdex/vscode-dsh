import {
  TRANSCRIPT_LINK_HREF_KEY,
  TRANSCRIPT_LINK_MENU_SECTION,
  TRANSCRIPT_LINK_NAME_KEY,
} from '@dsh-vscode/webview-protocol'

export interface TranscriptLinkClipboard {
  writeText(value: string): Thenable<void>
}

export interface TranscriptLinkCopyCommands {
  readonly 'dsh.copyLinkName': (...args: readonly unknown[]) => Promise<boolean>
  readonly 'dsh.copyLinkHref': (...args: readonly unknown[]) => Promise<boolean>
}

interface TranscriptLinkText {
  readonly name: string
  readonly href: string
}

/**
 * Only the context object our transcript rows publish is accepted. Arguments
 * from the native menu are untyped, so missing or malformed fields leave the
 * clipboard untouched instead of copying an empty or unrelated string.
 */
function transcriptLinkFromArgs(args: readonly unknown[]): TranscriptLinkText | undefined {
  const [context] = args
  if (typeof context !== 'object' || context === null || Array.isArray(context)) return undefined
  const fields = context as Record<string, unknown>
  if (fields.webviewSection !== TRANSCRIPT_LINK_MENU_SECTION) return undefined
  const name = fields[TRANSCRIPT_LINK_NAME_KEY]
  const href = fields[TRANSCRIPT_LINK_HREF_KEY]
  if (typeof name !== 'string' || typeof href !== 'string') return undefined
  const displayName = name.trim()
  if (displayName.length === 0 || href.trim().length === 0) return undefined
  return { name: displayName, href }
}

/** Copies either the visible link text or its target for the native menu. */
export function createTranscriptLinkCopyCommands(
  clipboard: TranscriptLinkClipboard,
): TranscriptLinkCopyCommands {
  const copy = async (args: readonly unknown[], field: keyof TranscriptLinkText): Promise<boolean> => {
    const link = transcriptLinkFromArgs(args)
    if (link === undefined) return false
    await clipboard.writeText(link[field])
    return true
  }
  return {
    'dsh.copyLinkName': (...args) => copy(args, 'name'),
    'dsh.copyLinkHref': (...args) => copy(args, 'href'),
  }
}
