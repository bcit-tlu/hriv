import { useCallback, useState } from 'react'
import { usePinnedDrawerState } from './usePinnedDrawerState'

export type ViewerPanelTab = 'markers' | 'links' | 'details'

// `open` shares the pinned-drawer persistence semantics: state rides
// localStorage so the panel stays open across reloads until the user
// intentionally closes it. Only the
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

function loadTab(key: string | null, fallbackKey: string | null = null): ViewerPanelTab {
  if (!key) return 'markers'
  // Fresh storage wins over this tab's in-memory copy — another browser tab
  // may have saved a newer choice since this viewer last mounted.
  const primary = storedTab(key) ?? sessionTabs.get(key)
  if (primary) return primary
  if (fallbackKey) {
    const fallback = storedTab(fallbackKey) ?? sessionTabs.get(fallbackKey)
    if (fallback) return fallback
  }
  return 'markers'
}

export function resetViewerPanelPrefsForTests() {
  sessionTabs.clear()
}

export function useViewerPanelState(
  userId: number | undefined,
  enableStorageSync = true,
  drawerName = 'viewer-panel',
  fallbackDrawerName: string | undefined = drawerName === 'viewer-panel'
    ? 'sequence-viewer-panel'
    : undefined,
) {
  const key = enableStorageSync && userId != null ? `hrivpref:${drawerName}:user:${userId}` : null
  const fallbackKey =
    enableStorageSync && userId != null && fallbackDrawerName
      ? `hrivpref:${fallbackDrawerName}:user:${userId}`
      : null
  const { open, setOpen } = usePinnedDrawerState(
    String(userId ?? 'session'),
    drawerName,
    enableStorageSync,
    false,
    fallbackDrawerName,
  )
  const [state, setState] = useState(() => ({ key, fallbackKey, tab: loadTab(key, fallbackKey) }))
  if (state.key !== key || state.fallbackKey !== fallbackKey) {
    setState({ key, fallbackKey, tab: loadTab(key, fallbackKey) })
  }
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
  return { open, tab: state.tab, setOpen, setTab }
}
