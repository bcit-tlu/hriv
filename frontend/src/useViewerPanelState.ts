import { useCallback, useState } from 'react'
import { usePinnedDrawerState } from './usePinnedDrawerState'

export type ViewerPanelTab = 'markers' | 'links' | 'details'

// `open`/`pinned` share the pinned-drawer semantics: state rides
// localStorage so the panel stays open across reloads until the user
// intentionally closes it (the pin rides the same record). Only the
// last-used tab persisted under the old session-only model; the session map
// backs it up for the duration of the session when storage is unavailable.
const sessionTabs = new Map<string, ViewerPanelTab>()

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function storedTab(key: string): ViewerPanelTab | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (record(value)) {
      // 'share' is the pre-rename stored value for the Links tab.
      if (value.tab === 'share') return 'links'
      if (value.tab === 'markers' || value.tab === 'details' || value.tab === 'links') {
        return value.tab
      }
    }
    return null
  } catch {
    return null
  }
}

function loadTab(key: string | null): ViewerPanelTab {
  if (!key) return 'markers'
  // Fresh storage wins over this tab's in-memory copy — another browser tab
  // may have saved a newer choice since this viewer last mounted.
  return storedTab(key) ?? sessionTabs.get(key) ?? 'markers'
}

export function resetViewerPanelPrefsForTests() {
  sessionTabs.clear()
}

export function useViewerPanelState(
  userId: number | undefined,
  enableStorageSync = true,
  drawerName = 'viewer-panel',
) {
  const key = enableStorageSync && userId != null ? `hrivpref:${drawerName}:user:${userId}` : null
  const { open, setOpen, pinned, setPinned } = usePinnedDrawerState(
    String(userId ?? 'session'),
    drawerName,
    enableStorageSync,
  )
  const [state, setState] = useState(() => ({ key, tab: loadTab(key) }))
  if (state.key !== key) setState({ key, tab: loadTab(key) })
  const setTab = useCallback(
    (tab: ViewerPanelTab) => {
      setState((value) => ({ ...value, tab }))
      if (key) {
        sessionTabs.set(key, tab)
        try {
          localStorage.setItem(key, JSON.stringify({ tab }))
        } catch {
          /* The session map still carries it. */
        }
      }
    },
    [key],
  )
  return { open, tab: state.tab, pinned, setOpen, setTab, setPinned }
}
