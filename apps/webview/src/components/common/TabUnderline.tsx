import { useLayoutEffect, useRef, type ReactElement } from 'react'

export function TabUnderline({ activeTabId }: { readonly activeTabId: string }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const underline = ref.current
    const tablist = underline?.parentElement
    if (underline == null || tablist == null) return
    const tabs = Array.from(tablist.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    const activeTab = tabs.find((tab) => tab.id === activeTabId)
    if (activeTab === undefined) return

    const align = (): void => {
      underline.style.setProperty('--dsh-tab-x', `${activeTab.offsetLeft}px`)
      underline.style.setProperty('--dsh-tab-bottom', `${activeTab.offsetTop + activeTab.offsetHeight}px`)
      underline.style.setProperty('--dsh-tab-width', `${activeTab.offsetWidth}px`)
    }
    align()

    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(align)
    observer.observe(tablist)
    // An earlier tab can shift the selected tab even when its own width stays the same.
    for (const tab of tabs) observer.observe(tab)
    return () => observer.disconnect()
  }, [activeTabId])

  return <span ref={ref} className="dsh-tab-underline" aria-hidden="true" />
}
