import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useViewerPanelState } from '../src/useViewerPanelState'
import { resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

let userId = 0
let key: string
let stateKey: string
beforeEach(() => {
  localStorage.clear()
  resetPinnedDrawerStateForTests()
  userId += 1
  key = `hrivpref:viewer-panel:user:${userId}`
  stateKey = `hrivpref:viewer-panel:state:user:${userId}`
})
afterEach(() => vi.restoreAllMocks())

it('defaults closed on Markers; open and tab both persist per user', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  expect(first.result.current).toMatchObject({ open: false, tab: 'markers' })
  act(() => {
    first.result.current.setOpen(true)
    first.result.current.setTab('details')
  })
  // The open record and the tab live on separate storage keys.
  expect(JSON.parse(localStorage.getItem(stateKey)!)).toEqual({ open: true, pinned: false })
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ tab: 'details' })
  first.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: true,
    tab: 'details',
  })
})

it('keeps an open panel open across remounts and reloads', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => first.result.current.setOpen(true))
  first.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: true,
  })
})

it('a closed panel stays closed across remounts', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => {
    first.result.current.setOpen(true)
    first.result.current.setOpen(false)
  })
  first.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
  })
})

it('isolates users without writing the previous users preference to the new key', () => {
  localStorage.setItem(key, JSON.stringify({ tab: 'details' }))
  const { result, rerender } = renderHook(({ user }) => useViewerPanelState(user), {
    initialProps: { user: userId },
  })
  act(() => result.current.setOpen(true))
  rerender({ user: userId + 1000 })
  expect(result.current).toMatchObject({ open: false, tab: 'markers' })
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({ tab: 'details' })
  rerender({ user: userId })
  expect(result.current).toMatchObject({ open: true, tab: 'details' })
})

it('maps a stored Shared View tab onto Links and ignores its legacy open flag', () => {
  // A pre-rename payload may still carry 'share' — it reads as 'links'; the
  // open flag inside the tab record was never meaningful (open lives on the
  // state key).
  localStorage.setItem(key, JSON.stringify({ open: true, tab: 'share' }))
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    tab: 'links',
  })
})

it('serves a newer stored tab on remount instead of this tab memory', () => {
  const first = renderHook(() => useViewerPanelState(userId))
  act(() => first.result.current.setTab('details'))
  first.unmount()
  // Another browser tab saved a newer choice — remount must not resurrect
  // the stale in-memory one and must not write it back either.
  localStorage.setItem(key, JSON.stringify({ tab: 'links' }))
  const write = vi.spyOn(Storage.prototype, 'setItem')
  expect(renderHook(() => useViewerPanelState(userId)).result.current.tab).toBe('links')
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

it('keeps a custom drawer name on its own storage keys', () => {
  const first = renderHook(() => useViewerPanelState(userId, true, 'sequence-viewer-panel'))
  act(() => {
    first.result.current.setOpen(true)
    first.result.current.setTab('links')
  })
  expect(
    JSON.parse(localStorage.getItem(`hrivpref:sequence-viewer-panel:state:user:${userId}`)!),
  ).toEqual({ open: true, pinned: false })
  expect(
    JSON.parse(localStorage.getItem(`hrivpref:sequence-viewer-panel:user:${userId}`)!),
  ).toEqual({ tab: 'links' })
  // The default viewer panel scope stays untouched.
  expect(localStorage.getItem(key)).toBeNull()
  expect(localStorage.getItem(stateKey)).toBeNull()
})

it('falls back to legacy sequence panel state and tab when shared keys are absent', () => {
  localStorage.setItem(
    `hrivpref:sequence-viewer-panel:state:user:${userId}`,
    JSON.stringify({ open: true, pinned: false }),
  )
  localStorage.setItem(
    `hrivpref:sequence-viewer-panel:user:${userId}`,
    JSON.stringify({ tab: 'details' }),
  )
  const first = renderHook(() => useViewerPanelState(userId))
  expect(first.result.current).toMatchObject({ open: true, tab: 'details' })
  // Changing preferences writes to the shared keys, which then take precedence.
  act(() => {
    first.result.current.setOpen(false)
    first.result.current.setTab('markers')
  })
  first.unmount()
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    tab: 'markers',
  })
})

it('prefers existing shared panel preferences over legacy sequence keys', () => {
  localStorage.setItem(
    `hrivpref:sequence-viewer-panel:state:user:${userId}`,
    JSON.stringify({ open: true, pinned: false }),
  )
  localStorage.setItem(
    `hrivpref:sequence-viewer-panel:user:${userId}`,
    JSON.stringify({ tab: 'details' }),
  )
  localStorage.setItem(stateKey, JSON.stringify({ open: false, pinned: false }))
  localStorage.setItem(key, JSON.stringify({ tab: 'links' }))
  expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
    open: false,
    tab: 'links',
  })
})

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
      result.current.setOpen(true)
      result.current.setTab('details')
    })
    expect(result.current).toMatchObject({ open: true, tab: 'details' })
    unmount()
    expect(renderHook(() => useViewerPanelState(userId + 1000)).result.current).toMatchObject({
      open: false,
      tab: 'markers',
    })
    expect(renderHook(() => useViewerPanelState(userId)).result.current).toMatchObject({
      open: true,
      tab: 'details',
    })
    expect(renderHook(() => useViewerPanelState(userId, false)).result.current).toMatchObject({
      open: false,
      tab: 'markers',
    })
  },
)
