import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { useFeatures } from '../src/useFeatures'
import { DEFAULT_FEATURES } from '../src/types'

const fetchFeatures = vi.hoisted(() => vi.fn())
vi.mock('../src/api', () => ({ fetchFeatures }))

describe('useFeatures', () => {
  beforeEach(() => {
    fetchFeatures.mockReset()
  })

  it('is null until the flags arrive, then reflects the response', async () => {
    fetchFeatures.mockResolvedValue({ collections: true, collections_home_shelf: true })
    const { result } = renderHook(() => useFeatures())
    expect(result.current).toBeNull()
    await waitFor(() =>
      expect(result.current).toEqual({
        accessLevels: false,
        markers: false,
        recycleBin: false,
        collections: true,
        collectionsStudentAccess: true,
        collectionsHomeShelf: true,
        collectionHomes: false,
      }),
    )
    expect(fetchFeatures).toHaveBeenCalledTimes(1)
  })

  it('keeps the shelf off when collections are disabled', async () => {
    fetchFeatures.mockResolvedValue({ collections: false, collections_home_shelf: true })
    const { result } = renderHook(() => useFeatures())
    await waitFor(() =>
      expect(result.current).toEqual({
        accessLevels: false,
        markers: false,
        recycleBin: false,
        collections: false,
        collectionsStudentAccess: true,
        collectionsHomeShelf: false,
        collectionHomes: false,
      }),
    )
  })

  it('reads a missing or non-boolean flag as off', async () => {
    fetchFeatures.mockResolvedValue({})
    const { result } = renderHook(() => useFeatures())
    await waitFor(() =>
      expect(result.current).toEqual({
        accessLevels: false,
        markers: false,
        recycleBin: false,
        collections: false,
        collectionsStudentAccess: true,
        collectionsHomeShelf: false,
        collectionHomes: false,
      }),
    )
  })

  it.each([true, false])('maps collections_student_access=%s', async (studentAccess) => {
    fetchFeatures.mockResolvedValue({
      collections: true,
      collections_student_access: studentAccess,
    })
    const { result } = renderHook(() => useFeatures())
    await waitFor(() => expect(result.current?.collectionsStudentAccess).toBe(studentAccess))
  })

  it.each([true, false, undefined, 'true'])(
    'only enables Markers for boolean true (%s)',
    async (value) => {
      fetchFeatures.mockResolvedValue({ markers: value })
      const { result } = renderHook(() => useFeatures())
      await waitFor(() => expect(result.current?.markers).toBe(value === true))
      expect(DEFAULT_FEATURES.markers).toBe(false)
    },
  )

  it.each([true, false, undefined, 'true'])(
    'only enables access levels for boolean true (%s)',
    async (value) => {
      fetchFeatures.mockResolvedValue({ access_levels: value })
      const { result } = renderHook(() => useFeatures())
      await waitFor(() => expect(result.current?.accessLevels).toBe(value === true))
      expect(DEFAULT_FEATURES.accessLevels).toBe(false)
    },
  )

  it.each([true, false, undefined, 'true'])(
    'only enables the recycle bin for boolean true (%s)',
    async (value) => {
      fetchFeatures.mockResolvedValue({ recycle_bin: value })
      const { result } = renderHook(() => useFeatures())
      await waitFor(() => expect(result.current?.recycleBin).toBe(value === true))
      expect(DEFAULT_FEATURES.recycleBin).toBe(false)
    },
  )

  it.each([true, false, undefined, 'true'])(
    'only enables collection homes for boolean true (%s)',
    async (value) => {
      fetchFeatures.mockResolvedValue({ collection_homes: value })
      const { result } = renderHook(() => useFeatures())
      await waitFor(() => expect(result.current?.collectionHomes).toBe(value === true))
      expect(DEFAULT_FEATURES.collectionHomes).toBe(false)
    },
  )

  it('resolves to DEFAULT_FEATURES (everything off) when the request fails', async () => {
    fetchFeatures.mockRejectedValue(new Error('network'))
    const { result } = renderHook(() => useFeatures())
    await waitFor(() => expect(result.current).toEqual(DEFAULT_FEATURES))
    expect(DEFAULT_FEATURES.collections).toBe(false)
    expect(DEFAULT_FEATURES.collectionsHomeShelf).toBe(false)
    expect(DEFAULT_FEATURES.collectionsStudentAccess).toBe(true)
  })

  it('ignores a response that lands after unmount', async () => {
    let resolve: (v: { collections: boolean; collections_home_shelf: boolean }) => void = () => {}
    fetchFeatures.mockReturnValue(
      new Promise<{ collections: boolean; collections_home_shelf: boolean }>((r) => {
        resolve = r
      }),
    )
    const { result, unmount } = renderHook(() => useFeatures())
    unmount()
    resolve({ collections: true, collections_home_shelf: true })
    await Promise.resolve()
    expect(result.current).toBeNull()
  })
})
