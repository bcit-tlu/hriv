import { useCallback, useState } from 'react'
import type { Dispatch, SetStateAction } from 'react'

interface DrawerState {
  userScope: string
  pinned: boolean
  open: boolean
}

// Session-only: the pinned flag rides an in-memory map keyed per user scope,
// so it survives remounts for the session's duration but a page reload always
// starts closed and unpinned (#2046). No localStorage.
const sessionPinned = new Map<string, boolean>()

function loadPinned(userScope: string): boolean {
  return sessionPinned.get(userScope) === true
}

export function resetPinnedDrawerStateForTests() {
  sessionPinned.clear()
}

export function usePinnedDrawerState(user: string, drawer: string, enableStorageSync = true) {
  const userScope = `hrivpref:${drawer}:pinned:user:${user}`
  const [state, setState] = useState<DrawerState>(() => {
    const pinned = enableStorageSync && loadPinned(userScope)
    return { userScope, pinned, open: pinned }
  })

  if (state.userScope !== userScope) {
    const pinned = enableStorageSync && loadPinned(userScope)
    setState({ userScope, pinned, open: pinned })
  }

  const setOpen = useCallback<Dispatch<SetStateAction<boolean>>>((nextOpen) => {
    setState((current) => ({
      ...current,
      open: typeof nextOpen === 'function' ? nextOpen(current.open) : nextOpen,
    }))
  }, [])

  const setPinned = useCallback(
    (nextPinned: boolean) => {
      setState((current) => ({
        ...current,
        pinned: nextPinned,
        open: current.open,
      }))
      if (enableStorageSync) sessionPinned.set(userScope, nextPinned)
    },
    [userScope, enableStorageSync],
  )

  return { open: state.open, setOpen, pinned: state.pinned, setPinned }
}
