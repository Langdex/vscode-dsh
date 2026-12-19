import type { ReactElement } from 'react'

export function EmptyTasks(): ReactElement {
  return (
    <svg width="136" height="136" viewBox="0 0 136 136" fill="currentColor" aria-hidden="true">
      <ellipse cx="66" cy="122" rx="30" ry="2" opacity=".35" />
      <path opacity=".28" d="M66 52C91 14 119 33 121 68S88 98 66 91C20 110 -7 52 28 46Q50 40 66 52" />
      <rect x="32" y="44" width="55" height="60" rx="5" transform="rotate(-6 32 44)" />
      <rect x="40" y="36" width="55" height="60" rx="5" fill="var(--dsh-bg)" />
      <rect x="40" y="36" width="55" height="60" rx="5" opacity=".37" />
      <path d="M50 53h5v5h-5zM50 65h5v5h-5zM50 77h5v5h-5zM60 54h25v4H60zM60 66h25v4H60zM60 78h13v4H60z" />
      <path
        d="M91 25h6m-3 -3v6M105 47h6m-3 -3v6M19 99h7m-3.5 -3.5v7"
        stroke="currentColor"
        strokeWidth=".8"
      />
      <circle cx="94" cy="89" r="15" fill="var(--dsh-bg)" />
      <circle cx="94" cy="89" r="15" opacity=".37" />
      <g stroke="currentColor" strokeWidth="3" fill="none">
        <circle cx="94" cy="89" r="15" />
        <path d="M94 81v9l7 4" />
      </g>
    </svg>
  )
}

export function RecommendationIcon({
  name,
}: {
  name: 'brief' | 'weekly' | 'issues' | 'plugins'
}): ReactElement {
  return (
    <span className="dsh-automation-icon">
      <svg
        aria-hidden="true"
        width="18"
        height="18"
        viewBox="0 0 20 20"
        stroke="currentColor"
        strokeWidth="1.3"
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {name === 'brief' && <path d="M2 13h16M6 16h8M5 13a5 5 0 0 1 10 0M10 3v2M3 6l2 2M17 6l-2 2" />}
        {name === 'weekly' && (
          <>
            <rect x="2.5" y="4" width="15" height="13.5" rx="2" />
            <path d="M6 2v4m8-4v4M3 8h14M7 12l2 2 4-4" />
          </>
        )}
        {name === 'issues' && (
          <>
            <circle cx="10" cy="10" r="7.5" />
            <circle cx="10" cy="10" r="1.6" fill="currentColor" />
          </>
        )}
        {name === 'plugins' && (
          <path d="M3 6Q3 5 4 5h3a2.5 2.5 0 0 1 5 0h3v4a2.5 2.5 0 0 1 0 5v3H4q-1 0-1-1zM6.5 11l2 2 4-4" />
        )}
      </svg>
    </span>
  )
}
