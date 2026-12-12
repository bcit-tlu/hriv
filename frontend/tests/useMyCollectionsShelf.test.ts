import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import * as api from '../src/api'
import { apiCollectionSummaryToSummary } from '../src/collectionUtils'
import { useMyCollectionsShelf } from '../src/useMyCollectionsShelf'
import { makeApiCollectionSummary } from './helpers/fixtures'

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  fetchCollections: vi.fn(),
}))

const fetchCollections = vi.mocked(api.fetchCollections)

describe('useMyCollectionsShelf', () => {
  beforeEach(() => {
    fetchCollections.mockReset()
  })

  it('fetches owned collections and maps the API summaries', async () => {
    const row = makeApiCollectionSummary()
    fetchCollections.mockResolvedValue([row])
    const { result } = renderHook(() => useMyCollectionsShelf(true))

    expect(result.current.collections).toBeNull()
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(row)]),
    )
    // No limit argument → uncapped (the My Collections page feed, #2102);
    // the drawer caller passes its eight-card slice explicitly.
    expect(fetchCollections).toHaveBeenCalledWith({ mine: true, limit: undefined })
  })

  it('passes an explicit limit through (#2102)', async () => {
    fetchCollections.mockResolvedValue([])
    renderHook(() => useMyCollectionsShelf(true, 8))

    await waitFor(() => expect(fetchCollections).toHaveBeenCalledTimes(1))
    expect(fetchCollections).toHaveBeenCalledWith({ mine: true, limit: 8 })
  })

  it('surfaces a fetch failure as error and clears it on a later success (#2102)', async () => {
    const row = makeApiCollectionSummary()
    fetchCollections.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce([row])
    const { result } = renderHook(() => useMyCollectionsShelf(true))

    await waitFor(() => expect(result.current.collections).toEqual([]))
    expect(result.current.error).toBe(true)

    act(() => result.current.reload())
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(row)]),
    )
    expect(result.current.error).toBe(false)
  })

  it('never reports error while disabled', async () => {
    fetchCollections.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => useMyCollectionsShelf(false))

    expect(result.current.error).toBe(false)
    expect(fetchCollections).not.toHaveBeenCalled()
  })

  it('does not fetch while disabled and returns null', () => {
    const { result } = renderHook(() => useMyCollectionsShelf(false))

    expect(result.current.collections).toBeNull()
    expect(fetchCollections).not.toHaveBeenCalled()
  })

  it('keeps loaded rows when a refetch resolves a non-array (#1892)', async () => {
    // A 304 short-circuit resolves `undefined`; it must not blank the shelf.
    const first = makeApiCollectionSummary({ id: 1 })
    fetchCollections.mockResolvedValueOnce([first]).mockResolvedValueOnce(undefined)
    const { result } = renderHook(() => useMyCollectionsShelf(true))
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)]),
    )

    act(() => result.current.reload())
    await waitFor(() => expect(fetchCollections).toHaveBeenCalledTimes(2))
    // Flush the resolved refetch's `.then` — without the guard the shelf
    // would have collapsed to `[]` by now.
    await act(async () => {})
    expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)])
  })

  it('returns an empty list when the fetch fails', async () => {
    fetchCollections.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => useMyCollectionsShelf(true))

    await waitFor(() => expect(result.current.collections).toEqual([]))
    expect(result.current.error).toBe(true)
  })

  it('retains previous rows while refetching after being disabled and re-enabled', async () => {
    const first = makeApiCollectionSummary({ id: 1, name: 'First collection' })
    const second = makeApiCollectionSummary({ id: 2, name: 'New collection' })
    let resolveRefetch: ((rows: (typeof first)[]) => void) | undefined
    fetchCollections.mockResolvedValueOnce([first]).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefetch = resolve
        }),
    )
    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useMyCollectionsShelf(enabled),
      { initialProps: { enabled: true } },
    )
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)]),
    )

    act(() => rerender({ enabled: false }))
    expect(result.current.collections).toBeNull()
    act(() => rerender({ enabled: true }))
    expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)])
    await waitFor(() => expect(fetchCollections).toHaveBeenCalledTimes(2))
    act(() => resolveRefetch?.([second]))
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(second)]),
    )
  })

  it('never renders rows fetched for a previous account (#2102 review)', async () => {
    const first = makeApiCollectionSummary({ id: 1, name: 'Ada private set' })
    const second = makeApiCollectionSummary({ id: 2, name: 'Ben set' })
    let resolveSecond: ((rows: (typeof first)[]) => void) | undefined
    fetchCollections.mockResolvedValueOnce([first]).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecond = resolve
        }),
    )
    const { result, rerender } = renderHook(
      ({ userId }: { userId: number }) => useMyCollectionsShelf(true, undefined, userId),
      { initialProps: { userId: 1 } },
    )
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)]),
    )

    // Logout/login is state-only in this SPA — the old account's rows must
    // be masked immediately, not linger while the new feed is in flight.
    act(() => rerender({ userId: 2 }))
    expect(result.current.collections).toBeNull()
    expect(result.current.error).toBe(false)
    await waitFor(() => expect(fetchCollections).toHaveBeenCalledTimes(2))
    act(() => resolveSecond?.([second]))
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(second)]),
    )
  })

  it('reload() refetches without blanking the current rows', async () => {
    const first = makeApiCollectionSummary({ id: 1 })
    const second = makeApiCollectionSummary({ id: 2 })
    fetchCollections.mockResolvedValueOnce([first]).mockResolvedValueOnce([second])
    const { result } = renderHook(() => useMyCollectionsShelf(true))
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)]),
    )

    act(() => result.current.reload())
    // In-place refresh keeps the stale rows until the fetch lands.
    expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(first)])
    await waitFor(() =>
      expect(result.current.collections).toEqual([apiCollectionSummaryToSummary(second)]),
    )
    expect(fetchCollections).toHaveBeenCalledTimes(2)
  })
})
