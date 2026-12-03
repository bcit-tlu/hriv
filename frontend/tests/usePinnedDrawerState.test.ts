import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePinnedDrawerState, resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

describe('usePinnedDrawerState', () => {
  beforeEach(() => {
    localStorage.clear()
    resetPinnedDrawerStateForTests()
  })

  it('isolates drawer and user preferences and reopens pinned drawers on remount', () => {
    const first = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(first.result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      first.result.current.setOpen((open) => !open)
      first.result.current.setPinned(true)
    })
    // Session-only — nothing reaches localStorage.
    expect(localStorage.getItem('hrivpref:markers-drawer:pinned:user:9')).toBeNull()
    first.unmount()
    const { result, rerender } = renderHook(
      ({ user, drawer }) => usePinnedDrawerState(user, drawer),
      { initialProps: { user: '9', drawer: 'markers-drawer' } },
    )
    expect(result.current).toMatchObject({ open: true, pinned: true })
    rerender({ user: '9', drawer: 'my-collections-drawer' })
    expect(result.current).toMatchObject({ open: false, pinned: false })
    rerender({ user: '10', drawer: 'markers-drawer' })
    expect(result.current).toMatchObject({ open: false, pinned: false })
    rerender({ user: '9', drawer: 'markers-drawer' })
    act(() => result.current.setPinned(false))
    expect(result.current).toMatchObject({ open: true, pinned: false })
    expect(localStorage.getItem('hrivpref:markers-drawer:pinned:user:9')).toBeNull()
  })

  it('ignores stored leftovers — a reload always starts unpinned', () => {
    localStorage.setItem('hrivpref:markers-drawer:pinned:user:9', 'true')
    const { result } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(result.current).toMatchObject({ open: false, pinned: false })
  })

  it('keeps sync-off state in memory while sync-on scopes share the session map', () => {
    const { result, rerender, unmount } = renderHook(
      ({ user, sync }) => usePinnedDrawerState(user, 'markers-drawer', sync),
      { initialProps: { user: '9', sync: false } },
    )
    expect(result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      result.current.setOpen(true)
      result.current.setPinned(true)
    })
    expect(result.current).toMatchObject({ open: true, pinned: true })
    rerender({ user: '10', sync: false })
    expect(result.current).toMatchObject({ open: false, pinned: false })
    rerender({ user: '10', sync: true })
    act(() => result.current.setPinned(true))
    unmount()
    // The sync-on pin restores across remounts for the session…
    expect(
      renderHook(() => usePinnedDrawerState('10', 'markers-drawer')).result.current,
    ).toMatchObject({ open: true, pinned: true })
    // …but the sync-off pin never reached the session map.
    expect(
      renderHook(() => usePinnedDrawerState('9', 'markers-drawer')).result.current,
    ).toMatchObject({ open: false, pinned: false })
  })

  it('never touches localStorage — the session map carries everything', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { result, unmount } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      result.current.setOpen(true)
      result.current.setPinned(true)
    })
    expect(result.current).toMatchObject({ open: true, pinned: true })
    unmount()
    expect(
      renderHook(() => usePinnedDrawerState('9', 'markers-drawer')).result.current,
    ).toMatchObject({ open: true, pinned: true })
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    read.mockRestore()
    write.mockRestore()
  })
})
