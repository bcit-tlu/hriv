import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { useMyCollectionsDrawerState } from '../src/useMyCollectionsDrawerState'
import { resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

const STORAGE_KEY = 'hrivpref:my-collections-drawer:state:user:7'

describe('useMyCollectionsDrawerState', () => {
  beforeEach(() => {
    localStorage.clear()
    resetPinnedDrawerStateForTests()
  })

  it('defaults to closed and unpinned', () => {
    const { result } = renderHook(() => useMyCollectionsDrawerState('anonymous'))

    expect(result.current.open).toBe(false)
    expect(result.current.pinned).toBe(false)
  })

  it('keeps pinned for the user scope across remounts via localStorage', () => {
    const first = renderHook(() => useMyCollectionsDrawerState('7'))
    act(() => first.result.current.setPinned(true))
    first.unmount()

    const { result } = renderHook(() => useMyCollectionsDrawerState('7'))

    expect(result.current.pinned).toBe(true)
    expect(result.current.open).toBe(true)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({ open: true, pinned: true })
  })

  it('reloads the stored state when the user scope changes', () => {
    const seed = renderHook(() => useMyCollectionsDrawerState('7'))
    act(() => seed.result.current.setPinned(true))
    seed.unmount()
    const { result, rerender } = renderHook(
      ({ userScope }: { userScope: string }) => useMyCollectionsDrawerState(userScope),
      { initialProps: { userScope: 'anonymous' } },
    )

    expect(result.current.pinned).toBe(false)
    rerender({ userScope: '7' })

    expect(result.current.pinned).toBe(true)
    expect(result.current.open).toBe(true)

    rerender({ userScope: 'anonymous' })
    expect(result.current.pinned).toBe(false)
  })

  it('stays open when unpinned — the pin is not a close control', () => {
    const { result } = renderHook(() => useMyCollectionsDrawerState('7'))

    act(() => {
      result.current.setOpen(true)
      result.current.setPinned(true)
    })
    act(() => result.current.setPinned(false))

    expect(result.current.pinned).toBe(false)
    expect(result.current.open).toBe(true)
  })

  it('drops the pin when collapsed — an intentional close wins', () => {
    const { result } = renderHook(() => useMyCollectionsDrawerState('7'))

    act(() => result.current.setPinned(true))
    act(() => result.current.setOpen(true))
    act(() => result.current.setOpen(false))

    expect(result.current.pinned).toBe(false)
    expect(result.current.open).toBe(false)
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY)!)).toEqual({
      open: false,
      pinned: false,
    })
  })
})
