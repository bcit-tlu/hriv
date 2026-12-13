import { useCallback, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

interface DrawerState {
  userScope: string
  fallbackScope: string | null
  /** The sync flag the state was loaded under — stored prefs apply once
   *  sync turns on (feature flags can arrive after the first render). */
  synced: boolean
  pinned: boolean
  open: boolean
}

interface StoredDrawerState {
  open: boolean
  pinned: boolean
}

// Drawer state persists per drawer+user in localStorage — an open drawer
// stays open across reloads until the user intentionally closes it, and the
// pin rides the same record (reversing the session-only #2046 model). The
// in-memory map backs up storage failures so the drawer still behaves
// session-scoped when localStorage is unavailable.
const sessionState = new Map<string, StoredDrawerState>()

function record(value: unknown): value is StoredDrawerState {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    typeof (value as StoredDrawerState).open === 'boolean' &&
    typeof (value as StoredDrawerState).pinned === 'boolean'
  )
}

function loadState(key: string, fallbackScope: string): StoredDrawerState | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (record(value)) return value
  } catch {
    /* fall through to the session map */
  }
  return sessionState.get(fallbackScope) ?? null
}

function saveState(key: string, fallbackScope: string, state: StoredDrawerState): void {
  sessionState.set(fallbackScope, state)
  try {
    localStorage.setItem(key, JSON.stringify(state))
  } catch {
    /* the session map still carries it */
  }
}

export function resetPinnedDrawerStateForTests() {
  sessionState.clear()
}

export function usePinnedDrawerState(
  user: string,
  drawer: string,
  enableStorageSync = true,
  defaultOpen = false,
  fallbackDrawer?: string,
) {
  const userScope = `hrivpref:${drawer}:pinned:user:${user}`
  const storageKey = `hrivpref:${drawer}:state:user:${user}`
  const fallbackScope = fallbackDrawer ? `hrivpref:${fallbackDrawer}:pinned:user:${user}` : null
  const fallbackStorageKey = fallbackDrawer ? `hrivpref:${fallbackDrawer}:state:user:${user}` : null
  const initialState = (): DrawerState => {
    const stored = enableStorageSync
      ? (loadState(storageKey, userScope) ??
        (fallbackStorageKey && fallbackScope ? loadState(fallbackStorageKey, fallbackScope) : null))
      : null
    // A pinned drawer is pinned open — the two flags never disagree.
    const pinned = stored?.pinned ?? false
    return {
      userScope,
      fallbackScope,
      synced: enableStorageSync,
      pinned,
      open: stored != null ? stored.open || stored.pinned : defaultOpen,
    }
  }
  const [state, setState] = useState<DrawerState>(initialState)

  if (
    state.userScope !== userScope ||
    state.fallbackScope !== fallbackScope ||
    (enableStorageSync && !state.synced)
  ) {
    setState(initialState())
  } else if (!enableStorageSync && state.synced) {
    setState({ ...state, synced: false })
  }

  const setOpen = useCallback<Dispatch<SetStateAction<boolean>>>(
    (nextOpen) => {
      setState((current) => {
        const open = typeof nextOpen === 'function' ? nextOpen(current.open) : nextOpen
        // A closed drawer drops its pin — pinning is open-state furniture.
        const next = { open, pinned: open ? current.pinned : false }
        if (enableStorageSync) saveState(storageKey, current.userScope, next)
        return { ...current, ...next }
      })
    },
    [enableStorageSync, storageKey],
  )

  const setPinned = useCallback(
    (nextPinned: boolean) => {
      setState((current) => {
        const next = { pinned: nextPinned, open: nextPinned ? true : current.open }
        if (enableStorageSync) saveState(storageKey, current.userScope, next)
        return { ...current, ...next }
      })
    },
    [enableStorageSync, storageKey],
  )

  return { open: state.open, setOpen, pinned: state.pinned, setPinned }
}
