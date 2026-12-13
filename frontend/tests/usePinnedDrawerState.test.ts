import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { usePinnedDrawerState, resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

const key = (drawer: string, user: string) => `hrivpref:${drawer}:state:user:${user}`

describe('usePinnedDrawerState', () => {
  beforeEach(() => {
    localStorage.clear()
    resetPinnedDrawerStateForTests()
  })

  it('isolates drawer and user preferences and restores them from localStorage on remount', () => {
    const first = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(first.result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      first.result.current.setOpen((open) => !open)
      first.result.current.setPinned(true)
    })
    // Open and pinned persist per drawer+user — a reopening is intentional.
    expect(JSON.parse(localStorage.getItem(key('markers-drawer', '9'))!)).toEqual({
      open: true,
      pinned: true,
    })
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
  })

  it('restores a stored state — a reopen is the recorded preference, not a surprise', () => {
    localStorage.setItem(key('markers-drawer', '9'), JSON.stringify({ open: true, pinned: true }))
    const { result } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(result.current).toMatchObject({ open: true, pinned: true })
    act(() => result.current.setOpen(false))
    // Closing drops the pin — an intentionally closed drawer stays closed.
    expect(result.current).toMatchObject({ open: false, pinned: false })
    expect(JSON.parse(localStorage.getItem(key('markers-drawer', '9'))!)).toEqual({
      open: false,
      pinned: false,
    })
  })

  it('opens when pinned and treats a stored pin as pinned-open', () => {
    localStorage.setItem(key('markers-drawer', '9'), JSON.stringify({ open: false, pinned: true }))
    const { result } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(result.current).toMatchObject({ open: true, pinned: true })
    act(() => result.current.setPinned(false))
    expect(result.current).toMatchObject({ open: true, pinned: false })
  })

  it('applies defaultOpen only when nothing was stored', () => {
    const { result } = renderHook(() => usePinnedDrawerState('9', 'sequence-info', true, true))
    expect(result.current.open).toBe(true)
    localStorage.setItem(key('sequence-info', '9'), JSON.stringify({ open: false, pinned: false }))
    expect(
      renderHook(() => usePinnedDrawerState('9', 'sequence-info', true, true)).result.current.open,
    ).toBe(false)
  })

  it('loads the stored state once synchronization turns on mid-session', () => {
    localStorage.setItem(key('markers-drawer', '9'), JSON.stringify({ open: true, pinned: true }))
    const { result, rerender } = renderHook(
      ({ sync }: { sync: boolean }) => usePinnedDrawerState('9', 'markers-drawer', sync),
      { initialProps: { sync: false } },
    )
    expect(result.current).toMatchObject({ open: false, pinned: false })
    rerender({ sync: true })
    expect(result.current).toMatchObject({ open: true, pinned: true })
  })

  it('reloads preferences when synchronization is re-enabled', () => {
    const { result, rerender } = renderHook(
      ({ sync }: { sync: boolean }) => usePinnedDrawerState('9', 'image-info', sync, true),
      { initialProps: { sync: true } },
    )
    expect(result.current.open).toBe(true)
    rerender({ sync: false })
    localStorage.setItem(key('image-info', '9'), JSON.stringify({ open: false, pinned: false }))
    rerender({ sync: true })
    expect(result.current.open).toBe(false)
  })

  it('falls back to a legacy drawer key when the primary key is absent and writes to the primary key', () => {
    localStorage.setItem(
      key('sequence-info-drawer', '9'),
      JSON.stringify({ open: false, pinned: false }),
    )
    const first = renderHook(() =>
      usePinnedDrawerState('9', 'image-info-drawer', true, true, 'sequence-info-drawer'),
    )
    expect(first.result.current.open).toBe(false)
    expect(localStorage.getItem(key('image-info-drawer', '9'))).toBeNull()
    act(() => first.result.current.setOpen(true))
    expect(JSON.parse(localStorage.getItem(key('image-info-drawer', '9'))!)).toEqual({
      open: true,
      pinned: false,
    })
    first.unmount()
    expect(
      renderHook(() =>
        usePinnedDrawerState('9', 'image-info-drawer', true, true, 'sequence-info-drawer'),
      ).result.current.open,
    ).toBe(true)
  })

  it('keeps sync-off state in memory while sync-on scopes share storage', () => {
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
    // The sync-on pin restores across remounts from storage…
    expect(
      renderHook(() => usePinnedDrawerState('10', 'markers-drawer')).result.current,
    ).toMatchObject({ open: true, pinned: true })
    // …but the sync-off pin never reached storage.
    expect(localStorage.getItem(key('markers-drawer', '9'))).toBeNull()
    expect(
      renderHook(() => usePinnedDrawerState('9', 'markers-drawer')).result.current,
    ).toMatchObject({ open: false, pinned: false })
  })

  it('keeps per-scope memory across remounts when storage is unavailable', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const { result, unmount } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer'))
    expect(result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      result.current.setOpen(true)
      result.current.setPinned(true)
    })
    expect(result.current).toMatchObject({ open: true, pinned: true })
    unmount()
    // The session map still carries the state for the session's duration.
    expect(
      renderHook(() => usePinnedDrawerState('9', 'markers-drawer')).result.current,
    ).toMatchObject({ open: true, pinned: true })
    vi.restoreAllMocks()
  })

  it('never touches localStorage when synchronization is disabled', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const write = vi.spyOn(Storage.prototype, 'setItem')
    const { result, unmount } = renderHook(() => usePinnedDrawerState('9', 'markers-drawer', false))
    expect(result.current).toMatchObject({ open: false, pinned: false })
    act(() => {
      result.current.setOpen(true)
      result.current.setPinned(true)
    })
    expect(result.current).toMatchObject({ open: true, pinned: true })
    unmount()
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    read.mockRestore()
    write.mockRestore()
  })
})
