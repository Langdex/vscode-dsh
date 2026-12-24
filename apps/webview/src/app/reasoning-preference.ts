function browserStorage(): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

export const reasoningLevels = ['folded', 'summary', 'detailed'] as const
export type ReasoningLevel = (typeof reasoningLevels)[number]
const reasoningKey = 'dsh-webview-reasoning'
export function readReasoningLevel(): ReasoningLevel {
  try {
    const saved = browserStorage()?.getItem(reasoningKey)
    return reasoningLevels.find((level) => level === saved) ?? 'summary'
  } catch {
    return 'summary'
  }
}
export function rememberReasoningLevel(level: ReasoningLevel): void {
  try {
    browserStorage()?.setItem(reasoningKey, level)
  } catch {
    /* Storage may be restricted. */
  }
}
