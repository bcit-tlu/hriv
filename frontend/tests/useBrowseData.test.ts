import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
  BROWSE_TREE_NAVIGATION_REFRESH_THROTTLE_MS,
  useBrowseData,
  apiTreeToCategory,
} from '../src/useBrowseData'
import { browseTreeStats } from '../src/dndInstrumentation'
import type { UseBrowseDataDeps } from '../src/useBrowseData'
import type { Category, User } from '../src/types'
import type { ApiCategoryTree } from '../src/api'
import * as api from '../src/api'
import { makeApiCollectionSummary } from './helpers/fixtures'

vi.mock('../src/api', async () => {
  const actual = await vi.importActual<typeof api>('../src/api')
  return {
    ...actual,
    fetchCategoryTree: vi.fn(),
    fetchUncategorizedImages: vi.fn(),
    fetchCollections: vi.fn(),
    fetchPrograms: vi.fn(),
    fetchGroups: vi.fn(),
  }
})

vi.mock('../src/useBackgroundRefresh', () => ({
  useBackgroundRefresh: vi.fn(() => vi.fn()),
}))

vi.mock('../src/tileOrdering', () => ({
  tileOrderingCoordinator: {
    hasUnsavedChanges: vi.fn(() => false),
    marker: vi.fn(() => 0),
    releaseCleanScopes: vi.fn(),
  },
}))

import { useBackgroundRefresh } from '../src/useBackgroundRefresh'
import { tileOrderingCoordinator } from '../src/tileOrdering'

const mockUseBackgroundRefresh = vi.mocked(useBackgroundRefresh)
const mockHasUnsavedChanges = vi.mocked(tileOrderingCoordinator.hasUnsavedChanges)

const mockFetchCategoryTree = vi.mocked(api.fetchCategoryTree)
const mockFetchUncategorizedImages = vi.mocked(api.fetchUncategorizedImages)
const mockFetchCollections = vi.mocked(api.fetchCollections)
const mockFetchPrograms = vi.mocked(api.fetchPrograms)
const mockFetchGroups = vi.mocked(api.fetchGroups)

function makeUser(overrides: Partial<User> = {}): User {
  return {
    id: 1,
    name: 'Test User',
    email: 'test@bcit.ca',
    role: 'admin',
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
    ...overrides,
  }
}

function makeApiTree(overrides: Partial<ApiCategoryTree> = {}): ApiCategoryTree {
  return {
    id: 1,
    label: 'Root',
    parent_id: null,
    program_ids: [],
    group_ids: [],
    status: null,
    sort_order: 0,
    version: 1,
    metadata_extra: null,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    children: [],
    images: [],
    ...overrides,
  }
}

function makeApiImage(id: number, overrides: Partial<api.ApiImage> = {}): api.ApiImage {
  return {
    id,
    name: `img-${id}`,
    thumb: `/thumb/${id}.jpg`,
    tile_sources: `/tiles/${id}`,
    category_id: null,
    copyright: null,
    description: null,
    active: true,
    sort_order: 0,
    metadata_extra: null,
    version: 1,
    width: null,
    height: null,
    file_size: null,
    created_at: '2026-01-01',
    updated_at: '2026-01-01',
    ...overrides,
  }
}

function makeDeps(overrides: Partial<UseBrowseDataDeps> = {}): UseBrowseDataDeps {
  return {
    path: [],
    currentUser: null,
    ...overrides,
  }
}

/** Simulates what App.tsx's initial-load effect does after the
 *  currentUser reset effect. */
async function triggerInitialLoad(result: { current: ReturnType<typeof useBrowseData> }) {
  await act(async () => {
    await result.current.loadCategories()
    await result.current.loadUncategorizedImages()
    await result.current.loadPrograms()
  })
}

describe('useBrowseData', () => {
  beforeEach(() => {
    mockFetchCategoryTree.mockReset()
    mockFetchUncategorizedImages.mockReset()
    mockFetchPrograms.mockReset()
    mockFetchCategoryTree.mockResolvedValue([])
    mockFetchUncategorizedImages.mockResolvedValue([])
    mockFetchPrograms.mockResolvedValue([])
    mockFetchGroups.mockReset()
    mockFetchGroups.mockResolvedValue([])
    mockFetchCollections.mockReset()
    mockFetchCollections.mockResolvedValue([])
    mockHasUnsavedChanges.mockReturnValue(false)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  describe('initial state', () => {
    it('returns empty categories when no user is logged in', () => {
      const deps = makeDeps()
      const { result } = renderHook(() => useBrowseData(deps))
      expect(result.current.categories).toEqual([])
      expect(result.current.categoriesLoading).toBe(true)
      expect(result.current.uncategorizedImages).toEqual([])
      expect(result.current.programs).toEqual([])
    })

    it('does not fetch data when no user is logged in', () => {
      const deps = makeDeps()
      renderHook(() => useBrowseData(deps))
      expect(mockFetchCategoryTree).not.toHaveBeenCalled()
      expect(mockFetchUncategorizedImages).not.toHaveBeenCalled()
      expect(mockFetchPrograms).not.toHaveBeenCalled()
    })
  })

  describe('data loading', () => {
    it('loads categories, images, and programs when called explicitly', async () => {
      const tree = [makeApiTree({ id: 1, label: 'Cat A' })]
      const imgs = [makeApiImage(10)]
      const progs = [{ id: 1, name: 'P1', oidc_group: null, created_at: '', updated_at: '' }]

      mockFetchCategoryTree.mockResolvedValue(tree)
      mockFetchUncategorizedImages.mockResolvedValue(imgs)
      mockFetchPrograms.mockResolvedValue(progs)

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.categories).toHaveLength(1)
      expect(result.current.categories[0].label).toBe('Cat A')
      expect(result.current.uncategorizedImages).toHaveLength(1)
      expect(result.current.uncategorizedImages[0].id).toBe(10)
      expect(result.current.programs).toHaveLength(1)
      expect(result.current.programs[0].name).toBe('P1')
      expect(result.current.categoriesLoading).toBe(false)
    })

    it('handles category fetch errors gracefully', async () => {
      mockFetchCategoryTree.mockRejectedValue(new Error('network'))
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadCategories()
      })

      expect(result.current.categoriesLoading).toBe(false)
      expect(result.current.categories).toEqual([])
      expect(spy).toHaveBeenCalledWith('Failed to load categories', expect.any(Error))
      spy.mockRestore()
    })

    it('handles uncategorized images fetch errors gracefully', async () => {
      mockFetchUncategorizedImages.mockRejectedValue(new Error('network'))
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadUncategorizedImages()
      })

      expect(result.current.uncategorizedImages).toEqual([])
      spy.mockRestore()
    })

    it('handles program fetch errors silently', async () => {
      mockFetchPrograms.mockRejectedValue(new Error('network'))

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadPrograms()
      })

      expect(result.current.programs).toEqual([])
    })
  })

  describe('backgroundRefresh coordinator release', () => {
    async function runBackgroundRefresh() {
      const { useBackgroundRefresh } = await import('../src/useBackgroundRefresh')
      const calls = vi.mocked(useBackgroundRefresh).mock.calls
      const refresh = calls[calls.length - 1][0]
      await act(async () => {
        await refresh(new AbortController().signal)
      })
    }

    it('releases clean scopes only when both fetches applied fresh data', async () => {
      const { tileOrderingCoordinator } = await import('../src/tileOrdering')
      const release = vi
        .spyOn(tileOrderingCoordinator, 'releaseCleanScopes')
        .mockImplementation(() => {})
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})

      const deps = makeDeps({ currentUser: makeUser() })
      renderHook(() => useBrowseData(deps))

      await runBackgroundRefresh()
      expect(release).toHaveBeenCalledTimes(1)

      // A failed poll must not release: the coordinator's saved order would
      // fall back to the stale pre-save tree.
      mockFetchCategoryTree.mockRejectedValueOnce(new Error('network'))
      await runBackgroundRefresh()
      expect(release).toHaveBeenCalledTimes(1)

      mockFetchUncategorizedImages.mockRejectedValueOnce(new Error('network'))
      await runBackgroundRefresh()
      expect(release).toHaveBeenCalledTimes(1)

      release.mockRestore()
      spy.mockRestore()
    })
  })

  describe('loadCategories options', () => {
    it('skips loading state toggle when silent is true', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const tree = [makeApiTree({ id: 2, label: 'Silent' })]
      mockFetchCategoryTree.mockResolvedValue(tree)

      // Track categoriesLoading transitions during the call
      const loadingStates: boolean[] = []
      const origLoading = result.current.categoriesLoading
      loadingStates.push(origLoading)

      await act(async () => {
        await result.current.loadCategories({ silent: true })
      })

      // After silent load, loading should still be false (never toggled to true)
      expect(result.current.categoriesLoading).toBe(false)
      expect(result.current.categories[0].label).toBe('Silent')
    })

    it('sets loading state when silent is false (default)', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      // Settle initial loading state
      await triggerInitialLoad(result)
      expect(result.current.categoriesLoading).toBe(false)

      // Use a deferred promise so we can observe the loading state mid-flight
      let resolveFetch!: (value: (typeof api.ApiCategoryTree)[]) => void
      mockFetchCategoryTree.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveFetch = resolve as typeof resolveFetch
          }),
      )

      // Start a non-silent load (default)
      let loadDone: Promise<void>
      act(() => {
        loadDone = result.current.loadCategories()
      })

      // During flight, categoriesLoading should be true
      expect(result.current.categoriesLoading).toBe(true)

      // Resolve the fetch
      await act(async () => {
        resolveFetch([])
        await loadDone!
      })

      expect(result.current.categoriesLoading).toBe(false)
    })

    it('aborts early when signal is already aborted', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const controller = new AbortController()
      controller.abort()

      const tree = [makeApiTree({ id: 3, label: 'Aborted' })]
      mockFetchCategoryTree.mockResolvedValue(tree)

      await act(async () => {
        await result.current.loadCategories({ signal: controller.signal })
      })

      // Should not update categories because signal was aborted
      expect(result.current.categories).toEqual([])
    })

    it('skips setCategories when server returns 304 (null)', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      const tree = [makeApiTree({ id: 1, label: 'Fresh' })]
      mockFetchCategoryTree.mockResolvedValue(tree)
      await act(async () => {
        await result.current.loadCategories()
      })
      expect(result.current.categories[0].label).toBe('Fresh')

      // 304 Not Modified: fetchCategoryTree returns null
      mockFetchCategoryTree.mockResolvedValue(null)
      const notModifiedBefore = browseTreeStats.not_modified
      let fresh = false
      await act(async () => {
        fresh = await result.current.loadCategories()
      })

      expect(fresh).toBe(true)
      expect(result.current.categories[0].label).toBe('Fresh')
      expect(browseTreeStats.not_modified).toBe(notModifiedBefore + 1)
    })

    it('refreshCategories resolves current categories on 304 without overwriting state', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      const tree = [makeApiTree({ id: 1, label: 'Fresh' })]
      mockFetchCategoryTree.mockResolvedValue(tree)
      await act(async () => {
        await result.current.loadCategories()
      })

      mockFetchCategoryTree.mockResolvedValue(null)
      const notModifiedBefore = browseTreeStats.not_modified
      let refreshed: Category[] = []
      await act(async () => {
        refreshed = await result.current.refreshCategories()
      })

      expect(refreshed[0].label).toBe('Fresh')
      expect(result.current.categories[0].label).toBe('Fresh')
      expect(browseTreeStats.not_modified).toBe(notModifiedBefore + 1)
    })

    it('does not call invalidateRef when signal is provided', async () => {
      // This test verifies the contract: background refresh passes a signal,
      // and foreground loads do not — only foreground loads invalidate.
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const controller = new AbortController()
      const tree = [makeApiTree({ id: 4, label: 'WithSignal' })]
      mockFetchCategoryTree.mockResolvedValue(tree)

      await act(async () => {
        await result.current.loadCategories({ signal: controller.signal })
      })

      expect(result.current.categories[0].label).toBe('WithSignal')
    })

    it('does not store a newer ETag when a response is aborted before state commits', async () => {
      const initialTree = [makeApiTree({ id: 1, label: 'Old' })]
      mockFetchCategoryTree.mockImplementation(async (_init, onHeaders) => {
        onHeaders?.({ etag: '"old-etag"', revision: 1, status: 200 })
        return initialTree
      })

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadCategories()
      })
      expect(result.current.categories[0].label).toBe('Old')

      // A response that resolves while dragActive becomes true is aborted before
      // setCategories runs, but its onHeaders has already fired with a new ETag.
      let staleIfNoneMatch: string | undefined
      mockFetchCategoryTree.mockImplementation(async (init, onHeaders) => {
        staleIfNoneMatch = init?.headers?.['If-None-Match'] as string | undefined
        onHeaders?.({ etag: '"new-etag"', revision: 2, status: 200 })
        return [makeApiTree({ id: 2, label: 'New' })]
      })
      const controller = new AbortController()
      await act(async () => {
        const loadPromise = result.current.loadCategories({ signal: controller.signal })
        controller.abort()
        await loadPromise
      })
      expect(result.current.categories[0].label).toBe('Old')
      expect(staleIfNoneMatch).toBe('"old-etag"')

      // A later refresh must still use the old etag, not the aborted new one.
      let refreshIfNoneMatch: string | undefined
      mockFetchCategoryTree.mockImplementation(async (init, onHeaders) => {
        refreshIfNoneMatch = init?.headers?.['If-None-Match'] as string | undefined
        onHeaders?.({ etag: '"new-etag"', revision: 2, status: 200 })
        return [makeApiTree({ id: 2, label: 'New' })]
      })
      await act(async () => {
        await result.current.refreshCategories()
      })
      expect(refreshIfNoneMatch).toBe('"old-etag"')
      expect(result.current.categories[0].label).toBe('New')
    })
  })

  describe('stable entity conversion', () => {
    it('refreshes the drawer location after an ancestor rename without an image version bump', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      for (const label of ['Archive', 'New archive']) {
        const categoryPath = `${label} / Slides`
        mockFetchCategoryTree.mockResolvedValue([
          makeApiTree({
            id: 1,
            label,
            children: [
              makeApiTree({
                id: 2,
                parent_id: 1,
                label: 'Slides',
                images: [
                  makeApiImage(10, {
                    category_id: 2,
                    location: {
                      category_path: categoryPath,
                      home_collection_id: null,
                      home_collection_name: null,
                    },
                  }),
                ],
              }),
            ],
          }),
        ])
        await act(async () => {
          await result.current.loadCategories()
        })
        expect(result.current.categories[0].children[0].images[0].location?.categoryPath).toBe(
          categoryPath,
        )
      }
    })

    it('reuses the same Category object when the API response is unchanged', async () => {
      const tree = [makeApiTree({ id: 1, label: 'Cat A' })]
      mockFetchCategoryTree.mockResolvedValue(tree)

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadCategories()
      })
      const first = result.current.categories[0]

      await act(async () => {
        await result.current.loadCategories()
      })

      expect(result.current.categories[0]).toBe(first)
    })

    it('creates a new Category object when version or content changes', async () => {
      const firstTree = [makeApiTree({ id: 1, label: 'Cat A', version: 1 })]
      mockFetchCategoryTree.mockResolvedValue(firstTree)

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadCategories()
      })
      const first = result.current.categories[0]

      const secondTree = [makeApiTree({ id: 1, label: 'Cat A Renamed', version: 2 })]
      mockFetchCategoryTree.mockResolvedValue(secondTree)

      await act(async () => {
        await result.current.loadCategories()
      })

      expect(result.current.categories[0]).not.toBe(first)
      expect(result.current.categories[0].label).toBe('Cat A Renamed')
    })

    it('reuses the same ImageItem object when the API response is unchanged', async () => {
      const imgs = [makeApiImage(10, { name: 'img-10' })]
      mockFetchUncategorizedImages.mockResolvedValue(imgs)

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadUncategorizedImages()
      })
      const first = result.current.uncategorizedImages[0]

      await act(async () => {
        await result.current.loadUncategorizedImages()
      })

      expect(result.current.uncategorizedImages[0]).toBe(first)
    })

    it('creates a new ImageItem object when version or content changes', async () => {
      const firstImgs = [makeApiImage(10, { name: 'img-10', version: 1 })]
      mockFetchUncategorizedImages.mockResolvedValue(firstImgs)

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadUncategorizedImages()
      })
      const first = result.current.uncategorizedImages[0]

      const secondImgs = [makeApiImage(10, { name: 'img-10-renamed', version: 2 })]
      mockFetchUncategorizedImages.mockResolvedValue(secondImgs)

      await act(async () => {
        await result.current.loadUncategorizedImages()
      })

      expect(result.current.uncategorizedImages[0]).not.toBe(first)
      expect(result.current.uncategorizedImages[0].name).toBe('img-10-renamed')
    })
  })

  describe('loadUncategorizedImages options', () => {
    it('aborts early when signal is already aborted', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const controller = new AbortController()
      controller.abort()

      const imgs = [makeApiImage(50, { name: 'aborted-img' })]
      mockFetchUncategorizedImages.mockResolvedValue(imgs)

      await act(async () => {
        await result.current.loadUncategorizedImages({ signal: controller.signal })
      })

      // Should not update because signal was aborted
      expect(result.current.uncategorizedImages).toEqual([])
    })
  })

  describe('refreshCategories', () => {
    it('fetches fresh categories and returns them', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const freshTree = [makeApiTree({ id: 5, label: 'Fresh' })]
      mockFetchCategoryTree.mockResolvedValue(freshTree)

      let cats: Category[] = []
      await act(async () => {
        cats = await result.current.refreshCategories()
      })

      expect(cats).toHaveLength(1)
      expect(cats[0].label).toBe('Fresh')
      expect(result.current.categories).toHaveLength(1)
      expect(result.current.categories[0].label).toBe('Fresh')
    })
  })

  describe('refreshUncategorizedImages', () => {
    it('fetches fresh uncategorized images and returns them', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      const freshImgs = [makeApiImage(99, { name: 'new-img' })]
      mockFetchUncategorizedImages.mockResolvedValue(freshImgs)

      let imgs: ReturnType<typeof result.current.refreshUncategorizedImages> extends Promise<
        infer T
      >
        ? T
        : never
      await act(async () => {
        imgs = await result.current.refreshUncategorizedImages()
      })

      expect(imgs!).toHaveLength(1)
      expect(imgs![0].name).toBe('new-img')
      expect(result.current.uncategorizedImages[0].name).toBe('new-img')
    })
  })

  describe('derived state', () => {
    it('resolves categories and images for current path', async () => {
      const childCat = makeApiTree({
        id: 2,
        label: 'Child',
        parent_id: 1,
      })
      const rootCat = makeApiTree({
        id: 1,
        label: 'Root',
        children: [childCat],
        images: [makeApiImage(10, { category_id: 1 })],
      })
      mockFetchCategoryTree.mockResolvedValue([rootCat])

      const rootCategory: Category = apiTreeToCategory(rootCat)

      const deps = makeDeps({
        currentUser: makeUser(),
        path: [rootCategory],
      })

      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories).toHaveLength(1)
      expect(result.current.currentCategories[0].label).toBe('Child')
      expect(result.current.currentImages).toHaveLength(1)
      expect(result.current.currentImages[0].id).toBe(10)
    })

    it('returns empty when path does not match tree', async () => {
      mockFetchCategoryTree.mockResolvedValue([makeApiTree({ id: 1, label: 'Root' })])

      const fakeCat: Category = {
        id: 999,
        label: 'Ghost',
        parentId: null,
        children: [],
        images: [],
        programIds: [],
        groupIds: [],
        status: null,
        sortOrder: 0,
        version: 1,
        cardImageId: null,
        metadataExtra: null,
      }

      const deps = makeDeps({
        currentUser: makeUser(),
        path: [fakeCat],
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories).toEqual([])
      expect(result.current.currentImages).toEqual([])
    })

    it('filters hidden categories for students', async () => {
      const cats = [
        makeApiTree({ id: 1, label: 'Visible', status: null }),
        makeApiTree({ id: 2, label: 'Hidden', status: 'hidden' }),
      ]
      mockFetchCategoryTree.mockResolvedValue(cats)

      const deps = makeDeps({
        currentUser: makeUser({ role: 'student' }),
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories).toHaveLength(1)
      expect(result.current.currentCategories[0].label).toBe('Visible')
    })

    it('does not filter hidden categories for staff', async () => {
      const cats = [
        makeApiTree({ id: 1, label: 'Visible', status: null }),
        makeApiTree({ id: 2, label: 'Hidden', status: 'hidden' }),
      ]
      mockFetchCategoryTree.mockResolvedValue(cats)

      const deps = makeDeps({
        currentUser: makeUser({ role: 'staff' }),
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories).toHaveLength(2)
    })

    it('does not filter hidden categories for admins', async () => {
      const cats = [
        makeApiTree({ id: 1, label: 'Visible', status: null }),
        makeApiTree({ id: 2, label: 'Hidden', status: 'hidden' }),
      ]
      mockFetchCategoryTree.mockResolvedValue(cats)

      const deps = makeDeps({
        currentUser: makeUser({ role: 'admin' }),
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories).toHaveLength(2)
    })
  })

  describe('ancestorProgramIds', () => {
    it('returns empty when no path segments have programs', async () => {
      mockFetchCategoryTree.mockResolvedValue([makeApiTree({ id: 1, label: 'Root' })])

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.ancestorProgramIds).toEqual([])
    })

    it('returns program ids from ancestors along the path', async () => {
      const child = makeApiTree({
        id: 2,
        label: 'Child',
        parent_id: 1,
        program_ids: [10, 20],
      })
      const root = makeApiTree({
        id: 1,
        label: 'Root',
        children: [child],
        program_ids: [10, 20, 30],
      })
      mockFetchCategoryTree.mockResolvedValue([root])

      const rootCat = apiTreeToCategory(root)
      const childCat = apiTreeToCategory(child)

      const deps = makeDeps({
        currentUser: makeUser(),
        path: [rootCat, childCat],
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      // narrowProgramIds intersects: [10,20,30] ∩ [10,20] = [10,20]
      expect(result.current.ancestorProgramIds).toEqual([10, 20])
    })

    it('exposes the live ancestry of the path leaf', async () => {
      const child = makeApiTree({ id: 2, label: 'Child', parent_id: 1, program_ids: [10] })
      const root = makeApiTree({ id: 1, label: 'Root', children: [child], program_ids: [10, 20] })
      mockFetchCategoryTree.mockResolvedValue([root])

      const deps = makeDeps({
        currentUser: makeUser(),
        path: [apiTreeToCategory(root), apiTreeToCategory(child)],
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.liveCategoryPath.map((c) => c.id)).toEqual([1, 2])
      expect(result.current.liveCategoryPath[0].programIds).toEqual([10, 20])
    })
  })

  // `path` holds navigation-time snapshots; a background refresh that
  // reshapes the tree must not strand the derived scope (#1587).
  describe('live path resolution after a tree refresh (#1587)', () => {
    const snapshotPath = (): Category[] => [
      apiTreeToCategory(makeApiTree({ id: 1, label: 'Parent', program_ids: [10, 20] })),
      apiTreeToCategory(makeApiTree({ id: 2, label: 'Child', parent_id: 1 })),
    ]

    it('follows a reparented leaf to its new parent', async () => {
      const child = makeApiTree({
        id: 2,
        label: 'Child',
        parent_id: 3,
        program_ids: [30],
        group_ids: [7],
        children: [makeApiTree({ id: 4, label: 'Grandchild', parent_id: 2 })],
        images: [makeApiImage(40, { category_id: 2 })],
      })
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 1, label: 'Parent', program_ids: [10, 20] }),
        makeApiTree({
          id: 3,
          label: 'New Parent',
          program_ids: [30, 40],
          group_ids: [7, 8],
          children: [child],
        }),
      ])

      const deps = makeDeps({ currentUser: makeUser(), path: snapshotPath() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.liveCategoryPath.map((c) => c.id)).toEqual([3, 2])
      expect(result.current.currentCategories.map((c) => c.id)).toEqual([4])
      expect(result.current.currentImages.map((i) => i.id)).toEqual([40])
      // [30,40] ∩ [30] — the former parent's [10,20] no longer applies.
      expect(result.current.ancestorProgramIds).toEqual([30])
      expect(result.current.ancestorGroupIds).toEqual([7])
    })

    it('follows a reparented ancestor', async () => {
      const child = makeApiTree({ id: 2, label: 'Child', parent_id: 1 })
      const parent = makeApiTree({
        id: 1,
        label: 'Parent',
        parent_id: 5,
        program_ids: [10, 20],
        children: [child],
      })
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 5, label: 'Top', program_ids: [20], children: [parent] }),
      ])

      const deps = makeDeps({ currentUser: makeUser(), path: snapshotPath() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.liveCategoryPath.map((c) => c.id)).toEqual([5, 1, 2])
      expect(result.current.ancestorProgramIds).toEqual([20])
    })

    it('reads live restrictions rather than the snapshot after an edit', async () => {
      const child = makeApiTree({ id: 2, label: 'Child', parent_id: 1 })
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 1, label: 'Parent', program_ids: [99], children: [child] }),
      ])

      const deps = makeDeps({ currentUser: makeUser(), path: snapshotPath() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.ancestorProgramIds).toEqual([99])
    })

    it('resolves an empty scope (not root) when the leaf left the tree', async () => {
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 1, label: 'Parent', program_ids: [10, 20] }),
        makeApiTree({ id: 9, label: 'Other' }),
      ])
      mockFetchUncategorizedImages.mockResolvedValue([makeApiImage(50)])

      const deps = makeDeps({ currentUser: makeUser(), path: snapshotPath() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.liveCategoryPath).toEqual([])
      expect(result.current.currentCategories).toEqual([])
      expect(result.current.currentImages).toEqual([])
      expect(result.current.ancestorProgramIds).toEqual([])
      expect(result.current.ancestorGroupIds).toEqual([])
    })

    it('keeps filtering hidden children for students under a reparented leaf', async () => {
      const child = makeApiTree({
        id: 2,
        label: 'Child',
        parent_id: 3,
        children: [
          makeApiTree({ id: 4, label: 'Visible', parent_id: 2 }),
          makeApiTree({ id: 6, label: 'Hidden', parent_id: 2, status: 'hidden' }),
        ],
      })
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 3, label: 'New Parent', children: [child] }),
      ])

      const deps = makeDeps({ currentUser: makeUser({ role: 'student' }), path: snapshotPath() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.currentCategories.map((c) => c.label)).toEqual(['Visible'])
    })

    it('keeps the root scope unchanged for an empty path', async () => {
      mockFetchCategoryTree.mockResolvedValue([
        makeApiTree({ id: 1, label: 'A', program_ids: [10] }),
        makeApiTree({ id: 2, label: 'B' }),
      ])

      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      expect(result.current.liveCategoryPath).toEqual([])
      expect(result.current.currentCategories.map((c) => c.id)).toEqual([1, 2])
      expect(result.current.ancestorProgramIds).toEqual([])
    })
  })

  describe('latest-request-wins sequencing (issue #980)', () => {
    it('an older category response cannot overwrite a newer one', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      // Two overlapping background-style reads (each with its own signal, so
      // neither is aborted): the older resolves after the newer.
      let resolveOld!: (v: ApiCategoryTree[]) => void
      let resolveNew!: (v: ApiCategoryTree[]) => void
      mockFetchCategoryTree
        .mockImplementationOnce(() => new Promise((r) => (resolveOld = r)))
        .mockImplementationOnce(() => new Promise((r) => (resolveNew = r)))

      let oldDone!: Promise<void>
      let newDone!: Promise<void>
      act(() => {
        oldDone = result.current.loadCategories({
          silent: true,
          signal: new AbortController().signal,
        })
        newDone = result.current.loadCategories({
          silent: true,
          signal: new AbortController().signal,
        })
      })

      await act(async () => {
        resolveNew([makeApiTree({ id: 2, label: 'Newer' })])
        await newDone
      })
      expect(result.current.categories[0].label).toBe('Newer')

      await act(async () => {
        resolveOld([makeApiTree({ id: 1, label: 'Older' })])
        await oldDone
      })
      // The stale response must not replace the newer one.
      expect(result.current.categories[0].label).toBe('Newer')
    })

    it('an older uncategorized-image response cannot overwrite a newer one', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      let resolveOld!: (v: api.ApiImage[]) => void
      mockFetchUncategorizedImages.mockImplementationOnce(
        () => new Promise((r) => (resolveOld = r)),
      )

      let oldDone!: Promise<void>
      act(() => {
        oldDone = result.current.loadUncategorizedImages({
          signal: new AbortController().signal,
        })
      })

      mockFetchUncategorizedImages.mockResolvedValue([makeApiImage(2, { name: 'newer' })])
      await act(async () => {
        await result.current.refreshUncategorizedImages()
      })
      expect(result.current.uncategorizedImages[0].name).toBe('newer')

      await act(async () => {
        resolveOld([makeApiImage(1, { name: 'older' })])
        await oldDone
      })
      expect(result.current.uncategorizedImages[0].name).toBe('newer')
    })

    it('a foreground load aborts the previous foreground read and its response is discarded', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      let resolveOld!: (v: ApiCategoryTree[]) => void
      let oldSignal: AbortSignal | undefined
      mockFetchCategoryTree.mockImplementationOnce((init?: RequestInit) => {
        oldSignal = init?.signal ?? undefined
        return new Promise((r) => (resolveOld = r))
      })

      let oldDone!: Promise<void>
      act(() => {
        oldDone = result.current.loadCategories({ silent: true })
      })

      mockFetchCategoryTree.mockResolvedValue([makeApiTree({ id: 2, label: 'Fresh' })])
      await act(async () => {
        await result.current.refreshCategories()
      })
      expect(oldSignal?.aborted).toBe(true)
      expect(result.current.categories[0].label).toBe('Fresh')

      await act(async () => {
        resolveOld([makeApiTree({ id: 1, label: 'Stale' })])
        await oldDone
      })
      expect(result.current.categories[0].label).toBe('Fresh')
    })

    it('a superseded refresh resolves with the freshest committed data instead of rejecting', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      let rejectOld!: (err: unknown) => void
      mockFetchCategoryTree.mockImplementationOnce(
        () => new Promise((_resolve, reject) => (rejectOld = reject)),
      )

      let oldRefresh!: Promise<Category[]>
      act(() => {
        oldRefresh = result.current.refreshCategories()
      })

      mockFetchCategoryTree.mockResolvedValue([makeApiTree({ id: 2, label: 'Newest' })])
      await act(async () => {
        await result.current.refreshCategories()
      })

      let cats: Category[] = []
      await act(async () => {
        rejectOld(new DOMException('The operation was aborted.', 'AbortError'))
        cats = await oldRefresh
      })
      // Resolves (no rejection) with the freshest committed data.
      expect(cats[0].label).toBe('Newest')
      expect(result.current.categories[0].label).toBe('Newest')
    })

    it('a plain load during an in-flight refresh fetches fresh (cache-bypassing) data itself', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      // Start an authoritative refresh that stays in flight (it predates the
      // mutation below, so its response must not satisfy the later load).
      let resolveRefresh!: (v: ApiCategoryTree[]) => void
      mockFetchCategoryTree.mockImplementationOnce(() => new Promise((r) => (resolveRefresh = r)))
      let refreshDone!: Promise<Category[]>
      act(() => {
        refreshDone = result.current.refreshCategories()
      })

      // A mutation commits, then its callback loads categories: the load
      // must issue its own cache-bypassing request, not reuse the refresh.
      let loadInit: RequestInit | { cache?: string } | undefined
      mockFetchCategoryTree.mockImplementationOnce(async (init?: RequestInit) => {
        loadInit = init
        return [makeApiTree({ id: 2, label: 'Post-mutation' })]
      })
      await act(async () => {
        await result.current.loadCategories({ silent: true })
      })
      expect((loadInit as { cache?: string } | undefined)?.cache).toBe('reload')
      expect(result.current.categories[0].label).toBe('Post-mutation')

      // The older refresh settling later cannot overwrite the newer load.
      await act(async () => {
        resolveRefresh([makeApiTree({ id: 1, label: 'Pre-mutation' })])
        await refreshDone
      })
      expect(result.current.categories[0].label).toBe('Post-mutation')
    })

    it('a silent read finishing later cannot strand the visible loading spinner', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      let resolveVisible!: (v: ApiCategoryTree[]) => void
      mockFetchCategoryTree.mockImplementationOnce(() => new Promise((r) => (resolveVisible = r)))

      let visibleDone!: Promise<void>
      act(() => {
        visibleDone = result.current.loadCategories({ signal: new AbortController().signal })
      })
      expect(result.current.categoriesLoading).toBe(true)

      // A silent background read starts and finishes while the visible load
      // is still in flight (bumping the read generation past it).
      mockFetchCategoryTree.mockResolvedValue([makeApiTree({ id: 2, label: 'Silent' })])
      await act(async () => {
        await result.current.loadCategories({
          silent: true,
          signal: new AbortController().signal,
        })
      })

      await act(async () => {
        resolveVisible([makeApiTree({ id: 1, label: 'Visible' })])
        await visibleDone
      })
      // The visible load still clears the spinner even though it was
      // superseded for data purposes.
      expect(result.current.categoriesLoading).toBe(false)
      expect(result.current.categories[0].label).toBe('Silent')
    })

    it('a refresh that aborts a visible load keeps the loading flag until the refresh settles', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      // A visible foreground load is in flight (its request never resolves —
      // the refresh below aborts it).
      mockFetchCategoryTree.mockImplementationOnce(
        (init?: RequestInit) =>
          new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            )
          }),
      )
      let visibleDone!: Promise<boolean>
      act(() => {
        visibleDone = result.current.loadCategories()
      })
      expect(result.current.categoriesLoading).toBe(true)

      // An authoritative refresh aborts the visible load and stays in flight;
      // the aborted load must NOT clear the loading flag (no data landed yet).
      let resolveRefresh!: (v: ApiCategoryTree[]) => void
      mockFetchCategoryTree.mockImplementationOnce(() => new Promise((r) => (resolveRefresh = r)))
      let refreshDone!: Promise<Category[]>
      act(() => {
        refreshDone = result.current.refreshCategories()
      })
      await act(async () => {
        await visibleDone
      })
      expect(result.current.categoriesLoading).toBe(true)

      // The refresh settles: data commits and the flag clears.
      await act(async () => {
        resolveRefresh([makeApiTree({ id: 3, label: 'Refreshed' })])
        await refreshDone
      })
      expect(result.current.categoriesLoading).toBe(false)
      expect(result.current.categories[0].label).toBe('Refreshed')
    })

    it('treats an aborted request as control flow, not a user-facing failure', async () => {
      const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      mockFetchCategoryTree.mockRejectedValueOnce(
        new DOMException('The operation was aborted.', 'AbortError'),
      )
      await act(async () => {
        await result.current.loadCategories({ silent: true })
      })

      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    })
  })

  describe('category navigation revalidation', () => {
    it('silently refreshes only the tree when the category path changes', async () => {
      vi.useFakeTimers()
      const deps = makeDeps({ currentUser: makeUser() })
      const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      await act(async () => {
        await result.current.loadCategories()
      })
      expect(result.current.categoriesLoading).toBe(false)
      mockFetchCategoryTree.mockClear()
      mockFetchUncategorizedImages.mockClear()

      let resolveTree!: (tree: ApiCategoryTree[]) => void
      mockFetchCategoryTree.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTree = resolve
          }),
      )
      act(() => {
        vi.advanceTimersByTime(BROWSE_TREE_NAVIGATION_REFRESH_THROTTLE_MS + 1)
      })
      rerender({
        ...deps,
        path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'Target' }))],
      })

      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)
      expect(result.current.categoriesLoading).toBe(false)
      expect(mockFetchUncategorizedImages).not.toHaveBeenCalled()
      await act(async () => {
        resolveTree([makeApiTree({ id: 2, label: 'Target' })])
      })
    })

    it('does not revalidate the path while an authoritative tree refresh is current', async () => {
      vi.useFakeTimers()
      const deps = makeDeps({ currentUser: makeUser() })
      const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      await act(async () => {
        await result.current.loadCategories()
      })
      mockFetchCategoryTree.mockClear()
      act(() => {
        vi.advanceTimersByTime(BROWSE_TREE_NAVIGATION_REFRESH_THROTTLE_MS + 1)
      })

      await act(async () => {
        const refresh = result.current.refreshCategories()
        rerender({
          ...deps,
          path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'Target' }))],
        })
        await refresh
      })

      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)
      expect(mockFetchCategoryTree.mock.calls[0]?.[0]).toMatchObject({ cache: 'reload' })
    })

    it('revalidates a changed path after an authoritative refresh fails', async () => {
      vi.useFakeTimers()
      const deps = makeDeps({ currentUser: makeUser() })
      const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      await act(async () => {
        await result.current.loadCategories()
      })
      mockFetchCategoryTree.mockClear()
      mockFetchUncategorizedImages.mockClear()
      act(() => {
        vi.advanceTimersByTime(BROWSE_TREE_NAVIGATION_REFRESH_THROTTLE_MS + 1)
      })
      mockFetchCategoryTree.mockRejectedValueOnce(new Error('refresh failed'))
      await act(async () => {
        await expect(result.current.refreshCategories()).rejects.toThrow('refresh failed')
      })

      mockFetchCategoryTree.mockClear()
      let resolveTree!: (tree: ApiCategoryTree[]) => void
      mockFetchCategoryTree.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveTree = resolve
          }),
      )
      rerender({
        ...deps,
        path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'Target' }))],
      })

      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)
      expect(result.current.categoriesLoading).toBe(false)
      expect(mockFetchUncategorizedImages).not.toHaveBeenCalled()
      await act(async () => {
        resolveTree([])
      })
    })

    it('suppresses a second category-path refresh inside the throttle window', async () => {
      vi.useFakeTimers()
      const deps = makeDeps({ currentUser: makeUser() })
      const { rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      rerender({
        ...deps,
        path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'First' }))],
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)

      rerender({
        ...deps,
        path: [apiTreeToCategory(makeApiTree({ id: 3, label: 'Second' }))],
      })
      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)
    })

    it('does nothing on initial mount or when returning to the root', () => {
      const deps = makeDeps({
        currentUser: makeUser(),
        path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'Initial' }))],
      })
      const { rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      rerender({ ...deps, path: [] })
      expect(mockFetchCategoryTree).not.toHaveBeenCalled()
    })

    it('skips category navigation refresh while tile ordering has unsaved changes', () => {
      mockHasUnsavedChanges.mockReturnValue(true)
      const deps = makeDeps({ currentUser: makeUser() })
      const { rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })
      rerender({
        ...deps,
        path: [apiTreeToCategory(makeApiTree({ id: 2, label: 'Target' }))],
      })
      expect(mockFetchCategoryTree).not.toHaveBeenCalled()
      expect(mockFetchUncategorizedImages).not.toHaveBeenCalled()
    })
  })

  describe('pending-order protection (issue #980)', () => {
    it('background polling skips reads while reorder state is unsaved', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      const backgroundRefresh = mockUseBackgroundRefresh.mock.calls.at(-1)![0]
      mockFetchCategoryTree.mockClear()
      mockFetchUncategorizedImages.mockClear()

      mockHasUnsavedChanges.mockReturnValue(true)
      await act(async () => {
        await backgroundRefresh(new AbortController().signal)
      })
      expect(mockFetchCategoryTree).not.toHaveBeenCalled()
      expect(mockFetchUncategorizedImages).not.toHaveBeenCalled()
    })

    it('background polling resumes after the reorder resolves', async () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))
      await triggerInitialLoad(result)

      const backgroundRefresh = mockUseBackgroundRefresh.mock.calls.at(-1)![0]
      mockFetchCategoryTree.mockClear()
      mockFetchUncategorizedImages.mockClear()

      mockHasUnsavedChanges.mockReturnValue(true)
      await act(async () => {
        await backgroundRefresh(new AbortController().signal)
      })
      expect(mockFetchCategoryTree).not.toHaveBeenCalled()

      mockHasUnsavedChanges.mockReturnValue(false)
      await act(async () => {
        await backgroundRefresh(new AbortController().signal)
      })
      expect(mockFetchCategoryTree).toHaveBeenCalledTimes(1)
      expect(mockFetchUncategorizedImages).toHaveBeenCalledTimes(1)
    })
  })

  describe('apiTreeToCategory', () => {
    it('maps API tree nodes to domain Category objects', () => {
      const apiTree = makeApiTree({
        id: 1,
        label: 'Test',
        parent_id: null,
        program_ids: [5],
        status: 'hidden',
        card_image_id: 42,
        card_thumb: '/api/tiles/42/thumbnail.jpeg?tile_token=x',
        children: [makeApiTree({ id: 2, label: 'Child', parent_id: 1 })],
        images: [
          makeApiImage(10, { category_id: 1, description: 'Public', instructor_note: 'Staff' }),
        ],
      })

      const cat = apiTreeToCategory(apiTree)

      expect(cat.id).toBe(1)
      expect(cat.label).toBe('Test')
      expect(cat.parentId).toBeNull()
      expect(cat.programIds).toEqual([5])
      expect(cat.status).toBe('hidden')
      expect(cat.cardImageId).toBe(42)
      expect(cat.cardThumb).toBe('/api/tiles/42/thumbnail.jpeg?tile_token=x')
      expect(cat.children).toHaveLength(1)
      expect(cat.children[0].label).toBe('Child')
      expect(cat.images).toHaveLength(1)
      expect(cat.images[0].id).toBe(10)
      expect(cat.images[0].categoryId).toBe(1)
      expect(cat.images[0].description).toBe('Public')
      expect(cat.images[0].instructorNote).toBe('Staff')
    })

    it('handles null metadata_extra', () => {
      const apiTree = makeApiTree({ metadata_extra: null })
      const cat = apiTreeToCategory(apiTree)
      expect(cat.cardImageId).toBeNull()
      expect(cat.metadataExtra).toBeNull()
    })

    it('ignores card_image_id inside metadata_extra (#1609)', () => {
      // The server fields are authoritative: the raw pin is scrubbed from
      // metadata_extra for students and unresolvable pins come back null
      // for everyone, so metadata is never a client-side fallback.
      const apiTree = makeApiTree({
        metadata_extra: { card_image_id: 42 },
      })
      const cat = apiTreeToCategory(apiTree)
      expect(cat.cardImageId).toBeNull()
      expect(cat.cardThumb).toBeNull()
    })

    it('maps group_ids onto the domain category', () => {
      const cat = apiTreeToCategory(makeApiTree({ group_ids: [7, 8] }))
      expect(cat.groupIds).toEqual([7, 8])
    })

    it('defaults groupIds to [] when group_ids is absent', () => {
      const cat = apiTreeToCategory(makeApiTree())
      expect(cat.groupIds).toEqual([])
    })
  })

  describe('ancestorGroupIds', () => {
    it('narrows group ids through the ancestor path independently of programs', async () => {
      const child = makeApiTree({
        id: 2,
        label: 'Child',
        parent_id: 1,
        group_ids: [10, 20],
      })
      const root = makeApiTree({
        id: 1,
        label: 'Root',
        children: [child],
        group_ids: [10, 20, 30],
      })
      mockFetchCategoryTree.mockResolvedValue([root])

      const deps = makeDeps({
        currentUser: makeUser(),
        path: [apiTreeToCategory(root), apiTreeToCategory(child)],
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await triggerInitialLoad(result)

      // narrowGroupIds intersects: [10,20,30] ∩ [10,20] = [10,20]
      expect(result.current.ancestorGroupIds).toEqual([10, 20])
    })

    it('loads groups via loadGroups', async () => {
      mockFetchGroups.mockResolvedValue([
        {
          id: 5,
          name: 'Cohort A',
          description: null,
          created_by_user_id: 1,
          member_ids: [],
          instructor_ids: [1],
          created_at: '',
          updated_at: '',
        },
      ])
      const deps = makeDeps({ currentUser: makeUser() })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadGroups()
      })

      expect(mockFetchGroups).toHaveBeenCalled()
      expect(result.current.groups).toHaveLength(1)
      expect(result.current.groups[0].name).toBe('Cohort A')
    })
  })

  describe('dragActive behavior', () => {
    it('pauses background refresh while dragActive is true', () => {
      const deps = makeDeps({ currentUser: makeUser() })
      const { rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })

      const initialEnabled =
        mockUseBackgroundRefresh.mock.calls[mockUseBackgroundRefresh.mock.calls.length - 1][1]
      expect(initialEnabled).toBe(true)

      rerender({ ...deps, dragActive: true })
      const pausedEnabled =
        mockUseBackgroundRefresh.mock.calls[mockUseBackgroundRefresh.mock.calls.length - 1][1]
      expect(pausedEnabled).toBe(false)
    })

    it('aborts a pending loadCategories when dragActive becomes true', async () => {
      let resolveFetch: (value: ApiCategoryTree[]) => void = () => {}
      mockFetchCategoryTree.mockImplementationOnce(
        () =>
          new Promise<ApiCategoryTree[]>((resolve) => {
            resolveFetch = resolve
          }),
      )

      const deps = makeDeps({ currentUser: makeUser() })
      const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })

      let loadDone: Promise<boolean>
      act(() => {
        loadDone = result.current.loadCategories()
      })
      expect(result.current.categoriesLoading).toBe(true)

      rerender({ ...deps, dragActive: true })
      await act(async () => {
        resolveFetch([makeApiTree({ id: 1, label: 'Aborted' })])
      })

      const returned = await loadDone!
      expect(returned).toBe(false)
      expect(result.current.categories).toEqual([])
      expect(result.current.categoriesLoading).toBe(false)
    })

    it('aborts a pending refreshCategories when dragActive becomes true', async () => {
      let resolveFetch: (value: ApiCategoryTree[]) => void = () => {}
      mockFetchCategoryTree.mockImplementationOnce(
        () =>
          new Promise<ApiCategoryTree[]>((resolve) => {
            resolveFetch = resolve
          }),
      )

      const deps = makeDeps({ currentUser: makeUser() })
      const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
        initialProps: deps,
      })

      let refreshDone: Promise<Category[]>
      act(() => {
        refreshDone = result.current.refreshCategories()
      })

      rerender({ ...deps, dragActive: true })
      await act(async () => {
        resolveFetch([makeApiTree({ id: 1, label: 'Aborted' })])
      })

      const returned = await refreshDone!
      expect(returned).toEqual([])
      expect(result.current.categories).toEqual([])
    })
  })
})

describe('collections in Browse', () => {
  beforeEach(() => {
    mockFetchCategoryTree.mockReset()
    mockFetchUncategorizedImages.mockReset()
    mockFetchCollections.mockReset()
    mockFetchPrograms.mockReset()
    mockFetchGroups.mockReset()
    mockFetchCategoryTree.mockResolvedValue([])
    mockFetchUncategorizedImages.mockResolvedValue([])
    mockFetchCollections.mockResolvedValue([])
    mockFetchPrograms.mockResolvedValue([])
    mockFetchGroups.mockResolvedValue([])
    mockHasUnsavedChanges.mockReturnValue(false)
  })

  it.each(['admin', 'instructor', 'staff', 'student'] as const)(
    'does not fetch or show unfiled collections at root for %s',
    async (role) => {
      const deps = makeDeps({
        currentUser: makeUser({ role }),
        collectionsEnabled: true,
      })
      const { result } = renderHook(() => useBrowseData(deps))

      await act(async () => {
        await result.current.loadCategories()
      })

      expect(mockFetchCollections).not.toHaveBeenCalled()
      expect(result.current.currentCollections).toEqual([])
    },
  )

  it('resolves filed collection tiles from the category tree', async () => {
    mockFetchCategoryTree.mockResolvedValue([
      makeApiTree({
        id: 1,
        label: 'Cat A',
        collections: [makeApiCollectionSummary({ id: 9, name: 'Filed set', category_id: 1 })],
      }),
    ])
    const deps = makeDeps({ currentUser: makeUser(), collectionsEnabled: true })
    const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
      initialProps: deps,
    })
    await act(async () => {
      await result.current.loadCategories()
    })

    const cat = result.current.categories[0]
    rerender({ ...deps, path: [cat] })

    expect(result.current.currentCollections.map((c) => c.id)).toEqual([9])
    expect(mockFetchCollections).not.toHaveBeenCalled()
  })

  it('hides filed collection tiles when the flag is off', async () => {
    mockFetchCategoryTree.mockResolvedValue([
      makeApiTree({
        id: 1,
        label: 'Cat A',
        collections: [makeApiCollectionSummary({ id: 9, name: 'Filed set', category_id: 1 })],
      }),
    ])
    const deps = makeDeps({ currentUser: makeUser(), collectionsEnabled: true })
    const { result, rerender } = renderHook((d: UseBrowseDataDeps) => useBrowseData(d), {
      initialProps: deps,
    })
    await act(async () => {
      await result.current.loadCategories()
    })
    const cat = result.current.categories[0]
    rerender({ ...deps, path: [cat] })
    expect(result.current.currentCollections).toHaveLength(1)

    rerender({ ...deps, path: [cat], collectionsEnabled: false })

    expect(mockFetchCollections).not.toHaveBeenCalled()
    expect(result.current.currentCollections).toEqual([])
  })

  it('carries the server-resolved location onto tree images (#2101 review)', () => {
    const tree = apiTreeToCategory(
      makeApiTree({
        id: 1,
        label: 'Cat A',
        images: [
          makeApiImage(10, {
            category_id: 1,
            location: {
              category_path: 'Cat A',
              home_collection_id: null,
              home_collection_name: null,
            },
          }),
        ],
      }),
    )
    expect(tree.images[0].location).toEqual({
      categoryPath: 'Cat A',
      homeCollectionId: null,
      homeCollectionName: null,
    })
  })
})
