import type { ReactElement } from 'react'

/** A decorative arrow for a toggle or the summary of a native details element. */
export function DisclosureChevron({ expanded }: { readonly expanded?: boolean }): ReactElement {
  return (
    <svg
      className="dsh-disclosure-chevron"
      data-expanded={expanded}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="m9 6 6 6-6 6" />
    </svg>
  )
}
