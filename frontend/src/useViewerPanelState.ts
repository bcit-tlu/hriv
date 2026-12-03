import { useCallback, useEffect, useState } from 'react'

export type ViewerPanelTab = 'markers' | 'share' | 'details'
interface Preference {
  open: boolean
  tab: ViewerPanelTab
}
const defaults: Preference = { open: false, tab: 'markers' }
// Session-only `open`: the in-memory map carries it across viewer remounts
// for the session's duration, but a page reload always starts closed (#2046).
// Only the last-used tab persists to localStorage.
const preferences = new Map<string, Preference>()

function loadTab(key: string): ViewerPanelTab {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    return record(value) && (value.tab === 'details' || value.tab === 'share')
      ? value.tab
      : 'markers'
  } catch {
    return 'markers'
  }
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function load(key: string | null): Preference {
  if (!key) return defaults
  const session = preferences.get(key)
  return { open: session?.open ?? false, tab: session?.tab ?? loadTab(key) }
}

export function resetViewerPanelPrefsForTests() {
  preferences.clear()
}

export function useViewerPanelState(userId: number | undefined, enableStorageSync = true) {
  const key = enableStorageSync && userId != null ? `hrivpref:viewer-panel:user:${userId}` : null
  const [state, setState] = useState(() => ({ key, ...load(key) }))
  if (state.key !== key) setState({ key, ...load(key) })
  useEffect(() => {
    if (!key || key !== state.key) return
    preferences.set(key, { open: state.open, tab: state.tab })
    try {
      localStorage.setItem(key, JSON.stringify({ tab: state.tab }))
    } catch {
      /* Keep the in-memory preference. */
    }
  }, [key, state])
  const setOpen = useCallback((open: boolean) => setState((value) => ({ ...value, open })), [])
  const setTab = useCallback((tab: ViewerPanelTab) => setState((value) => ({ ...value, tab })), [])
  return { open: state.open, tab: state.tab, setOpen, setTab }
}
