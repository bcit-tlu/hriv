import { createRef, useEffect, useState, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import App from '../src/App'
import { AuthContext, type AuthContextValue } from '../src/authContextValue'
import { MARKER_FIXTURE } from '../src/components/markerFixtures'
import type { ApiMarker, ImageItem } from '../src/types'
import type { UseShareableImageStateDeps } from '../src/useShareableImageState'
import type { ProcessingJob } from '../src/useProcessingJobs'
import {
  ApiError,
  createGroup,
  createProgram,
  deleteGroup,
  deleteProgram,
  fetchFrontendVersion,
  fetchUsers,
  fetchVersions,
  updateGroup,
  updateProgram,
  type ApiImage,
} from '../src/api'
import { makeApiCollection, makeApiCollectionSummary, makeCollection } from './helpers/fixtures'
import { resetPinnedDrawerStateForTests } from '../src/usePinnedDrawerState'

const apiMocks = vi.hoisted(() => ({
  fetchUsers: vi.fn(),
  fetchVersions: vi.fn(),
  fetchFeatures: vi.fn(),
  fetchCollections: vi.fn(),
  fetchCollectionsPaged: vi.fn(),
  fetchCollectionOwners: vi.fn(),
  fetchCollection: vi.fn(),
  fetchFrontendVersion: vi.fn(),
  fetchImageSourceInfo: vi.fn(),
  fetchImageCollections: vi.fn(),
  createProgram: vi.fn(),
  updateProgram: vi.fn(),
  deleteProgram: vi.fn(),
  fetchImage: vi.fn(),
  createGroup: vi.fn(),
  updateGroup: vi.fn(),
  deleteGroup: vi.fn(),
  convertCategoryToCollection: vi.fn(),
  convertCollectionToCategory: vi.fn(),
}))

/** Target object the Manage structure mock's collection-action buttons use. */
const structureActionMocks = vi.hoisted(() => ({
  convertTarget: null as { id: number; categoryId: number | null; version: number } | null,
}))

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  ...apiMocks,
}))

const expectEffectiveOpacity = (element: Element | null, opacity: string) => {
  expect(element).toBeInTheDocument()
  expect(window.getComputedStyle(element as Element).opacity || '1').toBe(opacity)
}

const mockImage = {
  id: 101,
  name: 'Specimen Image',
  thumb: '/thumb.jpg',
  tileSources: '/tiles.dzi',
  categoryId: 1,
  copyright: null,
  description: null,
  active: true,
  sortOrder: 0,
  version: 1,
}

const mockSecondImage = {
  ...mockImage,
  id: 102,
  name: 'Second Specimen Image',
}

let currentImagesMock = [mockImage]
let uncategorizedImagesMock: ImageItem[] = []

const mockPrograms = [
  { id: 1, name: 'Pathology', oidc_group: null, created_at: '', updated_at: '' },
]

const mockCurrentUser = {
  id: 1,
  name: 'Instructor',
  email: 'instructor@example.com',
  role: 'instructor' as const,
  program_ids: [1],
  program_names: ['Pathology'],
  group_ids: [10],
  group_names: ['Lab A2'],
}

let authState = {
  currentUser: mockCurrentUser,
  loading: false,
  login: vi.fn(),
  logout: vi.fn(),
  canManageUsers: false,
  canEditContent: true,
  canViewPeople: false,
}

const mockGroups = [
  {
    id: 10,
    name: 'Lab A2',
    description: null,
    createdByUserId: 1,
    memberIds: [],
    instructorIds: [1],
    createdAt: '',
    updatedAt: '',
  },
]

const mockCategories = [
  {
    id: 1,
    label: 'Slides',
    parentId: null,
    children: [],
    images: new Array<ImageItem>(),
    programIds: [1],
    groupIds: [10],
    status: 'active',
    sortOrder: 0,
    version: 1,
    cardImageId: null,
    metadataExtra: null,
  },
]

type MockCategory = (typeof mockCategories)[number]

const mockDeepPath: MockCategory[] = [
  {
    ...mockCategories[0],
    id: 1,
    label: 'Human Anatomy',
    parentId: null,
    programIds: [],
    groupIds: [],
  },
  {
    ...mockCategories[0],
    id: 2,
    label: 'Head Pathologies',
    parentId: 1,
    programIds: [],
    groupIds: [],
  },
  {
    ...mockCategories[0],
    id: 3,
    label: 'Intracranial Hemorrhages ICH 1',
    parentId: 2,
  },
]

let mockInitialPath: MockCategory[] = []
const realBoardNavigation = vi.hoisted(() => ({ enabled: false }))
const realOverlayPersistence = vi.hoisted(() => ({ enabled: false }))

/** Restore every shared mutable fixture; call from each suite's beforeEach. */
function resetFixtures() {
  realBoardNavigation.enabled = false
  realOverlayPersistence.enabled = false
  mockCategories[0].images = []
  // resetAllMocks drops implementations and unconsumed *Once queue entries
  // left by earlier suites, so defaults must be re-established below.
  vi.resetAllMocks()
  apiMocks.fetchUsers.mockResolvedValue([])
  apiMocks.fetchVersions.mockResolvedValue({ backend: '1.0.0', backup: '1.0.0' })
  apiMocks.fetchFeatures.mockResolvedValue({
    collections: true,
    collections_home_shelf: false,
  })
  apiMocks.fetchCollections.mockResolvedValue([])
  apiMocks.fetchCollectionsPaged.mockResolvedValue({
    items: [],
    total: 0,
    etag: null,
    notModified: false,
  })
  apiMocks.fetchCollectionOwners.mockResolvedValue([])
  apiMocks.fetchCollection.mockResolvedValue(makeApiCollection({ type: 'sequence' }))
  apiMocks.fetchFrontendVersion.mockResolvedValue({ frontend: '1.0.0' })
  apiMocks.fetchImageSourceInfo.mockResolvedValue({
    originalFilename: null,
    fileType: null,
    uploadedByName: null,
  })
  apiMocks.fetchImageCollections.mockResolvedValue([])
  apiMocks.createProgram.mockResolvedValue({})
  apiMocks.updateProgram.mockResolvedValue({})
  apiMocks.deleteProgram.mockResolvedValue(undefined)
  apiMocks.createGroup.mockResolvedValue({})
  apiMocks.updateGroup.mockResolvedValue({})
  apiMocks.deleteGroup.mockResolvedValue(undefined)
  apiMocks.convertCategoryToCollection.mockResolvedValue({})
  apiMocks.convertCollectionToCategory.mockResolvedValue({})
  structureActionMocks.convertTarget = null
  browseDataFns.refreshCategories.mockResolvedValue([])
  browseDataFns.refreshUncategorizedImages.mockResolvedValue([])
  mockImage.active = true
  mockImage.categoryId = 1
  mockImage.description = null
  mockImage.instructorNote = null
  mockSecondImage.active = true
  mockSecondImage.categoryId = 1
  mockSecondImage.description = null
  currentImagesMock = [mockImage]
  uncategorizedImagesMock = []
  authState = {
    currentUser: mockCurrentUser,
    loading: false,
    login: vi.fn(),
    logout: vi.fn(),
    canManageUsers: false,
    canEditContent: true,
    canViewPeople: false,
  }
  mockInitialPath = []
  // Drawer open/pinned state persists to localStorage — clear both layers.
  localStorage.clear()
  resetPinnedDrawerStateForTests()
  collectionsDataMocks.filters = {
    type: 'all',
    mine: false,
    owner: 'any',
    q: '',
    visibility: [],
    categoryIds: [],
    scope: [],
    hidden: null,
    adminAccess: false,
  }
  collectionsDataMocks.useRealHook = false
  visibleJobsMock = []
  processingJobsMock.rehydrateFailedJobs.mockResolvedValue(undefined)
  // Individual tests push extra programs (Radiology, Histology); restore the
  // shared fixture so the leak can't reach later tests.
  mockPrograms.splice(0, mockPrograms.length, {
    id: 1,
    name: 'Pathology',
    oidc_group: null,
    created_at: '',
    updated_at: '',
  })
  mockCategories.splice(0, mockCategories.length, {
    id: 1,
    label: 'Slides',
    parentId: null,
    children: [],
    images: [],
    programIds: [1],
    groupIds: [10],
    status: 'active',
    sortOrder: 0,
    version: 1,
    cardImageId: null,
    metadataExtra: null,
  })
}

const browseDataFns = {
  setGroups: vi.fn(),
  loadCategories: vi.fn(),
  loadUncategorizedImages: vi.fn(),
  loadPrograms: vi.fn(),
  loadGroups: vi.fn(),
  refreshCategories: vi.fn(),
  refreshUncategorizedImages: vi.fn(),
}

let visibleJobsMock: ProcessingJob[] = []

function makeFailedJob(id: number): ProcessingJob {
  return {
    id,
    filename: `broken-${id}.tiff`,
    status: 'failed',
    kind: 'image',
    origin: 'rehydrated',
    serverFailed: true,
    errorMessage: `Processing failed: reason ${id}`,
    serverProgress: 0,
    fileSize: 100,
    startedAt: Date.now(),
  }
}

const processingJobsMock = {
  getDisplayProgress: vi.fn(),
  getStatusMessage: vi.fn(),
  getUploadProgress: vi.fn(),
  getVisibleJobs: () => visibleJobsMock,
  rehydrateFailedJobs: vi.fn().mockResolvedValue(undefined),
  getReplaceUploadProgress: () => undefined,
  addProcessingJob: vi.fn(),
  handleUploadStarted: vi.fn(),
  handleUploadProgress: vi.fn(),
  handleUploadFailed: vi.fn(),
  handleProcessingStarted: vi.fn(),
  handleBulkImportStarted: vi.fn(),
  dismissJob: vi.fn(),
  startReplaceUpload: vi.fn(),
  trackReplaceProgress: vi.fn(),
  transitionReplaceToProcessing: vi.fn(),
  failReplaceUpload: vi.fn(),
  removeReplaceUpload: vi.fn(),
  cancelReplace: vi.fn(),
  resetAll: vi.fn(),
}

const shareableImageStateMock = {
  setViewportState: vi.fn(),
  setOverlays: vi.fn(),
  lockEngaged: false,
  setLockEngaged: vi.fn(),
  snackOpen: false,
  setSnackOpen: vi.fn(),
  initialViewport: undefined,
  initialOverlays: [],
  handleViewportChange: vi.fn(),
  handleOverlaysChange: vi.fn(),
  copyShareLink: vi.fn(),
  clearImage: vi.fn(),
  clearPending: vi.fn(),
  requestImageResolution: vi.fn(),
}

const userProfileMock = {
  avatarRef: createRef<HTMLButtonElement>(),
  profileOpen: false,
  setProfileOpen: vi.fn(),
  editModalOpen: false,
  setEditModalOpen: vi.fn(),
  currentApiUser: null,
  openEditProfile: vi.fn(),
  handleSaveProfile: vi.fn(),
}

const imageActionsMock = {
  imageEditOpen: false,
  setImageEditOpen: vi.fn(),
  browseEditImage: null,
  setBrowseEditImage: vi.fn(),
  selectedApiImage: null,
  browseApiImage: null,
  toggleImageVisibility: vi.fn(),
  handleSaveBrowseImage: vi.fn(),
  handleSaveViewerImage: vi.fn(),
  handleReplaceViewerImage: vi.fn(),
  handleReplaceBrowseImage: vi.fn(),
  handleDeleteViewerImage: vi.fn(),
  handleDeleteBrowseImage: vi.fn(),
}

const canvasAnnotationsMock = {
  localCanvasAnnotations: null,
  canvasAnnotations: [],
  handleCanvasAnnotationsChange: vi.fn(),
  saveCanvasAnnotations: vi.fn(),
  discardCanvasAnnotations: vi.fn(),
  canvasDraftDirty: false,
  canvasSaving: false,
  latestVersionRef: { current: null },
  latestMetadataRef: { current: null },
}

const overlayPersistenceMock = {
  selectedImageMeasurement: undefined,
  handleLockOverlays: vi.fn(),
  handleUnlockOverlays: vi.fn(),
  handleClearOverlays: vi.fn(),
}

const emitEventMock = vi.fn()
const emitSessionStartedOnceMock = vi.fn()

const categoryActionsMock = {
  moveCatOpen: false,
  setMoveCatOpen: vi.fn(),
  movingCategory: null,
  setMovingCategory: vi.fn(),
  editCategoryContext: {
    freshLabel: '',
    siblingNames: [],
    freshProgramIds: [],
    inheritedProgramIds: [],
    freshGroupIds: [],
    inheritedGroupIds: [],
    freshChildren: [],
  },
  addCategoryInline: vi.fn(),
  deleteCategoryInline: vi.fn(),
  editCategoryInline: vi.fn(),
  toggleCategoryVisibility: vi.fn(),
  reorderTilesFromManage: vi.fn(),
  manageReorderScopes: null,
  setManageReorderScopes: vi.fn(),
  handleMoveCategory: vi.fn(),
  handleRequestMoveCategory: vi.fn(),
  handleDropImageOnCategory: vi.fn(),
  handleDropCategoryOnCategory: vi.fn(),
  handleDropCollectionOnCategory: vi.fn(),
  moveCollectionOpen: false,
  setMoveCollectionOpen: vi.fn(),
  movingCollection: null,
  setMovingCollection: vi.fn(),
  handleRequestMoveCollection: vi.fn(),
  handleMoveCollection: vi.fn(),
  handleSetCardImage: vi.fn(),
}

vi.mock('../src/components/AppShell', () => ({
  default: ({
    children,
    onTabChange,
    onOpenInventory,
    onHomeClick,
    onSearchOpen,
    onOpenPrograms,
    onOpenGroups,
    logout,
    frontendVersion,
    backendVersion,
    backupVersion,
    onReportIssue,
    collectionsEnabled,
    markersEnabled,
    fillViewport,
    footerDockSlot,
  }: {
    children: ReactNode
    footerDockSlot?: ReactNode
    fillViewport?: boolean
    onTabChange: (v: string) => void
    onOpenInventory?: () => void
    onHomeClick: () => void
    onSearchOpen: () => void
    onOpenPrograms: () => void
    onOpenGroups: () => void
    logout: () => void
    frontendVersion: string | null
    backendVersion: string | null
    backupVersion: string | null
    onReportIssue: () => void
    collectionsEnabled: boolean
    markersEnabled?: boolean
  }) => (
    <div data-fill-viewport={fillViewport ? 'true' : undefined}>
      <div>
        versions: {String(frontendVersion)}/{String(backendVersion)}/{String(backupVersion)}
      </div>
      <div data-testid="shell-collections-enabled">{String(collectionsEnabled)}</div>
      {markersEnabled && <button onClick={() => onTabChange('boards')}>Shell Boards</button>}
      <button type="button" onClick={onReportIssue}>
        Shell report issue
      </button>
      <button type="button" onClick={() => onTabChange('admin')}>
        Shell tab admin
      </button>
      <button type="button" onClick={() => onTabChange('people')}>
        Shell tab people
      </button>
      <button type="button" onClick={() => onTabChange('manage')}>
        Shell tab manage
      </button>
      <button type="button" onClick={() => onTabChange('browse')}>
        Shell tab browse
      </button>
      {onOpenInventory && <button onClick={onOpenInventory}>Shell inventory</button>}
      {collectionsEnabled && (
        <button type="button" onClick={() => onTabChange('collections')}>
          Shell tab collections
        </button>
      )}
      <button type="button" onClick={onHomeClick}>
        Shell home
      </button>
      <button type="button" onClick={onSearchOpen}>
        Shell search
      </button>
      <button type="button" onClick={onOpenPrograms}>
        Shell programs
      </button>
      <button type="button" onClick={onOpenGroups}>
        Shell groups
      </button>
      <button type="button" onClick={logout}>
        Shell logout
      </button>
      {children}
      {footerDockSlot}
    </div>
  ),
}))

vi.mock('../src/components/SortableTileGrid', () => ({
  default: ({
    currentImages,
    uncategorizedImages,
    currentCategories,
    onImageClick,
    onCategoryClick,
    onCollectionClick,
    onFilesDrop,
    fileDragActive,
    onDragActiveChange,
  }: {
    currentImages: ImageItem[]
    uncategorizedImages: ImageItem[]
    currentCategories: typeof mockCategories
    onImageClick: (img: ImageItem) => void
    onCategoryClick: (category: (typeof mockCategories)[number]) => void
    onCollectionClick?: (collection: { id: number }) => void
    onFilesDrop: (files: File[]) => void
    fileDragActive: boolean
    onDragActiveChange?: (active: boolean) => void
  }) => (
    <>
      {fileDragActive && <div>File drag active</div>}
      <button
        type="button"
        onClick={() =>
          onFilesDrop([
            new File([''], 'slide.png', { type: 'image/png' }),
            new File([''], 'notes.txt', { type: 'text/plain' }),
          ])
        }
      >
        Drop files on grid
      </button>
      <button type="button" onClick={() => onDragActiveChange?.(true)}>
        Start browse drag
      </button>
      <button type="button" onClick={() => onDragActiveChange?.(false)}>
        End browse drag
      </button>
      {onCollectionClick && (
        <button type="button" onClick={() => onCollectionClick({ id: 5 })}>
          Open collection tile
        </button>
      )}
      {[...currentImages, ...uncategorizedImages].map((image, index) => (
        <button key={image.id} type="button" onClick={() => onImageClick(image)}>
          {index === 0 ? 'Open image' : `Open image ${image.id}`}
        </button>
      ))}
      {currentCategories[0] && (
        <button type="button" onClick={() => onCategoryClick(currentCategories[0])}>
          Open category
        </button>
      )}
      {currentCategories[0]?.children[0] && (
        <button type="button" onClick={() => onCategoryClick(currentCategories[0].children[0])}>
          Open child category
        </button>
      )}
    </>
  ),
}))

const imageViewerProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}))
vi.mock('../src/components/ImageViewer', () => ({
  default: function MockImageViewer(
    props: {
      imageId?: number
      onCanvasEditModeChange?: (active: boolean) => void
      onCanvasAnnotationsChange?: (annotations: unknown[]) => void
      onSaveCanvasAnnotations?: (annotations: unknown[]) => Promise<boolean>
      viewportOverlay?: ReactNode
      viewportControl?: ReactNode
      viewportControlLeft?: ReactNode
      sidePanelLinksMembership?: ReactNode
    } & Record<string, unknown>,
  ) {
    imageViewerProps.current = props
    const {
      imageId,
      onCanvasEditModeChange,
      onCanvasAnnotationsChange,
      onSaveCanvasAnnotations,
      viewportOverlay,
      viewportControl,
      viewportControlLeft,
      sidePanelLinksMembership,
    } = props
    const [internalEditMode, setInternalEditMode] = useState(false)
    return (
      // The info-drawer card portals into `.openseadragon-container` —
      // carry the class so the portal lands inside this stub.
      <div className="openseadragon-container">
        {viewportControlLeft}
        {viewportControl}
        {viewportOverlay}
        {sidePanelLinksMembership}
        Image Viewer {String(imageId)} / internal edit: {String(internalEditMode)}
        <button
          type="button"
          onClick={() => {
            setInternalEditMode(true)
            onCanvasEditModeChange?.(true)
          }}
        >
          Enter canvas edit
        </button>
        <button
          type="button"
          onClick={() => {
            setInternalEditMode(false)
            onCanvasEditModeChange?.(false)
          }}
        >
          Exit canvas edit
        </button>
        <button type="button" onClick={() => onCanvasAnnotationsChange?.([])}>
          Change canvas annotations
        </button>
        <button type="button" onClick={() => void onSaveCanvasAnnotations?.([])}>
          Start canvas save
        </button>
      </div>
    )
  },
}))

vi.mock('../src/components/ManageCategoriesDialog', () => ({
  default: ({
    onReorderComplete,
    onDragActiveChange,
    onConvertCategoryToCollection,
    onConvertCollectionToPersonal,
    onConvertCollectionToCategory,
    onDeleteCollection,
  }: {
    onReorderComplete: () => Promise<void>
    onDragActiveChange?: (active: boolean) => void
    onConvertCategoryToCollection?: (categoryId: number) => Promise<void>
    onConvertCollectionToPersonal?: () => void
    onConvertCollectionToCategory?: (collection: {
      id: number
      categoryId: number | null
      version: number
    }) => Promise<void>
    onDeleteCollection?: (collection: {
      id: number
      categoryId: number | null
      version: number
    }) => Promise<void>
  }) => (
    <>
      <button type="button" onClick={() => void onReorderComplete()}>
        Manage reorder complete
      </button>
      <button type="button" onClick={() => onDragActiveChange?.(true)}>
        Start manage drag
      </button>
      <button type="button" onClick={() => onDragActiveChange?.(false)}>
        End manage drag
      </button>
      <button type="button" onClick={() => void onConvertCategoryToCollection?.(3)}>
        Convert category to collection
      </button>
      {onConvertCollectionToPersonal && (
        <button type="button">Convert to personal collection</button>
      )}
      <button
        type="button"
        onClick={() =>
          structureActionMocks.convertTarget != null &&
          void onConvertCollectionToCategory?.(structureActionMocks.convertTarget)
        }
      >
        Convert collection to category
      </button>
      <button
        type="button"
        onClick={() =>
          structureActionMocks.convertTarget != null &&
          void onDeleteCollection?.(structureActionMocks.convertTarget)
        }
      >
        Delete collection in structure
      </button>
    </>
  ),
}))
vi.mock('../src/components/AdminPage', () => ({
  default: ({
    onOpenOrphanedCollections,
    onOpenCollection,
  }: {
    onOpenOrphanedCollections?: () => void
    onOpenCollection?: (id: number, opts?: { adminAccess?: boolean }) => void
  }) => (
    <div data-testid="admin-page">
      <button type="button" onClick={onOpenOrphanedCollections}>
        Review ownerless collections
      </button>
      <button type="button" onClick={() => onOpenCollection?.(11, { adminAccess: true })}>
        Open orphan with opt-in
      </button>
    </div>
  ),
}))
vi.mock('../src/components/PeoplePage', () => ({
  default: ({ readOnly }: { readOnly?: boolean }) => (
    <div data-testid="people-page" data-readonly={String(readOnly)} />
  ),
}))
const collectionsPageProps = vi.hoisted(() => ({
  current: null as Record<string, unknown> | null,
}))
vi.mock('../src/components/CollectionsPage', () => ({
  default: (props: Record<string, unknown>) => {
    collectionsPageProps.current = props
    const {
      selectedCollectionId,
      selectedCollectionItemId,
      onOpenCollection,
      onCloseCollection,
      onOpenImage,
      onSelectCollectionItem,
    } = props as {
      selectedCollectionId: number | null
      selectedCollectionItemId: number | null
      onOpenCollection: (id: number) => void
      onCloseCollection: () => void
      onOpenImage: (image: typeof mockImage) => void
      onSelectCollectionItem: (imageId: number) => void
    }
    return (
      <div
        data-testid="collections-page"
        data-selected={String(selectedCollectionId)}
        data-item={String(selectedCollectionItemId)}
      >
        <button type="button" onClick={() => onOpenCollection(5)}>
          Open collection 5
        </button>
        <button type="button" onClick={onCloseCollection}>
          Close collection
        </button>
        <button type="button" onClick={() => onOpenImage(mockImage)}>
          Open collection image
        </button>
        <button type="button" onClick={() => onSelectCollectionItem(99)}>
          Select item 99
        </button>
      </div>
    )
  },
}))
const collectionsDataMocks = vi.hoisted(() => ({
  create: vi.fn(),
  transfer: vi.fn(),
  move: vi.fn(),
  saveOwners: vi.fn(),
  setHidden: vi.fn(),
  renewCollectionImage: vi.fn(),
  filters: {
    type: 'all' as string,
    mine: false,
    owner: 'any' as string,
    q: '',
    visibility: [] as string[],
    categoryIds: [] as number[],
    scope: [] as string[],
    hidden: null as boolean | null,
    adminAccess: false,
  },
  setFilters: vi.fn(),
  useRealHook: false,
}))
vi.mock('../src/useCollectionsData', async () => {
  const actual = await vi.importActual<typeof import('../src/useCollectionsData')>(
    '../src/useCollectionsData',
  )
  return {
    ...actual,
    useCollectionsData: (options: Parameters<typeof actual.useCollectionsData>[0]) => {
      const realData = actual.useCollectionsData({
        ...options,
        enabled: collectionsDataMocks.useRealHook && options.enabled,
      })
      if (collectionsDataMocks.useRealHook) return realData
      return {
        collections: [],
        loading: false,
        error: null,
        filters: collectionsDataMocks.filters,
        setFilters: collectionsDataMocks.setFilters,
        ownerOptions: [],
        // Server-side sort/page surface (#1631) — stubbed the same way the
        // rest of the hook is so the Collections page wiring renders.
        total: 0,
        sort: { key: 'updated', direction: 'desc' },
        setSort: vi.fn(),
        page: 0,
        setPage: vi.fn(),
        pageSize: 25,
        setPageSize: vi.fn(),
        listMode: 'paged',
        reload: vi.fn(),
        detail: null,
        detailLoading: false,
        detailError: null,
        loadCollection: vi.fn(),
        create: collectionsDataMocks.create,
        update: vi.fn(),
        remove: vi.fn(),
        reorderImages: vi.fn(),
        saveViewport: vi.fn(),
        transfer: collectionsDataMocks.transfer,
        saveOwners: collectionsDataMocks.saveOwners,
        move: collectionsDataMocks.move,
        setHidden: collectionsDataMocks.setHidden,
        setCoverImage: vi.fn(),
        // App routes adds/removes through the data hook now (#1566) — delegate
        // to the same spy so the assertions below still observe the payload.
        addImages: (id: number, imageIds: number[], role?: string) =>
          role == null
            ? addToCollectionMocks.addImagesToCollection(id, imageIds)
            : addToCollectionMocks.addImagesToCollection(id, imageIds, role),
        removeImages: vi.fn(),
        renewCollectionImage: collectionsDataMocks.renewCollectionImage,
      }
    },
  }
})
vi.mock('../src/components/ManagePage', () => ({ default: () => null }))
vi.mock('../src/components/BoardsPage', () => ({
  default: ({
    enabled,
    boardId,
    onSelectBoard,
    onOpenMarker,
  }: {
    enabled: boolean
    boardId: number | null
    onSelectBoard: (id: number) => void
    onOpenMarker: (item: ApiMarker) => void
  }) =>
    enabled ? (
      <div data-testid="boards-page" data-board={String(boardId)}>
        <button onClick={() => onSelectBoard(5)}>Select Board</button>
        <button onClick={() => onOpenMarker({ ...MARKER_FIXTURE, image_id: 101, rotation: 90 })}>
          Open saved view
        </button>
      </div>
    ) : null,
}))
vi.mock('../src/components/BoardDialog', () => ({
  default: ({
    boardId,
    container,
    onClose,
    onOpenMarker,
    onManage,
    onChanged,
  }: {
    boardId: number | null
    container?: HTMLElement | null
    onClose: () => void
    onOpenMarker: (item: ApiMarker) => void
    onManage?: () => void
    onChanged?: () => void
  }) =>
    boardId != null ? (
      <div
        data-testid="board-dialog"
        data-board={String(boardId)}
        data-container={container ? 'viewer' : 'none'}
      >
        <button onClick={onClose}>Close Board dialog</button>
        <button onClick={() => onManage?.()}>Manage Board dialog</button>
        <button onClick={() => onChanged?.()}>Trigger Board change</button>
        <button onClick={() => onOpenMarker({ ...MARKER_FIXTURE, image_id: 101, rotation: 90 })}>
          Open dialog saved view
        </button>
        <button
          onClick={() =>
            onOpenMarker({
              ...MARKER_FIXTURE,
              id: 8,
              image_id: 101,
              x: 0.7,
              y: 0.6,
              zoom: 4,
              rotation: 45,
            })
          }
        >
          Open dialog other view
        </button>
      </div>
    ) : null,
}))
const addToCollectionMocks = vi.hoisted(() => ({
  addImagesToCollection: vi.fn(),
  createCollectionWithImages: vi.fn(),
}))
const searchCollectionMocks = vi.hoisted(() => ({
  collections: [] as { id: number; name: string }[],
}))
vi.mock('../src/useAddToCollection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/useAddToCollection')>()),
  ...addToCollectionMocks,
  useEditableCollections: () => ({ collections: [], loading: false, error: null, reload: vi.fn() }),
  useVisibleCollections: (enabled: boolean) => ({
    collections: enabled ? searchCollectionMocks.collections : [],
    loading: false,
    error: null,
    reload: vi.fn(),
  }),
}))
vi.mock('../src/components/AddToCollectionDialog', () => ({
  default: ({
    open,
    imageIds,
    onClose,
    onAdd,
    onCreate,
  }: {
    open: boolean
    imageIds: number[]
    onClose: () => void
    onAdd: (collection: { id: number; name: string }) => Promise<boolean>
    onCreate: (values: unknown) => Promise<void>
  }) =>
    open ? (
      <div data-testid="add-to-collection-dialog" data-image-ids={imageIds.join(',')}>
        <button
          type="button"
          onClick={() => {
            void onAdd({ id: 9, name: 'Skull set' }).then((done) => {
              if (done) onClose()
            })
          }}
        >
          Pick collection
        </button>
        <button
          type="button"
          onClick={() => {
            void onCreate({ name: 'Fresh' })
              .then(onClose)
              .catch(() => undefined)
          }}
        >
          Create collection
        </button>
        <button type="button" onClick={onClose}>
          Close add dialog
        </button>
      </div>
    ) : null,
}))
vi.mock('../src/components/LoginScreen', () => ({ default: () => null }))
vi.mock('../src/components/EditImageModal', () => ({ default: () => null }))
vi.mock('../src/components/ProgramManagementModal', () => ({
  default: ({
    open,
    onAdd,
    onEdit,
    onDelete,
  }: {
    open: boolean
    onAdd: (name: string, oidcGroup: string | null) => Promise<void>
    onEdit: (id: number, name: string, oidcGroup: string | null) => Promise<void>
    onDelete: (id: number) => Promise<void>
  }) =>
    open ? (
      <div>
        <button type="button" onClick={() => void onAdd('New Program', null)}>
          Modal add program
        </button>
        <button type="button" onClick={() => void onEdit(1, 'Renamed Program', 'oidc-grp')}>
          Modal edit program
        </button>
        <button type="button" onClick={() => void onDelete(1)}>
          Modal delete program
        </button>
      </div>
    ) : null,
}))
vi.mock('../src/components/GroupManagementModal', () => ({
  default: ({
    open,
    onAdd,
    onEdit,
    onDelete,
  }: {
    open: boolean
    onAdd: (name: string, description: string | null) => Promise<void>
    onEdit: (id: number, name: string, description: string | null) => Promise<void>
    onDelete: (id: number) => Promise<void>
  }) =>
    open ? (
      <div>
        {/* Group handlers rethrow (the real modal surfaces the error); swallow here */}
        <button type="button" onClick={() => void onAdd('New Group', null).catch(() => {})}>
          Modal add group
        </button>
        <button
          type="button"
          onClick={() => void onEdit(10, 'Renamed Group', 'desc').catch(() => {})}
        >
          Modal edit group
        </button>
        <button type="button" onClick={() => void onDelete(10).catch(() => {})}>
          Modal delete group
        </button>
      </div>
    ) : null,
}))
vi.mock('../src/components/ReportIssueModal', () => ({
  default: ({ open, frontendVersion }: { open: boolean; frontendVersion?: string | null }) =>
    open ? <div>report issue frontend version: {String(frontendVersion)}</div> : null,
}))
vi.mock('../src/observability', () => ({
  emitEvent: (...args: unknown[]) => emitEventMock(...args),
  emitSessionStartedOnce: (...args: unknown[]) => emitSessionStartedOnceMock(...args),
  setTelemetryPage: vi.fn(),
}))
vi.mock('../src/components/SearchModal', () => ({
  default: ({
    open,
    users,
    collections,
    onClose,
    onSelectImage,
    onSelectCollection,
    onSelectCategory,
    onAddImagesToCollection,
  }: {
    open: boolean
    users: unknown[]
    collections?: { id: number; name: string }[]
    onClose: () => void
    onSelectImage: (image: typeof mockSecondImage, categoryPath: typeof mockCategories) => void
    onSelectCollection?: (collectionId: number) => void
    onSelectCategory?: (categoryPath: typeof mockCategories) => void
    onAddImagesToCollection?: (images: { id: number }[]) => void
  }) => (
    <>
      {open && <div>search users: {users.length}</div>}
      {open && <div data-testid="search-collection-count">{collections?.length ?? 0}</div>}
      <button type="button" onClick={onClose}>
        Close search
      </button>
      <button type="button" onClick={() => onSelectImage(mockSecondImage, mockCategories)}>
        Select second image from search
      </button>
      <button type="button" onClick={() => onSelectCollection?.(5)}>
        Select collection 5
      </button>
      <button type="button" onClick={() => onSelectCategory?.(mockCategories)}>
        Select category from search
      </button>
      <button type="button" onClick={() => onAddImagesToCollection?.([{ id: 10 }, { id: 11 }])}>
        Add selected images to collection
      </button>
    </>
  ),
}))
vi.mock('../src/components/UploadImageModal', () => ({ default: () => null }))
vi.mock('../src/components/MoveCategoryDialog', () => ({ default: () => null }))
vi.mock('../src/components/AddCategoryDialog', () => ({ default: () => null }))
vi.mock('../src/components/EditCategoryDialog', () => ({ default: () => null }))
vi.mock('../src/components/AddEditPersonModal', () => ({ default: () => null }))

vi.mock('../src/useAuth', () => ({
  useAuth: () => authState,
}))

vi.mock('../src/useColorMode', () => ({
  useColorMode: () => ({ mode: 'light' }),
}))

// The real hook commits a new top-level array whenever the tree changes;
// mirror that so tests can simulate a background refresh by mutating
// mockCategories and re-rendering (#1590 path reconciliation is gated on
// the tree commit, not on `path` alone).
let mockCategoriesStable: { signature: string; value: MockCategory[] } | null = null
function stableMockCategories(): MockCategory[] {
  const signature = JSON.stringify(mockCategories)
  if (mockCategoriesStable == null || mockCategoriesStable.signature !== signature) {
    // Snapshot, not a shallow copy — `value` must not share element refs with
    // `mockCategories`: resetFixtures mutates `.images` in place then splices
    // out the element, and a signature collision would otherwise serve the
    // stale (emptied) object.
    mockCategoriesStable = { signature, value: JSON.parse(signature) as MockCategory[] }
  }
  return mockCategoriesStable.value
}

vi.mock('../src/useBrowseData', async () => {
  const { narrowGroupIds, narrowProgramIds } =
    await vi.importActual<typeof import('../src/categoryUtils')>('../src/categoryUtils')
  const { findLiveCategoryPath } =
    await vi.importActual<typeof import('../src/treeUtils')>('../src/treeUtils')
  return {
    // Mirror the hook: resolve the leaf's live ancestry in the mock tree.
    useBrowseData: ({ path }: { path: MockCategory[] }) => {
      const liveCategoryPath = findLiveCategoryPath(mockCategories, path)
      return {
        categories: stableMockCategories(),
        categoriesLoading: false,
        setCategories: vi.fn(),
        uncategorizedImages: uncategorizedImagesMock,
        uncategorizedLoaded: true,
        setUncategorizedImages: vi.fn(),
        currentCollections: [],
        programs: mockPrograms,
        groups: mockGroups,
        ...browseDataFns,
        currentImages: currentImagesMock,
        liveCategoryPath,
        ancestorProgramIds: path.length > 0 ? narrowProgramIds(liveCategoryPath) : [1],
        ancestorGroupIds: path.length > 0 ? narrowGroupIds(liveCategoryPath) : [10],
        currentCategories: mockCategories,
      }
    },
  }
})

const pushNavStateMock = vi.fn()
const replaceNavStateMock = vi.fn()
let popStateHandler:
  | ((
      page: string,
      catIds: number[],
      imageId: number | null,
      traversal?: { collectionFromBrowse?: boolean },
    ) => boolean)
  | null = null

vi.mock('../src/useNavigationHistory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/useNavigationHistory')>()
  return {
    ...actual,
    useNavigationHistory: (
      onPopState: (
        page: string,
        catIds: number[],
        imageId: number | null,
        traversal?: { collectionFromBrowse?: boolean },
      ) => boolean,
    ) => {
      if (realBoardNavigation.enabled) return actual.useNavigationHistory(onPopState)
      popStateHandler = onPopState
      return {
        pushNavState: pushNavStateMock,
        replaceNavState: replaceNavStateMock,
        replayPopState: vi.fn(),
      }
    },
    buildNavHistoryState: (...args: Parameters<typeof actual.buildNavHistoryState>) =>
      realBoardNavigation.enabled ? actual.buildNavHistoryState(...args) : undefined,
  }
})

vi.mock('../src/useProcessingJobs', () => ({
  useProcessingJobs: () => processingJobsMock,
  MAX_REHYDRATED_FAILURES: 20,
  FAILURE_COLLAPSE_THRESHOLD: 5,
}))

vi.mock('../src/useShareableImageState', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/useShareableImageState')>()
  return {
    ...actual,
    useShareableImageState: (deps: UseShareableImageStateDeps) => {
      const { setPath } = deps
      useEffect(() => {
        if (!realBoardNavigation.enabled && mockInitialPath.length > 0) {
          setPath(mockInitialPath)
        }
      }, [setPath])
      if (realBoardNavigation.enabled) return actual.useShareableImageState(deps)
      return shareableImageStateMock
    },
  }
})

vi.mock('../src/useUserProfile', () => ({
  useUserProfile: () => userProfileMock,
}))

vi.mock('../src/useImageActions', () => ({
  useImageActions: () => imageActionsMock,
}))

vi.mock('../src/useCanvasAnnotations', () => ({
  useCanvasAnnotations: () => canvasAnnotationsMock,
}))

vi.mock('../src/useOverlayPersistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/useOverlayPersistence')>()
  return {
    useOverlayPersistence: (deps: Parameters<typeof actual.useOverlayPersistence>[0]) =>
      realOverlayPersistence.enabled ? actual.useOverlayPersistence(deps) : overlayPersistenceMock,
  }
})

vi.mock('../src/useCategoryActions', () => ({
  useCategoryActions: () => categoryActionsMock,
}))

describe('Browse image edge navigation', () => {
  const thirdImage = { ...mockImage, id: 103, name: 'Third Specimen Image', sortOrder: 3 }

  beforeEach(() => {
    resetFixtures()
    canvasAnnotationsMock.canvasDraftDirty = false
    canvasAnnotationsMock.canvasSaving = false
    canvasAnnotationsMock.discardCanvasAnnotations.mockReset()
    mockInitialPath = mockCategories
  })

  afterEach(() => {
    window.history.replaceState({}, '', '/')
  })

  function setCategoryImages() {
    currentImagesMock = [thirdImage, { ...mockSecondImage, sortOrder: 1 }, mockImage]
    mockCategories[0].images = currentImagesMock
  }

  it('steps only through category images in tile order, with disabled ends and no wrap', () => {
    setCategoryImages()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))

    expect(screen.getByRole('button', { name: 'Previous image' })).toBeDisabled()
    const handoffKey = imageViewerProps.current?.fullScreenHandoffKey
    expect(handoffKey).toBe('browse:1')

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(imageViewerProps.current?.fullScreenHandoffKey).toBe(handoffKey)
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [1], 102)

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(103)
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled()
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(imageViewerProps.current?.imageId).toBe(103)

    fireEvent.click(screen.getByRole('button', { name: 'Previous image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
    fireEvent.keyDown(document.body, { key: 'ArrowLeft' })
    expect(imageViewerProps.current?.imageId).toBe(101)
  })

  it('steps with arrow keys independently of collections and markers flags', () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false, markers: false })
    setCategoryImages()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [1], 102)
  })

  it('leaves arrow keys to the viewer for a category containing only one image', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.queryByRole('button', { name: 'Previous image' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Next image' })).not.toBeInTheDocument()
    expect(fireEvent.keyDown(document.body, { key: 'ArrowRight' })).toBe(true)
    expect(imageViewerProps.current?.imageId).toBe(101)
  })

  it('steps through uncategorized images at root, not images in categories', () => {
    mockInitialPath = []
    currentImagesMock = []
    uncategorizedImagesMock = [
      { ...mockImage, categoryId: null },
      { ...mockSecondImage, categoryId: null, sortOrder: 1 },
    ]
    mockCategories[0].images = [thirdImage]
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(imageViewerProps.current?.fullScreenHandoffKey).toBe('browse:root')
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled()
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [], 102)
  })

  it('removes navigation if a refresh removes the open image from its siblings', () => {
    setCategoryImages()
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    currentImagesMock = currentImagesMock.filter((image) => image.id !== 101)
    rerender(<App />)
    expect(screen.queryByRole('button', { name: 'Next image' })).not.toBeInTheDocument()
    expect(fireEvent.keyDown(document.body, { key: 'ArrowRight' })).toBe(true)
  })

  it('uses the existing discard guard before stepping away from an annotation draft', async () => {
    setCategoryImages()
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    canvasAnnotationsMock.canvasDraftDirty = true
    rerender(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(screen.getByRole('dialog', { name: 'Discard annotation changes?' })).toBeInTheDocument()
    expect(imageViewerProps.current?.imageId).toBe(101)
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))
    expect(imageViewerProps.current?.imageId).toBe(101)
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Discard annotation changes?' }),
      ).not.toBeInTheDocument(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }))
    expect(canvasAnnotationsMock.discardCanvasAnnotations).toHaveBeenCalledOnce()
    expect(imageViewerProps.current?.imageId).toBe(102)
  })

  it('keeps hidden siblings returned to curators in the navigation order', () => {
    currentImagesMock = [mockImage, { ...mockSecondImage, active: false }]
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
  })

  it('steps only through the student grid list without fetching other images', () => {
    authState.currentUser = { ...mockCurrentUser, role: 'student' }
    authState.canEditContent = false
    currentImagesMock = [mockImage, thirdImage]
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    apiMocks.fetchImage.mockClear()
    fireEvent.keyDown(document.body, { key: 'ArrowRight' })
    expect(imageViewerProps.current?.imageId).toBe(103)
    expect(screen.getByRole('button', { name: 'Next image' })).toBeDisabled()
    expect(apiMocks.fetchImage).not.toHaveBeenCalled()
  })

  it('does not navigate on another page', () => {
    setCategoryImages()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab manage' }))
    expect(screen.queryByRole('button', { name: 'Next image' })).not.toBeInTheDocument()
    pushNavStateMock.mockClear()
    expect(fireEvent.keyDown(document.body, { key: 'ArrowRight' })).toBe(true)
    expect(pushNavStateMock).not.toHaveBeenCalled()
  })

  it('pushes the image URL per step so browser Back restores the previous image', async () => {
    realBoardNavigation.enabled = true
    setCategoryImages()
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    expect(new URLSearchParams(window.location.search).get('image')).toBe('101')
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(new URLSearchParams(window.location.search).get('image')).toBe('102')

    act(() => window.history.back())
    await waitFor(() => expect(imageViewerProps.current?.imageId).toBe(101))
    expect(new URLSearchParams(window.location.search).get('image')).toBe('101')
  })

  it('starts the next image fitted with its own saved rectangles and restores the previous view on Back', async () => {
    realBoardNavigation.enabled = true
    const savedRectangle = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    const selectedRectangle = { x: 0.5, y: 0.6, w: 0.1, h: 0.2 }
    const viewport = { x: 0.35, y: 0.45, zoom: 2.5, rotation: 90 }
    currentImagesMock = [
      mockImage,
      { ...mockSecondImage, metadataExtra: { locked_overlays: [savedRectangle] } },
    ]
    mockCategories[0].images = currentImagesMock
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    act(() => {
      ;(imageViewerProps.current?.onViewportChange as (value: typeof viewport) => void)(viewport)
      ;(
        imageViewerProps.current?.onOverlaysChange as (value: (typeof selectedRectangle)[]) => void
      )([selectedRectangle])
    })
    const previousUrl = window.location.search
    expect(new URLSearchParams(previousUrl).get('zoom')).toBe('2.5000')
    expect(new URLSearchParams(previousUrl).get('ov0')).not.toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(imageViewerProps.current?.initialViewport).toBeUndefined()
    expect(imageViewerProps.current?.initialOverlays).toEqual([savedRectangle])
    const nextParams = new URLSearchParams(window.location.search)
    expect(nextParams.get('image')).toBe('102')
    expect(nextParams.has('zoom')).toBe(false)
    expect(nextParams.has('ov0')).toBe(false)

    act(() => window.history.back())
    await waitFor(() => expect(imageViewerProps.current?.imageId).toBe(101))
    expect(window.location.search).toBe(previousUrl)
    expect(imageViewerProps.current?.initialViewport).toEqual(viewport)
    expect(imageViewerProps.current?.initialOverlays).toEqual([selectedRectangle])
  })

  it('locks the next image’s saved rectangles after unlocking the previous image', () => {
    realBoardNavigation.enabled = true
    realOverlayPersistence.enabled = true
    const firstRect = { x: 0.1, y: 0.2, w: 0.3, h: 0.4 }
    const secondRect = { x: 0.5, y: 0.6, w: 0.1, h: 0.2 }
    currentImagesMock = [
      { ...mockImage, metadataExtra: { locked_overlays: [firstRect] } },
      { ...mockSecondImage, metadataExtra: { locked_overlays: [secondRect] } },
    ]
    mockCategories[0].images = currentImagesMock
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(imageViewerProps.current?.overlaysLocked).toBe(true)
    act(() => (imageViewerProps.current?.onUnlockOverlays as () => void)())
    expect(imageViewerProps.current?.overlaysLocked).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(imageViewerProps.current?.initialOverlays).toEqual([secondRect])
    expect(imageViewerProps.current?.overlaysLocked).toBe(true)
  })

  it('keeps the active view and edits when a step is cancelled, then resets only after discard', async () => {
    realBoardNavigation.enabled = true
    setCategoryImages()
    const { rerender } = render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image 101' }))
    const viewport = { x: 0.35, y: 0.45, zoom: 2.5, rotation: 0 }
    const rectangle = { x: 0.5, y: 0.6, w: 0.1, h: 0.2 }
    act(() => {
      ;(imageViewerProps.current?.onViewportChange as (value: typeof viewport) => void)(viewport)
      ;(imageViewerProps.current?.onOverlaysChange as (value: (typeof rectangle)[]) => void)([
        rectangle,
      ])
    })
    const previousUrl = window.location.search
    canvasAnnotationsMock.canvasDraftDirty = true
    rerender(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))
    expect(imageViewerProps.current?.imageId).toBe(101)
    expect(window.location.search).toBe(previousUrl)
    expect(canvasAnnotationsMock.discardCanvasAnnotations).not.toHaveBeenCalled()

    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Discard annotation changes?' }),
      ).not.toBeInTheDocument(),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Next image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }))
    expect(canvasAnnotationsMock.discardCanvasAnnotations).toHaveBeenCalledOnce()
    expect(imageViewerProps.current?.imageId).toBe(102)
    expect(imageViewerProps.current?.initialViewport).toBeUndefined()
    expect(imageViewerProps.current?.initialOverlays).toEqual([])
  })
})

describe('App breadcrumbs', () => {
  beforeEach(() => {
    resetFixtures()
    canvasAnnotationsMock.canvasDraftDirty = false
    canvasAnnotationsMock.canvasSaving = false
    canvasAnnotationsMock.handleCanvasAnnotationsChange.mockReset()
    canvasAnnotationsMock.handleCanvasAnnotationsChange.mockReturnValue(false)
    canvasAnnotationsMock.saveCanvasAnnotations.mockReset()
    canvasAnnotationsMock.saveCanvasAnnotations.mockResolvedValue(true)
    canvasAnnotationsMock.discardCanvasAnnotations.mockReset()
  })

  it('confirms before logging out with a dirty canvas draft', () => {
    canvasAnnotationsMock.canvasDraftDirty = true
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell logout', hidden: true }))
    const dialog = screen.getByRole('dialog', { name: 'Discard annotation changes?' })
    expect(dialog).toHaveAccessibleDescription('Your unsaved annotation changes will be lost.')
    expect(authState.logout).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))
    expect(authState.logout).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Shell logout', hidden: true }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }))
    expect(canvasAnnotationsMock.discardCanvasAnnotations).toHaveBeenCalledOnce()
    expect(authState.logout).toHaveBeenCalledOnce()
  })

  // #1863 — the sequence viewer registers its edit draft on the shared
  // `canvasDraftRef` handle; the same dialog/guards then cover collection
  // item switches and collection close.
  async function openCollectionsPage() {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Shell tab collections' }))
    expect(await screen.findByTestId('collections-page')).toBeInTheDocument()
  }
  function registerCollectionDraft(draft: { dirty: boolean; saving?: boolean }) {
    const ref = collectionsPageProps.current?.canvasDraftRef as
      { current: { dirty: boolean; saving: boolean; discard: () => void } | null } | undefined
    expect(ref, 'canvasDraftRef prop').toBeTruthy()
    ref!.current = { dirty: draft.dirty, saving: draft.saving ?? false, discard: vi.fn() }
    return ref!.current!
  }

  it('passes the annotation gate and shared draft handle to the collections page', async () => {
    await openCollectionsPage()
    // The App-level user is an instructor → canEditContent.
    expect(collectionsPageProps.current!.canAnnotateImages).toBe(true)
    expect(collectionsPageProps.current!.canvasDraftRef).toBeTruthy()
  })

  it('confirms before switching collection items with a dirty collection draft', async () => {
    await openCollectionsPage()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    const handle = registerCollectionDraft({ dirty: true })

    fireEvent.click(screen.getByRole('button', { name: 'Select item 99' }))
    const dialog = screen.getByRole('dialog', { name: 'Discard annotation changes?' })
    expect(dialog).toHaveAccessibleDescription('Your unsaved annotation changes will be lost.')
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')

    // Keep Editing cancels the switch and stays on the current member.
    fireEvent.click(screen.getByRole('button', { name: 'Keep Editing' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')

    // Retry → Discard Changes runs the registered discard and switches.
    fireEvent.click(await screen.findByRole('button', { name: 'Select item 99' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }))
    expect(handle.discard).toHaveBeenCalledOnce()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')
  })

  it('confirms before closing the collection with a dirty draft', async () => {
    await openCollectionsPage()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    registerCollectionDraft({ dirty: true })

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(screen.getByRole('dialog', { name: 'Discard annotation changes?' })).toBeInTheDocument()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')

    fireEvent.click(screen.getByRole('button', { name: 'Discard Changes' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('renews the browse caches when a collection member is saved', async () => {
    await openCollectionsPage()
    const onCollectionImageRenewed = collectionsPageProps.current?.onCollectionImageRenewed as (
      collectionId: number,
      image: ApiImage,
    ) => void
    expect(onCollectionImageRenewed).toBeTypeOf('function')

    // Open the same image in the regular viewer first — the popstate/browse
    // caches hold its pre-edit record.
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab browse' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(imageViewerProps.current?.imageId).toBe(101)
    expect(imageViewerProps.current?.tileSources).toBe('/tiles.dzi')

    const renewed = {
      id: 101,
      name: 'Specimen Image',
      thumb: '/thumb.jpg',
      tile_sources: '/renewed-tiles.dzi',
      category_id: 1,
      copyright: null,
      description: null,
      active: true,
      sort_order: 0,
      version: 2,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-02T00:00:00Z',
      metadata_extra: { canvas_annotations: [{ id: 'a1', type: 'rect', x: 0, y: 0, w: 1, h: 1 }] },
      width: 100,
      height: 100,
      file_size: 10,
    } as ApiImage

    act(() => onCollectionImageRenewed(5, renewed))

    // The collection detail swap still happens…
    expect(collectionsDataMocks.renewCollectionImage).toHaveBeenCalledWith(5, renewed)
    // …and the saved record is swapped into the browse caches + selected
    // image wholesale, so the open regular viewer (and a later browser back
    // into it) sees the saved metadata instead of the stale pre-edit record.
    // (useCanvasAnnotations is mocked here, so tileSources is the observable
    // proof the selectedImage object was replaced.)
    expect(imageViewerProps.current?.tileSources).toBe('/renewed-tiles.dzi')
  })

  it('blocks navigation while a collection draft save is pending', async () => {
    await openCollectionsPage()
    registerCollectionDraft({ dirty: false, saving: true })

    fireEvent.click(screen.getByRole('button', { name: 'Select item 99' }))

    expect(screen.queryByText('Discard annotation changes?')).not.toBeInTheDocument()
    expect(screen.getByText('Please wait for the annotation save to finish.')).toBeInTheDocument()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')
  })

  it('blocks beforeunload while a collection draft is dirty or saving', async () => {
    await openCollectionsPage()
    const handle = registerCollectionDraft({ dirty: true })

    const dirtyUnload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(dirtyUnload)
    expect(dirtyUnload.defaultPrevented).toBe(true)

    handle.dirty = false
    const cleanUnload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(cleanUnload)
    expect(cleanUnload.defaultPrevented).toBe(false)
  })

  it('blocks navigation while an explicit canvas save is pending', async () => {
    let finishSave: ((saved: boolean) => void) | undefined
    canvasAnnotationsMock.saveCanvasAnnotations.mockReturnValue(
      new Promise<boolean>((resolve) => {
        finishSave = resolve
      }),
    )
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Start canvas save' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shell logout', hidden: true }))

    expect(authState.logout).not.toHaveBeenCalled()
    expect(screen.queryByText('Discard annotation changes?')).not.toBeInTheDocument()
    expect(screen.getByText('Please wait for the annotation save to finish.')).toBeInTheDocument()

    const beforeUnload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(beforeUnload)
    expect(beforeUnload.defaultPrevented).toBe(true)

    await act(async () => finishSave?.(true))

    const settledBeforeUnload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(settledBeforeUnload)
    expect(settledBeforeUnload.defaultPrevented).toBe(false)
  })

  it('clears the canvas editing lock when clean navigation leaves the viewer', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    expect(screen.getByRole('button', { name: 'Edit image details' })).toBeDisabled()

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab manage' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab browse' }))

    expect(screen.getByRole('button', { name: 'Edit image details' })).toBeEnabled()
  })

  it('remounts the canvas editor when navigation selects another image', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    expect(screen.getByText(/Image Viewer 101 \/ internal edit: true/)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Select second image from search' }))

    expect(screen.getByText(/Image Viewer 102 \/ internal edit: false/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit image details' })).toBeEnabled()
  })

  it('opens the image edit dialog from the breadcrumb pencil (#2139)', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    const crumb = screen.getByLabelText('image breadcrumb')
    fireEvent.click(within(crumb).getByRole('button', { name: 'Edit image details' }))
    expect(imageActionsMock.setImageEditOpen).toHaveBeenCalledWith(true)
  })

  it('rechecks the draft guard when a delayed completed-job lookup finishes', async () => {
    let finishLookup: ((categories: typeof mockCategories) => void) | undefined
    browseDataFns.refreshCategories.mockReturnValue(
      new Promise<typeof mockCategories>((resolve) => {
        finishLookup = resolve
      }),
    )
    visibleJobsMock = [
      {
        id: 99,
        filename: 'completed.tiff',
        status: 'completed',
        kind: 'image',
        origin: 'live',
        imageId: mockSecondImage.id,
        serverProgress: 100,
        fileSize: 100,
        startedAt: Date.now(),
      },
    ]
    canvasAnnotationsMock.handleCanvasAnnotationsChange.mockReturnValue(true)
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'View image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change canvas annotations' }))

    await act(async () => {
      finishLookup?.([
        {
          ...mockCategories[0],
          images: [mockSecondImage],
        },
      ])
    })

    expect(screen.getByRole('dialog', { name: 'Discard annotation changes?' })).toBeInTheDocument()
    expect(screen.getByText(/Image Viewer 101/)).toBeInTheDocument()
    expect(processingJobsMock.dismissJob).not.toHaveBeenCalledWith(99)
  })

  it('renders program and group chips in both browse and image breadcrumb rows', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))

    const categoryBreadcrumb = screen.getByLabelText('category breadcrumb').closest('div')
    expect(categoryBreadcrumb).not.toBeNull()
    expect(within(categoryBreadcrumb as HTMLElement).getByText('Pathology')).toBeInTheDocument()
    expect(within(categoryBreadcrumb as HTMLElement).getByText('Lab A2')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb').closest('div')
    expect(imageBreadcrumb).not.toBeNull()
    expect(within(imageBreadcrumb as HTMLElement).getByText('Pathology')).toBeInTheDocument()
    expect(within(imageBreadcrumb as HTMLElement).getByText('Lab A2')).toBeInTheDocument()
  })

  it('desaturates program and group chips in the image breadcrumb when the image is inactive', async () => {
    mockImage.active = false

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb').closest('div')
    expect(imageBreadcrumb).not.toBeNull()

    const programChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')
    const groupChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Lab A2')
      .closest('[data-testid="group-chip"]')
    const editButton = screen.getByRole('button', { name: 'Edit image details' })
    // Share View rides the same inactive-viewer grayscale as the pencil.
    const shareButton = await screen.findByRole('button', { name: 'Share View' })

    expect(programChip).toHaveStyle({ filter: 'grayscale(1)' })
    expect(groupChip).toHaveStyle({ filter: 'grayscale(1)' })
    expect(editButton).toHaveStyle({ filter: 'grayscale(1)' })
    expect(shareButton).toHaveStyle({ filter: 'grayscale(1)' })
  })

  it('collapses deep category breadcrumbs to the parent and current category', async () => {
    mockInitialPath = mockDeepPath

    render(<App />)

    const categoryBreadcrumb = await screen.findByLabelText('category breadcrumb')
    expect(within(categoryBreadcrumb).getByText('...')).toBeInTheDocument()
    expect(within(categoryBreadcrumb).queryByText('Human Anatomy')).not.toBeInTheDocument()
    expect(within(categoryBreadcrumb).getByText('Head Pathologies')).toBeInTheDocument()
    expect(
      within(categoryBreadcrumb).getByText('Intracranial Hemorrhages ICH 1'),
    ).toBeInTheDocument()
    expect(
      within(categoryBreadcrumb).getByRole('img', {
        name: 'Skipped categories: Human Anatomy',
      }),
    ).toBeInTheDocument()
  })

  it('collapses deep image breadcrumbs to the direct image category and image', async () => {
    mockInitialPath = mockDeepPath
    mockImage.categoryId = 3

    render(<App />)
    await screen.findByText('Intracranial Hemorrhages ICH 1')
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb')
    expect(within(imageBreadcrumb).getByText('...')).toBeInTheDocument()
    expect(within(imageBreadcrumb).queryByText('Human Anatomy')).not.toBeInTheDocument()
    expect(within(imageBreadcrumb).queryByText('Head Pathologies')).not.toBeInTheDocument()
    expect(within(imageBreadcrumb).getByText('Intracranial Hemorrhages ICH 1')).toBeInTheDocument()
    expect(within(imageBreadcrumb).getByText('Specimen Image')).toBeInTheDocument()
    expect(
      within(imageBreadcrumb).getByRole('img', {
        name: 'Skipped categories: Human Anatomy / Head Pathologies',
      }),
    ).toBeInTheDocument()
  })

  it('keeps image-view controls fully opaque when category hidden state is inherited', async () => {
    mockCategories.splice(0, mockCategories.length, {
      id: 1,
      label: 'Italian',
      parentId: null,
      children: [
        {
          id: 2,
          label: 'Gothic',
          parentId: 1,
          children: [],
          images: [],
          programIds: [1],
          groupIds: [10],
          status: 'active',
          sortOrder: 0,
          version: 1,
          cardImageId: null,
          metadataExtra: null,
        },
      ],
      images: [],
      programIds: [1],
      groupIds: [10],
      status: 'hidden',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    })
    mockImage.categoryId = 2

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open child category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb').closest('div')
    expect(imageBreadcrumb).not.toBeNull()

    const programChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')
    const groupChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Lab A2')
      .closest('[data-testid="group-chip"]')
    const hiddenButton = screen.getByRole('button', {
      name: 'Image visibility: Hidden by Category',
    })
    const editButton = screen.getByRole('button', { name: 'Edit image details' })
    const shareButton = await screen.findByRole('button', { name: 'Share View' })

    expect(programChip).toHaveStyle({ filter: 'grayscale(1)' })
    expectEffectiveOpacity(programChip, '1')
    expect(groupChip).toHaveStyle({ filter: 'grayscale(1)' })
    expectEffectiveOpacity(groupChip, '1')
    expect(hiddenButton).toHaveStyle({ filter: 'grayscale(1)' })
    expectEffectiveOpacity(hiddenButton, '1')
    expect(editButton).toHaveStyle({ filter: 'grayscale(1)' })
    expectEffectiveOpacity(editButton, '1')
    expect(shareButton).toHaveStyle({ filter: 'grayscale(1)' })
    expectEffectiveOpacity(shareButton, '1')
  })

  it('applies inherited shading to breadcrumb program and group chips for child categories', () => {
    mockCategories.splice(0, mockCategories.length, {
      id: 1,
      label: 'Parent',
      parentId: null,
      children: [
        {
          id: 2,
          label: 'Child',
          parentId: 1,
          children: [],
          images: [],
          programIds: [],
          groupIds: [],
          status: 'active',
          sortOrder: 0,
          version: 1,
          cardImageId: null,
          metadataExtra: null,
        },
      ],
      images: [],
      programIds: [1],
      groupIds: [10],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    })
    mockImage.categoryId = 2

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open child category' }))

    const categoryBreadcrumb = screen.getByLabelText('category breadcrumb').closest('div')
    expect(categoryBreadcrumb).not.toBeNull()

    const categoryProgramChip = within(categoryBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')
    const categoryGroupChip = within(categoryBreadcrumb as HTMLElement)
      .getByText('Lab A2')
      .closest('[data-testid="group-chip"]')

    expect(categoryProgramChip).toHaveStyle({ opacity: '0.6' })
    expect(categoryGroupChip).toHaveStyle({ opacity: '0.6' })

    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb').closest('div')
    expect(imageBreadcrumb).not.toBeNull()

    const imageProgramChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')
    const imageGroupChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Lab A2')
      .closest('[data-testid="group-chip"]')

    expect(imageProgramChip).toHaveStyle({ opacity: '0.6' })
    expect(imageGroupChip).toHaveStyle({ opacity: '0.6' })
  })

  it('shows only effective program pills when a child category narrows direct programs', () => {
    mockPrograms.push({
      id: 2,
      name: 'Radiology',
      oidc_group: null,
      created_at: '',
      updated_at: '',
    })
    mockCategories.splice(0, mockCategories.length, {
      id: 1,
      label: 'Parent',
      parentId: null,
      children: [
        {
          id: 2,
          label: 'Child',
          parentId: 1,
          children: [],
          images: [],
          programIds: [1],
          groupIds: [],
          status: 'active',
          sortOrder: 0,
          version: 1,
          cardImageId: null,
          metadataExtra: null,
        },
      ],
      images: [],
      programIds: [1, 2],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    })

    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open child category' }))

    const categoryBreadcrumb = screen.getByLabelText('category breadcrumb').closest('div')
    expect(categoryBreadcrumb).not.toBeNull()

    const directProgramChip = within(categoryBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')

    expectEffectiveOpacity(directProgramChip, '1')
    expect(
      within(categoryBreadcrumb as HTMLElement).queryByText('Radiology'),
    ).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb').closest('div')
    expect(imageBreadcrumb).not.toBeNull()

    const imageProgramChip = within(imageBreadcrumb as HTMLElement)
      .getByText('Pathology')
      .closest('[data-testid="program-chip"]')

    expectEffectiveOpacity(imageProgramChip, '1')
    expect(within(imageBreadcrumb as HTMLElement).queryByText('Radiology')).not.toBeInTheDocument()
  })

  it('derives breadcrumb chips from the live tree after a category is reparented', async () => {
    mockPrograms.push({
      id: 3,
      name: 'Histology',
      oidc_group: null,
      created_at: '',
      updated_at: '',
    })
    // Navigation-time snapshot: the leaf was at root when it was opened. The
    // live tree has since reparented it, so the stored path ids can no longer
    // be walked — chips must come from the leaf's live ancestry instead.
    mockInitialPath = [
      {
        ...mockCategories[0],
        id: 2,
        label: 'Leaf',
        parentId: null,
        programIds: [3],
        groupIds: [],
      },
    ]
    mockCategories.splice(0, mockCategories.length, {
      id: 1,
      label: 'Parent',
      parentId: null,
      children: [
        {
          id: 2,
          label: 'Leaf',
          parentId: 1,
          children: [],
          images: [],
          programIds: [3],
          groupIds: [],
          status: 'active',
          sortOrder: 0,
          version: 1,
          cardImageId: null,
          metadataExtra: null,
        },
      ],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    })

    render(<App />)

    const categoryBreadcrumb = (await screen.findByLabelText('category breadcrumb')).closest(
      'div',
    ) as HTMLElement
    const programChip = within(categoryBreadcrumb)
      .getByText('Histology')
      .closest('[data-testid="program-chip"]')
    expectEffectiveOpacity(programChip, '1')
    // Neither the stale-walk program chip nor an unrelated group chip survives.
    expect(within(categoryBreadcrumb).queryByText('Pathology')).not.toBeInTheDocument()
    expect(within(categoryBreadcrumb).queryByText('Lab A2')).not.toBeInTheDocument()
  })

  it('drives the visibility control from the live category after a refresh hides it', async () => {
    // Snapshot was taken while the category was active; the live tree now has it hidden.
    mockInitialPath = [{ ...mockCategories[0] }]
    mockCategories[0].status = 'hidden'

    render(<App />)

    expect(
      await screen.findByRole('button', { name: 'Category visibility: Hidden' }),
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Category visibility: Visible' }),
    ).not.toBeInTheDocument()
    // The toolbar still offers the visible create/upload actions (#2150).
    expect(screen.getByRole('button', { name: 'Create category' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload Images' })).toBeInTheDocument()
  })

  it('creates a Visible Course collection in the live Browse category without a structure unfile action', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collection_domains: true,
      collection_homes: true,
      access_levels: true,
    })
    mockInitialPath = [{ ...mockCategories[0] }]
    collectionsDataMocks.create.mockResolvedValue(makeCollection({ id: 42, categoryId: 1 }))
    render(
      <AuthContext.Provider value={authState as unknown as AuthContextValue}>
        <App />
      </AuthContext.Provider>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Create course collection' }))
    expect(screen.queryByText('Convert to personal collection')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Slides')
    fireEvent.change(screen.getByLabelText('Collection name'), { target: { value: 'Lab' } })
    fireEvent.click(screen.getByRole('button', { name: 'Create & Show' }))
    await waitFor(() =>
      expect(collectionsDataMocks.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Lab',
          categoryId: 1,
          visibility: 'public',
          hidden: false,
        }),
      ),
    )
  })

  it('names the two Browse creation actions explicitly', async () => {
    mockInitialPath = [{ ...mockCategories[0] }]

    render(<App />)

    expect(await screen.findByRole('button', { name: 'Create collection' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create category' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New collection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add Category' })).not.toBeInTheDocument()
  })

  it('rebases child navigation onto the live ancestry after a reparent', async () => {
    const base = { ...mockCategories[0], children: [], programIds: [], groupIds: [] }
    const leaf = { ...base, id: 3, label: 'Leaf', parentId: 2 }
    // Navigation-time snapshot: the user was viewing Old Parent (id 1).
    mockInitialPath = [{ ...base, id: 1, label: 'Old Parent' }]
    mockCategories.splice(
      0,
      mockCategories.length,
      { ...base, id: 2, label: 'New Parent', children: [leaf] },
      { ...base, id: 1, label: 'Old Parent' },
    )

    render(<App />)
    await screen.findByLabelText('category breadcrumb')
    fireEvent.click(screen.getByRole('button', { name: 'Open child category' }))

    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [2, 3])
  })

  it('hides category controls when the viewed category left the live tree', async () => {
    mockInitialPath = [{ ...mockCategories[0], id: 99, label: 'Deleted' }]

    render(<App />)

    await screen.findByLabelText('category breadcrumb')
    expect(screen.queryByRole('button', { name: /^Category visibility: / })).not.toBeInTheDocument()
    // With no live category the category-scoped verbs drop out; the toolbar
    // still carries Upload Images + the collection creation action (#2150).
    expect(screen.getByRole('button', { name: 'Upload Images' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create collection' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create category' })).not.toBeInTheDocument()
  })

  it('reconciles the stored path to live ancestry after a background reparent (#1590)', async () => {
    const leaf = {
      id: 3,
      label: 'Leaf',
      parentId: 1,
      children: [],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    const oldParent = {
      id: 1,
      label: 'Old Parent',
      parentId: null,
      children: [leaf],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    mockCategories.splice(0, mockCategories.length, oldParent)
    // The navigation-time path and the live tree agree initially.
    mockInitialPath = [oldParent, leaf]

    const { rerender } = render(<App />)

    let crumb = await screen.findByLabelText('category breadcrumb')
    expect(within(crumb).getByText('Old Parent')).toBeInTheDocument()
    expect(within(crumb).getByText('Leaf')).toBeInTheDocument()

    // A background refresh moves Leaf under New Parent; the stored path
    // snapshots still carry the old ancestry.
    const movedLeaf = { ...leaf, parentId: 2 }
    const newParent = {
      id: 2,
      label: 'New Parent',
      parentId: null,
      children: [movedLeaf],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    mockCategories.splice(0, mockCategories.length, newParent)
    rerender(<App />)

    await waitFor(() => {
      crumb = screen.getByLabelText('category breadcrumb')
      expect(within(crumb).getByText('New Parent')).toBeInTheDocument()
    })
    expect(within(crumb).queryByText('Old Parent')).not.toBeInTheDocument()
    expect(within(crumb).getByText('Leaf')).toBeInTheDocument()
    // Reconciliation rewrites the current entry — it never pushes history.
    expect(pushNavStateMock).not.toHaveBeenCalled()
  })

  it('keeps a locally patched path until the tree commits the edit (#1590)', async () => {
    // Simulates a confirmed rename whose tree refresh failed: the stored
    // path carries the new label while `categories` still holds the old
    // snapshot. Reconciliation is gated on the tree commit, so the patch
    // must not be reverted to the stale object.
    const live = {
      id: 1,
      label: 'Slides',
      parentId: null,
      children: [],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    mockCategories.splice(0, mockCategories.length, live)
    mockInitialPath = [{ ...live, label: 'Renamed Slides' }]

    const { rerender } = render(<App />)

    let crumb = await screen.findByLabelText('category breadcrumb')
    expect(within(crumb).getByText('Renamed Slides')).toBeInTheDocument()
    expect(within(crumb).queryByText('Slides')).not.toBeInTheDocument()

    // Once the authoritative tree lands, the path converges to live objects.
    live.label = 'Slides v2'
    rerender(<App />)

    await waitFor(() => {
      crumb = screen.getByLabelText('category breadcrumb')
      expect(within(crumb).getByText('Slides v2')).toBeInTheDocument()
    })
    expect(within(crumb).queryByText('Renamed Slides')).not.toBeInTheDocument()
  })

  it('restores a stale history entry by leaf id after a reparent (#1590)', async () => {
    const leaf = {
      id: 3,
      label: 'Leaf',
      parentId: 2,
      children: [],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    const newParent = {
      id: 2,
      label: 'New Parent',
      parentId: null,
      children: [leaf],
      images: [],
      programIds: [],
      groupIds: [],
      status: 'active',
      sortOrder: 0,
      version: 1,
      cardImageId: null,
      metadataExtra: null,
    }
    mockCategories.splice(0, mockCategories.length, newParent)

    render(<App />)
    await screen.findByLabelText('category breadcrumb')

    // The entry was recorded while Leaf sat under Old Parent (id 1);
    // back/forward must still open Leaf at its live location.
    act(() => {
      popStateHandler!('browse', [1, 3], null)
    })

    const crumb = await screen.findByLabelText('category breadcrumb')
    expect(within(crumb).getByText('New Parent')).toBeInTheDocument()
    expect(within(crumb).getByText('Leaf')).toBeInTheDocument()
  })

  it('keeps the instructor note out of the viewer info drawer (it is shared on projectors)', () => {
    mockImage.description = 'Public text'
    mockImage.instructorNote = 'Staff only'
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    // Title + description ride the left-anchored drawer inside the viewport —
    // the instructor note never leaves image details.
    expect(screen.getByRole('heading', { level: 2, name: 'Specimen Image' })).toBeInTheDocument()
    expect(screen.getByText('Public text')).toBeInTheDocument()
    expect(screen.queryByText('Staff only')).not.toBeInTheDocument()
    expect(screen.queryByText(/Instructor note/)).not.toBeInTheDocument()
  })

  it('toggles the image info drawer closed and open from the viewport corner', () => {
    mockImage.description = 'Drawer text'
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    // Default-open: the card shows the image name + description.
    const title = () => screen.queryByRole('heading', { level: 2, name: 'Specimen Image' })
    expect(title()).toBeInTheDocument()
    expect(screen.getByText('Drawer text')).toBeInTheDocument()

    // Closed, the card stays mounted but is aria-hidden off the a11y tree.
    fireEvent.click(screen.getByRole('button', { name: 'Close image info' }))
    expect(title()).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Open image info' }))
    expect(title()).toBeInTheDocument()
  })

  it('reloads the image info preference after returning from collections', async () => {
    render(<App />)
    await screen.findByRole('button', { name: 'Shell tab collections' })
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.getByRole('button', { name: 'Close image info' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await screen.findByTestId('collections-page')
    localStorage.setItem(
      'hrivpref:image-info-drawer:state:user:1',
      JSON.stringify({ open: false, pinned: false }),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open collection image' }))
    expect(await screen.findByRole('button', { name: 'Open image info' })).toBeInTheDocument()
  })

  it('closes the image info drawer when canvas edit mode engages', () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.getByRole('heading', { level: 2, name: 'Specimen Image' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    expect(
      screen.queryByRole('heading', { level: 2, name: 'Specimen Image' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open image info' })).toBeDisabled()
  })

  it("lists the image's collection memberships in the details drawer (markers flag off)", async () => {
    apiMocks.fetchImageCollections.mockResolvedValue([
      makeApiCollectionSummary({ id: 7, name: 'Italian Cathedrals' }),
    ])
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(await screen.findByRole('button', { name: 'Image details' }))
    expect(await screen.findByText('This image is in these collections:')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Italian Cathedrals' })).toHaveAttribute(
      'href',
      expect.stringContaining('?collection=7'),
    )
  })

  it("lists the image's collection memberships in the Links tab slot (markers flag on)", async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: true, markers: true })
    apiMocks.fetchImageCollections.mockResolvedValue([
      makeApiCollectionSummary({ id: 7, name: 'Italian Cathedrals' }),
    ])
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    expect(await screen.findByText('This image is in these collections:')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Italian Cathedrals' })).toHaveAttribute(
      'href',
      expect.stringContaining('?collection=7'),
    )
  })

  // Every role sees the same versions in the About dialog (#1963).
  it.each(['student', 'staff', 'instructor', 'admin'] as const)(
    'fetches all component versions for %s users',
    async (role) => {
      authState = {
        ...authState,
        currentUser: { ...mockCurrentUser, role },
        canEditContent: role === 'admin' || role === 'instructor',
      }

      // Distinct values, so a missing or swapped version fails the match.
      vi.mocked(fetchVersions).mockResolvedValue({ backend: '2.0.0', backup: '3.0.0' })

      render(<App />)

      expect(await screen.findByText('versions: 1.0.0/2.0.0/3.0.0')).toBeInTheDocument()
      expect(vi.mocked(fetchVersions)).toHaveBeenCalledOnce()
      expect(vi.mocked(fetchFrontendVersion)).toHaveBeenCalledOnce()
    },
  )

  it.each(['student', 'instructor', 'admin'] as const)(
    'fetches the frontend version for %s users',
    async (role) => {
      authState = {
        ...authState,
        currentUser: { ...mockCurrentUser, role },
        canEditContent: role !== 'student',
      }

      render(<App />)

      expect(await screen.findByText(/versions: 1\.0\.0\//)).toBeInTheDocument()
      expect(vi.mocked(fetchFrontendVersion)).toHaveBeenCalledOnce()
    },
  )

  it('passes the same fetched frontend version to the footer/About surfaces and the feedback modal', async () => {
    render(<App />)

    expect(await screen.findByText('versions: 1.0.0/1.0.0/1.0.0')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Shell report issue' }))
    expect(await screen.findByText('report issue frontend version: 1.0.0')).toBeInTheDocument()
  })
})

describe('App failure notifications', () => {
  beforeEach(resetFixtures)

  it('rehydrates persisted failures for users who can edit content', async () => {
    render(<App />)
    await waitFor(() => expect(processingJobsMock.rehydrateFailedJobs).toHaveBeenCalled())
  })

  it('does not rehydrate failures for users without edit rights', () => {
    authState = { ...authState, canEditContent: false }
    render(<App />)
    expect(processingJobsMock.rehydrateFailedJobs).not.toHaveBeenCalled()
  })

  it('shows one snackbar per failure below the collapse threshold', () => {
    visibleJobsMock = [makeFailedJob(1), makeFailedJob(2), makeFailedJob(3), makeFailedJob(4)]
    render(<App />)

    expect(screen.getByText('Processing failed: reason 1')).toBeInTheDocument()
    expect(screen.getByText('Processing failed: reason 4')).toBeInTheDocument()
    expect(screen.queryByText(/uploads failed/)).not.toBeInTheDocument()
  })

  it('keeps client-side upload failures out of the collapsed summary', () => {
    visibleJobsMock = [1, 2, 3, 4, 5].map((id) => ({
      ...makeFailedJob(id),
      origin: 'live' as const,
      serverFailed: undefined,
    }))
    render(<App />)

    expect(screen.getByText('Processing failed: reason 1')).toBeInTheDocument()
    expect(screen.queryByText(/uploads failed/)).not.toBeInTheDocument()
  })

  it('collapses five or more failures into one summary that opens the failed uploads list', async () => {
    visibleJobsMock = [1, 2, 3, 4, 5].map(makeFailedJob)
    render(<App />)

    expect(screen.getByText('5 uploads failed.')).toBeInTheDocument()
    expect(screen.queryByText('Processing failed: reason 1')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(await screen.findByRole('dialog', { name: 'Failed uploads' })).toBeInTheDocument()
  })

  it('dismisses every collapsed failure at once', () => {
    visibleJobsMock = [1, 2, 3, 4, 5].map(makeFailedJob)
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss failed uploads' }))
    expect(processingJobsMock.dismissJob.mock.calls.map(([id]) => id)).toEqual([1, 2, 3, 4, 5])
  })
})

describe('App image details drawer', () => {
  it('replaces the old details controls with panel metadata only when Markers is enabled', async () => {
    resetFixtures()
    apiMocks.fetchFeatures.mockResolvedValue({ collections: true, markers: true })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    await waitFor(() => expect(imageViewerProps.current?.markersEnabled).toBe(true))
    expect(screen.queryByRole('button', { name: 'Image details' })).toBeNull()
    expect(imageViewerProps.current?.sidePanelDetails).toMatchObject({
      props: { image: expect.objectContaining({ id: mockImage.id }) },
    })
    expect(apiMocks.fetchImageSourceInfo).not.toHaveBeenCalled()
  })

  beforeEach(() => {
    resetFixtures()
    Object.assign(mockImage, { copyright: 'Educational use only' })
  })

  afterEach(() => {
    Object.assign(mockImage, { copyright: null })
  })

  it('renders a closed drawer trigger and reveals image details when opened', async () => {
    apiMocks.fetchImageSourceInfo.mockResolvedValueOnce({
      originalFilename: 'specimen-scan.tif',
      fileType: 'TIF',
      uploadedByName: 'Image Uploader',
    })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const trigger = screen.getByRole('button', { name: 'Image details' })
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
    expect(apiMocks.fetchImageSourceInfo).not.toHaveBeenCalled()

    fireEvent.click(trigger)

    const copyright = screen.getByText('Copyright:', { exact: true }).parentElement
    expect(copyright).toHaveTextContent('Copyright: Educational use only')
    const originalFile = await screen.findByText('Original file:', { exact: true })
    expect(originalFile.parentElement).toHaveTextContent('Original file: specimen-scan.tif')
    const fileType = screen.getByText('File type:', { exact: true })
    expect(fileType.parentElement).toHaveTextContent('File type: TIF')
    const uploadedBy = screen.getByText('Uploaded by:', { exact: true })
    expect(uploadedBy.parentElement).toHaveTextContent('Uploaded by: Image Uploader')
    // The viewer instructions live in the drawer footer.
    const panel = document.getElementById('image-details-drawer') as HTMLElement
    expect(panel).toHaveTextContent(/Scroll or tap to zoom/)
  })

  it('keeps the drawer open and refreshes rows when another image is selected', async () => {
    currentImagesMock = [mockImage, mockSecondImage]
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Image details' }))
    await screen.findByRole('heading', { name: 'Image details' })
    expect(screen.getByText('Copyright:', { exact: true }).parentElement).toHaveTextContent(
      'Educational use only',
    )

    fireEvent.click(screen.getByRole('button', { name: 'Select second image from search' }))

    // Drawer state is furniture — it stays open across image switches and
    // swaps to the new image's rows (second image has no copyright).
    expect(screen.getByRole('heading', { name: 'Image details' })).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('Educational use only')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Image details' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
  })

  it('disables the trigger and hides an open drawer in canvas edit mode', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Image details' }))
    await screen.findByRole('heading', { name: 'Image details' })

    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Image details' })).toBeDisabled()
  })

  it('resolves a homed image through the share resolver on history traversal (#2122)', async () => {
    // A popped standalone-viewer entry whose image is in neither the tree
    // nor the Browse-root bucket must re-use the direct-fetch resolver
    // instead of dropping the viewer.
    window.history.replaceState(null, '', '/?image=999')
    render(<App />)
    expect(popStateHandler).not.toBeNull()
    act(() => {
      popStateHandler!('browse', [], 999)
    })
    expect(shareableImageStateMock.requestImageResolution).toHaveBeenCalledWith(
      999,
      undefined,
      undefined,
    )
    expect(shareableImageStateMock.clearPending).toHaveBeenCalled()
  })

  it('keeps the open image when traversal lands on its own entry (#2122)', async () => {
    // Marker-only hops between adjacent entries of one collection-held
    // image must not clear-and-refetch it (that tripwires the marker-focus
    // reset).
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.getByText(/Image Viewer 101/)).toBeInTheDocument()
    act(() => {
      popStateHandler!('browse', [], 101)
    })
    expect(shareableImageStateMock.requestImageResolution).not.toHaveBeenCalled()
    expect(screen.getByText(/Image Viewer 101/)).toBeInTheDocument()
  })

  it('reopens when returning to the same image after leaving it', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Image details' }))
    await screen.findByRole('heading', { name: 'Image details' })

    // Leave the image via browser back, then reopen the same image — the
    // drawer's persisted open state restores it until intentionally closed.
    act(() => {
      popStateHandler!('browse', [], null)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    expect(screen.getByRole('button', { name: 'Image details' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await screen.findByRole('heading', { name: 'Image details' })
    expect(screen.getByRole('button', { name: 'Close image details' })).toBeInTheDocument()
  })

  it('stays closed when canvas edit mode exits', async () => {
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(screen.getByRole('button', { name: 'Image details' }))
    await screen.findByRole('heading', { name: 'Image details' })

    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByRole('button', { name: 'Exit canvas edit' }))

    expect(screen.queryByRole('heading', { name: 'Image details' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Image details' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  })
})

describe('App shell interactions', () => {
  beforeEach(resetFixtures)
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })

  it('reloads browse data when switching tabs back to browse and on home click', () => {
    render(<App />)

    const baseCategories = browseDataFns.loadCategories.mock.calls.length
    const baseImages = browseDataFns.loadUncategorizedImages.mock.calls.length

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab admin' }))
    expect(browseDataFns.loadCategories).toHaveBeenCalledTimes(baseCategories)

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab browse' }))
    expect(browseDataFns.loadCategories).toHaveBeenCalledTimes(baseCategories + 1)
    expect(browseDataFns.loadUncategorizedImages).toHaveBeenCalledTimes(baseImages + 1)

    const baseClear = shareableImageStateMock.clearImage.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Shell home' }))
    expect(browseDataFns.loadCategories).toHaveBeenCalledTimes(baseCategories + 2)
    expect(browseDataFns.loadUncategorizedImages).toHaveBeenCalledTimes(baseImages + 2)
    expect(shareableImageStateMock.clearImage).toHaveBeenCalledTimes(baseClear + 1)
  })

  it('loads users for search when the search modal opens', async () => {
    vi.mocked(fetchUsers).mockResolvedValueOnce([
      { ...mockCurrentUser, id: 2, name: 'Student', role: 'student' },
    ])
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    expect(await screen.findByText('search users: 1')).toBeInTheDocument()
  })

  it('falls back to an empty user list when the search user fetch fails', async () => {
    // Seed a non-empty list first so the empty state is attributable to the
    // rejection fallback rather than the initial render state.
    vi.mocked(fetchUsers).mockResolvedValueOnce([
      { ...mockCurrentUser, id: 2, name: 'Student', role: 'student' },
    ])
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    expect(await screen.findByText('search users: 1')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
    vi.mocked(fetchUsers).mockRejectedValueOnce(new Error('nope'))
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    expect(await screen.findByText('search users: 0')).toBeInTheDocument()
  })

  it('fetches deployed component versions when content editing is disallowed', async () => {
    authState = { ...authState, canEditContent: false }
    render(<App />)

    expect(await screen.findByText('versions: 1.0.0/1.0.0/1.0.0')).toBeInTheDocument()
  })

  it('clears backend/backup versions when the version fetch fails, but keeps the frontend version', async () => {
    // Seed successful versions first so the null state is attributable to
    // the catch handler rather than the initial render state.
    const { rerender } = render(<App />)
    expect(await screen.findByText('versions: 1.0.0/1.0.0/1.0.0')).toBeInTheDocument()

    // A different signed-in user refetches; the failed fetch clears only
    // backend/backup.
    vi.mocked(fetchVersions).mockRejectedValueOnce(new Error('down'))
    authState = { ...authState, currentUser: { ...mockCurrentUser, id: 2 } }
    rerender(<App />)
    await waitFor(() => expect(fetchVersions).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('versions: 1.0.0/null/null')).toBeInTheDocument()
  })

  it('clears the frontend version when the /version fetch fails, without blocking submission', async () => {
    vi.mocked(fetchFrontendVersion).mockRejectedValueOnce(new Error('down'))
    render(<App />)

    await waitFor(() => expect(fetchFrontendVersion).toHaveBeenCalledOnce())
    expect(screen.getByText('versions: null/1.0.0/1.0.0')).toBeInTheDocument()
  })

  it('renders PeoplePage read-only for staff', () => {
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'staff' },
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: true,
    }
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab people' }))
    const page = screen.getByTestId('people-page')
    expect(page).toHaveAttribute('data-readonly', 'true')
  })

  it('does not render PeoplePage for students (no canViewPeople)', () => {
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'student' },
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: false,
    }
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab people' }))
    expect(screen.queryByTestId('people-page')).not.toBeInTheDocument()
  })

  it('does not render AdminPage for staff (no canManageUsers)', () => {
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'staff' },
      canEditContent: false,
      canManageUsers: false,
      canViewPeople: true,
    }
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab admin' }))
    expect(screen.queryByTestId('admin-page')).not.toBeInTheDocument()
    expect(screen.queryByTestId('people-page')).not.toBeInTheDocument()
  })

  it('redirects ?page=manage-collections to the Collections table view', async () => {
    realBoardNavigation.enabled = true
    window.history.replaceState(null, '', '/?page=manage-collections')
    render(<App />)
    expect(await screen.findByTestId('collections-page')).toBeInTheDocument()
    expect(collectionsPageProps.current?.initialView).toBe('table')
    expect(new URLSearchParams(window.location.search).get('page')).toBe('collections')
    window.history.replaceState(null, '', '/')
  })

  it('keeps the same inventory through item reselection, but starts fresh on Manage entry', async () => {
    realBoardNavigation.enabled = true
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collection_domains: true,
      collection_homes: true,
    })
    window.history.replaceState(
      null,
      '',
      '/?page=manage-collections&domain=personal&collection=5&item=99',
    )
    render(<App />)
    const detail = await screen.findByTestId('collections-page')
    // The feature response mounts the page before the URL-sync effect
    // replaces the initial generic collections entry with the inventory.
    await waitFor(() => expect(window.history.state?.page).toBe('manage-collections'))
    expect(detail).toHaveAttribute('data-item', '99')
    const initialUrl = window.location.href
    const initialIndex = window.history.state.historyIndex
    fireEvent.click(screen.getByText('Select item 99'))
    expect(window.history.state.historyIndex).toBe(initialIndex)
    expect(window.location.href).toBe(initialUrl)
    expect(window.history.state.page).toBe('manage-collections')
    expect(new URLSearchParams(window.location.search).get('domain')).toBe('personal')
    fireEvent.click(screen.getByText('Close collection'))
    expect(screen.getByTestId('collections-page')).toBe(detail)
    act(() => (collectionsPageProps.current?.onViewChange as (view: string) => void)('graph'))
    fireEvent.click(screen.getByText('Shell inventory'))
    expect(screen.getByTestId('collections-page')).not.toBe(detail)
    expect(collectionsPageProps.current?.initialView).toBe('table')
    expect(new URLSearchParams(window.location.search).get('domain')).toBe('course')
    window.history.replaceState(null, '', '/')
  })

  it('restores inventory scope on close, then drops elevation on the app-bar gallery', async () => {
    realBoardNavigation.enabled = true
    collectionsDataMocks.useRealHook = true
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collection_homes: true,
      collection_domains: true,
      access_levels: true,
    })
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'admin' },
      canManageUsers: true,
    }
    render(<App />)
    fireEvent.click(await screen.findByText('Shell inventory'))
    await waitFor(() =>
      expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
        expect.objectContaining({ domain: 'course' }),
      ),
    )
    const props = () =>
      collectionsPageProps.current as unknown as {
        onDomainChange: (value: string) => void
        filters: Record<string, unknown>
        onFiltersChange: (value: Record<string, unknown>) => void
      }
    act(() => props().onDomainChange('personal'))
    act(() => props().onFiltersChange({ ...props().filters, adminAccess: true, q: 'lab' }))
    fireEvent.click(screen.getByText('Open collection 5'))
    await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenCalledWith(5, true))
    expect(window.history.state.page).toBe('manage-collections')
    expect(window.location.search).not.toContain('admin')
    fireEvent.click(screen.getByText('Close collection'))
    expect(new URLSearchParams(window.location.search).get('domain')).toBe('personal')
    expect(props().filters).toMatchObject({ domain: 'personal', adminAccess: true, q: 'lab' })
    fireEvent.click(screen.getByText('Shell tab collections'))
    expect(props().filters).toMatchObject({ adminAccess: false, q: '' })
    expect(props().filters.domain).toBeUndefined()
    expect(new URLSearchParams(window.location.search).get('page')).toBe('my-collections')
    fireEvent.click(screen.getByText('Shell inventory'))
    act(() => props().onFiltersChange({ ...props().filters, adminAccess: true }))
    fireEvent.click(screen.getByText('Shell search'))
    fireEvent.click(screen.getByText('Select collection 5'))
    await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenLastCalledWith(5, false))
    expect(props().filters.domain).toBeUndefined()
    window.history.replaceState(null, '', '/')
  })

  it('ignores a management deep link for students', async () => {
    realBoardNavigation.enabled = true
    collectionsDataMocks.useRealHook = true
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collection_homes: true,
      collection_domains: true,
    })
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'student' },
      canEditContent: false,
      canManageUsers: false,
    }
    window.history.replaceState(null, '', '/?page=manage-collections&domain=all')
    render(<App />)
    await screen.findByTestId('collections-page')
    // The page can render before the feature flags settle the URL.
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).get('page')).toBe('my-collections'),
    )
    expect(collectionsPageProps.current?.onDomainChange).toBeUndefined()
    expect(screen.queryByText('Shell inventory')).not.toBeInTheDocument()
  })

  it('renders PeoplePage editable for admins', () => {
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'admin' },
      canManageUsers: true,
      canViewPeople: true,
    }
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab people' }))
    expect(screen.getByTestId('people-page')).toHaveAttribute('data-readonly', 'false')
  })

  // Epic #2091 decision 18 — the Admin ownerless notice's Review button must
  // seed clean filters: carrying over a prior type/search filter could hide
  // the ownerless rows the notice counts (Devin Review #2120). The admin
  // view-all opt-in is not a narrowing facet — it carries over untouched.
  it.each([false, true])(
    'ownerless Review resets narrowing filters, keeps adminAccess=%s',
    async (adminAccess) => {
      apiMocks.fetchFeatures.mockResolvedValue({ collections: true })
      authState = {
        ...authState,
        currentUser: { ...mockCurrentUser, role: 'admin' },
        canManageUsers: true,
        canViewPeople: true,
      }
      collectionsDataMocks.filters = {
        ...collectionsDataMocks.filters,
        type: 'synchronized',
        q: 'histology',
        adminAccess,
      }
      render(<App />)
      // The Collections surface only mounts once /api/features resolves on.
      await waitFor(() =>
        expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
      )

      fireEvent.click(screen.getByRole('button', { name: 'Shell tab admin' }))
      fireEvent.click(screen.getByRole('button', { name: 'Review ownerless collections' }))

      expect(collectionsDataMocks.setFilters).toHaveBeenCalledWith(
        expect.objectContaining({
          owner: 'orphaned',
          type: 'all',
          q: '',
          mine: false,
          visibility: [],
          categoryIds: [],
          hidden: null,
          adminAccess,
        }),
      )
      expect(screen.getByTestId('collections-page')).toBeInTheDocument()
    },
  )
})

describe('App program and group management', () => {
  beforeEach(resetFixtures)

  it('creates, edits, and deletes programs and reloads the program list', async () => {
    render(<App />)
    const basePrograms = browseDataFns.loadPrograms.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Shell programs' }))

    fireEvent.click(screen.getByRole('button', { name: 'Modal add program' }))
    await waitFor(() =>
      expect(createProgram).toHaveBeenCalledWith({ name: 'New Program', oidc_group: null }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Modal edit program' }))
    await waitFor(() =>
      expect(updateProgram).toHaveBeenCalledWith(1, {
        name: 'Renamed Program',
        oidc_group: 'oidc-grp',
      }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Modal delete program' }))
    await waitFor(() => expect(deleteProgram).toHaveBeenCalledWith(1, undefined))

    await waitFor(() => expect(browseDataFns.loadPrograms).toHaveBeenCalledTimes(basePrograms + 3))
  })

  it('shows an error snackbar when adding a program fails', async () => {
    vi.mocked(createProgram).mockRejectedValueOnce(new Error('duplicate'))
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Shell programs' }))

    fireEvent.click(screen.getByRole('button', { name: 'Modal add program' }))
    expect(await screen.findByText('Failed to add program.')).toBeInTheDocument()
  })

  it('creates, edits, and deletes groups and reloads the group list', async () => {
    render(<App />)
    const baseGroups = browseDataFns.loadGroups.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Shell groups' }))

    fireEvent.click(screen.getByRole('button', { name: 'Modal add group' }))
    await waitFor(() =>
      expect(createGroup).toHaveBeenCalledWith({ name: 'New Group', description: null }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Modal edit group' }))
    await waitFor(() =>
      expect(updateGroup).toHaveBeenCalledWith(10, { name: 'Renamed Group', description: 'desc' }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Modal delete group' }))
    await waitFor(() => expect(deleteGroup).toHaveBeenCalledWith(10))

    await waitFor(() => expect(browseDataFns.loadGroups).toHaveBeenCalledTimes(baseGroups + 3))
  })

  it('rethrows group creation failures to the modal without reloading groups', async () => {
    vi.mocked(createGroup).mockRejectedValueOnce(new Error('taken'))
    render(<App />)
    const baseGroups = browseDataFns.loadGroups.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Shell groups' }))

    fireEvent.click(screen.getByRole('button', { name: 'Modal add group' }))
    await waitFor(() => expect(createGroup).toHaveBeenCalledTimes(1))
    expect(browseDataFns.loadGroups).toHaveBeenCalledTimes(baseGroups)
  })
})

describe('App grid file drops and reorder feedback', () => {
  beforeEach(resetFixtures)

  it('warns about unsupported files dropped on the grid', async () => {
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Drop files on grid' }))
    expect(
      await screen.findByText('1 file not supported (accepted: images, .zip)'),
    ).toBeInTheDocument()
  })

  it('warns when the category refresh after reorder fails', async () => {
    browseDataFns.refreshCategories.mockRejectedValueOnce(new Error('offline'))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Manage reorder complete' }))
    expect(
      await screen.findByText('Could not refresh categories after reorder.'),
    ).toBeInTheDocument()
  })

  it('warns when the image refresh after reorder fails', async () => {
    browseDataFns.refreshUncategorizedImages.mockRejectedValueOnce(new Error('offline'))
    render(<App />)

    fireEvent.click(screen.getByRole('button', { name: 'Manage reorder complete' }))
    expect(await screen.findByText('Could not refresh images after reorder.')).toBeInTheDocument()
  })

  it('toggles the file-drag state as native files drag over and leave the window', async () => {
    render(<App />)

    const makeDragEvent = (type: string, types: string[] = ['Files']) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { types } })
      return event
    }

    expect(screen.queryByText('File drag active')).not.toBeInTheDocument()

    fireEvent(window, makeDragEvent('dragenter'))
    expect(screen.getByText('File drag active')).toBeInTheDocument()

    // Non-file dragleave events must not decrement the counter (symmetric
    // Files filtering keeps the counter from going negative)
    fireEvent(window, makeDragEvent('dragleave', []))
    expect(screen.getByText('File drag active')).toBeInTheDocument()

    // Nested dragenter/dragleave pairs must not deactivate until the counter hits 0
    fireEvent(window, makeDragEvent('dragenter'))
    // dragover/drop must be prevented so the browser doesn't navigate to the file
    const dragOverEvent = makeDragEvent('dragover')
    fireEvent(window, dragOverEvent)
    expect(dragOverEvent.defaultPrevented).toBe(true)
    fireEvent(window, makeDragEvent('dragleave'))
    expect(screen.getByText('File drag active')).toBeInTheDocument()

    fireEvent(window, makeDragEvent('dragleave'))
    expect(screen.queryByText('File drag active')).not.toBeInTheDocument()

    // Drop resets the counter and clears the state on the next animation frame
    fireEvent(window, makeDragEvent('dragenter'))
    expect(screen.getByText('File drag active')).toBeInTheDocument()
    const dropEvent = makeDragEvent('drop')
    fireEvent(window, dropEvent)
    expect(dropEvent.defaultPrevented).toBe(true)
    await waitFor(() => expect(screen.queryByText('File drag active')).not.toBeInTheDocument())
  })

  it('keeps a pending reorder refresh deferred while any drag surface is still active', async () => {
    render(<App />)

    // Start a Manage drag and queue a reorder refresh.
    fireEvent.click(screen.getByRole('button', { name: 'Start manage drag' }))
    fireEvent.click(screen.getByRole('button', { name: 'Manage reorder complete' }))

    // Start a Browse drag before the Manage drag finishes.
    fireEvent.click(screen.getByRole('button', { name: 'Start browse drag' }))
    fireEvent.click(screen.getByRole('button', { name: 'End manage drag' }))

    // Refresh must still be deferred because the Browse drag is active.
    expect(browseDataFns.refreshCategories).not.toHaveBeenCalled()
    expect(browseDataFns.refreshUncategorizedImages).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'End browse drag' }))
    await waitFor(() => {
      expect(browseDataFns.refreshCategories).toHaveBeenCalled()
      expect(browseDataFns.refreshUncategorizedImages).toHaveBeenCalled()
    })
  })
})

describe('App breadcrumb navigation links', () => {
  beforeEach(() => {
    resetFixtures()
    mockImage.categoryId = 3
    mockInitialPath = mockDeepPath
  })

  it('navigates to an ancestor depth from a category breadcrumb link', async () => {
    render(<App />)

    const categoryBreadcrumb = await screen.findByLabelText('category breadcrumb')
    fireEvent.click(within(categoryBreadcrumb).getByText('Head Pathologies'))

    await waitFor(() =>
      expect(
        within(screen.getByLabelText('category breadcrumb')).queryByText(
          'Intracranial Hemorrhages ICH 1',
        ),
      ).not.toBeInTheDocument(),
    )
  })

  it('returns to the root from the category breadcrumb Home link', async () => {
    render(<App />)

    const categoryBreadcrumb = await screen.findByLabelText('category breadcrumb')
    fireEvent.click(within(categoryBreadcrumb).getByText('Home'))

    await waitFor(() => expect(screen.queryByText('Head Pathologies')).not.toBeInTheDocument())
  })

  it('clears the image when navigating from an image breadcrumb category link', async () => {
    render(<App />)
    await screen.findByText('Intracranial Hemorrhages ICH 1')
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    const imageBreadcrumb = screen.getByLabelText('image breadcrumb')
    fireEvent.click(within(imageBreadcrumb).getByText('Intracranial Hemorrhages ICH 1'))
    expect(shareableImageStateMock.clearImage).toHaveBeenCalled()
  })

  it('clears the image when navigating from the image breadcrumb Home link', async () => {
    render(<App />)
    await screen.findByText('Intracranial Hemorrhages ICH 1')
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))

    fireEvent.click(within(screen.getByLabelText('image breadcrumb')).getByText('Home'))
    expect(shareableImageStateMock.clearImage).toHaveBeenCalled()
  })
})

describe('App collections deep links (#1414)', () => {
  const originalUrl = `${window.location.pathname}${window.location.search}`

  beforeEach(() => {
    resetFixtures()
    popStateHandler = null
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  /** The Collections surface only mounts once `GET /api/features` resolves on. */
  async function renderWithCollectionsEnabled() {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
  }

  it('shows the drawer Fab at the Browse root and opens its cards', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([
      makeApiCollectionSummary({ name: 'Sequence overview' }),
    ])

    render(<App />)

    await screen.findByRole('button', { name: 'My collections' })
    expect(document.querySelector('[data-fill-viewport="true"]')).not.toBeInTheDocument()
    expect(getComputedStyle(screen.getByTestId('my-collections-frame')).height).toBe('0px')
    expect(getComputedStyle(screen.getByRole('main')).paddingBottom).toBe('68.5px')
    fireEvent.click(await screen.findByRole('button', { name: 'My collections' }))
    // No heading — the always-mounted trigger button doubles as the
    // sheet's accessible name.
    expect(await screen.findByRole('dialog', { name: 'My collections' })).toBeInTheDocument()
    expect(screen.getByText('Sequence overview')).toBeInTheDocument()
    expect(apiMocks.fetchCollections).toHaveBeenCalledWith({ mine: true, limit: 8 })
  })

  it('does not fetch or show the drawer when its flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: false,
    })

    render(<App />)

    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    expect(apiMocks.fetchCollections).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
  })

  it('shows the drawer Fab inside a category', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    mockInitialPath = [mockCategories[0]]

    render(<App />)

    expect(await screen.findByRole('button', { name: 'My collections' })).toBeInTheDocument()
    expect(apiMocks.fetchCollections).toHaveBeenCalledWith({ mine: true, limit: 8 })
  })

  it('does not show the drawer when the owned feed is empty', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([])

    render(<App />)

    await waitFor(() =>
      expect(apiMocks.fetchCollections).toHaveBeenCalledWith({ mine: true, limit: 8 }),
    )
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
  })

  it('keeps the drawer visible in the image viewer (#1608)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])

    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'Open image' }))
    expect(await screen.findByText(/Image Viewer 101/)).toBeInTheDocument()
    expect(document.querySelector('[data-fill-viewport="true"]')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'My collections' })).toBeInTheDocument()
    expect(getComputedStyle(screen.getByTestId('my-collections-frame')).height).toBe('64.5px')
    expect(getComputedStyle(screen.getByRole('main')).paddingBottom).toBe('4px')
  })

  it('shows the drawer on the Collections list page', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])

    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))

    expect(screen.getByTestId('collections-page')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'My collections' })).toBeInTheDocument()
  })

  it('replaces the drawer with the unpaged page feed under collection homes (#2102)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
      collection_homes: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])

    await renderWithCollectionsEnabled()
    // Browse neither fetches the owned feed nor shows the drawer Fab under
    // collection homes — the feed exists for the My Collections page only.
    expect(apiMocks.fetchCollections).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    expect(screen.getByTestId('collections-page')).toBeInTheDocument()
    await waitFor(() => expect(collectionsPageProps.current?.myCollections).toHaveLength(1))
    // The page feed is the full owned set — never the drawer's eight-card slice.
    expect(apiMocks.fetchCollections).toHaveBeenCalledWith({ mine: true, limit: undefined })
    expect(apiMocks.fetchCollections).not.toHaveBeenCalledWith({ mine: true, limit: 8 })
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('my-collections-frame')).not.toBeInTheDocument()
    expect(collectionsPageProps.current?.collectionHomesEnabled).toBe(true)
  })

  // The `?page=my-collections` spelling itself is covered at the writer
  // level — this harness replaces useNavigationHistory/useShareableImageState
  // with URL-free mocks, so no `?page=` is ever written here. See
  // useNavigationHistory.test.ts / useShareableImageState.test.ts (#2102).

  it('opens the My Collections page from a ?page=my-collections deep link (#2102)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: false,
      collection_homes: true,
    })
    window.history.replaceState(null, '', '/?page=my-collections')

    render(<App />)
    expect(await screen.findByTestId('collections-page')).toBeInTheDocument()
  })

  it('opens the legacy manage deep link as the table view under collection homes (#2102)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: false,
      collection_homes: true,
    })
    window.history.replaceState(null, '', '/?page=manage-collections')

    render(<App />)
    expect(await screen.findByTestId('collections-page')).toBeInTheDocument()
    expect(collectionsPageProps.current?.initialView).toBe('table')
  })

  it('routes the card Manage affordance to the detail with the one-shot manage intent (#2102)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: false,
      collection_homes: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary({ id: 12 })])

    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await screen.findByTestId('collections-page')

    const onManageCollection = collectionsPageProps.current?.onManageCollection as
      ((id: number) => void) | undefined
    expect(typeof onManageCollection).toBe('function')
    act(() => onManageCollection!(12))
    await waitFor(() =>
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12'),
    )
    expect(collectionsPageProps.current?.manageRequestId).toBe(12)
  })

  it('scopes the ownerless admin-access open intent to the signing-in admin (#2102 review)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: false,
      collection_homes: true,
      access_levels: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([])
    apiMocks.fetchCollection.mockResolvedValue(makeApiCollection({ id: 11 }))
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, id: 1, role: 'admin' },
      canManageUsers: true,
    }
    collectionsDataMocks.useRealHook = true

    const { rerender } = render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab admin' }))
    await screen.findByTestId('admin-page')
    fireEvent.click(screen.getByRole('button', { name: 'Open orphan with opt-in' }))
    await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenLastCalledWith(11, true))

    // A different admin signs in on the same browser: navigation resets to
    // Browse, but the intent set must be scoped to the first session — an
    // opt-in admin A made never rides admin B's reopen of the same private
    // record.
    authState = { ...authState, currentUser: { ...mockCurrentUser, id: 2, role: 'admin' } }
    rerender(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await screen.findByTestId('collections-page')
    apiMocks.fetchCollection.mockClear()
    act(() => {
      ;(collectionsPageProps.current?.onOpenCollection as (id: number) => void)(11)
    })
    await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenLastCalledWith(11, false))
  })

  it('shows the drawer on an open collection detail (#1608)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    window.history.replaceState(null, '', '/?collection=12')

    await renderWithCollectionsEnabled()

    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
    expect(document.querySelector('[data-fill-viewport="true"]')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'My collections' })).toBeInTheDocument()
    expect(getComputedStyle(screen.getByTestId('my-collections-frame')).height).toBe('64.5px')
    expect(getComputedStyle(screen.getByRole('main')).paddingBottom).toBe('4px')
  })

  it('hides the drawer on the Manage and Admin pages', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    authState = { ...authState, canManageUsers: true }
    window.history.replaceState(null, '', '/?page=manage')

    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
    expect(apiMocks.fetchCollections).not.toHaveBeenCalledWith({ mine: true, limit: 8 })

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab admin' }))
    expect(screen.getByTestId('admin-page')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
  })

  it('opens a collection from the drawer on the Collections page without Browse context (#1608)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    window.history.replaceState(null, '', '/?page=collections')

    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'My collections' }))
    fireEvent.click(await screen.findByText('Skull comparison'))

    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '1')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '1' },
      { collectionFromBrowse: false },
    )
  })

  it('refetches the shelf feed when navigating between Browse and Collections (#1608)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    const shelfCalls = () =>
      apiMocks.fetchCollections.mock.calls.filter(([arg]) => arg?.mine === true && arg?.limit === 8)
        .length

    await renderWithCollectionsEnabled()
    await waitFor(() => expect(shelfCalls()).toBe(1))

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await waitFor(() => expect(shelfCalls()).toBe(2))
  })

  it('creates a collection from the drawer on a Collections page without Browse context (#1608)', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'student' as const },
      canEditContent: false,
    }
    collectionsDataMocks.create.mockResolvedValue(
      makeCollection({ id: 42, name: 'Drawer collection', categoryId: null }),
    )
    window.history.replaceState(null, '', '/?page=collections')

    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'My collections' }))
    fireEvent.click(await screen.findByRole('button', { name: 'New collection' }))
    fireEvent.change(await screen.findByLabelText('Collection name'), {
      target: { value: 'Drawer collection' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    // The detail opens without Browse context — Close returns to the
    // Collections list — and the shelf refetches so the new card appears.
    await waitFor(() =>
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '42'),
    )
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '42' },
      { collectionFromBrowse: false },
    )
    const shelfCalls = apiMocks.fetchCollections.mock.calls.filter(
      ([arg]) => arg?.mine === true && arg?.limit === 8,
    )
    expect(shelfCalls.length).toBeGreaterThanOrEqual(2)
  })

  it('creates a collection from the drawer and opens its collection page', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_home_shelf: true,
    })
    apiMocks.fetchCollections.mockResolvedValue([makeApiCollectionSummary()])
    authState = {
      ...authState,
      currentUser: { ...mockCurrentUser, role: 'student' as const },
      canEditContent: false,
    }
    collectionsDataMocks.create.mockResolvedValue(
      makeCollection({ id: 42, name: 'Drawer collection', categoryId: null }),
    )

    render(<App />)

    fireEvent.click(await screen.findByRole('button', { name: 'My collections' }))
    fireEvent.click(screen.getByRole('button', { name: 'New collection' }))
    fireEvent.change(await screen.findByLabelText('Collection name'), {
      target: { value: 'Drawer collection' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))

    await waitFor(() =>
      expect(collectionsDataMocks.create).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Drawer collection', type: 'sequence' }),
      ),
    )
    expect(await screen.findByTestId('collections-page')).toHaveAttribute('data-selected', '42')
  })

  it('opens the Collections tab from the shell for a student', async () => {
    authState = { ...authState, canEditContent: false, canViewPeople: false }
    await renderWithCollectionsEnabled()
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('restores ?collection={id} on load and selects that collection', async () => {
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
  })

  it('returns to the Collections list when the tab is clicked from a detail', async () => {
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('opens the Collections list from ?page=collections', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('seeds the Type filter from ?type=sequence and revalidates on tab re-click (#1629)', async () => {
    window.history.replaceState(null, '', '/?page=collections&type=sequence')
    collectionsDataMocks.useRealHook = true
    await renderWithCollectionsEnabled()
    // Cards is the default view — the paged endpoint carries the type
    // filter plus the default sort/page params (#1631).
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(1))
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'sequence', page: 1 }),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(2))
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'sequence' }),
    )
  })

  it('revalidates the list when Back restores it from collection detail', async () => {
    window.history.replaceState(null, '', '/?page=collections&type=sequence')
    collectionsDataMocks.useRealHook = true
    await renderWithCollectionsEnabled()
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    await waitFor(() =>
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5'),
    )
    await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenCalledTimes(1))
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(1)

    window.history.replaceState(null, '', '/?page=collections&type=sequence')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(2))
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'sequence' }),
    )
  })

  it('requests only the selected type for the ?type=synchronized deep link (#1629)', async () => {
    window.history.replaceState(null, '', '/?page=collections&type=synchronized')
    collectionsDataMocks.useRealHook = true
    await renderWithCollectionsEnabled()
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalledTimes(1))
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'synchronized' }),
    )
  })

  it('applies ?type= restored by Back as the Type filter (#1629)', async () => {
    collectionsDataMocks.useRealHook = true
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalled())
    apiMocks.fetchCollectionsPaged.mockClear()

    window.history.replaceState(null, '', '/?page=collections&type=synchronized')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    await waitFor(() => expect(apiMocks.fetchCollectionsPaged).toHaveBeenCalled())
    expect(apiMocks.fetchCollectionsPaged).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'synchronized' }),
    )
  })

  it('pushes ?collection={id} history when a collection is opened and ?page=collections when closed', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '5' },
      {
        collectionFromBrowse: false,
      },
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
    // No `type` param while the Type filter is 'all' (#1629).
    expect(pushNavStateMock).toHaveBeenLastCalledWith('collections', [], null, undefined)
  })

  it('opens a member image in the normal ?image= view from the collection detail', async () => {
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection image' }))
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(await screen.findByText(/Image Viewer 101/)).toBeInTheDocument()
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [1], 101)
  })

  it('ignores a graph image fetch that resolves after the collection changed (#1638)', async () => {
    let resolveImage: (img: ApiImage) => void = () => {}
    apiMocks.fetchImage.mockReturnValue(
      new Promise<ApiImage>((res) => {
        resolveImage = res
      }),
    )
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()

    const onOpenImageById = collectionsPageProps.current?.onOpenImageById as (id: number) => void
    act(() => onOpenImageById(10))
    await waitFor(() => expect(apiMocks.fetchImage).toHaveBeenCalledWith(10))

    // Switching the collection detail before the fetch lands must
    // invalidate the stale result (#1638 review).
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    await act(async () => {
      resolveImage({
        id: 10,
        name: 'Graph image',
        thumb: '/t.jpg',
        tile_sources: '/t.dzi',
        category_id: 1,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: 1,
        height: 1,
        file_size: 1,
        created_at: '2024-01-01T00:00:00Z',
        updated_at: '2024-01-01T00:00:00Z',
      })
    })

    expect(screen.queryByText(/Image Viewer/)).not.toBeInTheDocument()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
  })

  it('fills the viewport on the collections page when the graph view is reported (#1630)', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    // Cards/table do not fill.
    expect(document.querySelector('[data-fill-viewport="true"]')).toBeNull()

    act(() => {
      ;(collectionsPageProps.current?.onViewChange as (v: string) => void)('graph')
    })
    expect(document.querySelector('[data-fill-viewport="true"]')).not.toBeNull()

    act(() => {
      ;(collectionsPageProps.current?.onViewChange as (v: string) => void)('cards')
    })
    expect(document.querySelector('[data-fill-viewport="true"]')).toBeNull()
  })

  it('restores the selected collection from the URL on back/forward', async () => {
    await renderWithCollectionsEnabled()
    expect(popStateHandler).not.toBeNull()

    window.history.replaceState(null, '', '/?collection=12')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    window.history.replaceState(null, '', '/?page=collections')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')

    window.history.replaceState(null, '', '/')
    act(() => {
      popStateHandler!('browse', [], null)
    })
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('restores ?collection={id}&item={image_id} on load (#1416)', async () => {
    window.history.replaceState(null, '', '/?collection=5&item=99')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')
  })

  it('forwards collection transfer calls to collectionsData.transfer (#1531)', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    const onTransfer = collectionsPageProps.current?.onTransfer as (
      id: number,
      programId: number | null,
    ) => Promise<unknown>
    await act(async () => {
      await onTransfer(5, 2)
    })
    expect(collectionsDataMocks.transfer).toHaveBeenCalledWith(5, 2)
  })

  it('forwards owner saves to collectionsData.saveOwners (#1531)', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    const onSaveOwners = collectionsPageProps.current?.onSaveOwners as (
      id: number,
      userIds: number[],
    ) => Promise<unknown>
    await act(async () => {
      await onSaveOwners(5, [7, 9])
    })
    expect(collectionsDataMocks.saveOwners).toHaveBeenCalledWith(5, [7, 9])
  })

  it('ignores ?item= without a collection param', async () => {
    window.history.replaceState(null, '', '/?item=99')
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Drop files on grid' })).toBeInTheDocument()
  })

  it('pushes ?collection={id}&item={image_id} history when the sequence position changes', async () => {
    window.history.replaceState(null, '', '/?collection=5')
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Select item 99' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      {
        collection: '5',
        item: '99',
      },
      { collectionFromBrowse: false },
    )
  })

  it('restores the sequence position from the URL on back/forward', async () => {
    window.history.replaceState(null, '', '/?collection=5')
    await renderWithCollectionsEnabled()

    window.history.replaceState(null, '', '/?collection=5&item=99')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')

    window.history.replaceState(null, '', '/?collection=5')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')
  })

  it('clears the sequence position when the collection is closed or another opens', async () => {
    window.history.replaceState(null, '', '/?collection=5&item=99')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')

    window.history.replaceState(null, '', '/?collection=5&item=99')
    act(() => {
      popStateHandler!('collections', [], null)
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', '99')
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-item', 'null')
  })
})

describe('App collection browse context (#1529)', () => {
  const originalUrl = `${window.location.pathname}${window.location.search}`

  beforeEach(() => {
    resetFixtures()
    popStateHandler = null
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  async function renderWithCollectionsEnabled() {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
  }

  it('opens a collection tile from a nested scope with ?cat context and returns to it on close', async () => {
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [1])

    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [1],
      null,
      { collection: '5' },
      {
        collectionFromBrowse: true,
      },
    )
    // The detail breadcrumb handler jumps to the filed Browse scope (#1559).
    expect(collectionsPageProps.current?.onNavigateCategory).toBeTypeOf('function')

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [1])
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('opens a collection tile from the Browse root and returns to Browse home on close (#1592)', async () => {
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '5' },
      {
        collectionFromBrowse: true,
      },
    )

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [])
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('restores the Browse-root origin from ?from=browse on reload and returns to Browse home on close (#1592)', async () => {
    window.history.replaceState(null, '', '/?collection=12&from=browse')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [])
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('converting the open category to a collection truncates the Browse path (#2123 review)', async () => {
    // Viewing the deep leaf (id 3) when the structure dialog converts it —
    // the category leaves the tree, so Browse falls back to its parent.
    mockInitialPath = mockDeepPath
    await renderWithCollectionsEnabled()
    await screen.findByText('Intracranial Hemorrhages ICH 1')

    fireEvent.click(screen.getByRole('button', { name: 'Convert category to collection' }))
    expect(apiMocks.convertCategoryToCollection).toHaveBeenCalledWith(3)

    await waitFor(() =>
      expect(screen.queryByText('Intracranial Hemorrhages ICH 1')).not.toBeInTheDocument(),
    )
    const categoryBreadcrumb = screen.getByLabelText('category breadcrumb')
    expect(within(categoryBreadcrumb).getByText('Head Pathologies')).toBeInTheDocument()
  })

  it('renders the #2150 hierarchy: state trigger, text Upload Images, and the Create group', async () => {
    mockInitialPath = [{ ...mockCategories[0] }]
    await renderWithCollectionsEnabled()

    const trigger = await screen.findByRole('button', {
      name: 'Category visibility: Visible',
    })
    expect(trigger).toHaveAttribute('aria-haspopup', 'menu')
    expect(screen.getByRole('button', { name: 'Upload Images' })).toHaveClass('MuiButton-text')
    expect(screen.getByRole('button', { name: 'Create category' })).toHaveClass(
      'MuiButton-outlined',
    )
    expect(screen.getByRole('button', { name: 'Create collection' })).toHaveClass(
      'MuiButton-contained',
    )
    // The state trigger sits in the crumb-metadata cell — before the scope
    // chips — while the actions stay on the right.
    const programChip = screen.getAllByTestId('program-chip')[0]
    expect(trigger.compareDocumentPosition(programChip)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(
      programChip.compareDocumentPosition(screen.getByRole('button', { name: 'Upload Images' })),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    // "CREATE:" visually groups the two creation actions; no overflow
    // menu exists on this toolbar — convert/delete live in Manage
    // structure.
    expect(screen.getByText('CREATE:')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'More browse actions' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem', { name: 'Convert to collection' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Delete category' })).toBeNull()
  })

  it('opens the shared collection form from the Collection creation action', async () => {
    mockInitialPath = [{ ...mockCategories[0] }]
    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Create collection' }))
    expect(await screen.findByLabelText('Collection name')).toBeInTheDocument()
  })

  it('omits the Create group when neither creation action is available (#2150)', async () => {
    // A stale path leaves no live category (suppresses Category) and the
    // flag off suppresses Collection — only Upload Images survives.
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    mockInitialPath = [{ ...mockCategories[0], id: 99, label: 'Deleted' }]

    render(<App />)
    await screen.findByLabelText('category breadcrumb')

    expect(screen.queryByText('CREATE:')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create category' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create collection' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload Images' })).toBeInTheDocument()
  })

  it('offers Hide category from the Visible trigger and reuses the toggle (#2150)', async () => {
    mockInitialPath = [{ ...mockCategories[0] }]
    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Category visibility: Visible' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Hide category' }))

    expect(categoryActionsMock.toggleCategoryVisibility).toHaveBeenCalledWith(mockCategories[0].id)
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Hide category' })).not.toBeInTheDocument(),
    )
  })

  it('offers Show category from the Hidden trigger and reuses the toggle (#2150)', async () => {
    mockInitialPath = [{ ...mockCategories[0] }]
    mockCategories[0].status = 'hidden'
    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Category visibility: Hidden' }))
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Show category' }))

    expect(categoryActionsMock.toggleCategoryVisibility).toHaveBeenCalledWith(mockCategories[0].id)
    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Show category' })).not.toBeInTheDocument(),
    )
  })

  it('renders Hidden by parent as informational — no menu, no Show action (#2150)', async () => {
    mockCategories.splice(0, mockCategories.length, {
      ...mockCategories[0],
      status: 'hidden',
      children: [
        {
          ...mockCategories[0],
          id: 2,
          label: 'Child scope',
          parentId: mockCategories[0].id,
          children: [],
          status: 'active',
        },
      ],
    })
    mockInitialPath = [mockCategories[0], mockCategories[0].children[0]]
    await renderWithCollectionsEnabled()

    const status = await screen.findByRole('button', {
      name: 'Category visibility: Hidden by parent',
    })
    expect(status).toBeDisabled()
    expect(status).not.toHaveAttribute('aria-haspopup')
    fireEvent.click(status)
    expect(screen.queryByRole('menuitem', { name: 'Show category' })).not.toBeInTheDocument()
    expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
  })

  it('closes the visibility menu when history navigation changes the category (#2150)', async () => {
    mockCategories.splice(0, mockCategories.length, {
      ...mockCategories[0],
      children: [
        {
          ...mockCategories[0],
          id: 2,
          label: 'Child scope',
          parentId: mockCategories[0].id,
          children: [],
          status: 'active',
        },
      ],
    })
    mockInitialPath = [mockCategories[0], mockCategories[0].children[0]]
    await renderWithCollectionsEnabled()

    fireEvent.click(await screen.findByRole('button', { name: 'Category visibility: Visible' }))
    expect(await screen.findByRole('menuitem', { name: 'Hide category' })).toBeInTheDocument()

    act(() => {
      popStateHandler!('browse', [mockCategories[0].id], null)
    })

    await waitFor(() =>
      expect(screen.queryByRole('menuitem', { name: 'Hide category' })).not.toBeInTheDocument(),
    )
    expect(categoryActionsMock.toggleCategoryVisibility).not.toHaveBeenCalled()
  })

  it('renders no category visibility control at the Browse root (#2150)', async () => {
    await renderWithCollectionsEnabled()

    await screen.findByLabelText('category breadcrumb')
    expect(screen.queryByRole('button', { name: /^Category visibility: / })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Upload Images' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create collection' })).toBeInTheDocument()
  })

  it('converting the open collection to a category lands Browse on the parent scope (#2123 review)', async () => {
    structureActionMocks.convertTarget = { id: 5, categoryId: 1, version: 1 }
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    pushNavStateMock.mockClear()
    // The harness stubs URL sync — the guard that the current entry still
    // identifies the collection reads the real `?collection=` param.
    window.history.replaceState(null, '', '/?cat=1&collection=5')

    fireEvent.click(screen.getByRole('button', { name: 'Convert collection to category' }))
    expect(apiMocks.convertCollectionToCategory).toHaveBeenCalledWith(5, {})

    // Replace — not push — so browser Back cannot reopen the dead
    // `?collection=` entry (#2123 review round 2).
    await waitFor(() => expect(replaceNavStateMock).toHaveBeenLastCalledWith('browse', [1]))
    expect(pushNavStateMock).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('deleting the open collection from the structure dialog closes its detail (#2123 review)', async () => {
    structureActionMocks.convertTarget = { id: 5, categoryId: 1, version: 1 }
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    pushNavStateMock.mockClear()
    window.history.replaceState(null, '', '/?cat=1&collection=5')

    fireEvent.click(screen.getByRole('button', { name: 'Delete collection in structure' }))

    // Opened from Browse — closing restores the Browse scope, like Close,
    // but the dead entry is replaced rather than pushed (#2123 review round 2).
    await waitFor(() => expect(replaceNavStateMock).toHaveBeenLastCalledWith('browse', [1]))
    expect(pushNavStateMock).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('deleting a list-opened collection replaces the entry with the Collections list (#2123 review)', async () => {
    structureActionMocks.convertTarget = { id: 12, categoryId: null, version: 1 }
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
    pushNavStateMock.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Delete collection in structure' }))

    await waitFor(() =>
      expect(replaceNavStateMock).toHaveBeenLastCalledWith('collections', [], null, undefined),
    )
    expect(pushNavStateMock).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null'),
    )
  })

  it("converting an inactive collection leaves the Search destination's entry intact (#2123 review)", async () => {
    // Search category results navigate Browse without clearing the
    // collection selection — the current history entry then belongs to the
    // Search destination, and conversion must not replace it.
    structureActionMocks.convertTarget = { id: 5, categoryId: 1, version: 1 }
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')

    fireEvent.click(screen.getByRole('button', { name: 'Select category from search' }))
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
    const searchPush = pushNavStateMock.mock.calls.at(-1)
    pushNavStateMock.mockClear()
    replaceNavStateMock.mockClear()

    fireEvent.click(screen.getByRole('button', { name: 'Convert collection to category' }))
    expect(apiMocks.convertCollectionToCategory).toHaveBeenCalledWith(5, {})

    await waitFor(() => expect(apiMocks.convertCollectionToCategory).toHaveBeenCalled())
    // No history write at all — the Search destination's pushed entry is
    // the last navigation record and stays reachable via Back.
    expect(replaceNavStateMock).not.toHaveBeenCalled()
    expect(pushNavStateMock).not.toHaveBeenCalled()
    expect(searchPush?.[0]).toBe('browse')
  })

  it('resolves a Forward entry for a deleted collection to its Browse origin (#2123 review)', async () => {
    // Back → delete → Forward: the forward entry still carries the dead
    // `?collection=` id, so the pop must resolve to the Browse scope the
    // detail was opened from instead of loading a not-found detail.
    structureActionMocks.convertTarget = { id: 5, categoryId: 1, version: 1 }
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open category' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open collection tile' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')

    window.history.replaceState(null, '', '/?cat=1&collection=5')
    fireEvent.click(screen.getByRole('button', { name: 'Delete collection in structure' }))
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())

    window.history.replaceState(null, '', '/?cat=1&collection=5')
    expect(window.location.search).toBe('?cat=1&collection=5')
    act(() => {
      popStateHandler!('collections', [1], null, { collectionFromBrowse: true })
    })

    // Landed on Browse at the origin scope — no dead detail selection.
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(screen.getByLabelText('category breadcrumb')).toBeInTheDocument()
  })

  it('resolves a Forward entry for a deleted list-opened collection to the bare list (#2123 review)', async () => {
    structureActionMocks.convertTarget = { id: 12, categoryId: null, version: 1 }
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    fireEvent.click(screen.getByRole('button', { name: 'Delete collection in structure' }))
    await waitFor(() =>
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null'),
    )

    window.history.replaceState(null, '', '/?collection=12')
    act(() => {
      popStateHandler!('collections', [], null, {})
    })

    // Stays on the Collections list with no selection — the dead detail
    // never loads.
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('restores the Browse-root origin from ?from=browse on popstate (#1592)', async () => {
    await renderWithCollectionsEnabled()
    expect(popStateHandler).not.toBeNull()

    window.history.replaceState(null, '', '/?collection=12&from=browse')
    act(() => {
      popStateHandler!('collections', [], null, {})
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [])
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })

  it('keeps a bare ?collection={id} link closing to the Collections list (#1592)', async () => {
    window.history.replaceState(null, '', '/?collection=12')
    await renderWithCollectionsEnabled()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    fireEvent.click(screen.getByRole('button', { name: 'Close collection' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('collections', [], null, undefined)
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', 'null')
  })

  it('wires breadcrumb navigation and hide/show props for the detail header (#1559)', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '5' },
      {
        collectionFromBrowse: false,
      },
    )
    expect(collectionsPageProps.current?.onNavigateCategory).toBeTypeOf('function')
    expect(collectionsPageProps.current?.onToggleHidden).toBeTypeOf('function')
    expect(collectionsPageProps.current?.categories).toBeDefined()
  })

  it('refreshes Browse data after a hide/show toggle so tiles are not stale (#1559)', async () => {
    window.history.replaceState(null, '', '/?page=collections')
    await renderWithCollectionsEnabled()
    fireEvent.click(screen.getByRole('button', { name: 'Open collection 5' }))

    collectionsDataMocks.setHidden.mockResolvedValue({ id: 5 })
    browseDataFns.refreshCategories.mockClear()

    const onToggleHidden = collectionsPageProps.current?.onToggleHidden as (c: {
      id: number
      hidden: boolean
    }) => Promise<unknown>
    await act(() => onToggleHidden({ id: 5, hidden: false }))
    expect(collectionsDataMocks.setHidden).toHaveBeenCalledWith(5, true)
    expect(browseDataFns.refreshCategories).toHaveBeenCalled()
  })

  it('restores the browse context for a collection entry on back/forward', async () => {
    await renderWithCollectionsEnabled()
    expect(popStateHandler).not.toBeNull()

    window.history.replaceState(null, '', '/?collection=12&cat=1')
    act(() => {
      popStateHandler!('collections', [1], null, { collectionFromBrowse: true })
    })
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')

    // The detail breadcrumb clears the detail and navigates Browse to the
    // collection's filed location (#1559).
    const onNavigateCategory = collectionsPageProps.current?.onNavigateCategory as (
      p: MockCategory[],
    ) => void
    act(() => onNavigateCategory([{ ...mockCategories[0], id: 7 }]))
    expect(pushNavStateMock).toHaveBeenLastCalledWith('browse', [7])
    await waitFor(() => expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument())
  })
})

describe('App collections feature flag (COLLECTIONS_ENABLED)', () => {
  const originalUrl = `${window.location.pathname}${window.location.search}`

  beforeEach(() => {
    resetFixtures()
    popStateHandler = null
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  it('tells the shell collections are enabled once GET /api/features says so', async () => {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    expect(apiMocks.fetchFeatures).toHaveBeenCalledTimes(1)
  })

  it('reports collections disabled to the shell when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    render(<App />)
    await waitFor(() => expect(apiMocks.fetchFeatures).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('false')
  })

  it.each(['instructor', 'student'] as const)(
    'opens a shared detail outside the owned gallery without loading inventory (%s)',
    async (role) => {
      collectionsDataMocks.useRealHook = true
      realBoardNavigation.enabled = true
      authState.currentUser = { ...mockCurrentUser, role }
      apiMocks.fetchFeatures.mockResolvedValue({
        collections: true,
        collection_domains: true,
        collection_homes: true,
        collections_student_access: true,
      })
      apiMocks.fetchCollection.mockResolvedValue(
        makeApiCollection({ id: 12, visibility: 'public', category_id: 15 }),
      )
      window.history.replaceState(null, '', '/?collection=12')
      render(<App />)
      await waitFor(() => expect(apiMocks.fetchCollection).toHaveBeenCalledWith(12, false))
      fireEvent.click(screen.getByText('Close collection'))
      expect(window.location.search).toBe('?page=my-collections')
      expect(apiMocks.fetchCollections).toHaveBeenCalledWith({
        mine: true,
        domain: role === 'student' ? undefined : 'personal',
        limit: undefined,
      })
      expect(apiMocks.fetchCollectionsPaged).not.toHaveBeenCalled()
      expect(apiMocks.fetchCollectionOwners).not.toHaveBeenCalled()
      expect(collectionsPageProps.current?.myCollections).toEqual([])
    },
  )

  it('hides collections navigation and falls back to Browse for a gated student', async () => {
    authState.currentUser = { ...mockCurrentUser, role: 'student' }
    authState.canEditContent = false
    authState.canViewPeople = false
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_student_access: false,
      collection_domains: true,
      collections_home_shelf: true,
    })
    window.history.replaceState(null, '', '/?collection=12')
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Drop files on grid' })).toBeInTheDocument()
    expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('false')
    expect(screen.queryByRole('button', { name: 'Shell tab collections' })).not.toBeInTheDocument()
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'My collections' })).not.toBeInTheDocument()
    expect(apiMocks.fetchCollections).not.toHaveBeenCalled()
  })

  it.each(['staff', 'instructor', 'admin'] as const)(
    'keeps collections accessible to %s while student access is off',
    async (role) => {
      authState.currentUser = { ...mockCurrentUser, role }
      apiMocks.fetchFeatures.mockResolvedValue({
        collections: true,
        collections_student_access: false,
      })
      window.history.replaceState(null, '', '/?collection=12')
      render(<App />)
      expect(
        await screen.findByRole('button', { name: 'Shell tab collections' }),
      ).toBeInTheDocument()
      expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
    },
  )

  it('keeps student collections accessible when student access is on', async () => {
    authState.currentUser = { ...mockCurrentUser, role: 'student' }
    apiMocks.fetchFeatures.mockResolvedValue({
      collections: true,
      collections_student_access: true,
    })
    window.history.replaceState(null, '', '/?collection=12')
    render(<App />)
    expect(await screen.findByRole('button', { name: 'Shell tab collections' })).toBeInTheDocument()
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
  })

  it('treats a failed /api/features request as every flag off', async () => {
    apiMocks.fetchFeatures.mockRejectedValue(new Error('boom'))
    render(<App />)
    await waitFor(() => expect(apiMocks.fetchFeatures).toHaveBeenCalled())
    await act(async () => {})
    expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('false')
  })

  it('falls back to browse from ?collection={id} when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    window.history.replaceState(null, '', '/?collection=12')
    render(<App />)
    // Never renders the Collections page against a 404 API, even before the
    // flags resolve.
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Drop files on grid' })).toBeInTheDocument()
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
  })

  it('falls back to browse from ?page=collections when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    window.history.replaceState(null, '', '/?page=collections')
    render(<App />)
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Drop files on grid' })).toBeInTheDocument()
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
  })

  it('falls back to browse from ?page=manage-collections when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    window.history.replaceState(null, '', '/?page=manage-collections')
    render(<App />)
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Drop files on grid' })).toBeInTheDocument()
    expect(screen.queryByTestId('collections-page')).not.toBeInTheDocument()
  })

  it('still honours ?collection={id} once the flag resolves on', async () => {
    window.history.replaceState(null, '', '/?collection=12')
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '12')
  })
})

describe('App "Add to Collection" from the image view (#1415)', () => {
  const originalUrl = `${window.location.pathname}${window.location.search}`

  beforeEach(() => {
    resetFixtures()
    popStateHandler = null
    addToCollectionMocks.addImagesToCollection.mockReset()
    addToCollectionMocks.createCollectionWithImages.mockReset()
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  async function openImageWithCollectionsEnabled() {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    return await screen.findByRole('button', { name: 'Add to Collection' })
  }

  it('offers visible Add to Collection and Share View buttons for a student (#2150 revert)', async () => {
    authState = { ...authState, canEditContent: false, canViewPeople: false }
    const button = await openImageWithCollectionsEnabled()
    expect(button).toBeEnabled()
    expect(button).toHaveTextContent('Add to Collection')
    expect(screen.queryByText('ADD TO:')).toBeNull()
    // No curator controls — no edit pencil, and no header delete affordance
    // (deletion lives inside the edit dialog).
    expect(screen.queryByRole('button', { name: 'Edit image details' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Share View' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete image/ })).not.toBeInTheDocument()
  })

  it('omits Add to Collection when the flag is off; Share View stays', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    render(<App />)
    await waitFor(() => expect(apiMocks.fetchFeatures).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(await screen.findByRole('button', { name: 'Share View' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Add to Collection' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Delete image/ })).not.toBeInTheDocument()
  })

  it('carries no header delete affordance — deletion lives inside Edit Details (#2150 revert)', async () => {
    render(<App />)
    await waitFor(() => expect(apiMocks.fetchFeatures).toHaveBeenCalled())
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.queryByRole('button', { name: /Delete image/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit image details' })).toBeInTheDocument()
  })

  it('disables the Add to Collection button while canvas edit mode is active', async () => {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    fireEvent.click(screen.getByRole('button', { name: 'Enter canvas edit' }))
    expect(screen.getByRole('button', { name: 'Add to Collection' })).toBeDisabled()
    expect(screen.queryByTestId('add-to-collection-dialog')).not.toBeInTheDocument()
  })

  it('desaturates the header buttons when the image is inactive', async () => {
    mockImage.active = false
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open image' }))
    expect(screen.getByRole('button', { name: 'Add to Collection' })).toHaveStyle({
      filter: 'grayscale(1)',
    })
  })

  it('opens the dialog for the selected image and shows a View collection action on success', async () => {
    addToCollectionMocks.addImagesToCollection.mockResolvedValue({
      status: 'added',
      collection: { id: 9, name: 'Skull set' },
      addedCount: 1,
    })
    const button = await openImageWithCollectionsEnabled()
    fireEvent.click(button)
    expect(screen.getByTestId('add-to-collection-dialog')).toHaveAttribute(
      'data-image-ids',
      String(mockImage.id),
    )

    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))
    await waitFor(() =>
      expect(addToCollectionMocks.addImagesToCollection).toHaveBeenCalledWith(9, [mockImage.id]),
    )
    expect(await screen.findByText('Added to "Skull set".')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByTestId('add-to-collection-dialog')).not.toBeInTheDocument(),
    )

    fireEvent.click(screen.getByRole('button', { name: 'View collection' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '9')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '9' },
      {
        collectionFromBrowse: false,
      },
    )
  })

  it('reports an already-present image as an informational no-op and closes', async () => {
    addToCollectionMocks.addImagesToCollection.mockResolvedValue({
      status: 'already',
      collection: { id: 9, name: 'Skull set' },
    })
    fireEvent.click(await openImageWithCollectionsEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))
    expect(await screen.findByText('This image is already in "Skull set".')).toBeInTheDocument()
    await waitFor(() =>
      expect(screen.queryByTestId('add-to-collection-dialog')).not.toBeInTheDocument(),
    )
    expect(screen.queryByRole('button', { name: 'View collection' })).not.toBeInTheDocument()
  })

  it('keeps the dialog open with an error when a synchronized collection is full', async () => {
    addToCollectionMocks.addImagesToCollection.mockResolvedValue({
      status: 'full',
      collection: { id: 9, name: 'Skull set', type: 'synchronized' },
    })
    fireEvent.click(await openImageWithCollectionsEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))
    expect(
      await screen.findByText(
        'Adding this selection to "Skull set" would exceed the 4-image limit for synchronized collections.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByTestId('add-to-collection-dialog')).toBeInTheDocument()
  })

  it('routes API failures to the error snackbar and keeps the dialog open', async () => {
    addToCollectionMocks.addImagesToCollection.mockRejectedValue(
      new ApiError(409, 'Collection was modified by another user'),
    )
    fireEvent.click(await openImageWithCollectionsEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))
    expect(
      await screen.findByText(
        'This item was modified by another user. Please refresh and try again.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByTestId('add-to-collection-dialog')).toBeInTheDocument()
  })

  it('creates a new collection with the image preset and offers to view it', async () => {
    addToCollectionMocks.createCollectionWithImages.mockResolvedValue({
      id: 11,
      name: 'Fresh',
    })
    fireEvent.click(await openImageWithCollectionsEnabled())
    fireEvent.click(screen.getByRole('button', { name: 'Create collection' }))
    await waitFor(() =>
      expect(addToCollectionMocks.createCollectionWithImages).toHaveBeenCalledWith(
        { name: 'Fresh' },
        [mockImage.id],
      ),
    )
    expect(await screen.findByText('Added to "Fresh".')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'View collection' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '11')
  })
})

describe('App search collections integration (#1418)', () => {
  const originalUrl = `${window.location.pathname}${window.location.search}`

  beforeEach(() => {
    resetFixtures()
    popStateHandler = null
    addToCollectionMocks.addImagesToCollection.mockReset()
    addToCollectionMocks.createCollectionWithImages.mockReset()
    searchCollectionMocks.collections = []
  })

  afterEach(() => {
    window.history.replaceState(null, '', originalUrl)
  })

  it("passes the caller's visible collections to the search modal when the flag is on", async () => {
    searchCollectionMocks.collections = [{ id: 5, name: 'Skull set' }]
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    expect(await screen.findByTestId('search-collection-count')).toHaveTextContent('1')
  })

  it('passes no collections to the search modal when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: false })
    searchCollectionMocks.collections = [{ id: 5, name: 'Skull set' }]
    render(<App />)
    await waitFor(() => expect(apiMocks.fetchFeatures).toHaveBeenCalled())
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    expect(await screen.findByTestId('search-collection-count')).toHaveTextContent('0')
  })

  it('navigates to ?collection={id} when a collection result is selected', async () => {
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Select collection 5' }))
    expect(screen.getByTestId('collections-page')).toHaveAttribute('data-selected', '5')
    expect(pushNavStateMock).toHaveBeenLastCalledWith(
      'collections',
      [],
      null,
      { collection: '5' },
      {
        collectionFromBrowse: false,
      },
    )
  })

  it('opens Add to Collection with the multi-selected image ids even with no image open', async () => {
    addToCollectionMocks.addImagesToCollection.mockResolvedValue({
      status: 'added',
      collection: { id: 9, name: 'Skull set' },
      addedCount: 2,
    })
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    // No image is open — selection came from search results.
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add selected images to collection' }))

    expect(screen.getByTestId('add-to-collection-dialog')).toHaveAttribute(
      'data-image-ids',
      '10,11',
    )
    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))
    await waitFor(() =>
      expect(addToCollectionMocks.addImagesToCollection).toHaveBeenCalledWith(9, [10, 11]),
    )
    expect(await screen.findByText('Added 2 images to "Skull set".')).toBeInTheDocument()
  })

  it('reports a genuinely overflowing synchronized add with a count-neutral message', async () => {
    // Under-cap rows stay clickable (membership dedupe is authoritative), so
    // a 'full' result can arrive from a collection holding fewer than four.
    addToCollectionMocks.addImagesToCollection.mockResolvedValue({
      status: 'full',
      collection: { id: 9, name: 'Skull set', type: 'synchronized' },
    })
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Shell search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add selected images to collection' }))
    fireEvent.click(screen.getByRole('button', { name: 'Pick collection' }))

    await waitFor(() =>
      expect(addToCollectionMocks.addImagesToCollection).toHaveBeenCalledWith(9, [10, 11]),
    )
    expect(
      await screen.findByText(
        'Adding this selection to "Skull set" would exceed the 4-image limit for synchronized collections.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByTestId('add-to-collection-dialog')).toBeInTheDocument()
  })

  it('routes Manage-dialog search adds to the dialog draft when Search closes first (#1567)', async () => {
    // SearchModal fires onClose() before onAddImagesToCollection — the manage
    // target must survive that ordering (it resets on open, not on close).
    // Picks stage into the dialog's draft via `stageAdd`; nothing persists
    // until the dialog's Done commits (#1567).
    render(<App />)
    await waitFor(() =>
      expect(screen.getByTestId('shell-collections-enabled')).toHaveTextContent('true'),
    )
    // Mount the collections page in THIS App instance — the props capture can
    // still hold a previous test's stale callbacks otherwise.
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab collections' }))
    await screen.findByTestId('collections-page')
    const requestSearch = collectionsPageProps.current?.onRequestCollectionImageSearch as (
      c: { id: number; name: string },
      stageAdd: (images: { id: number }[]) => { status: string; addedCount: number },
    ) => void
    const stageAdd = vi.fn().mockReturnValue({ status: 'added', addedCount: 2 })
    await act(async () => requestSearch({ id: 7, name: 'Managed set' }, stageAdd))
    // The real SearchModal order: close fires first, then the add callback.
    fireEvent.click(screen.getByRole('button', { name: 'Close search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add selected images to collection' }))

    await waitFor(() =>
      expect(stageAdd).toHaveBeenCalledWith([
        expect.objectContaining({ id: 10 }),
        expect.objectContaining({ id: 11 }),
      ]),
    )
    // Nothing hits the API — the dialog commits on Done.
    expect(addToCollectionMocks.addImagesToCollection).not.toHaveBeenCalled()
    // The generic picker is skipped — the manage dialog already named the target.
    expect(screen.queryByTestId('add-to-collection-dialog')).not.toBeInTheDocument()
    expect(
      await screen.findByText('Staged 2 images for "Managed set" — press Done to apply.'),
    ).toBeInTheDocument()
  })
})

describe('Boards navigation', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/')
  })
  beforeEach(() => {
    resetFixtures()
    mockCategories[0].images = [mockImage]
    realBoardNavigation.enabled = true
    window.history.replaceState(null, '', '/?page=boards&board=5&section=11')
    apiMocks.fetchFeatures.mockResolvedValue({ collections: true, markers: true })
    apiMocks.fetchImage.mockResolvedValue({
      id: 101,
      name: 'Specimen Image',
      thumb: '/thumb.jpg',
      tile_sources: '/tiles.dzi',
      category_id: 1,
      copyright: null,
      description: null,
      active: true,
      sort_order: 0,
      metadata_extra: null,
      version: 1,
      width: 1024,
      height: 1024,
      file_size: 100,
      created_at: '',
      updated_at: '',
    })
  })
  it('ignores obsolete grouping parameters on the Board deep link, and resets to the overview on utility entry', async () => {
    render(<App />)
    const page = await screen.findByTestId('boards-page')
    expect(page).toHaveAttribute('data-board', '5')
    expect(page).not.toHaveAttribute('data-section')
    fireEvent.click(screen.getByRole('button', { name: 'Shell Boards' }))
    await waitFor(() =>
      expect(screen.getByTestId('boards-page')).toHaveAttribute('data-board', 'null'),
    )
    expect(window.location.search).toBe('?page=boards')
  })
  it('Back closes a Board opened from the overview', async () => {
    window.history.replaceState(null, '', '/?page=boards')
    render(<App />)
    expect(await screen.findByTestId('boards-page')).toHaveAttribute('data-board', 'null')
    fireEvent.click(screen.getByRole('button', { name: 'Select Board' }))
    await waitFor(() =>
      expect(screen.getByTestId('boards-page')).toHaveAttribute('data-board', '5'),
    )
    await act(async () => {
      const popped = new Promise<void>((resolve) =>
        window.addEventListener('popstate', () => resolve(), { once: true }),
      )
      window.history.back()
      await popped
    })
    await waitFor(() =>
      expect(screen.getByTestId('boards-page')).toHaveAttribute('data-board', 'null'),
    )
    expect(window.location.search).toBe('?page=boards')
  })
  it('keeps the saved viewport and browser Back returns to the Board', async () => {
    const goBack = async () => {
      await act(async () => {
        const popped = new Promise<void>((resolve) =>
          window.addEventListener('popstate', () => resolve(), { once: true }),
        )
        window.history.back()
        await popped
      })
    }
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    expect(screen.queryByRole('button', { name: 'Share View' })).not.toBeInTheDocument()
    expect(imageViewerProps.current?.onShareView).toEqual(expect.any(Function))
    expect(imageViewerProps.current?.initialViewport).toEqual({
      x: 0.46,
      y: 0.29,
      zoom: 2.5,
      rotation: 90,
    })
    expect(window.location.search).toContain('rotation=90')
    await goBack()
    await waitFor(() =>
      expect(screen.getByTestId('boards-page')).toHaveAttribute('data-board', '5'),
    )
    expect(window.location.search).toBe('?page=boards&board=5')
  })
  it('focuses the selected Marker and carries it in the URL', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    expect(imageViewerProps.current?.markerFocus).toMatchObject({
      id: 7,
      imageId: 101,
      navigate: true,
    })
    expect(window.location.search).toContain('marker=7')
  })
  it('opens the Board dialog over the viewer when the viewer requests a Board', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    const host = document.createElement('div')
    act(() => {
      ;(
        imageViewerProps.current?.onOpenBoard as (
          id: number,
          container?: HTMLElement | null,
        ) => void
      )(7, host)
    })
    const dialog = await screen.findByTestId('board-dialog')
    expect(dialog).toHaveAttribute('data-board', '7')
    // The opening viewer's container reaches the dialog for full-page portals.
    expect(dialog).toHaveAttribute('data-container', 'viewer')
    // The viewer stays mounted and the URL stays on the image — no Boards navigation.
    expect(screen.getByText(/Image Viewer 101/)).toBeInTheDocument()
    expect(window.location.search).not.toContain('page=boards')
  })
  it('restores a shared viewport instead of re-centring when popping to a marker link', async () => {
    const goBack = async () => {
      await act(async () => {
        const popped = new Promise<void>((resolve) =>
          window.addEventListener('popstate', () => resolve(), { once: true }),
        )
        window.history.back()
        await popped
      })
    }
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    expect(imageViewerProps.current?.markerFocus).toMatchObject({ id: 7, navigate: true })
    // Leaving for Boards pushes a second entry; Back pops to the recorded
    // `?marker=7&x/y/zoom` entry — the shared viewport wins, so no re-centre;
    // the recorded coords ride along so the mounted viewer can restore them.
    fireEvent.click(screen.getByRole('button', { name: 'Shell Boards' }))
    await screen.findByTestId('boards-page')
    await goBack()
    await waitFor(() =>
      expect(imageViewerProps.current?.markerFocus).toMatchObject({
        id: 7,
        imageId: 101,
        navigate: false,
        viewport: { x: 0.46, y: 0.29, zoom: 2.5, rotation: 90 },
      }),
    )
  })
  it('restores the recorded viewport when popping between markers on one image', async () => {
    const goBack = async () => {
      await act(async () => {
        const popped = new Promise<void>((resolve) =>
          window.addEventListener('popstate', () => resolve(), { once: true }),
        )
        window.history.back()
        await popped
      })
    }
    render(<App />)
    // Marker A from Boards, then marker B via the in-place Board dialog on
    // the same image — two history entries (Devin Review scenario).
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    expect(imageViewerProps.current?.markerFocus).toMatchObject({ id: 7, navigate: true })
    act(() => {
      ;(imageViewerProps.current?.onOpenBoard as (id: number) => void)(7)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Open dialog other view' }))
    await waitFor(() =>
      expect(imageViewerProps.current?.markerFocus).toMatchObject({ id: 8, navigate: true }),
    )
    // Back pops to A's entry: same image stays mounted, so the recorded
    // viewport must ride along in the focus payload to be restored.
    await goBack()
    await waitFor(() =>
      expect(imageViewerProps.current?.markerFocus).toMatchObject({
        id: 7,
        imageId: 101,
        navigate: false,
        viewport: { x: 0.46, y: 0.29, zoom: 2.5, rotation: 90 },
      }),
    )
    expect(screen.getByText(/Image Viewer 101/)).toBeInTheDocument()
  })
  it('signals the mounted viewer to reload markers after a Board dialog change', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    const before = imageViewerProps.current?.markersReloadSignal
    act(() => {
      ;(imageViewerProps.current?.onOpenBoard as (id: number) => void)(7)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Trigger Board change' }))
    await waitFor(() => expect(imageViewerProps.current?.markersReloadSignal).not.toBe(before))
  })
  it('signals a mounted collection viewer to reload markers after a Board change', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Shell tab collections' }))
    await screen.findByTestId('collections-page')
    const before = collectionsPageProps.current?.markersReloadSignal
    act(() => {
      ;(collectionsPageProps.current?.onOpenBoard as (id: number) => void)(7)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Trigger Board change' }))
    await waitFor(() => expect(collectionsPageProps.current?.markersReloadSignal).not.toBe(before))
  })
  it('reaches the Boards page through the dialog manage link', async () => {
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    await screen.findByText(/Image Viewer 101/)
    act(() => {
      ;(imageViewerProps.current?.onOpenBoard as (id: number) => void)(7)
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Manage Board dialog' }))
    await waitFor(() =>
      expect(screen.getByTestId('boards-page')).toHaveAttribute('data-board', 'null'),
    )
    expect(window.location.search).toBe('?page=boards')
    expect(screen.queryByTestId('board-dialog')).not.toBeInTheDocument()
  })
  it('does not navigate after a late image fetch if the user left Boards', async () => {
    let finish: (image: ApiImage) => void = () => {}
    apiMocks.fetchImage.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve
      }),
    )
    render(<App />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open saved view' }))
    fireEvent.click(screen.getByRole('button', { name: 'Shell tab browse' }))
    await act(async () =>
      finish({
        id: 101,
        name: 'Specimen Image',
        thumb: '/thumb.jpg',
        tile_sources: '/tiles.dzi',
        category_id: 1,
        copyright: null,
        description: null,
        active: true,
        sort_order: 0,
        metadata_extra: null,
        version: 1,
        width: 1024,
        height: 1024,
        file_size: 100,
        created_at: '',
        updated_at: '',
      }),
    )
    expect(screen.queryByText(/Image Viewer 101/)).not.toBeInTheDocument()
  })
  it('falls back to Browse from a direct link when the flag is off', async () => {
    apiMocks.fetchFeatures.mockResolvedValue({ collections: true, markers: false })
    render(<App />)
    await waitFor(() => expect(window.location.search).not.toContain('page=boards'))
    expect(screen.queryByTestId('boards-page')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Shell Boards' })).not.toBeInTheDocument()
  })
})
