import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { parseShareableUrlParams, useShareableImageState } from '../src/useShareableImageState'
import type { UseShareableImageStateDeps } from '../src/useShareableImageState'
import { makeCategory, makeImage } from './helpers/fixtures'
import type { ImageItem } from '../src/types'

const emitEventMock = vi.fn()

vi.mock('../src/observability', () => ({
  emitEvent: (...args: unknown[]) => emitEventMock(...args),
}))

vi.mock('../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/api')>()
  return { ...actual, fetchImage: vi.fn() }
})

import { fetchImage } from '../src/api'
import type { ApiImage } from '../src/api'

function makeDeps(overrides: Partial<UseShareableImageStateDeps> = {}): UseShareableImageStateDeps {
  return {
    selectedImage: null,
    categories: [],
    categoriesLoading: true,
    uncategorizedImages: [],
    uncategorizedLoaded: false,
    page: 'browse',
    path: [],
    setPath: vi.fn(),
    setSelectedImage: vi.fn(),
    ...overrides,
  }
}

describe('useShareableImageState', () => {
  it('ignores legacy grouping query parameters on Board URLs without resolving an unrelated image', () => {
    window.history.replaceState(null, '', '/?page=boards&board=2&section=11&image=42')
    expect(parseShareableUrlParams()).toMatchObject({ boardId: 2, imageId: null })
  })
  it('syncs Board selection and supports opt-out', () => {
    const { rerender } = renderHook(
      ({ boardId, enableUrlSync }) =>
        useShareableImageState(makeDeps({ page: 'boards', boardId, enableUrlSync })),
      { initialProps: { boardId: 2, enableUrlSync: true } },
    )
    expect(window.location.search).toBe('?page=boards&board=2')
    expect(window.history.state).toMatchObject({ page: 'boards', boardId: 2 })
    rerender({ boardId: 3, enableUrlSync: false })
    expect(window.location.search).toBe('?page=boards&board=2')
  })
  let replaceStateSpy: ReturnType<typeof vi.spyOn>
  let savedClipboard: Clipboard
  let savedExecCommand: typeof document.execCommand | undefined

  beforeEach(() => {
    emitEventMock.mockReset()
    vi.mocked(fetchImage).mockReset()
    replaceStateSpy = vi.spyOn(window.history, 'replaceState')
    // Reset URL to clean state
    window.history.replaceState(null, '', '/')
    savedClipboard = navigator.clipboard
    savedExecCommand = document.execCommand
  })

  afterEach(() => {
    replaceStateSpy.mockRestore()
    Object.assign(navigator, { clipboard: savedClipboard })
    document.execCommand = savedExecCommand!
  })

  describe('initial state', () => {
    it('starts with undefined viewport and empty overlays', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      expect(result.current.viewportState).toBeUndefined()
      expect(result.current.overlays).toEqual([])
      expect(result.current.lockEngaged).toBe(false)
      expect(result.current.snackOpen).toBe(false)
    })
  })

  describe('handleViewportChange', () => {
    it('updates viewport state', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      act(() => {
        result.current.handleViewportChange({
          zoom: 2.5,
          x: 0.3,
          y: 0.7,
        })
      })
      expect(result.current.viewportState).toEqual({
        zoom: 2.5,
        x: 0.3,
        y: 0.7,
      })
    })
  })

  describe('handleOverlaysChange', () => {
    it('updates overlays', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      const newOverlays = [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }]
      act(() => {
        result.current.handleOverlaysChange(newOverlays)
      })
      expect(result.current.overlays).toEqual(newOverlays)
    })
  })

  describe('clearImage', () => {
    it('calls setSelectedImage(null) and resets viewport/overlays', () => {
      const setSelectedImage = vi.fn()
      const { result } = renderHook(() => useShareableImageState(makeDeps({ setSelectedImage })))
      // Set some state first
      act(() => {
        result.current.handleViewportChange({
          zoom: 3,
          x: 0.5,
          y: 0.5,
        })
        result.current.handleOverlaysChange([{ x: 0, y: 0, w: 1, h: 1 }])
      })
      act(() => {
        result.current.clearImage()
      })
      expect(setSelectedImage).toHaveBeenCalledWith(null)
      expect(result.current.viewportState).toBeUndefined()
      expect(result.current.overlays).toEqual([])
    })
  })

  describe('copyShareLink', () => {
    it('sets snackOpen to true on success', async () => {
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.assign(navigator, {
        clipboard: { writeText },
      })
      const image = makeImage({ id: 42, categoryId: 7 })
      const { result } = renderHook(() =>
        useShareableImageState(makeDeps({ selectedImage: image })),
      )
      await act(async () => {
        result.current.copyShareLink()
        // Let the clipboard promise resolve
        await Promise.resolve()
      })
      expect(writeText).toHaveBeenCalled()
      expect(result.current.snackOpen).toBe(true)
      expect(emitEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'image.share_selected',
          action: 'share',
          outcome: 'success',
          image_id: 42,
          category_id: 7,
        }),
      )
    })

    it('uses fallback when clipboard API is unavailable', () => {
      Object.assign(navigator, { clipboard: undefined })
      // jsdom does not define execCommand — define it for this test
      document.execCommand = vi.fn().mockReturnValue(true)
      const image = makeImage({ id: 42, categoryId: 7 })
      const { result } = renderHook(() =>
        useShareableImageState(makeDeps({ selectedImage: image })),
      )
      act(() => {
        result.current.copyShareLink()
      })
      expect(document.execCommand).toHaveBeenCalledWith('copy')
      expect(result.current.snackOpen).toBe(true)
      // The fallback removes its temporary focused input — keyboard focus
      // must return to whatever held it, not drop to <body> (#2140).
      const anchorButton = document.createElement('button')
      document.body.appendChild(anchorButton)
      anchorButton.focus()
      act(() => {
        result.current.copyShareLink()
      })
      expect(document.activeElement).toBe(anchorButton)
      document.body.removeChild(anchorButton)
      expect(emitEventMock).toHaveBeenCalledWith(
        expect.objectContaining({
          event: 'image.share_selected',
          outcome: 'success',
          image_id: 42,
        }),
      )
    })
  })

  describe('lockedOverlays', () => {
    it('returns undefined when no metadata', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      expect(result.current.lockedOverlays).toBeUndefined()
      expect(result.current.hasLockedOverlays).toBe(false)
    })

    it('derives locked overlays from selectedImage metadata', () => {
      const img = makeImage({
        id: 1,
        metadataExtra: {
          locked_overlays: [{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }],
        },
      })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.lockedOverlays).toEqual([{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }])
      expect(result.current.hasLockedOverlays).toBe(true)
    })

    it('filters out malformed overlay entries', () => {
      const img = makeImage({
        id: 1,
        metadataExtra: {
          locked_overlays: [
            { x: 0.1, y: 0.2, w: 0.3, h: 0.4 },
            { x: 'bad', y: 0.2, w: 0.3, h: 0.4 },
            null,
          ],
        },
      })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.lockedOverlays).toHaveLength(1)
    })

    it('returns undefined when locked_overlays is empty', () => {
      const img = makeImage({
        id: 1,
        metadataExtra: { locked_overlays: [] },
      })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.lockedOverlays).toBeUndefined()
    })
  })

  describe('lock auto-engage', () => {
    it('engages lock when image has locked overlays', () => {
      const img = makeImage({
        id: 1,
        metadataExtra: {
          locked_overlays: [{ x: 0, y: 0, w: 1, h: 1 }],
        },
      })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.lockEngaged).toBe(true)
    })

    it('disengages lock when image has no locked overlays', () => {
      const img = makeImage({ id: 1, metadataExtra: {} })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.lockEngaged).toBe(false)
    })

    it('re-engages for another image without overriding a same-image unlock on metadata refresh', () => {
      const rect = { x: 0, y: 0, w: 1, h: 1 }
      const first = makeImage({ id: 1, metadataExtra: { locked_overlays: [rect] } })
      const second = makeImage({ id: 2, metadataExtra: { locked_overlays: [rect] } })
      const { result, rerender } = renderHook(
        (props: UseShareableImageStateDeps) => useShareableImageState(props),
        { initialProps: makeDeps({ selectedImage: first }) },
      )
      expect(result.current.lockEngaged).toBe(true)
      act(() => result.current.setLockEngaged(false))
      rerender(
        makeDeps({ selectedImage: { ...first, metadataExtra: { locked_overlays: [rect] } } }),
      )
      expect(result.current.lockEngaged).toBe(false)

      rerender(makeDeps({ selectedImage: second }))
      expect(result.current.lockEngaged).toBe(true)
      rerender(makeDeps({ selectedImage: { ...second, metadataExtra: {} } }))
      expect(result.current.lockEngaged).toBe(false)
      rerender(makeDeps({ selectedImage: second }))
      expect(result.current.lockEngaged).toBe(true)
    })
  })

  describe('URL parsing on mount', () => {
    it('parses image ID and viewport from URL', () => {
      window.history.replaceState(null, '', '/?image=42&zoom=2.5&x=0.3&y=0.7')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [cat],
            categoriesLoading: false,
          }),
        ),
      )
      expect(result.current.pendingImageId.current).toBeNull()
      expect(setSelectedImage).toHaveBeenCalledWith(img)
    })

    it('parses overlay rectangles from URL', () => {
      window.history.replaceState(null, '', '/?image=42&ov0=0.1,0.2,0.3,0.4')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [cat],
            categoriesLoading: false,
          }),
        ),
      )
      expect(result.current.overlays).toEqual([{ x: 0.1, y: 0.2, w: 0.3, h: 0.4 }])
    })

    it('parses ?collection={id} and ignores image params on a collection link (#1414)', () => {
      window.history.replaceState(null, '', '/?collection=12&image=42')
      const setSelectedImage = vi.fn()
      const setPath = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            setPath,
            page: 'collections',
            collectionId: 12,
            categories: [cat],
            categoriesLoading: false,
          }),
        ),
      )
      expect(result.current.pendingImageId.current).toBeNull()
      expect(setSelectedImage).not.toHaveBeenCalled()
      expect(setPath).not.toHaveBeenCalled()
    })

    it('restores ?cat= alongside ?collection= as the Browse return scope (#1529)', () => {
      window.history.replaceState(null, '', '/?collection=12&cat=1')
      const setPath = vi.fn()
      const child = makeCategory({ id: 2, label: 'Child' })
      const root = makeCategory({ id: 1, label: 'Root', children: [child] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setPath,
            page: 'collections',
            collectionId: 12,
            categories: [root],
            categoriesLoading: false,
          }),
        ),
      )
      expect(setPath).toHaveBeenCalledWith([root])
    })

    it('still ignores ?image= when ?collection= and ?cat= are both present', () => {
      window.history.replaceState(null, '', '/?collection=12&cat=1&image=42')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            page: 'collections',
            collectionId: 12,
            categories: [cat],
            categoriesLoading: false,
          }),
        ),
      )
      expect(result.current.pendingImageId.current).toBeNull()
      expect(setSelectedImage).not.toHaveBeenCalled()
    })

    it('ignores a non-numeric ?collection= and falls through to image parsing', () => {
      window.history.replaceState(null, '', '/?collection=abc&image=42')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({ setSelectedImage, categories: [cat], categoriesLoading: false }),
        ),
      )
      expect(setSelectedImage).toHaveBeenCalledWith(img)
    })

    it('parses category path from URL when no image param', () => {
      window.history.replaceState(null, '', '/?cat=1,2')
      const setPath = vi.fn()
      const child = makeCategory({ id: 2, label: 'Child' })
      const root = makeCategory({ id: 1, label: 'Root', children: [child] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setPath,
            categories: [root],
            categoriesLoading: false,
          }),
        ),
      )
      expect(setPath).toHaveBeenCalledWith([root, child])
    })

    it('resolves ?cat= by the leaf when ancestor ids are stale (#1590)', () => {
      // The link was recorded while Leaf (3) sat under Old (1); it has since
      // moved under New (2), so the stored ancestry no longer walks.
      window.history.replaceState(null, '', '/?cat=1,3')
      const setPath = vi.fn()
      const leaf = makeCategory({ id: 3, label: 'Leaf' })
      const newParent = makeCategory({ id: 2, label: 'New', children: [leaf] })
      const oldParent = makeCategory({ id: 1, label: 'Old' })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setPath,
            categories: [oldParent, newParent],
            categoriesLoading: false,
          }),
        ),
      )
      expect(setPath).toHaveBeenCalledWith([newParent, leaf])
    })

    it('falls back to the positional ?cat= prefix when the leaf is gone (#1590)', () => {
      window.history.replaceState(null, '', '/?cat=1,2,9')
      const setPath = vi.fn()
      const child = makeCategory({ id: 2, label: 'Child' })
      const root = makeCategory({ id: 1, label: 'Root', children: [child] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setPath,
            categories: [root],
            categoriesLoading: false,
          }),
        ),
      )
      expect(setPath).toHaveBeenCalledWith([root, child])
    })
  })

  describe('pending image resolution', () => {
    it('resolves image from uncategorized when categories load', () => {
      window.history.replaceState(null, '', '/?image=5')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 5 })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            uncategorizedImages: [img],
            uncategorizedLoaded: true,
            categoriesLoading: false,
          }),
        ),
      )
      expect(setSelectedImage).toHaveBeenCalledWith(img)
    })

    it('clears pending state when image not found in any source', async () => {
      vi.mocked(fetchImage).mockRejectedValue(new Error('not found'))
      window.history.replaceState(null, '', '/?image=999')
      const setSelectedImage = vi.fn()
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [makeCategory({ id: 1, label: 'Root' })],
            uncategorizedLoaded: true,
            categoriesLoading: false,
          }),
        ),
      )
      await waitFor(() => expect(result.current.pendingImageId.current).toBeNull())
      expect(setSelectedImage).not.toHaveBeenCalled()
    })

    it('falls back to a direct fetch for a homed image missing from the tree (#2098)', async () => {
      vi.mocked(fetchImage).mockResolvedValue({
        id: 77,
        name: 'homed.jpg',
        thumb: '/t/77',
        tile_sources: '/tiles/77',
        category_id: null,
        home_collection_id: 12,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: 100,
        height: 100,
        file_size: 1024,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as ApiImage)
      window.history.replaceState(null, '', '/?image=77&zoom=2&x=0.5&y=0.5')
      const setSelectedImage = vi.fn()
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [makeCategory({ id: 1, label: 'Root' })],
            uncategorizedLoaded: true,
            categoriesLoading: false,
          }),
        ),
      )
      await waitFor(() => expect(result.current.pendingImageId.current).toBeNull())
      expect(fetchImage).toHaveBeenCalledWith(77)
      expect(setSelectedImage).toHaveBeenCalledWith(
        expect.objectContaining({ id: 77, homeCollectionId: 12 }),
      )
      expect(result.current.viewportState).toMatchObject({ zoom: 2, x: 0.5, y: 0.5 })
    })

    it('never fetches directly when the tree resolves the image', () => {
      window.history.replaceState(null, '', '/?image=42')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [cat],
            uncategorizedLoaded: true,
            categoriesLoading: false,
          }),
        ),
      )
      expect(setSelectedImage).toHaveBeenCalledWith(img)
      expect(fetchImage).not.toHaveBeenCalled()
    })

    it('clears the shared-link URL when the direct fetch rejects', async () => {
      vi.mocked(fetchImage).mockRejectedValue(new Error('not found'))
      window.history.replaceState(null, '', '/?image=999&zoom=2')
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            categories: [],
            uncategorizedLoaded: true,
            categoriesLoading: false,
            enableUrlSync: true,
          }),
        ),
      )
      await waitFor(() => expect(window.location.search).toBe(''))
    })

    it('wakes the resolver when root-load completion flips with an unchanged list (#2122)', async () => {
      vi.mocked(fetchImage).mockResolvedValue({
        id: 77,
        name: 'homed.jpg',
        thumb: '/t/77',
        tile_sources: '/tiles/77',
        category_id: null,
        home_collection_id: 12,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: 100,
        height: 100,
        file_size: 1024,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as ApiImage)
      window.history.replaceState(null, '', '/?image=77')
      const setSelectedImage = vi.fn()
      const setPath = vi.fn()
      // Stable identities across renders so `uncategorizedLoaded` is the
      // only effect dep that changes when the root load completes.
      const categories = [makeCategory({ id: 1, label: 'Root' })]
      const uncategorizedImages: ImageItem[] = []
      let loaded = false
      const { result, rerender } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            setPath,
            categories,
            uncategorizedImages,
            uncategorizedLoaded: loaded,
            categoriesLoading: false,
          }),
        ),
      )
      // Tree finished, root bucket still loading: the resolver waits.
      expect(fetchImage).not.toHaveBeenCalled()
      loaded = true
      rerender()
      await waitFor(() => expect(result.current.pendingImageId.current).toBeNull())
      expect(fetchImage).toHaveBeenCalledWith(77)
      expect(setSelectedImage).toHaveBeenCalledWith(
        expect.objectContaining({ id: 77, homeCollectionId: 12 }),
      )
    })

    it('keeps the restored category when a traversed-to image is gone (#2122)', async () => {
      vi.mocked(fetchImage).mockRejectedValue(new Error('deleted'))
      window.history.replaceState(null, '', '/?cat=1&image=999')
      const cat = makeCategory({ id: 1, label: 'Anatomy' })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            categories: [cat],
            uncategorizedLoaded: true,
            categoriesLoading: false,
            path: [cat],
            enableUrlSync: true,
          }),
        ),
      )
      // The dead image param drops, but the entry keeps its category.
      await waitFor(() => expect(window.location.search).toBe('?cat=1'))
    })

    it('resolves an image id requested after mount (Back/Forward traversal, #2122)', async () => {
      vi.mocked(fetchImage).mockResolvedValue({
        id: 88,
        name: 'homed.jpg',
        thumb: '/t/88',
        tile_sources: '/tiles/88',
        category_id: null,
        home_collection_id: 9,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: 100,
        height: 100,
        file_size: 1024,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      } as ApiImage)
      // No ?image= at mount — the id arrives later via popstate.
      window.history.replaceState(null, '', '/')
      const setSelectedImage = vi.fn()
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [makeCategory({ id: 1, label: 'Root' })],
            uncategorizedLoaded: true,
            categoriesLoading: false,
          }),
        ),
      )
      expect(fetchImage).not.toHaveBeenCalled()
      act(() => result.current.requestImageResolution(88, { zoom: 2, x: 0.25, y: 0.75 }, undefined))
      await waitFor(() => expect(result.current.pendingImageId.current).toBeNull())
      expect(fetchImage).toHaveBeenCalledWith(88)
      expect(setSelectedImage).toHaveBeenCalledWith(
        expect.objectContaining({ id: 88, homeCollectionId: 9 }),
      )
      expect(result.current.viewportState).toMatchObject({ zoom: 2, x: 0.25, y: 0.75 })
    })
  })

  describe('URL sync effect', () => {
    it('syncs image and viewport to URL params', () => {
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            selectedImage: img,
            categories: [cat],
            categoriesLoading: false,
            path: [cat],
          }),
        ),
      )
      act(() => {
        result.current.handleViewportChange({
          zoom: 3.0,
          x: 0.5,
          y: 0.5,
        })
      })
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toContain('image=42')
      expect(url).toContain('zoom=')
    })

    it('sets page param for non-browse pages', () => {
      renderHook(() => useShareableImageState(makeDeps({ page: 'manage' })))
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toContain('page=manage')
    })

    it('writes ?collection={id} (no page=) when a collection is open', () => {
      renderHook(() => useShareableImageState(makeDeps({ page: 'collections', collectionId: 12 })))
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?collection=12')
    })

    it('writes ?page=collections when on the Collections list without a selection', () => {
      renderHook(() =>
        useShareableImageState(makeDeps({ page: 'collections', collectionId: null })),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?page=collections')
    })

    it('spells the list URL my-collections under collection homes while history state keeps the internal id (#2102)', () => {
      renderHook(() =>
        useShareableImageState(
          makeDeps({ page: 'collections', collectionId: null, collectionHomesEnabled: true }),
        ),
      )
      const call = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1]
      const url = call[2] as string
      expect(url).toBe('/?page=my-collections')
      expect((call[0] as { page?: string }).page).toBe('collections')
    })

    it('keeps the collections spelling for other pages under collection homes (#2102)', () => {
      renderHook(() =>
        useShareableImageState(makeDeps({ page: 'manage', collectionHomesEnabled: true })),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toContain('page=manage')
    })

    it('does not leak ?collection= into a browse URL', () => {
      renderHook(() => useShareableImageState(makeDeps({ page: 'browse', collectionId: 12 })))
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).not.toContain('collection=')
    })

    it('writes &item={id} for the open sequence position (#1416)', () => {
      renderHook(() =>
        useShareableImageState(
          makeDeps({ page: 'collections', collectionId: 12, collectionItemId: 99 }),
        ),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?collection=12&item=99')
    })

    it('omits &item= while no sequence position is selected', () => {
      renderHook(() =>
        useShareableImageState(
          makeDeps({ page: 'collections', collectionId: 12, collectionItemId: null }),
        ),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?collection=12')
    })

    it('keeps ?cat= next to ?collection= while a Browse-scoped detail is open (#1529)', () => {
      const cat = makeCategory({ id: 3, label: 'Scope' })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            page: 'collections',
            collectionId: 12,
            collectionFromBrowse: true,
            path: [cat],
          }),
        ),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?cat=3&collection=12')
    })

    it('marks a Browse-root detail with ?from=browse (#1592)', () => {
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            page: 'collections',
            collectionId: 12,
            collectionFromBrowse: true,
            path: [],
          }),
        ),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?from=browse&collection=12')
    })

    it('omits ?cat= and ?from= for a collection opened outside Browse', () => {
      const cat = makeCategory({ id: 3, label: 'Scope' })
      renderHook(() =>
        useShareableImageState(makeDeps({ page: 'collections', collectionId: 12, path: [cat] })),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).toBe('/?collection=12')
    })

    it('keeps collectionFromBrowse in history state on URL sync (#1529)', () => {
      // Back/forward traversal reads the flag from history.state; the URL
      // marker (`?cat=`/`?from=browse`) only covers reloads and copies — the
      // replaceState must not strip the flag either way.
      renderHook(() =>
        useShareableImageState(
          makeDeps({ page: 'collections', collectionId: 12, collectionFromBrowse: true }),
        ),
      )
      const state = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][0] as {
        collectionFromBrowse?: boolean
      }
      expect(state.collectionFromBrowse).toBe(true)
    })

    it('leaves collectionFromBrowse unset for a Collections-page entry (#1529)', () => {
      renderHook(() => useShareableImageState(makeDeps({ page: 'collections', collectionId: 12 })))
      const state = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][0] as {
        collectionFromBrowse?: boolean
      }
      expect(state.collectionFromBrowse).toBeFalsy()
    })

    it('does not leak &item= outside an open collection', () => {
      renderHook(() =>
        useShareableImageState(
          makeDeps({ page: 'collections', collectionId: null, collectionItemId: 99 }),
        ),
      )
      const url = replaceStateSpy.mock.calls[replaceStateSpy.mock.calls.length - 1][2] as string
      expect(url).not.toContain('item=')
    })

    it('skips URL sync when enableUrlSync is false', () => {
      const callsBefore = replaceStateSpy.mock.calls.length
      const img = makeImage({ id: 42 })
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            selectedImage: img,
            enableUrlSync: false,
          }),
        ),
      )
      act(() => {
        result.current.handleViewportChange({
          zoom: 5,
          x: 0.1,
          y: 0.9,
        })
      })
      // No new replaceState calls should have been made
      expect(replaceStateSpy.mock.calls.length).toBe(callsBefore)
    })

    it('skips replaceState on not-found pending image when enableUrlSync is false', async () => {
      vi.mocked(fetchImage).mockRejectedValue(new Error('not found'))
      // Set URL with an image ID that won't exist in any data source
      window.history.replaceState(null, '', '/?image=999')
      const callsBefore = replaceStateSpy.mock.calls.length
      const { result } = renderHook(() =>
        useShareableImageState(
          makeDeps({
            enableUrlSync: false,
            categoriesLoading: false,
            categories: [],
            uncategorizedImages: [],
            uncategorizedLoaded: true,
          }),
        ),
      )
      // Wait for the direct-fetch fallback to settle, then confirm the
      // not-found branch did NOT call replaceState.
      await waitFor(() => expect(result.current.pendingImageId.current).toBeNull())
      expect(replaceStateSpy.mock.calls.length).toBe(callsBefore)
    })
  })

  describe('setters are exposed', () => {
    it('exposes setViewportState', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      act(() => {
        result.current.setViewportState({ zoom: 1, x: 0, y: 0 })
      })
      expect(result.current.viewportState).toEqual({
        zoom: 1,
        x: 0,
        y: 0,
      })
    })

    it('exposes setOverlays', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      act(() => {
        result.current.setOverlays([{ x: 0, y: 0, w: 1, h: 1 }])
      })
      expect(result.current.overlays).toHaveLength(1)
    })

    it('exposes setLockEngaged', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      act(() => {
        result.current.setLockEngaged(true)
      })
      expect(result.current.lockEngaged).toBe(true)
    })

    it('exposes setSnackOpen', () => {
      const { result } = renderHook(() => useShareableImageState(makeDeps()))
      act(() => {
        result.current.setSnackOpen(true)
      })
      expect(result.current.snackOpen).toBe(true)
    })
  })

  describe('initialViewport', () => {
    it('is stable across re-renders for the same image', () => {
      const img = makeImage({ id: 1 })
      const { result, rerender } = renderHook(
        (props: UseShareableImageStateDeps) => useShareableImageState(props),
        { initialProps: makeDeps({ selectedImage: img }) },
      )
      const first = result.current.initialViewport
      act(() => {
        result.current.handleViewportChange({
          zoom: 5,
          x: 0.1,
          y: 0.9,
        })
      })
      rerender(makeDeps({ selectedImage: img }))
      expect(result.current.initialViewport).toBe(first)
    })
  })

  describe('initialOverlays', () => {
    it('uses locked overlays when no URL overlays present', () => {
      const img = makeImage({
        id: 1,
        metadataExtra: {
          locked_overlays: [{ x: 0, y: 0, w: 0.5, h: 0.5 }],
        },
      })
      const { result } = renderHook(() => useShareableImageState(makeDeps({ selectedImage: img })))
      expect(result.current.initialOverlays).toEqual([{ x: 0, y: 0, w: 0.5, h: 0.5 }])
    })
  })

  describe('clearPending', () => {
    it('clears pendingImageId so URL sync resumes', () => {
      window.history.replaceState(null, '', '/?image=999')
      const { result } = renderHook(() =>
        useShareableImageState(makeDeps({ categoriesLoading: true })),
      )
      // While categories are loading, pendingImageId is set from the URL
      expect(result.current.pendingImageId.current).toBe(999)
      act(() => {
        result.current.clearPending()
      })
      expect(result.current.pendingImageId.current).toBeNull()
    })
  })

  describe('rotation parsing', () => {
    it('parses rotation from URL', () => {
      window.history.replaceState(null, '', '/?image=42&zoom=1&x=0.5&y=0.5&rotation=90.0')
      const setSelectedImage = vi.fn()
      const img = makeImage({ id: 42 })
      const cat = makeCategory({ id: 1, label: 'Root', images: [img] })
      renderHook(() =>
        useShareableImageState(
          makeDeps({
            setSelectedImage,
            categories: [cat],
            categoriesLoading: false,
          }),
        ),
      )
      expect(setSelectedImage).toHaveBeenCalledWith(img)
    })
  })
})

it('serializes a saved slot alongside the real image fallback and removes it on close', () => {
  window.history.replaceState(null, '', '/')
  const { rerender } = renderHook(
    ({ slot }) =>
      useShareableImageState(
        makeDeps({
          page: 'collections',
          collectionId: 7,
          collectionItemId: 100,
          collectionSlotId: slot,
        }),
      ),
    { initialProps: { slot: 11 as number | null } },
  )
  expect(window.location.search).toContain('slot=11')
  expect(window.location.search).toContain('item=100')
  rerender({ slot: null })
  expect(window.location.search).not.toContain('slot=')
  expect(window.location.search).toContain('item=100')
})
