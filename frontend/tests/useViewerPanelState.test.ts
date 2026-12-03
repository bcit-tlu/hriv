import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useViewerPanelState } from '../src/useViewerPanelState'
import { resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

let userId = 0
let key: string
beforeEach(() => {
  localStorage.clear()
  resetPinnedDrawerStateForTests()
  userId += 1
  key = `hrivpref:viewer-panel:user:${userId}`
})
afterEach(() => vi.restoreAllMocks())

it('defaults closed on Markers; open never persists while the tab does', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  expect(first.result.current).toMatchObject({ open: false, tab: 'markers', pinned: false })
  act(() => {
    first.result.current.setOpen(true)
    first.result.current.setTab('details')
  })
  // Only the tab reaches localStorage — open is per-mount unless pinned.
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ tab: 'details' })
  first.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    tab: 'details',
  })
})

it('keeps a pinned panel open across remounts and drops the pin on reload', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => first.result.current.setPinned(true))
  expect(first.result.current).toMatchObject({ open: false, pinned: true })
  act(() => first.result.current.setOpen(true))
  first.unmount()
  // A pinned panel reopens open — the pin is the user-selected persistence.
  const second = renderHook(() => useViewerPanelState(userId))
  expect(second.result.current).toMatchObject({ open: true, pinned: true })
  act(() => second.result.current.setPinned(false))
  second.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    pinned: false,
  })
})

it('isolates users without writing the previous users preference to the new key', () => {
  localStorage.setItem(key, JSON.stringify({ tab: 'details' }))
  const { result, rerender } = renderHook(({ user }) => useViewerPanelState(user), {
    initialProps: { user: userId },
  })
  act(() => result.current.setPinned(true))
  rerender({ user: userId + 1000 })
  expect(result.current).toMatchObject({ open: false, tab: 'markers', pinned: false })
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ tab: 'details' })
  rerender({ user: userId })
  expect(result.current).toMatchObject({ open: true, tab: 'details', pinned: true })
})

it('restores the Shared View tab but never a stored open flag', () => {
  // A pre-change payload may still carry open — it is ignored on load.
  localStorage.setItem(key, JSON.stringify({ open: true, tab: 'share' }))
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    tab: 'share',
  })
})

it('serves a newer stored tab on remount instead of this tab memory', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => first.result.current.setTab('details'))
  first.unmount()
  // Another browser tab saved a newer choice — remount must not resurrect
  // the stale in-memory one and must not write it back either.
  localStorage.setItem(key, JSON.stringify({ tab: 'share' }))
  const write = vi.spyOn(Storage.prototype, 'setItem')
  expect(renderHook(() => useViewerPanelState(userId)).result.current.tab).toBe('share')
  expect(write).not.toHaveBeenCalledWith(key, expect.anything())
})

it('honours a stored Markers choice instead of falling back to tab memory', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => first.result.current.setTab('details'))
  first.unmount()
  // Another browser tab switched back to Markers — a stored 'markers' is a
  // real choice, not an absent value to back-fill from this tab's memory.
  localStorage.setItem(key, JSON.stringify({ tab: 'markers' }))
  expect(renderHook(() => useViewerPanelState(userId)).result.current.tab).toBe('markers')
})

it.each(['{bad json', 'null', '{"open":"yes","tab":"bad"}'])(
  'handles invalid storage %s',
  (value) => {
    localStorage.setItem(key, value)
    expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
      open: false,
      tab: 'markers',
    })
  },
)

it.each([undefined, 9])(
  'does not read or write storage when synchronization is disabled, user=%s',
  (user) => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { result } = renderHook(() => useViewerPanelState(user, false))
    act(() => result.current.setOpen(true))
    expect(result.current.open).toBe(true)
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  },
)

it.each(['reads and writes', 'writes'])(
  'keeps per-user memory across remounts when storage blocks %s',
  (blocked) => {
    if (blocked === 'reads and writes') {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('blocked')
      })
    }
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result, unmount } = renderHook(() => useViewerPanelState(userId))
    act(() => {
      result.current.setPinned(true)
      result.current.setTab('details')
    })
    expect(result.current).toMatchObject({ open: false, pinned: true, tab: 'details' })
    unmount()
    expect(renderHook(() => useViewerPanelState(userId + 1000)).result.current).toMatchObject({
      open: false,
      pinned: false,
      tab: 'markers',
    })
    expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
      open: true,
      pinned: true,
      tab: 'details',
    })
    expect(renderHook(() => useViewerPanelState(userId, false)).result.current).toMatchObject({
      open: false,
      pinned: false,
      tab: 'markers',
    })
  },
)
