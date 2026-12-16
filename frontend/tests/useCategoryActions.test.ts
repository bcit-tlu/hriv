import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useCategoryActions } from '../src/useCategoryActions'
import type { UseCategoryActionsDeps } from '../src/useCategoryActions'
import * as api from '../src/api'
import { tileOrderingCoordinator } from '../src/tileOrdering'
import {
  makeApiCollection,
  makeCategory,
  makeCollection,
  makeCollectionSummary,
  makeImage,
} from './helpers/fixtures'

vi.mock('../src/api', async () => {
  const actual = await vi.importActual<typeof api>('../src/api')
  return {
    ...actual,
    createCategory: vi.fn(),
    deleteCategory: vi.fn(),
    updateCategory: vi.fn(),
    updateImage: vi.fn(),
  }
})

const mockCreateCategory = vi.mocked(api.createCategory)
const mockDeleteCategory = vi.mocked(api.deleteCategory)
const mockUpdateCategory = vi.mocked(api.updateCategory)
const mockUpdateImage = vi.mocked(api.updateImage)

function makeDeps(overrides: Partial<UseCategoryActionsDeps> = {}): UseCategoryActionsDeps {
  return {
    categories: [],
    uncategorizedImages: [],
    loadCategories: vi.fn().mockResolvedValue(undefined),
    loadUncategorizedImages: vi.fn().mockResolvedValue(undefined),
    currentCategories: [],
    ancestorProgramIds: [],
    ancestorGroupIds: [],
    liveCategoryPath: [],
    path: [],
    setPath: vi.fn(),
    editNameCategory: null,
    setErrorSnack: vi.fn(),
    setWarningSnack: vi.fn(),
    setMoveSnack: vi.fn(),
    navigateToCategory: vi.fn(),
    openCollection: vi.fn(),
    ...overrides,
  }
}

describe('useCategoryActions', () => {
  beforeEach(() => {
    mockCreateCategory.mockReset()
    mockDeleteCategory.mockReset()
    mockUpdateCategory.mockReset()
    mockUpdateImage.mockReset()
  })

  describe('addCategoryInline', () => {
    it('creates a category and reloads data', async () => {
      const deps = makeDeps()
      mockCreateCategory.mockResolvedValue({
        id: 10,
        label: 'New',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 1,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      let returnedId: number | void
      await act(async () => {
        returnedId = await result.current.addCategoryInline('New', null)
      })

      expect(mockCreateCategory).toHaveBeenCalledWith({
        label: 'New',
        parent_id: null,
      })
      expect(returnedId!).toBe(10)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.loadUncategorizedImages).toHaveBeenCalled()
    })

    it('passes programIds when provided', async () => {
      const deps = makeDeps()
      mockCreateCategory.mockResolvedValue({
        id: 11,
        label: 'Prog',
        parent_id: 5,
        program_ids: [1, 2],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 1,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.addCategoryInline('Prog', 5, [1, 2])
      })

      expect(mockCreateCategory).toHaveBeenCalledWith({
        label: 'Prog',
        parent_id: 5,
        program_ids: [1, 2],
      })
    })

    it('passes groupIds when provided', async () => {
      const deps = makeDeps()
      mockCreateCategory.mockResolvedValue({
        id: 12,
        label: 'Grp',
        parent_id: null,
        program_ids: [],
        group_ids: [7, 8],
        status: null,
        sort_order: 0,
        version: 1,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.addCategoryInline('Grp', null, [], [7, 8])
      })

      expect(mockCreateCategory).toHaveBeenCalledWith({
        label: 'Grp',
        parent_id: null,
        program_ids: [],
        group_ids: [7, 8],
      })
    })

    it('surfaces non-blocking warnings via setWarningSnack', async () => {
      const deps = makeDeps()
      mockCreateCategory.mockResolvedValue({
        id: 13,
        label: 'Both',
        parent_id: null,
        program_ids: [1],
        group_ids: [7],
        status: null,
        sort_order: 0,
        version: 1,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
        warnings: [{ code: 'program_group_intersection', message: 'Restricted by both.' }],
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.addCategoryInline('Both', null, [1], [7])
      })

      expect(deps.setWarningSnack).toHaveBeenCalledWith('Restricted by both.')
    })
  })

  describe('deleteCategoryInline', () => {
    it('deletes a category and reloads data', async () => {
      const deps = makeDeps()
      mockDeleteCategory.mockResolvedValue(undefined)
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.deleteCategoryInline(5)
      })

      expect(mockDeleteCategory).toHaveBeenCalledWith(5)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.loadUncategorizedImages).toHaveBeenCalled()
    })

    it('clears path segments referencing the deleted category', async () => {
      const catA = makeCategory({ id: 1, label: 'A' })
      const catB = makeCategory({ id: 2, label: 'B' })
      const deps = makeDeps({ path: [catA, catB] })
      mockDeleteCategory.mockResolvedValue(undefined)
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.deleteCategoryInline(2)
      })

      const setPathCall = (deps.setPath as ReturnType<typeof vi.fn>).mock.calls[0][0]
      // setPath receives an updater function
      const newPath = setPathCall([catA, catB])
      expect(newPath).toEqual([catA])
    })

    it('shows error snack on failure', async () => {
      const deps = makeDeps()
      mockDeleteCategory.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.deleteCategoryInline(5)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('editCategoryInline', () => {
    it('updates a category label and reloads', async () => {
      const deps = makeDeps()
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Renamed',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.editCategoryInline(3, 'Renamed')
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { label: 'Renamed' }, undefined)
      expect(deps.loadCategories).toHaveBeenCalled()
    })

    it('passes programIds when provided', async () => {
      const deps = makeDeps()
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Renamed',
        parent_id: null,
        program_ids: [1],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.editCategoryInline(3, 'Renamed', [1])
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(
        3,
        {
          label: 'Renamed',
          program_ids: [1],
        },
        undefined,
      )
    })
  })

  describe('toggleCategoryVisibility', () => {
    it('toggles from active to hidden', async () => {
      const cat = makeCategory({ id: 5, status: 'active' })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 5,
        label: 'Cat A',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: 'hidden',
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.toggleCategoryVisibility(5)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(5, { status: 'hidden' }, 1)
      expect(deps.loadCategories).toHaveBeenCalled()
    })

    it('updates the matching path segment via setPath updater', async () => {
      const other = makeCategory({ id: 1, label: 'Other', status: 'active', version: 3 })
      const target = makeCategory({ id: 5, label: 'Target', status: 'active', version: 1 })
      const deps = makeDeps({
        categories: [other, target],
        path: [other, target],
      })
      mockUpdateCategory.mockResolvedValue({
        id: 5,
        label: 'Target',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: 'hidden',
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.toggleCategoryVisibility(5)
      })

      expect(deps.setPath).toHaveBeenCalledTimes(1)
      const setPathCall = (deps.setPath as ReturnType<typeof vi.fn>).mock.calls[0][0]
      const newPath = setPathCall([other, target])

      expect(newPath).toEqual([other, { ...target, status: 'hidden', version: 2 }])
    })

    it('toggles from hidden to active', async () => {
      const cat = makeCategory({ id: 5, status: 'hidden' })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 5,
        label: 'Cat A',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: 'active',
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.toggleCategoryVisibility(5)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(5, { status: 'active' }, 1)
    })

    it('shows error snack on failure', async () => {
      const deps = makeDeps({ categories: [makeCategory({ id: 5 })] })
      mockUpdateCategory.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.toggleCategoryVisibility(5)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('reorderTilesFromManage', () => {
    // tileOrderingCoordinator is a module-level singleton: restore its spies
    // even when an assertion fails mid-test so stubs never leak.
    afterEach(() => {
      vi.restoreAllMocks()
    })

    it('reports each scope order to the shared coordinator', async () => {
      const deps = makeDeps()
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      const scopes = [
        { scope: null, order: [{ type: 'category' as const, id: 2 }] },
        { scope: 1, order: [{ type: 'image' as const, id: 10 }] },
      ]
      await act(async () => {
        await result.current.reorderTilesFromManage([], scopes)
      })

      expect(reportOrder).toHaveBeenCalledTimes(2)
      expect(reportOrder).toHaveBeenNthCalledWith(1, null, scopes[0].order, undefined, undefined)
      expect(reportOrder).toHaveBeenNthCalledWith(2, 1, scopes[1].order, undefined, undefined)
      expect(result.current.manageReorderScopes).toEqual([null, 1])
    })

    it('persists parent moves through the versioned category PATCH first', async () => {
      const cat = makeCategory({ id: 2, version: 7 })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 2,
        label: 'Cat',
        parent_id: 5,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 8,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
        )
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(2, { parent_id: 5 }, 7)
      expect(reportOrder).toHaveBeenCalledWith(
        5,
        [{ type: 'category', id: 2 }],
        undefined,
        undefined,
      )
    })

    it('persists refiled collections through the versioned move POST (#2099)', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1, version: 3 })
      const deps = makeDeps({
        categories: [makeCategory({ id: 1, collections: [col] }), makeCategory({ id: 2 })],
        moveCollectionApi: vi.fn().mockResolvedValue(makeCollection({ id: 7, categoryId: 2 })),
      })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.reorderTilesFromManage(
          [],
          [{ scope: 2, order: [{ type: 'collection', id: 7 }] }],
          [{ collectionId: 7, newParentId: 2 }],
        )
      })

      expect(deps.moveCollectionApi).toHaveBeenCalledWith(7, 2, 3)
      expect(reportOrder).toHaveBeenCalledWith(
        2,
        [{ type: 'collection', id: 7 }],
        undefined,
        undefined,
      )
    })

    it('shows error snack and re-throws when a collection refile fails (#2099)', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1, version: 3 })
      const deps = makeDeps({
        categories: [makeCategory({ id: 1, collections: [col] }), makeCategory({ id: 2 })],
        moveCollectionApi: vi.fn().mockRejectedValue(new Error('refile failed')),
      })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await expect(
          result.current.reorderTilesFromManage(
            [],
            [{ scope: 2, order: [{ type: 'collection', id: 7 }] }],
            [{ collectionId: 7, newParentId: 2 }],
          ),
        ).rejects.toThrow('refile failed')
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
      expect(reportOrder).not.toHaveBeenCalled()
    })

    it('carries collection moves through a deferred restriction confirmation (#2099)', async () => {
      const parent = makeCategory({ id: 5, label: 'Restricted parent', programIds: [42] })
      const cat = makeCategory({ id: 2, label: 'Cat', programIds: [] })
      const col = makeCollectionSummary({ id: 7, categoryId: 2, version: 3 })
      const filedCat = { ...cat, collections: [col] }
      const deps = makeDeps({
        categories: [parent, filedCat],
        moveCollectionApi: vi.fn().mockResolvedValue(makeCollection({ id: 7, categoryId: 5 })),
      })
      mockUpdateCategory.mockResolvedValue({
        id: 2,
        label: 'Cat',
        parent_id: 5,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
          [{ collectionId: 7, newParentId: 5 }],
        )
        await Promise.resolve()
      })
      expect(result.current.pendingMoveConfirm?.source).toBe('manage')
      void pending.catch(() => {})

      await act(async () => {
        await result.current.confirmPendingMove()
      })

      expect(deps.moveCollectionApi).toHaveBeenCalledWith(7, 5, 3)
    })

    it('shows error snack, re-throws, and skips ordering when a move fails', async () => {
      const deps = makeDeps({ categories: [makeCategory({ id: 2 })] })
      mockUpdateCategory.mockRejectedValue(new Error('move failed'))
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await expect(
          result.current.reorderTilesFromManage(
            [{ categoryId: 2, newParentId: null }],
            [{ scope: null, order: [] }],
          ),
        ).rejects.toThrow('move failed')
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
      expect(reportOrder).not.toHaveBeenCalled()
    })

    it('defers a Manage parent move behind confirmation when effective restrictions change', async () => {
      const parent = makeCategory({ id: 5, label: 'Restricted parent', programIds: [42] })
      const cat = makeCategory({ id: 2, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
        )
        await Promise.resolve()
      })

      expect(mockUpdateCategory).not.toHaveBeenCalled()
      expect(reportOrder).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm?.source).toBe('manage')
      expect(result.current.pendingMoveConfirm?.change.hasChange).toBe(true)
      void pending.catch(() => {})
    })

    it('persists a deferred Manage parent move after confirmation', async () => {
      const parent = makeCategory({ id: 5, label: 'Restricted parent', groupIds: [9] })
      const cat = makeCategory({ id: 2, label: 'Cat', groupIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 2,
        label: 'Cat',
        parent_id: 5,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
        )
        await Promise.resolve()
      })

      await act(async () => {
        await result.current.confirmPendingMove()
        await pending
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(2, { parent_id: 5 }, 1)
      expect(reportOrder).toHaveBeenCalledWith(
        5,
        [{ type: 'category', id: 2 }],
        undefined,
        undefined,
      )
      expect(result.current.pendingMoveConfirm).toBeNull()
    })

    it('rejects a deferred Manage parent move on cancellation without persisting', async () => {
      const parent = makeCategory({ id: 5, label: 'Restricted parent', programIds: [42] })
      const cat = makeCategory({ id: 2, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
        )
        await Promise.resolve()
      })
      const rejected = pending.catch((err) => err)

      act(() => {
        result.current.cancelPendingMove()
      })

      await expect(rejected).resolves.toBeInstanceOf(Error)
      expect(mockUpdateCategory).not.toHaveBeenCalled()
      expect(reportOrder).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm).toBeNull()
    })

    it('rejects a deferred Manage parent move when confirmation persistence fails', async () => {
      const parent = makeCategory({ id: 5, label: 'Restricted parent', programIds: [42] })
      const cat = makeCategory({ id: 2, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      mockUpdateCategory.mockRejectedValue(new Error('move failed'))
      const reportOrder = vi
        .spyOn(tileOrderingCoordinator, 'reportOrder')
        .mockImplementation(() => {})
      const { result } = renderHook(() => useCategoryActions(deps))

      let pending!: Promise<void>
      await act(async () => {
        pending = result.current.reorderTilesFromManage(
          [{ categoryId: 2, newParentId: 5 }],
          [{ scope: 5, order: [{ type: 'category', id: 2 }] }],
        )
        await Promise.resolve()
      })
      const rejected = pending.catch((err) => err)

      await act(async () => {
        await result.current.confirmPendingMove()
      })

      await expect(rejected).resolves.toBeInstanceOf(Error)
      expect(deps.setErrorSnack).toHaveBeenCalled()
      expect(reportOrder).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm).toBeNull()
    })
  })

  describe('handleMoveCategory', () => {
    it('moves a category and closes dialog', async () => {
      const deps = makeDeps()
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: 10,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      // Open the dialog first
      act(() => {
        result.current.handleRequestMoveCategory(makeCategory({ id: 3 }))
      })
      expect(result.current.moveCatOpen).toBe(true)
      expect(result.current.movingCategory?.id).toBe(3)

      await act(async () => {
        await result.current.handleMoveCategory(3, 10)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { parent_id: 10 }, undefined)
      expect(result.current.moveCatOpen).toBe(false)
      expect(result.current.movingCategory).toBeNull()
      expect(deps.loadCategories).toHaveBeenCalled()
    })

    it('shows error snack on failure', async () => {
      const deps = makeDeps()
      mockUpdateCategory.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleMoveCategory(3, 10)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('handleRequestMoveCategory', () => {
    it('sets movingCategory and opens dialog', () => {
      const deps = makeDeps()
      const { result } = renderHook(() => useCategoryActions(deps))
      const cat = makeCategory({ id: 7, label: 'Move Me' })

      act(() => {
        result.current.handleRequestMoveCategory(cat)
      })

      expect(result.current.movingCategory).toEqual(cat)
      expect(result.current.moveCatOpen).toBe(true)
    })
  })

  describe('handleDropImageOnCategory', () => {
    it('moves an image to a category with undo snack', async () => {
      const img = makeImage({ id: 100, categoryId: 1, name: 'Photo', version: 3 })
      const catA = makeCategory({
        id: 1,
        label: 'Source',
        images: [img],
      })
      const catB = makeCategory({ id: 2, label: 'Target' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateImage.mockResolvedValue({
        id: 100,
        name: 'Photo',
        thumb: '/thumb/100.jpg',
        tile_sources: '/tiles/100',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        version: 4,
        width: null,
        height: null,
        file_size: null,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(100, 2)
      })

      expect(mockUpdateImage).toHaveBeenCalledWith(100, { category_id: 2 }, 3)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.loadUncategorizedImages).toHaveBeenCalled()
      expect(deps.setMoveSnack).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Photo'),
        }),
      )
    })

    it('skips move when image is already in the target category', async () => {
      const img = makeImage({ id: 100, categoryId: 2 })
      const cat = makeCategory({ id: 2, label: 'Same', images: [img] })
      const deps = makeDeps({ categories: [cat] })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(100, 2)
      })

      expect(mockUpdateImage).not.toHaveBeenCalled()
    })

    it('finds uncategorized images when not in tree', async () => {
      const img = makeImage({ id: 200, categoryId: null, version: 1 })
      const catB = makeCategory({ id: 2, label: 'Target' })
      const deps = makeDeps({
        categories: [catB],
        uncategorizedImages: [img],
      })
      mockUpdateImage.mockResolvedValue({
        id: 200,
        name: 'Test Image',
        thumb: '/thumb/200.jpg',
        tile_sources: '/tiles/200',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        version: 2,
        width: null,
        height: null,
        file_size: null,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(200, 2)
      })

      expect(mockUpdateImage).toHaveBeenCalledWith(200, { category_id: 2 }, 1)
    })

    it('onUndo reverts image to previous category', async () => {
      const img = makeImage({ id: 100, categoryId: 1, name: 'Photo', version: 3 })
      const catA = makeCategory({ id: 1, label: 'Source', images: [img] })
      const catB = makeCategory({ id: 2, label: 'Target' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateImage.mockResolvedValue({
        id: 100,
        name: 'Photo',
        thumb: '/thumb/100.jpg',
        tile_sources: '/tiles/100',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        version: 4,
        width: null,
        height: null,
        file_size: null,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(100, 2)
      })

      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      expect(snackCall).not.toBeNull()
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      mockUpdateImage.mockReset()
      mockUpdateImage.mockResolvedValue({
        id: 100,
        name: 'Photo',
        thumb: '/thumb/100.jpg',
        tile_sources: '/tiles/100',
        category_id: 1,
        copyright: null,
        description: null,
        active: true,
        version: 5,
        width: null,
        height: null,
        file_size: null,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })

      await act(async () => {
        await onUndo()
      })

      expect(deps.setMoveSnack).toHaveBeenCalledWith(null)
      expect(mockUpdateImage).toHaveBeenCalledWith(100, { category_id: 1 }, 4)
      expect(deps.loadCategories).toHaveBeenCalledTimes(2)
      expect(deps.loadUncategorizedImages).toHaveBeenCalledTimes(2)
    })

    it('onUndo shows error snack when revert fails', async () => {
      const img = makeImage({ id: 100, categoryId: 1, name: 'Photo', version: 3 })
      const catA = makeCategory({ id: 1, label: 'Source', images: [img] })
      const catB = makeCategory({ id: 2, label: 'Target' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateImage.mockResolvedValue({
        id: 100,
        name: 'Photo',
        thumb: '/thumb/100.jpg',
        tile_sources: '/tiles/100',
        category_id: 2,
        copyright: null,
        description: null,
        active: true,
        version: 4,
        width: null,
        height: null,
        file_size: null,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(100, 2)
      })

      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      mockUpdateImage.mockReset()
      mockUpdateImage.mockRejectedValue(new Error('conflict'))

      await act(async () => {
        await onUndo()
      })

      expect(deps.setErrorSnack).toHaveBeenCalledWith(
        expect.stringContaining('Failed to undo move'),
      )
    })

    it('shows error snack on failure', async () => {
      const img = makeImage({ id: 100, categoryId: 1 })
      const cat = makeCategory({ id: 1, images: [img] })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateImage.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCategory(100, 2)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('handleDropCategoryOnCategory', () => {
    it('moves a category into another with undo snack', async () => {
      const child = makeCategory({ id: 3, label: 'Child' })
      const catA = makeCategory({ id: 1, label: 'Parent', children: [child] })
      const catB = makeCategory({ id: 2, label: 'New Parent' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Child',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(3, 2)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { parent_id: 2 }, 1)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.setMoveSnack).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Child'),
        }),
      )
    })

    it('onUndo reverts category to previous parent', async () => {
      const child = makeCategory({ id: 3, label: 'Child' })
      const catA = makeCategory({ id: 1, label: 'Parent', children: [child] })
      const catB = makeCategory({ id: 2, label: 'New Parent' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Child',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(3, 2)
      })

      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      expect(snackCall).not.toBeNull()
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      mockUpdateCategory.mockReset()
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Child',
        parent_id: 1,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 3,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })

      await act(async () => {
        await onUndo()
      })

      expect(deps.setMoveSnack).toHaveBeenCalledWith(null)
      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { parent_id: 1 }, 2)
      expect(deps.loadCategories).toHaveBeenCalledTimes(2)
    })

    it('onUndo shows error snack when revert fails', async () => {
      const child = makeCategory({ id: 3, label: 'Child' })
      const catA = makeCategory({ id: 1, label: 'Parent', children: [child] })
      const catB = makeCategory({ id: 2, label: 'New Parent' })
      const deps = makeDeps({ categories: [catA, catB] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Child',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(3, 2)
      })

      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      mockUpdateCategory.mockReset()
      mockUpdateCategory.mockRejectedValue(new Error('network error'))

      await act(async () => {
        await onUndo()
      })

      expect(deps.setErrorSnack).toHaveBeenCalledWith(
        expect.stringContaining('Failed to undo move'),
      )
    })

    it('shows error snack on failure', async () => {
      const deps = makeDeps({ categories: [makeCategory({ id: 1 })] })
      mockUpdateCategory.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(1, 2)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('collection moves (#1529)', () => {
    it('handleDropCollectionOnCategory files a tree collection with undo snack', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Epithelia', categoryId: 1, version: 3 })
      const catA = makeCategory({ id: 1, label: 'Source', collections: [col] })
      const catB = makeCategory({ id: 2, label: 'Target' })
      const moveCollectionApi = vi
        .fn()
        .mockResolvedValue(makeCollection({ id: 7, categoryId: 2, version: 4 }))
      const deps = makeDeps({
        categories: [catA, catB],
        moveCollectionApi,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCollectionOnCategory(7, 2)
      })

      expect(moveCollectionApi).toHaveBeenCalledWith(7, 2, 3)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.setMoveSnack).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Epithelia'),
        }),
      )
      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0] as {
        onView?: () => void
      }
      snackCall.onView?.()
      expect(deps.navigateToCategory).toHaveBeenCalledWith(2)
    })

    it('does not move an unfiled collection absent from the category tree', async () => {
      const catB = makeCategory({ id: 2, label: 'Target' })
      const moveCollectionApi = vi.fn()
      const deps = makeDeps({ categories: [catB], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCollectionOnCategory(8, 2)
      })

      expect(moveCollectionApi).not.toHaveBeenCalled()
    })

    it('no-ops when the collection is already in the target category', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 2 })
      const cat = makeCategory({ id: 2, collections: [col] })
      const moveCollectionApi = vi.fn()
      const deps = makeDeps({ categories: [cat], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCollectionOnCategory(7, 2)
      })

      expect(moveCollectionApi).not.toHaveBeenCalled()
    })

    it('dialog move to root sends categoryId null and undoes back', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Set', categoryId: 1, version: 3 })
      const catA = makeCategory({ id: 1, label: 'Source', collections: [col] })
      const moveCollectionApi = vi
        .fn()
        .mockResolvedValueOnce(makeCollection({ id: 7, categoryId: null, version: 4 }))
        .mockResolvedValueOnce(makeCollection({ id: 7, categoryId: 1, version: 5 }))
      const deps = makeDeps({ categories: [catA], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        result.current.handleRequestMoveCollection(col)
      })
      expect(result.current.moveCollectionOpen).toBe(true)
      expect(result.current.movingCollection?.id).toBe(7)

      await act(async () => {
        await result.current.handleMoveCollection(null)
      })

      expect(moveCollectionApi).toHaveBeenCalledWith(7, null, 3)
      expect(result.current.moveCollectionOpen).toBe(false)
      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      expect((snackCall as { message: string }).message).toBe('Removed “Set” from Browse')
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      await act(async () => {
        await onUndo()
      })

      // Undo re-files at the version the move response returned.
      expect(moveCollectionApi).toHaveBeenLastCalledWith(7, 1, 4)
    })

    it('moveCollectionTo reports success or the failure error so edit-dialog filing can react (#1567)', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Set', categoryId: 1, version: 3 })
      const catA = makeCategory({ id: 1, collections: [col] })
      const catB = makeCategory({ id: 2 })
      const failure = new api.ApiError(409, 'stale version')
      const moveCollectionApi = vi
        .fn()
        .mockResolvedValueOnce(makeCollection({ id: 7, categoryId: 2, version: 4 }))
        .mockRejectedValueOnce(failure)
      const deps = makeDeps({ categories: [catA, catB], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      let ok: unknown
      await act(async () => {
        ok = await result.current.moveCollectionTo(col, 2)
      })
      // Success resolves to the moved record so a save can chain its fresh
      // version (#1982).
      expect(ok).toMatchObject({ id: 7, categoryId: 2, version: 4 })

      await act(async () => {
        ok = await result.current.moveCollectionTo({ ...col, categoryId: 2 }, 1)
      })
      // The caller rethrows this so the edit dialog keeps the real message.
      expect(ok).toBe(failure)
      expect(deps.setErrorSnack).toHaveBeenCalled()
    })

    it('snackbar:false suppresses the confirmation but still surfaces move failures (#1982)', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Set', categoryId: 1, version: 3 })
      const catA = makeCategory({ id: 1, collections: [col] })
      const failure = new Error('move refused')
      const moveCollectionApi = vi
        .fn()
        .mockResolvedValueOnce(makeCollection({ id: 7, categoryId: null, version: 4 }))
        .mockRejectedValueOnce(failure)
      const deps = makeDeps({ categories: [catA], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.moveCollectionTo(col, null, { snackbar: false })
      })
      // Combined Private+unfile saves suppress the move snack entirely —
      // its category-only Undo cannot refile a Private collection.
      expect(deps.setMoveSnack).not.toHaveBeenCalled()

      let failed: unknown
      await act(async () => {
        failed = await result.current.moveCollectionTo(col, null, { snackbar: false })
      })
      // The error path is unaffected by the opt-out: the caller still gets
      // the Error to rethrow and the user still sees the failure snack.
      expect(failed).toBe(failure)
      expect(deps.setErrorSnack).toHaveBeenCalled()
    })

    it('no-ops without moveCollectionApi (flag off)', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const deps = makeDeps({ categories: [cat] })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCollectionOnCategory(7, 2)
      })

      expect(deps.setErrorSnack).not.toHaveBeenCalled()
      expect(deps.loadCategories).not.toHaveBeenCalled()
    })

    it('shows error snack on move failure', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const moveCollectionApi = vi.fn().mockRejectedValue(new Error('fail'))
      const deps = makeDeps({ categories: [cat], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCollectionOnCategory(7, 2)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })

    it('refreshes the open dialog collection from a 409 conflict record', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1, version: 3 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const moveCollectionApi = vi
        .fn()
        .mockRejectedValueOnce(
          new api.ApiError(
            409,
            'Stale version',
            makeApiCollection({ id: 7, version: 9, category_id: 1 }),
          ),
        )
        .mockResolvedValueOnce(makeCollection({ id: 7, categoryId: 2, version: 10 }))
      const deps = makeDeps({ categories: [cat], moveCollectionApi })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        result.current.handleRequestMoveCollection(col)
      })
      await act(async () => {
        await result.current.handleMoveCollection(2)
      })
      // The dialog stays open but the record it would resubmit is now fresh.
      expect(deps.setErrorSnack).toHaveBeenCalled()
      expect(result.current.moveCollectionOpen).toBe(true)
      expect(result.current.movingCollection?.version).toBe(9)

      await act(async () => {
        await result.current.handleMoveCollection(2)
      })
      expect(moveCollectionApi).toHaveBeenLastCalledWith(7, 2, 9)
    })
  })

  describe('drop image onto collection (#1530)', () => {
    const addedCollection = () =>
      makeCollection({ id: 7, name: 'Epithelia', version: 4, images: [makeImage({ id: 42 })] })

    it('adds the image, refreshes both scopes, and surfaces an undo snack', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Epithelia', categoryId: 1 })
      const img = makeImage({ id: 42, name: 'Slide B', categoryId: 1 })
      const cat = makeCategory({ id: 1, label: 'Histology', collections: [col], images: [img] })
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'added', collection: addedCollection(), addedCount: 1 })
      const removeImagesFromCollectionApi = vi.fn()
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(addImagesToCollectionApi).toHaveBeenCalledWith(7, [42], undefined)
      expect(deps.loadCategories).toHaveBeenCalled()
      expect(deps.setMoveSnack).toHaveBeenCalledWith(
        expect.objectContaining({
          message: expect.stringContaining('Epithelia'),
        }),
      )
      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0] as {
        onView?: () => void
      }
      snackCall.onView?.()
      expect(deps.openCollection).toHaveBeenCalledWith(7)
    })

    it('does not add images to an unfiled collection absent from the tree', async () => {
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'added', collection: addedCollection(), addedCount: 1 })
      const deps = makeDeps({
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(addImagesToCollectionApi).not.toHaveBeenCalled()
      expect(deps.setMoveSnack).not.toHaveBeenCalled()
    })

    it('undo removes the added member and refreshes', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'added', collection: addedCollection(), addedCount: 1 })
      const removeImagesFromCollectionApi = vi
        .fn()
        .mockResolvedValue(makeCollection({ id: 7, images: [] }))
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })
      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      await act(async () => {
        await onUndo()
      })

      // The post-add record is pinned as the removal's base so an
      // intervening membership change conflicts instead of rebasing (#1530).
      expect(removeImagesFromCollectionApi).toHaveBeenCalledWith(
        7,
        [42],
        expect.objectContaining({ id: 7, version: 4 }),
      )
    })

    it('undo failure shows an error snack', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'added', collection: addedCollection(), addedCount: 1 })
      const removeImagesFromCollectionApi = vi.fn().mockRejectedValue(new Error('fail'))
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })
      const snackCall = vi.mocked(deps.setMoveSnack).mock.calls[0][0]
      const onUndo = (snackCall as { message: string; onUndo: () => Promise<void> }).onUndo

      await act(async () => {
        await onUndo()
      })

      expect(deps.setErrorSnack).toHaveBeenCalledWith(
        expect.stringContaining('Failed to undo add to collection'),
      )
    })

    it('already-member shows an info snack and does not refresh', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Epithelia', categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'already', collection: addedCollection() })
      const setInfoSnack = vi.fn()
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
        setInfoSnack,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(setInfoSnack).toHaveBeenCalledWith(expect.stringContaining('already in "Epithelia"'))
      expect(deps.setMoveSnack).not.toHaveBeenCalled()
      expect(deps.loadCategories).not.toHaveBeenCalled()
    })

    it('full collection shows an error snack naming the synchronized cap', async () => {
      const col = makeCollectionSummary({ id: 7, name: 'Sync set', categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi
        .fn()
        .mockResolvedValue({ status: 'full', collection: addedCollection() })
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(deps.setErrorSnack).toHaveBeenCalledWith(
        expect.stringContaining('4-image limit for synchronized collections'),
      )
      expect(deps.setMoveSnack).not.toHaveBeenCalled()
    })

    it('passes the caller role and names the student sequence cap', async () => {
      const col = makeCollectionSummary({
        id: 7,
        name: 'Sequence set',
        type: 'sequence',
        categoryId: 1,
      })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi.fn().mockResolvedValue({
        status: 'full',
        collection: makeCollection({
          id: 7,
          name: 'Sequence set',
          type: 'sequence',
        }),
      })
      const deps = makeDeps({
        categories: [cat],
        currentUserRole: 'student',
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(addImagesToCollectionApi).toHaveBeenCalledWith(7, [42], 'student')
      expect(deps.setErrorSnack).toHaveBeenCalledWith(
        expect.stringContaining('20-image limit students have for sequence collections'),
      )
    })

    it('no-ops for collections the user cannot edit', async () => {
      const col = makeCollectionSummary({
        id: 7,
        categoryId: 1,
        permissions: { canEdit: false, canDelete: false, canTransfer: false, canHide: false },
      })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi.fn()
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(addImagesToCollectionApi).not.toHaveBeenCalled()
    })

    it('no-ops for unknown collections and when the APIs are absent (flag off)', async () => {
      const cat = makeCategory({ id: 1 })
      const addImagesToCollectionApi = vi.fn()
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })
      expect(addImagesToCollectionApi).not.toHaveBeenCalled()

      const flagOffDeps = makeDeps({ categories: [cat] })
      const { result: flagOff } = renderHook(() => useCategoryActions(flagOffDeps))
      await act(async () => {
        await flagOff.current.handleDropImageOnCollection(42, 7)
      })
      expect(flagOffDeps.setErrorSnack).not.toHaveBeenCalled()
    })

    it('shows error snack when the add fails', async () => {
      const col = makeCollectionSummary({ id: 7, categoryId: 1 })
      const cat = makeCategory({ id: 1, collections: [col] })
      const addImagesToCollectionApi = vi.fn().mockRejectedValue(new Error('fail'))
      const deps = makeDeps({
        categories: [cat],
        addImagesToCollectionApi,
        removeImagesFromCollectionApi: vi.fn(),
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropImageOnCollection(42, 7)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('handleSetCardImage', () => {
    it('uploads a standalone cover without rewriting category metadata', async () => {
      const deps = makeDeps({ categories: [makeCategory({ id: 5, version: 4 })] })
      const { result } = renderHook(() => useCategoryActions(deps))
      const cover = 'data:image/png;base64,cGhvdG8='
      await act(async () => result.current.handleSetCardImage(5, null, cover))
      expect(mockUpdateCategory).toHaveBeenCalledWith(5, { custom_cover: cover }, 4)
      expect(deps.loadCategories).toHaveBeenCalled()
    })

    it('sets a card image on a category', async () => {
      const cat = makeCategory({ id: 5, metadataExtra: { foo: 'bar' } })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 5,
        label: 'Cat A',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: { foo: 'bar', card_image_id: 42 },
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleSetCardImage(5, 42)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(
        5,
        {
          metadata_extra: { foo: 'bar', card_image_id: 42 },
        },
        1,
      )
      expect(deps.loadCategories).toHaveBeenCalled()
    })

    it('clears card image by passing null', async () => {
      const cat = makeCategory({ id: 5, metadataExtra: { card_image_id: 42 } })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 5,
        label: 'Cat A',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: { card_image_id: null },
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleSetCardImage(5, null)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(
        5,
        {
          metadata_extra: { card_image_id: null },
        },
        1,
      )
    })

    it('shows error snack on failure', async () => {
      const deps = makeDeps({ categories: [makeCategory({ id: 5 })] })
      mockUpdateCategory.mockRejectedValue(new Error('fail'))
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleSetCardImage(5, 42)
      })

      expect(deps.setErrorSnack).toHaveBeenCalled()
    })
  })

  describe('handleMoveCategory restriction confirmation', () => {
    it('sets pendingMoveConfirm instead of moving when restrictions change (to restricted parent)', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })

      expect(mockUpdateCategory).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm).not.toBeNull()
      expect(result.current.pendingMoveConfirm?.categoryId).toBe(3)
      expect(result.current.pendingMoveConfirm?.newParentId).toBe(2)
      expect(result.current.pendingMoveConfirm?.change.hasChange).toBe(true)
      expect(result.current.pendingMoveConfirm?.source).toBe('dialog')
    })

    it('refreshes pendingMoveConfirm when categories change while dialog is open', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      const { result, rerender } = renderHook(
        ({ hookDeps }: { hookDeps: UseCategoryActionsDeps }) => useCategoryActions(hookDeps),
        { initialProps: { hookDeps: deps } },
      )

      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })

      const refreshedParent = makeCategory({ id: 2, label: 'Renamed Parent', programIds: [7] })
      const refreshedCat = makeCategory({ id: 3, label: 'Renamed Cat', programIds: [] })
      rerender({ hookDeps: { ...deps, categories: [refreshedParent, refreshedCat] } })

      expect(result.current.pendingMoveConfirm?.categoryLabel).toBe('Renamed Cat')
      expect(result.current.pendingMoveConfirm?.destinationLabel).toBe('Renamed Parent')
      expect(result.current.pendingMoveConfirm?.change.newEffectiveProgramIds).toEqual([7])
    })

    it('refreshes pendingMoveConfirm when category changes remove the restriction diff', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      const { result, rerender } = renderHook(
        ({ hookDeps }: { hookDeps: UseCategoryActionsDeps }) => useCategoryActions(hookDeps),
        { initialProps: { hookDeps: deps } },
      )

      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })

      const unrestrictedParent = makeCategory({ id: 2, label: 'Parent', programIds: [] })
      rerender({ hookDeps: { ...deps, categories: [unrestrictedParent, cat] } })

      expect(result.current.pendingMoveConfirm?.change.hasChange).toBe(false)
      expect(result.current.pendingMoveConfirm?.change.newEffectiveProgramIds).toEqual([])
    })

    it('proceeds immediately without confirmation when restrictions are unchanged', async () => {
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: null,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleMoveCategory(3, null)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { parent_id: null }, 1)
      expect(result.current.pendingMoveConfirm).toBeNull()
    })

    it('confirmPendingMove executes the move and clears pendingMoveConfirm', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      // Trigger the pending confirm
      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })
      expect(result.current.pendingMoveConfirm).not.toBeNull()

      // Confirm
      await act(async () => {
        await result.current.confirmPendingMove()
      })

      expect(mockUpdateCategory).toHaveBeenCalled()
      // dialog-initiated: moveCatOpen is closed, no undo snack
      expect(result.current.moveCatOpen).toBe(false)
      expect(result.current.movingCategory).toBeNull()
      expect(result.current.pendingMoveConfirm).toBeNull()
    })

    it('confirmPendingMove from dialog closes the dialog, not the DnD undo snack path', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      // Open dialog first so moveCatOpen=true
      act(() => {
        result.current.handleRequestMoveCategory(cat)
      })
      expect(result.current.moveCatOpen).toBe(true)

      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })
      expect(result.current.pendingMoveConfirm?.source).toBe('dialog')

      await act(async () => {
        await result.current.confirmPendingMove()
      })

      // doMoveCategory path: dialog closed
      expect(result.current.moveCatOpen).toBe(false)
      expect(result.current.movingCategory).toBeNull()
      // DnD undo snack must NOT have fired
      expect(deps.setMoveSnack).not.toHaveBeenCalled()
    })

    it('cancelPendingMove clears pendingMoveConfirm without moving', async () => {
      const parent = makeCategory({ id: 2, label: 'Parent', programIds: [42] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [parent, cat] })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleMoveCategory(3, 2)
      })
      expect(result.current.pendingMoveConfirm).not.toBeNull()

      act(() => {
        result.current.cancelPendingMove()
      })

      expect(mockUpdateCategory).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm).toBeNull()
    })
  })

  describe('handleDropCategoryOnCategory restriction confirmation', () => {
    it('sets pendingMoveConfirm instead of moving when restrictions change', async () => {
      const target = makeCategory({ id: 2, label: 'Target', programIds: [7] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [target, cat] })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(3, 2)
      })

      expect(mockUpdateCategory).not.toHaveBeenCalled()
      expect(result.current.pendingMoveConfirm).not.toBeNull()
      expect(result.current.pendingMoveConfirm?.categoryId).toBe(3)
      expect(result.current.pendingMoveConfirm?.newParentId).toBe(2)
      expect(result.current.pendingMoveConfirm?.source).toBe('dnd')
    })

    it('proceeds immediately when restrictions are unchanged', async () => {
      const target = makeCategory({ id: 2, label: 'Target', programIds: [] })
      const cat = makeCategory({ id: 3, label: 'Cat', programIds: [] })
      const deps = makeDeps({ categories: [target, cat] })
      mockUpdateCategory.mockResolvedValue({
        id: 3,
        label: 'Cat',
        parent_id: 2,
        program_ids: [],
        group_ids: [],
        status: null,
        sort_order: 0,
        version: 2,
        metadata_extra: null,
        created_at: '',
        updated_at: '',
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      await act(async () => {
        await result.current.handleDropCategoryOnCategory(3, 2)
      })

      expect(mockUpdateCategory).toHaveBeenCalledWith(3, { parent_id: 2 }, 1)
      expect(result.current.pendingMoveConfirm).toBeNull()
    })
  })

  describe('editCategoryContext', () => {
    it('returns fallback when editNameCategory is null', () => {
      const deps = makeDeps()
      const { result } = renderHook(() => useCategoryActions(deps))

      expect(result.current.editCategoryContext).toEqual({
        siblingNames: [],
        inheritedProgramIds: [],
        inheritedGroupIds: [],
        freshLabel: '',
        freshProgramIds: [],
        freshGroupIds: [],
        freshChildren: [],
      })
    })

    it('returns sibling info for a breadcrumb category', () => {
      const catA = makeCategory({ id: 1, label: 'A', programIds: [10] })
      const catB = makeCategory({ id: 2, label: 'B', programIds: [20] })
      const deps = makeDeps({
        categories: [catA, catB],
        path: [catA],
        liveCategoryPath: [catA],
        editNameCategory: catA,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      expect(result.current.editCategoryContext.siblingNames).toEqual(['B'])
      expect(result.current.editCategoryContext.freshLabel).toBe('A')
    })

    it('reads siblings and inherited restrictions from the live ancestry after a reparent (#1587)', () => {
      const leafSnapshot = makeCategory({ id: 3, label: 'Leaf', programIds: [10] })
      const oldParent = makeCategory({ id: 1, label: 'Old', programIds: [10, 20] })
      const liveGrandchild = makeCategory({ id: 5, label: 'Grandchild', programIds: [40] })
      const liveLeaf = makeCategory({
        id: 3,
        label: 'Leaf (renamed)',
        programIds: [30],
        children: [liveGrandchild],
      })
      const newParent = makeCategory({
        id: 2,
        label: 'New',
        programIds: [30, 40],
        groupIds: [7],
        children: [liveLeaf, makeCategory({ id: 4, label: 'Sibling' })],
      })
      const deps = makeDeps({
        categories: [oldParent, newParent],
        path: [oldParent, leafSnapshot],
        liveCategoryPath: [newParent, liveLeaf],
        editNameCategory: leafSnapshot,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      expect(result.current.editCategoryContext).toEqual({
        siblingNames: ['Sibling'],
        inheritedProgramIds: [30, 40],
        inheritedGroupIds: [7],
        freshLabel: 'Leaf (renamed)',
        freshProgramIds: [30],
        freshGroupIds: [],
        freshChildren: [liveGrandchild],
      })
    })

    it('falls back to the dialog category when the breadcrumb leaf left the tree', () => {
      const leaf = makeCategory({ id: 3, label: 'Leaf', programIds: [10] })
      const deps = makeDeps({
        categories: [makeCategory({ id: 1, label: 'Other' })],
        path: [leaf],
        liveCategoryPath: [],
        editNameCategory: leaf,
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      expect(result.current.editCategoryContext).toEqual({
        siblingNames: [],
        inheritedProgramIds: [],
        inheritedGroupIds: [],
        freshLabel: 'Leaf',
        freshProgramIds: [10],
        freshGroupIds: [],
        freshChildren: [],
      })
    })

    it('returns sibling info for a child category', () => {
      const child1 = makeCategory({ id: 10, label: 'C1' })
      const child2 = makeCategory({ id: 11, label: 'C2' })
      const deps = makeDeps({
        currentCategories: [child1, child2],
        editNameCategory: child1,
        ancestorProgramIds: [5],
      })
      const { result } = renderHook(() => useCategoryActions(deps))

      expect(result.current.editCategoryContext.siblingNames).toEqual(['C2'])
      expect(result.current.editCategoryContext.inheritedProgramIds).toEqual([5])
      expect(result.current.editCategoryContext.freshLabel).toBe('C1')
    })
  })
})
