import { useState, useCallback, useEffect, useMemo, useRef, useId } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import LinearProgress from '@mui/material/LinearProgress'
import Container from '@mui/material/Container'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Popover from '@mui/material/Popover'
import Typography from '@mui/material/Typography'
import Button from '@mui/material/Button'
import MuiBreadcrumbs from '@mui/material/Breadcrumbs'
import Link from '@mui/material/Link'
import Snackbar from '@mui/material/Snackbar'
import Tooltip from '@mui/material/Tooltip'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import AddToPhotosIcon from '@mui/icons-material/AddToPhotos'
import CloseIcon from '@mui/icons-material/Close'
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder'
import DeleteIcon from '@mui/icons-material/Delete'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Visibility from '@mui/icons-material/Visibility'
import EditIcon from '@mui/icons-material/Edit'
import HomeIcon from '@mui/icons-material/Home'
import LinkIcon from '@mui/icons-material/Link'
import LibraryAddIcon from '@mui/icons-material/LibraryAdd'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import ImageViewer from './components/ImageViewer'
import { useViewerEdgeNav } from './components/ViewerEdgeNav'
import { getBrowseImageNavigation } from './browseImageNavigation'
import ChangePasswordDialog from './components/ChangePasswordDialog'
import ViewerImageDetails from './components/ViewerImageDetails'
import ImageDetailsDrawer, { ImageDetailsTrigger } from './components/ImageDetailsDrawer'
import SequenceInfoDrawer from './components/SequenceInfoDrawer'
import SortableTileGrid from './components/SortableTileGrid'
import MyCollectionsDrawer, {
  MY_COLLECTIONS_ROW_CONTENT_GAP_PX,
  MY_COLLECTIONS_TRIGGER_CLEARANCE_PX,
} from './components/MyCollectionsDrawer'
import ReorderSnackbar from './components/ReorderSnackbar'
import ManageCategoriesDialog from './components/ManageCategoriesDialog'
import CollectionDuplicatesReportDialog, {
  type AbsorbConversionInfo,
} from './components/CollectionDuplicatesReportDialog'
import MeasurementReviewPage from './components/MeasurementReviewPage'
import AdminPage from './components/AdminPage'
import AppShell from './components/AppShell'
import type { Page } from './components/AppShell'
import AddEditPersonModal from './components/AddEditPersonModal'
import CollectionsPage from './components/CollectionsPage'
import type { CollectionsView } from './useCollectionsViewPreference'
import AddToCollectionDialog from './components/AddToCollectionDialog'
import CollectionEditDialog, { type CollectionFormValues } from './components/CollectionEditDialog'
import CollectionCoverPickerModal from './components/CollectionCoverPickerModal'
import ManagePage from './components/ManagePage'
import PeoplePage from './components/PeoplePage'
import LoginScreen from './components/LoginScreen'
import EditImageModal from './components/EditImageModal'
import ProgramManagementModal from './components/ProgramManagementModal'
import GroupManagementModal from './components/GroupManagementModal'
import NoticesShelf from './components/NoticesShelf'
import AnnouncementBanner from './components/AnnouncementBanner'
import AnnouncementsBell from './components/AnnouncementsBell'
import AnnouncementsPage from './components/AnnouncementsPage'
import AboutMenuItems from './components/AboutMenuItems'
import GuidePage, { type GuideDocRequest } from './components/GuidePage'
import ReportIssueModal from './components/ReportIssueModal'
import SearchModal from './components/SearchModal'
import type { TypeFilter } from './components/SearchModal'
import {
  findImageInTree,
  findCategoryPath,
  getCategoryHiddenStateFromPath,
  getCategoryHiddenStateInTree,
  isCategoryHiddenInTree,
  resolveCategoryPathByLeaf,
  updateImageInTree,
} from './treeUtils'
import {
  getCollapsedCategoryBreadcrumb,
  breadcrumbItemTextSx,
  breadcrumbCurrentTextSx,
} from './categoryUtils'
import UploadImageModal from './components/UploadImageModal'
import {
  apiCollectionSummaryToSummary,
  apiImageToItem,
  collectionFullMessage,
  collectionLinkFromBrowse,
  collectionNeedsAdminAccess,
  parseCollectionIdParam,
  parseCollectionItemParam,
  parseCollectionSlotParam,
  studentTypesAtCap,
} from './collectionUtils'
import type { StageAddImages } from './components/CollectionManageDialog'
import {
  DEFAULT_COLLECTION_FILTERS,
  toCollectionPatch,
  useCollectionsData,
} from './useCollectionsData'
import {
  createCollectionWithImages,
  useEditableCollections,
  useVisibleCollections,
} from './useAddToCollection'
import { useFeatures } from './useFeatures'
import { useImageSourceInfo } from './useImageSourceInfo'
import { useMyCollectionsShelf } from './useMyCollectionsShelf'
import { useMyCollectionsDrawerState } from './useMyCollectionsDrawerState'
import { isAcceptedFile } from './fileUtils'
import { useAuth } from './useAuth'
import {
  fetchImage as apiFetchImage,
  fetchSourceImage,
  fetchBulkImportJob,
  listSourceImages,
  fetchVersions,
  fetchFrontendVersion,
  fetchUsers,
  createProgram,
  updateProgram,
  deleteProgram,
  createGroup,
  updateGroup,
  deleteGroup,
  fetchCollections,
  fetchImageCollections,
  bulkUpdateCollections,
  bulkDeleteCollections,
  convertCategoryToCollection,
  convertCollectionToCategory,
  ApiError,
  userMessage,
  fetchAnnouncementBroadcast,
  type ApiAnnouncementBroadcast,
} from './api'
import type { ApiCollectionSummary, ApiImage, ApiUser } from './api'
import { mergeRenewedImageItemUrls } from './tileTokenRenewal'
import MoveCategoryDialog from './components/MoveCategoryDialog'
import MoveCollectionDialog from './components/MoveCollectionDialog'
import MoveRestrictionConfirmDialog from './components/MoveRestrictionConfirmDialog'
import FailedUploadsDialog from './components/FailedUploadsDialog'
import {
  bulkImportErrorSummary,
  FAILURE_COLLAPSE_THRESHOLD,
  MAX_REHYDRATED_FAILURES,
  useProcessingJobs,
} from './useProcessingJobs'
import type { ProcessingJob } from './useProcessingJobs'
import type {
  Category,
  Collection,
  CollectionSummary,
  CollectionType,
  Group,
  ImageItem,
} from './types'
import { MAX_DEPTH } from './types'
import AddCategoryDialog from './components/AddCategoryDialog'
import ConvertToCollectionDialog from './components/ConvertToCollectionDialog'
import DeleteCategoryDialog, { type DeleteCategorySubject } from './components/DeleteCategoryDialog'
import DeleteImageDialog from './components/DeleteImageDialog'
import HeaderActionsMenu, { type HeaderActionItem } from './components/HeaderActionsMenu'
import EditCategoryDialog from './components/EditCategoryDialog'
import { useColorMode } from './useColorMode'
import { useBrowseData } from './useBrowseData'
import { emitEvent, emitSessionStartedOnce, setTelemetryPage } from './observability'
import type { FrontendPage, TelemetryNavDirection } from './observability'
import {
  countDescendantSubcategories,
  formatCategoryItemCountsForCategory,
} from './components/categoryOptionUtils'
import { getInheritedRestrictionSx } from './restrictionStyles'
import { getSurfaceVariant, getVisibilityColors } from './theme'
import { useNavigationHistory, buildNavHistoryState } from './useNavigationHistory'
import { parseShareableUrlParams, useShareableImageState } from './useShareableImageState'
import { collectionsPageUrlParam, parsePageParam } from './navigation'
import BoardDialog from './components/BoardDialog'
import BoardsPopover from './components/BoardsPopover'
import BoardsPage from './components/BoardsPage'
import { markerViewParams, parseBoardLocation } from './boardUtils'
import { readViewAllSession } from './viewAllSession'
import type { ApiMarker } from './types'
import type { ViewportState } from './components/imageViewerUtils'
import { useCanvasAnnotations } from './useCanvasAnnotations'
import type { CanvasDraftHandle } from './useCanvasAnnotations'
import { useOverlayPersistence } from './useOverlayPersistence'
import { usePinnedDrawerState } from './usePinnedDrawerState'
import { useCategoryActions } from './useCategoryActions'
import { useImageActions } from './useImageActions'
import { useAnnouncements } from './useAnnouncements'
import { selectBannerAnnouncements, selectNotices } from './announcementUtils'
import { useUserProfile } from './useUserProfile'
import { useMostSevereScope, useTileOrdering } from './useTileOrdering'
import { tileOrderingCoordinator } from './tileOrdering'
import { logDrag } from './dndInstrumentation'

const EMPTY_COLLECTION_TYPES: ReadonlySet<CollectionType> = new Set()
/** Retired `?page=` value — Manage → Collections merged into the Collections Table view. */
const LEGACY_MANAGE_COLLECTIONS_PAGE = 'manage-collections'

/** Stable empty-set identity for the admin-access open intent (#2102) — a
 *  fresh `new Set()` per render would retrigger the detail fetch effect. */
const NO_ELEVATED_COLLECTION_IDS: ReadonlySet<number> = new Set()

function listFailedSourceImages() {
  return listSourceImages({ status: 'failed', limit: MAX_REHYDRATED_FAILURES })
}

export default function App() {
  const {
    currentUser,
    loading: usersLoading,
    login,
    logout,
    refreshCurrentUser,
    canManageUsers,
    canEditContent,
    canViewPeople,
  } = useAuth()
  const [changePasswordOpen, setChangePasswordOpen] = useState(false)
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)

  // Deployment flags (`GET /api/features`). Collections are dark-launched:
  // the tab and `?collection=` deep links only exist once the flag is on.
  const features = useFeatures()
  const announcementsFeed = useAnnouncements(currentUser != null)
  const [loginBroadcast, setLoginBroadcast] = useState<ApiAnnouncementBroadcast | null>(null)
  useEffect(() => {
    if (currentUser != null) return
    let cancelled = false
    const refresh = () => {
      fetchAnnouncementBroadcast()
        .then((rows) => {
          if (!cancelled) setLoginBroadcast(rows[0] ?? null)
        })
        .catch(() => {
          if (!cancelled) setLoginBroadcast(null)
        })
    }
    refresh()
    // Broadcast media tokens expire after ~60 min — refresh well before
    // that so embedded media still resolves on a long-open login screen.
    const timer = setInterval(refresh, 30 * 60 * 1000)
    return () => {
      cancelled = true
      clearInterval(timer)
    }
  }, [currentUser])
  const [announcementsFocusId, setAnnouncementsFocusId] = useState<number | null>(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('page') !== 'announcements') return null
    const id = Number(params.get('id'))
    return Number.isInteger(id) && id > 0 ? id : null
  })
  const [announcementsComposeGroupId, setAnnouncementsComposeGroupId] = useState<number | null>(
    null,
  )
  const collectionsEnabled =
    features?.collections === true &&
    (currentUser?.role !== 'student' || features?.collectionsStudentAccess === true)
  // Epic #2091 (#2102): with collection homes the Collections tab and the
  // My collections drawer become the My Collections page opened from the
  // app bar. `?page=` spells it `my-collections`, but the internal page id
  // stays `collections` everywhere (history state, popstate, telemetry).
  const collectionHomesEnabled = features?.collectionHomes === true

  // `?collection={id}` implies the Collections page (deep link, #1414);
  // `&item={image_id}` is the sequence viewer position (#1416).
  const [selectedCollectionId, setSelectedCollectionId] = useState<number | null>(() =>
    parseCollectionIdParam(window.location.search),
  )
  const [selectedCollectionSlotId, setSelectedCollectionSlotId] = useState<number | null>(() =>
    parseCollectionSlotParam(window.location.search),
  )
  const [selectedCollectionItemId, setSelectedCollectionItemId] = useState<number | null>(() =>
    parseCollectionItemParam(window.location.search),
  )
  // Whether the open collection detail was reached from a Browse tile
  // (#1529): close/back then returns to the Browse scope in `path` rather
  // than the Collections list. Deep links carrying `?cat=` start true; the
  // param-less root scope is marked `?from=browse` instead (#1592).
  const [collectionFromBrowse, setCollectionFromBrowse] = useState<boolean>(() =>
    collectionLinkFromBrowse(window.location.search),
  )
  // `?type=` deep links / popstate seed the Collections page's Type filter
  // (#1629 — one unified page; the filter state owns it after the seed).
  // The nonce re-applies the seed on every collections popstate, even when
  // the popped `?type=` value equals the current one or is absent.
  const [collectionTypeParam, setCollectionTypeParam] = useState<CollectionType | 'all'>(() => {
    const t = new URLSearchParams(window.location.search).get('type')
    return t === 'sequence' || t === 'synchronized' ? t : 'all'
  })
  const [collectionTypeSeedNonce, setCollectionTypeSeedNonce] = useState(0)
  const [collectionsRefreshToken, setCollectionsRefreshToken] = useState(0)
  const [boardLocation, setBoardLocation] = useState(() =>
    parseBoardLocation(window.location.search),
  )
  // Marker the viewer should select and reveal after external navigation
  // (Boards & Markers list or a `?marker=` link). Seeded from the URL so
  // deep links and history entries carry the target marker. `navigate`
  // re-centres on the marker's saved view — skipped when the URL carries
  // explicit viewport coords (a shared current view wins over the marker's).
  // `viewport` then carries those coords so a mounted viewer can restore
  // them on a same-image history pop, where initialViewport cannot.
  const [markerFocus, setMarkerFocus] = useState<{
    id: number
    imageId: number
    navigate?: boolean
    viewport?: ViewportState
    /**
     * The already-loaded marker record (#1985): an admin's view-all session
     * can open a Marker the viewer's unflagged fetch could never resolve —
     * carrying the record keeps that context in-memory only, so nothing in
     * the viewer's own fetches needs elevating.
     */
    marker?: ApiMarker
  } | null>(() => {
    const parsed = parseShareableUrlParams()
    return parsed.markerId != null && parsed.imageId != null
      ? {
          id: parsed.markerId,
          imageId: parsed.imageId,
          navigate: parsed.viewport == null,
          viewport: parsed.viewport,
        }
      : null
  })
  // Board opened from a viewer drawer heading — stays on the current image.
  const [boardDialogId, setBoardDialogId] = useState<number | null>(null)
  // Bumped when the in-place Board dialog mutates Marker/Board data so the
  // mounted viewer reloads its marker list and Board summaries.
  const [markersReloadTick, setMarkersReloadTick] = useState(0)
  // Container of the viewer that opened the in-place Board dialog — the
  // dialog portals into it so it stays visible in full-page viewer mode.
  const [boardDialogContainer, setBoardDialogContainer] = useState<HTMLElement | null>(null)
  const [boardsMenuAnchor, setBoardsMenuAnchor] = useState<HTMLElement | null>(null)
  const handleOpenBoardDialog = (id: number, container?: HTMLElement | null) => {
    setBoardDialogId(id)
    setBoardDialogContainer(container ?? null)
  }
  const [page, setPage] = useState<Page>(() => {
    if (parseCollectionIdParam(window.location.search) != null) return 'collections'
    const raw = new URLSearchParams(window.location.search).get('page')
    // `my-collections` is the collection-homes spelling of the collections
    // surface (#2102) — both spellings parse to the one internal page id,
    // so deep links keep working whichever overlay they were copied from.
    const p = raw == null ? null : parsePageParam(raw)
    // Manage → Collections merged into the Collections Table view.
    if (p === LEGACY_MANAGE_COLLECTIONS_PAGE) return 'collections'
    if (
      p === 'collections' ||
      p === 'boards' ||
      p === 'manage' ||
      p === 'measurement' ||
      p === 'people' ||
      p === 'admin' ||
      p === 'guide' ||
      p === 'announcements'
    )
      return p
    return 'browse'
  })

  // The page actually rendered after role gating: role-gated deep links fall
  // back to browse for unauthorized roles (e.g. a student on ?page=guide), so
  // telemetry reports this rather than the raw URL param.
  const effectivePage: FrontendPage =
    (page === 'guide' || page === 'manage' || page === 'measurement') && !canEditContent
      ? 'browse'
      : (page === 'admin' && !canManageUsers) || (page === 'people' && !canViewPeople)
        ? 'browse'
        : page === 'collections' && features != null && !collectionsEnabled
          ? 'browse'
          : page === 'boards' && features != null && !features.markers
            ? 'browse'
            : page

  useEffect(() => {
    if (features == null || features.markers || page !== 'boards') return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- flags arrive after the deep link is parsed
    setPage('browse')
    setBoardLocation({ boardId: null })
  }, [features, page])

  // A collections deep link on a deployment with the flag off falls back to
  // browse once the flags are known (the page renders nothing until then).
  useEffect(() => {
    if (features == null || collectionsEnabled || page !== 'collections') return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- URL state can only be corrected once the flags arrive
    setPage('browse')
    setSelectedCollectionId(null)
    setCollectionFromBrowse(false)
  }, [features, collectionsEnabled, page])

  const lastEmittedPageRef = useRef<FrontendPage | null>(null)
  useEffect(() => {
    if (!currentUser) return
    if (lastEmittedPageRef.current === effectivePage) return
    const fromPage = lastEmittedPageRef.current
    lastEmittedPageRef.current = effectivePage
    emitEvent({
      event: 'navigation.page_changed',
      action: 'navigate',
      outcome: 'success',
      page: effectivePage,
      from_page: fromPage === null ? undefined : fromPage,
    })
  }, [effectivePage, currentUser])

  useEffect(() => {
    setTelemetryPage(effectivePage)
  }, [effectivePage])

  useEffect(() => {
    if (usersLoading || !currentUser) return
    emitSessionStartedOnce(effectivePage)
  }, [currentUser, effectivePage, usersLoading])

  const [path, setPath] = useState<Category[]>([])
  const pathRef = useRef(path)
  useEffect(() => {
    pathRef.current = path
  })

  const lastEmittedCategoryRef = useRef<number | null>(null)
  const lastEmittedPathIdsRef = useRef<number[]>([])
  useEffect(() => {
    if (!currentUser) return
    const categoryId = path.length > 0 ? path[path.length - 1].id : null
    if (lastEmittedCategoryRef.current === categoryId) return
    const fromCategoryId = lastEmittedCategoryRef.current
    lastEmittedCategoryRef.current = categoryId
    const prevIds = lastEmittedPathIdsRef.current
    const ids = path.map((c) => c.id)
    lastEmittedPathIdsRef.current = ids
    if (categoryId === null) return
    const isPrefix = (a: number[], b: number[]) => a.every((id, i) => b[i] === id)
    const direction: TelemetryNavDirection =
      prevIds.length < ids.length && isPrefix(prevIds, ids)
        ? 'down'
        : prevIds.length > ids.length && isPrefix(ids, prevIds)
          ? 'up'
          : 'jump'
    emitEvent({
      event: 'navigation.page_changed',
      action: 'navigate_category',
      outcome: 'success',
      page,
      category_id: categoryId,
      from_category_id: fromCategoryId ?? undefined,
      direction,
    })
  }, [path, currentUser, page])
  const [selectedImage, setSelectedImage] = useState<ImageItem | null>(null)
  // Leaving the Marker-focused image consumes the focus, so returning to it
  // through Browse/Collections opens the canvas without a Marker card.
  const focusImageId = selectedImage?.id ?? null
  const [prevFocusImageId, setPrevFocusImageId] = useState(focusImageId)
  if (focusImageId !== prevFocusImageId) {
    setPrevFocusImageId(focusImageId)
    if (markerFocus && prevFocusImageId === markerFocus.imageId) setMarkerFocus(null)
  }
  const graphImageEpoch = useRef(0)
  // "Image details" drawer open state — per-user furniture: stays open
  // across image changes and reloads until intentionally closed; canvas
  // edit entry still closes it.
  const { open: imageDetailsOpen, setOpen: setImageDetailsOpen } = usePinnedDrawerState(
    currentUser?.id != null ? String(currentUser.id) : 'anonymous',
    'image-details',
  )
  const imageDetailsTriggerRef = useRef<HTMLButtonElement>(null)
  // Title/description card docked at the viewport's top-left — same furniture
  // as the sequence viewer's info drawer; it stays open across image changes
  // and reloads until intentionally closed (canvas edit entry still closes it).
  const imageInfoDrawer = usePinnedDrawerState(
    currentUser?.id != null ? String(currentUser.id) : 'anonymous',
    'image-info-drawer',
    page === 'browse' && selectedImage != null,
    true,
    'sequence-info-drawer',
  )
  const imageInfoTriggerRef = useRef<HTMLButtonElement>(null)
  const imageInfoDrawerId = useId()
  const [imageDetailsImageId, setImageDetailsImageId] = useState<number | null>(null)
  const currentImageId = selectedImage?.id ?? null
  if (currentImageId !== imageDetailsImageId) {
    // React "adjust state when a prop changes" pattern.
    setImageDetailsImageId(currentImageId)
  }
  const imageSourceInfo = useImageSourceInfo(
    selectedImage?.id ?? null,
    selectedImage?.version ?? 0,
    imageDetailsOpen,
  )
  const selectedImageRef = useRef<ImageItem | null>(null)
  useEffect(() => {
    selectedImageRef.current = selectedImage
  })
  // #1586: collections the viewed image belongs to, shown in the metadata row.
  // Server-filtered to those the caller may view. The result is tagged with the
  // image id it was fetched for; a late response for a previously-viewed image
  // is dropped by the `cancelled` guard in the effect below.
  const [imageCollectionsResult, setImageCollectionsResult] = useState<{
    imageId: number
    rows: ApiCollectionSummary[]
  } | null>(null)
  // Invalidate the stored result the instant the viewed image changes (React's
  // "adjust state during render" reset pattern). Without this, re-opening an
  // image whose memberships have since changed would keep showing the old names
  // whenever every refresh attempt fails — the stale result still matches the
  // id. Resetting here makes a failed refresh fall back to "no row", not stale
  // data, and also avoids flashing the previous image's collections.
  const [collectionsResultImageId, setCollectionsResultImageId] = useState<number | null>(null)
  if ((selectedImage?.id ?? null) !== collectionsResultImageId) {
    setCollectionsResultImageId(selectedImage?.id ?? null)
    setImageCollectionsResult(null)
  }
  useEffect(() => {
    const imageId = selectedImage?.id
    // Skip entirely when collections are dark-launched off: no point adding a
    // guaranteed-404 request to every image view on flag-off deployments.
    if (imageId == null || !collectionsEnabled) return
    let cancelled = false
    let retryTimer: ReturnType<typeof setTimeout> | undefined
    let attempts = 0
    const run = () => {
      void fetchImageCollections(imageId)
        .then((rows) => {
          if (!cancelled) setImageCollectionsResult({ imageId, rows })
        })
        .catch((err: unknown) => {
          if (cancelled) return
          // A 404 is the definitive answer — the image is hidden/inactive/not
          // viewable — so record an empty result (no row). A transient failure
          // (network error or 5xx) must NOT be cached as empty, or it would
          // falsely claim the image is in no collections; retry a couple of
          // times with backoff, then leave the row hidden without asserting it.
          if (err instanceof ApiError && err.status === 404) {
            setImageCollectionsResult({ imageId, rows: [] })
          } else if (attempts < 2) {
            attempts += 1
            retryTimer = setTimeout(run, 1500 * attempts)
          }
        })
    }
    run()
    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
    }
  }, [selectedImage?.id, collectionsEnabled])
  const selectedImageCollections =
    imageCollectionsResult && imageCollectionsResult.imageId === selectedImage?.id
      ? imageCollectionsResult.rows
      : []
  const [dialogOpen, setDialogOpen] = useState(false)
  const [myCollectionsCreateOpen, setMyCollectionsCreateOpen] = useState(false)
  const [myCollectionsCapState, setMyCollectionsCapState] = useState<{
    userId: number
    types: ReadonlySet<CollectionType>
  } | null>(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const [fileDropCategoryId, setFileDropCategoryId] = useState<number | null>(null)
  // Upload-into-collection (#2101): pre-set home destination for the upload
  // modal, requested from the collection view / Manage dialog.
  const [uploadCollectionId, setUploadCollectionId] = useState<number | null>(null)
  const [droppedFiles, setDroppedFiles] = useState<File[]>([])
  const [fileDragActive, setFileDragActive] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const dragActiveRef = useRef(false)
  const browseDragActiveRef = useRef(false)
  const manageDragActiveRef = useRef(false)
  const pendingRefreshRef = useRef(false)
  const fileDragCounter = useRef(0)
  const [manageUploadOpen, setManageUploadOpen] = useState(false)
  const [addCatOpen, setAddCatOpen] = useState(false)
  const [pendingConvertCategory, setPendingConvertCategory] = useState<Category | null>(null)
  const [pendingDeleteCategory, setPendingDeleteCategory] = useState<DeleteCategorySubject | null>(
    null,
  )
  const [programsPopoverAnchor, setProgramsPopoverAnchor] = useState<HTMLElement | null>(null)
  const [groupsPopoverAnchor, setGroupsPopoverAnchor] = useState<HTMLElement | null>(null)
  const [editNameCategory, setEditNameCategory] = useState<Category | null>(null)

  const [errorSnack, setErrorSnack] = useState<string | null>(null)
  const [successSnack, setSuccessSnack] = useState<{
    message: string
    trackingUrl?: string | null
    action?: { label: string; onClick: () => void }
  } | null>(null)
  const [infoSnack, setInfoSnack] = useState<string | null>(null)
  const [warnSnack, setWarnSnack] = useState<string | null>(null)
  const [moveSnack, setMoveSnack] = useState<{
    message: string
    onUndo: () => void
    onView?: () => void
  } | null>(null)
  const [reorderCount, setReorderCount] = useState(0)
  // Report issue modal state
  const [reportIssueOpen, setReportIssueOpen] = useState(false)

  // Component versions (every signed-in role, fetched on sign-in).  Backend +
  // backup are returned by ``/api/admin/version``; frontend is served by
  // its own nginx at ``/version`` (envsubst-rendered from the Helm
  // chart's ``APP_VERSION`` env at container start — see
  // ``charts/frontend/files/default.conf.template``), so the displayed
  // string reflects the deployed image tag rather than a build-time
  // constant that would survive ``release-retag.yaml``'s digest
  // promotion into production pulls.
  const [backendVersion, setBackendVersion] = useState<string | null>(null)
  const [backupVersion, setBackupVersion] = useState<string | null>(null)
  const [frontendVersion, setFrontendVersion] = useState<string | null>(null)

  // Browse data (categories, images, collections, programs, background refresh)
  const {
    categories,
    categoriesLoading,
    setCategories,
    uncategorizedImages,
    uncategorizedLoaded,
    setUncategorizedImages,
    currentCollections,
    programs,
    groups,
    setGroups,
    loadCategories,
    loadUncategorizedImages,
    loadPrograms,
    loadGroups,
    refreshCategories,
    refreshUncategorizedImages,
    currentImages,
    liveCategoryPath,
    ancestorProgramIds,
    ancestorGroupIds,
    currentCategories,
  } = useBrowseData({ path, currentUser, dragActive, collectionsEnabled })

  // `path` holds navigation-time snapshots; when a background refresh
  // commits a new tree, swap in the leaf's live ancestry so `?cat=`/history
  // state and breadcrumb labels track it — via replaceState, never a new
  // history entry (#1590). The check is gated on the tree commit itself so
  // a locally confirmed edit (the rename/visibility `setPath` patch applied
  // while a refresh failed) is not reverted until the authoritative tree
  // lands. A leaf that has left the tree keeps its stale `path` (#1588).
  const [reconciledCategories, setReconciledCategories] = useState(categories)
  if (categories !== reconciledCategories) {
    setReconciledCategories(categories)
    if (
      path.length > 0 &&
      liveCategoryPath.length > 0 &&
      (path.length !== liveCategoryPath.length ||
        path.some((seg, i) => seg !== liveCategoryPath[i]))
    ) {
      setPath(liveCategoryPath)
    }
  }

  // Reported upward by CollectionsPage — the list graph fills the viewport
  // like the image/collection viewers (#1630 feedback). Declared before the
  // data hook because it selects the list fetch mode: Graph needs the full
  // visible set, Cards/Table one server-paged result (#1631).
  const [collectionsListView, setCollectionsListView] = useState<CollectionsView>('cards')

  // Ids whose first detail read must carry the admin-access opt-in (#2102
  // review): rows opened from the Admin page's ownerless list were listed
  // with `admin_access`, so a Private orphan would otherwise 404 on open
  // while the fleet Admin-view toggle is off. The hook re-gates per read
  // (flag + admin role), and a held detail self-elevates afterwards. The
  // set is scoped to the signed-in user — an opt-in one admin made never
  // rides the next session on a shared browser.
  const [elevatedCollectionIntent, setElevatedCollectionIntent] = useState<{
    userId: number | null
    ids: ReadonlySet<number>
  }>({ userId: null, ids: NO_ELEVATED_COLLECTION_IDS })
  const elevatedCollectionIds =
    elevatedCollectionIntent.userId === (currentUser?.id ?? null)
      ? elevatedCollectionIntent.ids
      : NO_ELEVATED_COLLECTION_IDS

  // Collections data (#1414). The list fetch runs only while the tab is
  // active; the `move`/`loadCollection` actions are mounted unconditionally
  // so filed Browse collection moves (#1529) keep list/detail state in sync.
  const collectionsData = useCollectionsData({
    markersEnabled: features?.markers === true,
    enabled: collectionsEnabled && page === 'collections' && currentUser != null,
    currentUser,
    selectedCollectionId,
    type: collectionTypeParam,
    typeSeedNonce: collectionTypeSeedNonce,
    refreshToken: collectionsRefreshToken,
    backgroundRefresh: page === 'collections' && selectedCollectionId == null,
    accessLevelsEnabled: features?.accessLevels === true,
    listMode: collectionsListView === 'graph' ? 'full' : 'paged',
    elevatedCollectionIds,
  })

  // The My collections drawer exists only before collection homes (#2102):
  // with homes on, the owned-collections feed instead serves the My
  // Collections page sections — uncapped, since the page lists everything
  // the caller owns rather than the drawer's eight-card slice.
  const myCollectionsDrawerEnabled =
    !collectionHomesEnabled &&
    collectionsEnabled &&
    features?.collectionsHomeShelf === true &&
    currentUser != null &&
    (page === 'browse' || page === 'collections')
  const myCollectionsFeedEnabled =
    myCollectionsDrawerEnabled ||
    (collectionHomesEnabled && collectionsEnabled && currentUser != null && page === 'collections')
  const {
    collections: myCollectionsShelf,
    reload: reloadMyCollectionsShelf,
    error: myCollectionsError,
  } = useMyCollectionsShelf(
    myCollectionsFeedEnabled,
    collectionHomesEnabled ? undefined : 8,
    currentUser?.id ?? null,
  )
  // Drawer-originated collection opens keep the caller's origin: from Browse
  // or the image viewer Close returns to the Browse scope; from a
  // Collections page it returns to the Collections list (#1529, #1608).
  const myCollectionsOriginFromBrowse = page === 'browse'
  // The shelf now lives on both Browse and Collections pages, so moving
  // between them (not just mount, and not arriving from a page where the
  // hook's own `enabled` flip already refetches) re-primes the owned feed
  // (#1608).
  const previousPageRef = useRef(page)
  useEffect(() => {
    const previousPage = previousPageRef.current
    previousPageRef.current = page
    if (
      previousPage !== page &&
      myCollectionsDrawerEnabled &&
      (previousPage === 'browse' || previousPage === 'collections')
    )
      reloadMyCollectionsShelf()
  }, [page, myCollectionsDrawerEnabled, reloadMyCollectionsShelf])

  // Collections Table bulk edit (#1578): the API applies the diff
  // atomically; a category move also invalidates every affected tile-order
  // scope so a cached revision can't falsely 409 a reorder.
  const handleBulkUpdateCollections = useCallback(
    async (
      ids: number[],
      data: { category_id?: number | null; hidden?: boolean },
      rows: CollectionSummary[],
    ) => {
      // Elevated rows in the selection keep the opt-in (#1985): toggle for
      // the request, or any selected row is Private-and-not-owned.
      const adminAccess =
        collectionsData.filters.adminAccess ||
        (features?.accessLevels === true &&
          currentUser?.role === 'admin' &&
          rows.some((row) => collectionNeedsAdminAccess(row, currentUser)))
      await bulkUpdateCollections({ collection_ids: ids, ...data }, adminAccess)
      if (data.category_id !== undefined) {
        const selected = new Set(ids)
        const affected = new Set<number | null>()
        // `rows` carries the selection — paged list state only holds the
        // current page, so selected rows may be off-page (#1631).
        for (const c of rows) {
          if (selected.has(c.id) && (c.categoryId ?? null) !== data.category_id) {
            affected.add(c.categoryId ?? null)
            affected.add(data.category_id)
          }
        }
        for (const scope of affected) tileOrderingCoordinator.invalidateRevision(scope)
      }
      await collectionsData.reload()
      refreshCategories()
      reloadMyCollectionsShelf()
    },
    [
      collectionsData,
      refreshCategories,
      reloadMyCollectionsShelf,
      currentUser,
      features?.accessLevels,
    ],
  )
  const handleBulkDeleteCollections = useCallback(
    async (ids: number[]) => {
      await bulkDeleteCollections({ collection_ids: ids }, collectionsData.filters.adminAccess)
      await collectionsData.reload()
      refreshCategories()
      reloadMyCollectionsShelf()
    },
    [collectionsData, refreshCategories, reloadMyCollectionsShelf],
  )
  const {
    open: myCollectionsDrawerOpen,
    setOpen: setMyCollectionsDrawerOpen,
    pinned: myCollectionsDrawerPinned,
    setPinned: setMyCollectionsDrawerPinned,
  } = useMyCollectionsDrawerState(currentUser?.id != null ? String(currentUser.id) : 'anonymous')
  const myCollectionsDrawerVisible =
    myCollectionsDrawerEnabled && myCollectionsShelf != null && myCollectionsShelf.length > 0
  // Old Manage → Collections links open the Collections page on its Table
  // view; cleared once the user leaves Collections so later visits open on
  // Cards as usual.
  const [collectionsInitialView, setCollectionsInitialView] = useState<CollectionsView | undefined>(
    () =>
      new URLSearchParams(window.location.search).get('page') === LEGACY_MANAGE_COLLECTIONS_PAGE
        ? 'table'
        : undefined,
  )
  if (collectionsInitialView != null && page !== 'collections') {
    setCollectionsInitialView(undefined)
  }
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('page') !== LEGACY_MANAGE_COLLECTIONS_PAGE) return
    // The continuous URL sync re-spells this `my-collections` once the
    // collection-homes flag arrives (#2102) — the internal id is what matters here.
    params.set('page', 'collections')
    window.history.replaceState(
      window.history.state,
      '',
      `${window.location.pathname}?${params.toString()}`,
    )
  }, [])
  const onViewerPage =
    (page === 'browse' && selectedImage != null) ||
    (page === 'collections' && (selectedCollectionId != null || collectionsListView === 'graph'))
  // No banner where the post is already in view: the Announcements page lists every post, and
  // Home shows pinned ones on the Notices shelf (#1953).
  const homeShelfIds =
    page === 'browse' && selectedImage == null && path.length === 0
      ? new Set(selectNotices(announcementsFeed.announcements).map((a) => a.id))
      : undefined
  const bannerCandidates =
    page === 'announcements'
      ? []
      : selectBannerAnnouncements(announcementsFeed.announcements, homeShelfIds)
  const bannerPost = bannerCandidates[0]
  const myCollectionsTypesAtLimit =
    currentUser?.role === 'student' && myCollectionsCapState?.userId === currentUser.id
      ? myCollectionsCapState.types
      : EMPTY_COLLECTION_TYPES

  useEffect(() => {
    if (
      !myCollectionsDrawerVisible ||
      !myCollectionsDrawerOpen ||
      currentUser?.role !== 'student'
    ) {
      return
    }

    let cancelled = false
    void fetchCollections({ mine: true })
      .then((rows) => {
        if (!cancelled) {
          setMyCollectionsCapState({
            userId: currentUser.id,
            types: studentTypesAtCap((rows ?? []).map(apiCollectionSummaryToSummary), currentUser),
          })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMyCollectionsCapState({ userId: currentUser.id, types: new Set() })
        }
      })

    return () => {
      cancelled = true
    }
  }, [currentUser, myCollectionsDrawerOpen, myCollectionsDrawerVisible])

  // One Collections page since #1629: the old detail-driven type-page sync
  // is gone — a detail no longer needs to switch the list's type filter.

  // Navigation-safe reorder coordinator for the current Browse scope
  // (epic #975, issue #979).
  const browseScopeId = path.length > 0 ? path[path.length - 1].id : null
  const tileOrdering = useTileOrdering(browseScopeId)
  const browseTileOrderingProp = useMemo(
    () => ({
      displayOrder: tileOrdering.displayOrder,
      reportOrder: tileOrdering.reportOrder,
      claimGeneration: tileOrdering.claimGeneration,
    }),
    [tileOrdering.displayOrder, tileOrdering.reportOrder, tileOrdering.claimGeneration],
  )

  const selectedImageCategoryHidden = useMemo(
    () => getCategoryHiddenStateInTree(categories, selectedImage?.categoryId),
    [categories, selectedImage?.categoryId],
  )
  // Derive from the live ancestry, not the navigation-time `path` snapshots,
  // so a background refresh that hides or reparents an ancestor is reflected.
  const currentCategoryHiddenState = useMemo(
    () => getCategoryHiddenStateFromPath(liveCategoryPath),
    [liveCategoryPath],
  )
  const imageViewerHiddenByCategory = useMemo(
    () => selectedImageCategoryHidden.hidden || currentCategoryHiddenState.hidden,
    [selectedImageCategoryHidden.hidden, currentCategoryHiddenState.hidden],
  )
  const categoryPageHiddenSx = useMemo(
    () =>
      currentCategoryHiddenState.hidden
        ? {
            filter: 'grayscale(100%)',
          }
        : undefined,
    [currentCategoryHiddenState.hidden],
  )
  const inactiveViewerActionSx = useMemo(
    () =>
      selectedImage?.active && !imageViewerHiddenByCategory
        ? undefined
        : {
            filter: 'grayscale(100%)',
          },
    [selectedImage?.active, imageViewerHiddenByCategory],
  )
  const imageViewerCategoryHiddenSx = useMemo(
    () =>
      imageViewerHiddenByCategory
        ? {
            filter: 'grayscale(100%)',
          }
        : undefined,
    [imageViewerHiddenByCategory],
  )
  const breadcrumbProgramItems = useMemo(() => {
    const leafProgramIds = liveCategoryPath[liveCategoryPath.length - 1]?.programIds ?? []
    const leafProgramIdSet = new Set(leafProgramIds)
    return ancestorProgramIds
      .map((id) => ({ id, inherited: path.length > 0 && !leafProgramIdSet.has(id) }))
      .map((item) => {
        const program = programs.find((p) => p.id === item.id)
        return program ? { ...item, name: program.name } : null
      })
      .filter((item): item is { id: number; name: string; inherited: boolean } => item != null)
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [ancestorProgramIds, liveCategoryPath, path.length, programs])
  const breadcrumbGroupItems = useMemo(() => {
    const leafGroupIds = liveCategoryPath[liveCategoryPath.length - 1]?.groupIds ?? []
    const leafGroupIdSet = new Set(leafGroupIds)
    return ancestorGroupIds
      .map((id) => ({ id, inherited: path.length > 0 && !leafGroupIdSet.has(id) }))
      .map((item) => {
        const group = groups.find((g) => g.id === item.id)
        return group ? { ...item, name: group.name } : null
      })
      .filter((item): item is { id: number; name: string; inherited: boolean } => item != null)
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [ancestorGroupIds, groups, liveCategoryPath, path.length])
  const renderBreadcrumbChips = (
    items: Array<{ id: number; name: string; inherited: boolean }>,
    kind: 'program' | 'group',
    stateSx?: Record<string, unknown>,
  ) => {
    if (items.length === 0) return null

    const MAX_INLINE = 2
    const inline = items.slice(0, MAX_INLINE)
    const overflow = items.length - MAX_INLINE
    const color = kind === 'program' ? ('primary' as const) : ('secondary' as const)
    const anchor = kind === 'program' ? programsPopoverAnchor : groupsPopoverAnchor
    const setAnchor = kind === 'program' ? setProgramsPopoverAnchor : setGroupsPopoverAnchor

    const chipSx = (inherited: boolean) =>
      inherited ? getInheritedRestrictionSx(true, stateSx) : stateSx

    return (
      <>
        {inline.map((item) => (
          <Chip
            key={item.id}
            data-testid={`${kind}-chip`}
            label={item.name}
            size="small"
            color={color}
            sx={chipSx(item.inherited)}
          />
        ))}
        {overflow > 0 && (
          <>
            <Chip
              label={`+${overflow}`}
              size="small"
              color={color}
              variant="outlined"
              onClick={(e) => setAnchor(e.currentTarget)}
              aria-label={`${overflow} more ${kind}s`}
              sx={{
                cursor: 'pointer',
                ...(stateSx ?? {}),
              }}
            />
            <Popover
              open={anchor != null}
              anchorEl={anchor}
              onClose={() => setAnchor(null)}
              anchorOrigin={{
                vertical: 'bottom',
                horizontal: 'left',
              }}
            >
              <Box
                sx={{
                  p: 1.5,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 0.5,
                }}
              >
                {items.map((item) => (
                  <Chip
                    key={item.id}
                    data-testid={`${kind}-chip`}
                    label={item.name}
                    size="small"
                    color={color}
                    sx={chipSx(item.inherited)}
                  />
                ))}
              </Box>
            </Popover>
          </>
        )}
      </>
    )
  }

  // Image processing jobs (extracted to useProcessingJobs hook)
  const setImagesVersionRef = useRef<React.Dispatch<React.SetStateAction<number>>>(() => {})
  const stableSetImagesVersion = useCallback<React.Dispatch<React.SetStateAction<number>>>(
    (v) => setImagesVersionRef.current(v),
    [],
  )
  // A completed job refreshed Browse and the standalone viewer but left the
  // open collection holding the member's stale copy — reopening the member's
  // edit pencil then seeded the form from it, so a later save could silently
  // overwrite fields the replacement just wrote. Ref the detail so the
  // poll-loop callback always sees the current open collection.
  const collectionsDetailRef = useRef<Collection | null>(null)
  useEffect(() => {
    collectionsDetailRef.current = collectionsData.detail
  })
  const { loadCollection } = collectionsData
  const handleProcessedImage = useCallback(
    (imageId: number) => {
      const detail = collectionsDetailRef.current
      if (detail && detail.images.some((img) => img.id === imageId)) {
        void loadCollection(detail.id).catch(() => {})
      }
    },
    [loadCollection],
  )
  // Uploads homed in a collection only become members when processing
  // completes — reload an open view of that collection at that moment so the
  // filmstrip/manager pick up the new images (#2101).
  const handleCollectionImagesChanged = useCallback(
    (collectionId: number) => {
      if (collectionsDetailRef.current?.id === collectionId) {
        void loadCollection(collectionId).catch(() => {})
      }
    },
    [loadCollection],
  )
  const processingJobsHook = useProcessingJobs({
    fetchSourceImage,
    fetchBulkImportJob,
    listFailedSourceImages,
    fetchImage: apiFetchImage,
    loadCategories,
    loadUncategorizedImages,
    selectedImageRef,
    setSelectedImage,
    setImagesVersion: stableSetImagesVersion,
    onImageProcessed: handleProcessedImage,
    onCollectionImagesChanged: handleCollectionImagesChanged,
  })
  const {
    getDisplayProgress,
    getStatusMessage,
    getUploadProgress,
    getVisibleJobs,
    getReplaceUploadProgress,
    addProcessingJob,
    handleUploadStarted,
    handleUploadProgress,
    handleUploadFailed,
    handleProcessingStarted,
    handleBulkImportStarted,
    rehydrateFailedJobs,
    dismissJob,
    startReplaceUpload,
    trackReplaceProgress,
    transitionReplaceToProcessing,
    failReplaceUpload,
    removeReplaceUpload,
    cancelReplace,
    resetAll: resetProcessingJobs,
  } = processingJobsHook

  // Shareable-URL state (extracted to useShareableImageState hook)
  const {
    setViewportState,
    setOverlays,
    lockEngaged,
    setLockEngaged,
    snackOpen,
    setSnackOpen,
    initialViewport,
    initialOverlays,
    handleViewportChange,
    handleOverlaysChange,
    copyShareLink,
    clearImage,
    clearPending,
    requestImageResolution,
  } = useShareableImageState({
    selectedImage,
    categories,
    categoriesLoading,
    uncategorizedImages,
    uncategorizedLoaded,
    page,
    collectionHomesEnabled,
    path,
    collectionId: selectedCollectionId,
    collectionItemId: selectedCollectionItemId,
    collectionSlotId: features?.markers ? selectedCollectionSlotId : null,
    collectionFromBrowse,
    collectionTypeFilter:
      collectionsData.filters.type === 'all' ? undefined : collectionsData.filters.type,
    boardId: boardLocation.boardId,
    focusedMarker: markerFocus,
    setPath,
    setSelectedImage,
  })

  // Search modal state
  const [searchOpen, setSearchOpen] = useState(false)
  // External navigation target for the guide page (e.g. from search results).
  const [guideDocRequest, setGuideDocRequest] = useState<GuideDocRequest | undefined>(undefined)
  const guideDocSeqRef = useRef(0)

  // Guide doc requests are one-shot: once we leave the guide page, drop any
  // consumed request so a remounted GuidePage initializes from ?doc= alone.
  if (page !== 'guide' && guideDocRequest !== undefined) {
    setGuideDocRequest(undefined)
  }
  const [searchUsers, setSearchUsers] = useState<ApiUser[]>([])
  const [searchInitialQuery, setSearchInitialQuery] = useState<string | undefined>(undefined)
  const [searchInitialTypeFilter, setSearchInitialTypeFilter] = useState<string | undefined>(
    undefined,
  )

  // Initial program filter for ManagePage (set when navigating from search)
  const [manageProgramFilter, setManageProgramFilter] = useState<string | undefined>(undefined)
  const clearManageProgramFilter = useCallback(() => setManageProgramFilter(undefined), [])

  // Initial user to edit on PeoplePage (set when navigating from search)
  const [editUserId, setEditUserId] = useState<number | null>(null)
  const clearEditUserId = useCallback(() => setEditUserId(null), [])

  // Program management modal state (for Manage menu)
  const [programModalOpen, setProgramModalOpen] = useState(false)

  // Group management modal state (for Manage menu)
  const [groupModalOpen, setGroupModalOpen] = useState(false)

  // Canvas edit mode — tracked here so we can disable conflicting UI (e.g. the
  // image-view edit pencil and Add to Collection)
  const [canvasEditActive, setCanvasEditActive] = useState(false)
  const canvasDraftDirtyRef = useRef(false)
  const canvasSavingRef = useRef(false)
  const pendingPopStateRef = useRef<{
    page: string
    catIds: number[]
    imageId: number | null
    historyIndex?: number
  } | null>(null)
  const pendingNavigationRef = useRef<(() => void) | null>(null)
  const [discardNavigationOpen, setDiscardNavigationOpen] = useState(false)
  // Edit draft living inside a collection viewer (#1863) — the sequence
  // viewer registers its dirty/saving state + discard here so the same
  // navigation guards that protect the image-viewer draft cover collection
  // item switching and closing the collection.
  const collectionCanvasDraftRef = useRef<CanvasDraftHandle | null>(null)
  const [imagesVersion, setImagesVersion] = useState(0)
  useEffect(() => {
    setImagesVersionRef.current = setImagesVersion
  }, [setImagesVersion])

  // Refs for the popstate handler (always reflect latest state)
  const categoriesRef = useRef(categories)
  useEffect(() => {
    categoriesRef.current = categories
  })
  const uncategorizedImagesRef = useRef(uncategorizedImages)
  useEffect(() => {
    uncategorizedImagesRef.current = uncategorizedImages
  })
  // Collections destroyed in this session. History entries pointing at
  // them (e.g. Forward after Back → delete) can never load again —
  // handlePopState resolves them to their fallback in place (#2123).
  const removedCollectionIdsRef = useRef(new Set<number>())

  // Browser history integration for back/forward navigation
  const handlePopState = useCallback(
    (
      popPage: string,
      catIds: number[],
      imageId: number | null,
      traversal?: { historyIndex?: number },
      poppedCollectionFromBrowse?: boolean,
    ) => {
      if ((canvasSavingRef.current || collectionCanvasDraftRef.current?.saving) && traversal) {
        setErrorSnack('Please wait for the annotation save to finish.')
        return false
      }
      if ((canvasDraftDirtyRef.current || collectionCanvasDraftRef.current?.dirty) && traversal) {
        pendingPopStateRef.current = {
          page: popPage,
          catIds,
          imageId,
          historyIndex: traversal.historyIndex,
        }
        setDiscardNavigationOpen(true)
        return false
      }
      setCanvasEditActive(false)
      // The navigation is decisive — cancel any in-flight share-link image
      // resolution so a late response can't reopen a viewer the user left.
      // The browse branch below re-seeds it when the popped entry carries
      // an image that only direct resolution can find (homed images).
      clearPending()
      const validPage = (
        popPage === LEGACY_MANAGE_COLLECTIONS_PAGE
          ? 'collections'
          : [
                'browse',
                'boards',
                'collections',
                'manage',
                'measurement',
                'people',
                'admin',
                'guide',
                'announcements',
              ].includes(popPage)
            ? popPage
            : 'browse'
      ) as Page
      setPage(validPage)
      setBoardLocation(
        validPage === 'boards' ? parseBoardLocation(window.location.search) : { boardId: null },
      )
      if (popPage === LEGACY_MANAGE_COLLECTIONS_PAGE) setCollectionsInitialView('table')
      // The collection id lives in the URL (`?collection=`), which the browser
      // has already restored by the time popstate fires. `?item=` (sequence
      // position) and `?type=` (type page, #1554) are restored the same way.
      const poppedCollectionId =
        validPage === 'collections' ? parseCollectionIdParam(window.location.search) : null
      // An entry pointing at a collection destroyed in this session can
      // never load again (Back → delete/convert → Forward). Resolve it to
      // its fallback — the Browse scope it was opened from, or the bare
      // Collections list — and let URL sync rewrite the entry in place.
      const poppedCollectionRemoved =
        poppedCollectionId != null && removedCollectionIdsRef.current.has(poppedCollectionId)
      setSelectedCollectionId(poppedCollectionRemoved ? null : poppedCollectionId)
      if (validPage === 'collections') {
        const poppedType = new URLSearchParams(window.location.search).get('type')
        setCollectionTypeParam(
          poppedType === 'sequence' || poppedType === 'synchronized' ? poppedType : 'all',
        )
        setCollectionTypeSeedNonce((n) => n + 1)
        if (poppedCollectionId == null || poppedCollectionRemoved) {
          setCollectionsRefreshToken((n) => n + 1)
        }
      }
      setSelectedCollectionSlotId(
        validPage === 'collections' && !poppedCollectionRemoved
          ? parseCollectionSlotParam(window.location.search)
          : null,
      )
      setSelectedCollectionItemId(
        validPage === 'collections' && !poppedCollectionRemoved
          ? parseCollectionItemParam(window.location.search)
          : null,
      )

      if (validPage === 'collections') {
        // A collection entry pushed from a Browse tile restores the Browse
        // scope behind it (#1529): `?cat=` rides in the popped URL for a
        // non-root scope and `?from=browse` marks the param-less root
        // (#1592); the state flag covers entries whose URL lost the marker.
        const fromBrowse =
          poppedCollectionFromBrowse === true || collectionLinkFromBrowse(window.location.search)
        if (poppedCollectionRemoved && fromBrowse) {
          // The detail is gone — land Browse on the scope behind it. The
          // generic browse branch does the same work but also re-resolves
          // share-link image state this entry never carried.
          setPage('browse')
          setCollectionFromBrowse(false)
          setPath(resolveCategoryPathByLeaf(categoriesRef.current, catIds))
          setSelectedImage(null)
          setViewportState(undefined)
          setOverlays([])
          setMarkerFocus(null)
          refreshCategories()
          return true
        }
        setCollectionFromBrowse(fromBrowse)
        setPath(fromBrowse ? resolveCategoryPathByLeaf(categoriesRef.current, catIds) : [])
        setSelectedImage(null)
        setViewportState(undefined)
        setOverlays([])
        setMarkerFocus(null)
        return true
      }

      setCollectionFromBrowse(false)
      if (validPage !== 'browse') {
        setPath([])
        setSelectedImage(null)
        setViewportState(undefined)
        setOverlays([])
        setMarkerFocus(null)
        return true
      }

      // Force-bypass the browser HTTP cache so sort_order changes
      // (from a recent reorder) are always reflected when the user
      // navigates back to browse via the browser back/forward buttons.
      refreshCategories()

      const catPath = resolveCategoryPathByLeaf(categoriesRef.current, catIds)
      setPath(catPath)

      const popped = parseShareableUrlParams()
      if (imageId != null) {
        const result = findImageInTree(categoriesRef.current, imageId)
        if (result) {
          setSelectedImage(result.image)
          setPath(result.path)
        } else {
          const uncatImg = uncategorizedImagesRef.current.find((img) => img.id === imageId)
          if (uncatImg) {
            setSelectedImage(uncatImg)
            setPath([])
          } else if (selectedImageRef.current?.id === imageId) {
            // Same image already open — adjacent entries differ only in
            // marker/viewport (e.g. Back between two markers of one
            // collection-held image). Clearing it would trip the
            // marker-focus reset before resolution could restore anything;
            // the popped viewport/overlays/marker apply below regardless.
          } else {
            // Homed image (epic #2091): neither resolver source can see it.
            // Resolve directly exactly like a mount-time share link — the
            // popped viewport/overlays ride the pending refs and URL sync
            // keeps `?image=` on the popped entry while the fetch runs.
            setSelectedImage(null)
            requestImageResolution(imageId, popped.viewport, popped.overlays)
          }
        }
      } else {
        setSelectedImage(null)
      }
      setViewportState(popped.viewport)
      // Same-image pops do not reinitialize the viewer's rectangles.
      setOverlays(imageId !== selectedImageRef.current?.id ? (popped.overlays ?? []) : [])
      setMarkerFocus(
        popped.markerId != null && imageId != null
          ? {
              id: popped.markerId,
              imageId,
              navigate: popped.viewport == null,
              viewport: popped.viewport,
            }
          : null,
      )
      return true
    },
    [setViewportState, setOverlays, refreshCategories, clearPending, requestImageResolution],
  )

  // Stable across renders so writeNavState (and everything built on it)
  // keeps its identity; the spelling flips once when the flags arrive.
  const urlPageParam = useCallback(
    (p: string) => (p === 'collections' ? collectionsPageUrlParam(collectionHomesEnabled) : p),
    [collectionHomesEnabled],
  )
  const { pushNavState, replaceNavState, replayPopState } = useNavigationHistory(
    (page, catIds, imageId, traversal) =>
      handlePopState(
        page,
        catIds,
        imageId,
        traversal ? { historyIndex: traversal.toIndex } : undefined,
        traversal?.collectionFromBrowse,
      ),
    true,
    urlPageParam,
  )

  // User profile popover + edit modal state — extracted to useUserProfile hook
  const {
    avatarRef,
    profileOpen,
    setProfileOpen,
    editModalOpen,
    setEditModalOpen,
    currentApiUser,
    openEditProfile,
    handleSaveProfile,
  } = useUserProfile({
    currentUser,
    setErrorSnack,
    loadPrograms,
  })

  // Image edit/save/replace/delete/visibility callbacks (extracted to useImageActions hook)
  const {
    imageEditOpen,
    setImageEditOpen,
    browseEditImage,
    setBrowseEditImage,
    selectedApiImage,
    browseApiImage,
    toggleImageVisibility,
    handleSaveBrowseImage,
    handleSaveViewerImage,
    handleReplaceViewerImage,
    handleReplaceBrowseImage,
    handleDeleteViewerImage,
    handleDeleteBrowseImage,
    openBrowseEditImageById,
  } = useImageActions({
    categories,
    setCategories,
    uncategorizedImages,
    setUncategorizedImages,
    selectedImage,
    setSelectedImage,
    setPath,
    loadCategories,
    loadUncategorizedImages,
    refreshCategories,
    setErrorSnack,
    clearImage,
    startReplaceUpload,
    trackReplaceProgress,
    transitionReplaceToProcessing,
    removeReplaceUpload,
    failReplaceUpload,
  })

  // Reset navigation state when user identity changes (login/logout/switch).
  // Track previous user so we only reset on actual user switches — NOT on
  // the initial null→user auth transition (session restore after refresh)
  // or the mount-time null→null render.  This preserves the URL-derived
  // page state (initialised from the query string by useState) so that
  // refreshing a non-browse page keeps the user where they were (#577).
  const prevUserRef = useRef(currentUser)
  useEffect(() => {
    const prevUser = prevUserRef.current
    prevUserRef.current = currentUser

    const isRealUserSwitch = prevUser != null && prevUser.id !== currentUser?.id
    if (isRealUserSwitch) {
      lastEmittedPageRef.current = null
      lastEmittedCategoryRef.current = null
      lastEmittedPathIdsRef.current = []
      setPage('browse')
      setSelectedCollectionId(null)
      setPath([])
      setSelectedImage(null)
      setViewportState(undefined)
      setOverlays([])
      clearPending()
      window.history.replaceState(
        buildNavHistoryState('browse', [], null),
        '',
        window.location.pathname,
      )
    }

    /* eslint-disable react-hooks/set-state-in-effect -- unconditional UI cleanup on auth state change */
    setProfileOpen(false)
    setEditModalOpen(false)
    setImageEditOpen(false)
    setBrowseEditImage(null)
    setSearchOpen(false)
    setSearchUsers([])
    /* eslint-enable react-hooks/set-state-in-effect */
    resetProcessingJobs()
  }, [
    currentUser,
    resetProcessingJobs,
    setViewportState,
    setOverlays,
    clearPending,
    setImageEditOpen,
    setBrowseEditImage,
    setEditModalOpen,
    setProfileOpen,
  ])

  // Initial data load — kept in this component (rather than inside
  // useBrowseData) and declared after the reset effect above. React
  // runs effects in declaration order within a single component, so
  // the reset is guaranteed to fire before this load. This avoids
  // relying on implicit effect ordering across the hook/component
  // boundary, which would be unreliable.
  useEffect(() => {
    if (currentUser) {
      loadCategories()
      loadUncategorizedImages()
      loadPrograms()
      if (currentUser.role === 'admin' || currentUser.role === 'instructor') {
        loadGroups()
      }
    }
  }, [currentUser, usersLoading, loadCategories, loadUncategorizedImages, loadPrograms, loadGroups])

  // Load users for search when modal opens (admin/instructor only)
  useEffect(() => {
    if (searchOpen && canEditContent) {
      fetchUsers()
        .then(setSearchUsers)
        .catch(() => setSearchUsers([]))
    }
  }, [searchOpen, canEditContent])

  // Load the frontend version for every authenticated user — it is shown
  // in the footer and About dialog and travels with feedback reports.
  // ``/version`` is served by its own nginx and is
  // not role-guarded at the transport layer; the string carries the
  // same info as the image-tag filenames already visible in the public
  // JS bundle, so there is no new information leak.
  useEffect(() => {
    if (!currentUser) {
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- early-return cleanup in conditional fetch effect */
      setFrontendVersion(null)
      return
    }
    fetchFrontendVersion()
      .then((v) => {
        setFrontendVersion(v.frontend)
      })
      .catch(() => {
        // ``/version`` is only served by the chart-deployed
        // nginx; ``npm run dev`` / local Vite does not proxy
        // this path, so a rejection here is expected outside
        // Kubernetes and we fall back to ``"dev"`` at render
        // time. A failed lookup must not block feedback
        // submission — the backend falls back to its own
        // resolved frontend version.
        setFrontendVersion(null)
      })
  }, [currentUser])

  // Load deployed backend/backup component versions for the About dialog
  // (every role, #1963) and the admin-only footer. ``/api/admin/version``
  // answers every signed-in role.
  useEffect(() => {
    if (!currentUser) {
      /* eslint-disable-next-line react-hooks/set-state-in-effect -- early-return cleanup in conditional fetch effect */
      setBackendVersion(null)
      setBackupVersion(null)
      return
    }
    fetchVersions()
      .then((v) => {
        setBackendVersion(v.backend)
        setBackupVersion(v.backup)
      })
      .catch(() => {
        setBackendVersion(null)
        setBackupVersion(null)
      })
  }, [currentUser])

  // Program management handlers (for Manage menu)
  const handleAddProgram = useCallback(
    async (name: string, oidcGroup: string | null) => {
      try {
        await createProgram({ name, oidc_group: oidcGroup })
        await loadPrograms()
      } catch (err) {
        console.error('Failed to add program', err)
        setErrorSnack(userMessage(err, 'Failed to add program.'))
      }
    },
    [loadPrograms],
  )

  const handleEditProgram = useCallback(
    async (id: number, name: string, oidcGroup: string | null) => {
      try {
        await updateProgram(id, { name, oidc_group: oidcGroup })
        await loadPrograms()
      } catch (err) {
        console.error('Failed to edit program', err)
        setErrorSnack(userMessage(err, 'Failed to edit program.'))
      }
    },
    [loadPrograms],
  )

  const handleDeleteProgram = useCallback(
    async (id: number, reassignToUserId?: number) => {
      try {
        await deleteProgram(id, reassignToUserId)
        await loadPrograms()
      } catch (err) {
        console.error('Failed to delete program', err)
        // Rethrown: ProgramManagementModal renders the failure inline —
        // a 409 `reassign_required` (epic #2091 decision 21) keeps its
        // confirm dialog open with the ownership-transfer picker.
        throw err
      }
    },
    [loadPrograms],
  )

  // Group management handlers (for Manage menu). Admins manage all groups;
  // instructors manage groups they co-own. The backend enforces this; the UI
  // gates the buttons via canManageGroup to avoid 403s on no-op clicks.
  const canManageGroup = useCallback(
    (group: Group): boolean => {
      if (!currentUser) return false
      if (currentUser.role === 'admin') return true
      return group.instructorIds.includes(currentUser.id)
    },
    [currentUser],
  )

  const handleAddGroup = useCallback(
    async (name: string, description: string | null) => {
      try {
        await createGroup({ name, description })
        await loadGroups()
      } catch (err) {
        console.error('Failed to add group', err)
        throw err
      }
    },
    [loadGroups],
  )

  const handleEditGroup = useCallback(
    async (id: number, name: string, description: string | null) => {
      try {
        await updateGroup(id, { name, description })
        await loadGroups()
      } catch (err) {
        console.error('Failed to edit group', err)
        throw err
      }
    },
    [loadGroups],
  )

  const handleDeleteGroup = useCallback(
    async (id: number) => {
      try {
        await deleteGroup(id)
        await loadGroups()
      } catch (err) {
        console.error('Failed to delete group', err)
        throw err
      }
    },
    [loadGroups],
  )

  // Membership mutations return the full updated group; reflect it in the
  // groups list and keep the open members dialog in sync.
  const handleGroupUpdated = useCallback(
    (updated: Group) => {
      setGroups((prev) => prev.map((g) => (g.id === updated.id ? updated : g)))
    },
    [setGroups],
  )

  // After any image metadata write (annotations, locked overlays) the
  // image-viewer host refreshes both lists (#1863 generalized the hooks to
  // this callback so collection viewers can swap the member instead).
  const handleImageSaved = useCallback(async () => {
    await Promise.all([loadCategories(), loadUncategorizedImages()])
  }, [loadCategories, loadUncategorizedImages])

  // Canvas annotations (extracted to useCanvasAnnotations hook)
  const {
    localCanvasAnnotations,
    canvasAnnotations,
    handleCanvasAnnotationsChange,
    saveCanvasAnnotations,
    discardCanvasAnnotations,
    canvasDraftDirty,
    canvasSaving,
    latestVersionRef,
    latestMetadataRef,
  } = useCanvasAnnotations({
    selectedImage,
    onImageSaved: handleImageSaved,
    setErrorSnack,
  })

  useEffect(() => {
    canvasDraftDirtyRef.current = canvasDraftDirty
  }, [canvasDraftDirty])

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (
        !canvasDraftDirtyRef.current &&
        !canvasSavingRef.current &&
        !collectionCanvasDraftRef.current?.dirty &&
        !collectionCanvasDraftRef.current?.saving
      )
        return
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handleBeforeUnload)
    return () => window.removeEventListener('beforeunload', handleBeforeUnload)
  }, [])

  const runCanvasNavigation = useCallback((action: () => void) => {
    if (canvasSavingRef.current || collectionCanvasDraftRef.current?.saving) {
      setErrorSnack('Please wait for the annotation save to finish.')
      return
    }
    if (!canvasDraftDirtyRef.current && !collectionCanvasDraftRef.current?.dirty) {
      setCanvasEditActive(false)
      action()
      return
    }
    pendingNavigationRef.current = action
    setDiscardNavigationOpen(true)
  }, [])

  const confirmCanvasNavigationDiscard = useCallback(() => {
    if (canvasSavingRef.current || collectionCanvasDraftRef.current?.saving) {
      setErrorSnack('Please wait for the annotation save to finish.')
      return
    }
    // Discard whichever draft was blocking (at most one can be dirty — the
    // guards prevent navigating from one dirty context into another).
    collectionCanvasDraftRef.current?.discard()
    if (canvasDraftDirtyRef.current) discardCanvasAnnotations()
    canvasDraftDirtyRef.current = false
    setCanvasEditActive(false)
    setDiscardNavigationOpen(false)
    const action = pendingNavigationRef.current
    pendingNavigationRef.current = null
    if (action) action()
    else {
      const popState = pendingPopStateRef.current
      pendingPopStateRef.current = null
      if (popState) {
        replayPopState(popState.historyIndex)
      }
    }
  }, [discardCanvasAnnotations, replayPopState])

  const handleSaveCanvasAnnotations = useCallback(
    async (annotations: Parameters<typeof saveCanvasAnnotations>[0]) => {
      canvasSavingRef.current = true
      try {
        return await saveCanvasAnnotations(annotations)
      } finally {
        canvasSavingRef.current = false
      }
    },
    [saveCanvasAnnotations],
  )

  const handleCanvasAnnotationsChangeForViewer = useCallback(
    (annotations: Parameters<typeof handleCanvasAnnotationsChange>[0]) => {
      canvasDraftDirtyRef.current = handleCanvasAnnotationsChange(annotations)
    },
    [handleCanvasAnnotationsChange],
  )

  const handleLogout = useCallback(() => {
    runCanvasNavigation(logout)
  }, [logout, runCanvasNavigation])

  // Build measurement config from the selected image's metadata
  // Overlay persistence (extracted to useOverlayPersistence hook)
  const {
    selectedImageMeasurement,
    handleLockOverlays,
    handleUnlockOverlays,
    handleClearOverlays,
  } = useOverlayPersistence({
    selectedImage,
    latestVersionRef,
    latestMetadataRef,
    onImageSaved: handleImageSaved,
    setLockEngaged,
    setErrorSnack,
  })

  const isStudent = currentUser?.role === 'student'

  // Stable refs for the snackbar "View" action: the real callbacks are
  // declared below this hook call site, so the hook invokes them via refs.
  const moveSnackNavigateRef = useRef<(categoryPath: Category[]) => void>(() => {})
  const moveSnackOpenCollectionRef = useRef<(id: number) => void>(() => {})

  // Category CRUD, reorder, move, drag-and-drop (extracted to useCategoryActions hook)
  const {
    moveCatOpen,
    setMoveCatOpen,
    movingCategory,
    setMovingCategory,
    editCategoryContext,
    addCategoryInline,
    deleteCategoryInline,
    editCategoryInline,
    toggleCategoryVisibility,
    reorderTilesFromManage,
    manageReorderScopes,
    setManageReorderScopes,
    handleMoveCategory,
    handleRequestMoveCategory,
    handleDropImageOnCategory,
    handleDropCategoryOnCategory,
    moveCollectionOpen,
    setMoveCollectionOpen,
    movingCollection,
    setMovingCollection,
    handleRequestMoveCollection,
    handleMoveCollection,
    moveCollectionTo,
    handleDropCollectionOnCategory,
    handleDropImageOnCollection,
    handleSetCardImage,
    pendingMoveConfirm,
    confirmPendingMove,
    cancelPendingMove,
  } = useCategoryActions({
    categories,
    uncategorizedImages,
    loadCategories,
    loadUncategorizedImages,
    moveCollectionApi: collectionsEnabled ? collectionsData.move : undefined,
    addImagesToCollectionApi: collectionsEnabled
      ? (id, imageIds, role) => collectionsData.addImages(id, imageIds, role)
      : undefined,
    removeImagesFromCollectionApi: collectionsEnabled ? collectionsData.removeImages : undefined,
    currentCategories,
    currentUserRole: currentUser?.role,
    ancestorProgramIds,
    ancestorGroupIds,
    liveCategoryPath,
    path,
    setPath,
    editNameCategory,
    setErrorSnack,
    setWarningSnack: setWarnSnack,
    setInfoSnack,
    setMoveSnack,
    navigateToCategory: (categoryId: number | null) =>
      moveSnackNavigateRef.current(
        categoryId == null ? [] : (findCategoryPath(categories, categoryId) ?? []),
      ),
    openCollection: (id: number) => moveSnackOpenCollectionRef.current(id),
  })

  // Coordinate a single bottom-right reorder snackbar across the browsed
  // scope and any scopes touched by the Manage Categories dialog (epic #975,
  // issue #982). A cross-parent move touches two scopes; surface whichever
  // needs attention most.
  const allReorderScopes = useMemo(
    () => (manageReorderScopes ? [browseScopeId, ...manageReorderScopes] : [browseScopeId]),
    [browseScopeId, manageReorderScopes],
  )
  const activeReorderScope = useMostSevereScope(allReorderScopes)
  const activeTileOrdering = useTileOrdering(activeReorderScope ?? null)

  // Once the Manage Categories dialog is closed and every tracked scope has
  // settled, stop tracking, so a reopened dialog starts without a stale save
  // state readout.
  useEffect(() => {
    if (dialogOpen || manageReorderScopes === null) return
    let cancelled = false
    const clearWhenSettled = () => {
      if (cancelled) return
      const settled = manageReorderScopes.every((scope) => {
        const status = tileOrderingCoordinator.getScope(scope).status
        return status === 'saved' || status === 'idle'
      })
      if (settled) setManageReorderScopes(null)
    }
    clearWhenSettled()
    const unsubscribe = tileOrderingCoordinator.subscribe(clearWhenSettled)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [dialogOpen, manageReorderScopes, setManageReorderScopes])

  const visibleJobs = getVisibleJobs({
    uploadOpen,
    manageUploadOpen,
    imageEditOpen,
    browseEditImage,
  })

  // Restore failures persisted on source-image rows so they survive a reload.
  const [failedUploadsOpen, setFailedUploadsOpen] = useState(false)
  useEffect(() => {
    if (!canEditContent || !currentUser) return
    void rehydrateFailedJobs()
    // `page` retries the fetch on the next navigation when it failed; the hook
    // itself is a no-op once a fetch has succeeded.
  }, [canEditContent, currentUser, page, rehydrateFailedJobs])

  // Only collapse failures the Failed uploads dialog can list, so a purely
  // client-side upload failure never loses its filename and reason.
  const isImageFailure = (job: ProcessingJob) =>
    job.status === 'failed' && job.kind === 'image' && job.serverFailed === true
  const imageFailureJobs = visibleJobs.filter(isImageFailure)
  const collapseImageFailures = imageFailureJobs.length >= FAILURE_COLLAPSE_THRESHOLD
  const jobSnackbars = collapseImageFailures
    ? visibleJobs.filter((job) => !isImageFailure(job))
    : visibleJobs
  const dismissImageFailures = useCallback(
    (jobs: ProcessingJob[]) => jobs.forEach((job) => dismissJob(job.id)),
    [dismissJob],
  )

  const imageBreadcrumb = useMemo(() => getCollapsedCategoryBreadcrumb(path, 1), [path])
  const categoryBreadcrumb = useMemo(() => getCollapsedCategoryBreadcrumb(path, 2), [path])
  const imageSkippedCategoryLabels = imageBreadcrumb.hiddenCategories
    .map((cat) => cat.label)
    .join(' / ')
  const categorySkippedCategoryLabels = categoryBreadcrumb.hiddenCategories
    .map((cat) => cat.label)
    .join(' / ')

  const handleImageClick = useCallback(
    (img: ImageItem) => {
      runCanvasNavigation(() => {
        setViewportState(undefined)
        setOverlays([])
        setSelectedImage(img)
        pushNavState(
          'browse',
          pathRef.current.map((c) => c.id),
          img.id,
        )
      })
    },
    [pushNavState, runCanvasNavigation, setOverlays, setViewportState],
  )

  const { siblings: browseImageSiblings, index: browseImageIndex } = useMemo(
    () =>
      getBrowseImageNavigation(
        path.length === 0 ? uncategorizedImages : currentImages,
        selectedImage?.id ?? null,
      ),
    [path.length, uncategorizedImages, currentImages, selectedImage?.id],
  )
  const browseImageNav = useViewerEdgeNav({
    canPrev: browseImageIndex > 0,
    canNext: browseImageIndex >= 0 && browseImageIndex < browseImageSiblings.length - 1,
    onPrev: () => handleImageClick(browseImageSiblings[browseImageIndex - 1]),
    onNext: () => handleImageClick(browseImageSiblings[browseImageIndex + 1]),
    enabled:
      page === 'browse' &&
      selectedImage != null &&
      browseImageSiblings.length > 1 &&
      browseImageIndex >= 0,
  })

  const handleImageRenewed = useCallback(
    (img: ApiImage) => {
      setCategories((prev) =>
        updateImageInTree(prev, img.id, (current) => mergeRenewedImageItemUrls(current, img)),
      )
      setUncategorizedImages((prev) =>
        prev.map((current) =>
          current.id === img.id ? mergeRenewedImageItemUrls(current, img) : current,
        ),
      )
      setSelectedImage((prev) =>
        prev?.id === img.id ? mergeRenewedImageItemUrls(prev, img) : prev,
      )
    },
    [setCategories, setUncategorizedImages],
  )

  // Collection-viewer saves swap the member inside the open collection
  // AND replace the record in the browse caches + selected image —
  // otherwise a browser back into the regular viewer would restore the
  // pre-edit record and show stale annotations. `mergeRenewedImageItemUrls`
  // only covers tile credentials, so the saved record is swapped in whole
  // via `apiImageToItem` (same as `renewCollectionImage` itself).
  const renewCollectionImage = collectionsData.renewCollectionImage
  const handleCollectionImageRenewed = useCallback(
    (collectionId: number, image: ApiImage) => {
      renewCollectionImage(collectionId, image)
      const fresh = apiImageToItem(image)
      setCategories((prev) => updateImageInTree(prev, image.id, () => fresh))
      setUncategorizedImages((prev) => prev.map((cur) => (cur.id === image.id ? fresh : cur)))
      setSelectedImage((prev) => (prev?.id === image.id ? fresh : prev))
    },
    [renewCollectionImage, setCategories, setUncategorizedImages],
  )

  const handleCategoryTileClick = useCallback(
    (cat: Category) => {
      // Rebase onto the live ancestry so a reparent since the last
      // navigation doesn't carry obsolete ancestor ids into `path`/the URL.
      const nextPath = findCategoryPath(categories, cat.id) ?? [...path, cat]
      runCanvasNavigation(() => {
        setPath(nextPath)
        pushNavState(
          'browse',
          nextPath.map((c) => c.id),
        )
      })
    },
    [categories, path, pushNavState, runCanvasNavigation],
  )

  const handleManageCategoryNavigate = useCallback(
    (categoryId: number) => {
      const nextPath = findCategoryPath(categories, categoryId)
      if (!nextPath) return

      runCanvasNavigation(() => {
        setDialogOpen(false)
        setPage('browse')
        clearImage()
        setPath(nextPath)
        pushNavState(
          'browse',
          nextPath.map((category) => category.id),
        )
      })
    },
    [categories, clearImage, pushNavState, runCanvasNavigation],
  )

  const handleFilesDropOnGrid = useCallback((files: File[]) => {
    const accepted = files.filter(isAcceptedFile)
    const rejected = files.length - accepted.length
    if (rejected > 0) {
      setWarnSnack(
        `${rejected} file${rejected > 1 ? 's' : ''} not supported (accepted: images, .zip)`,
      )
    }
    if (accepted.length > 0) {
      setDroppedFiles(accepted)
      setUploadOpen(true)
    }
  }, [])

  const handleFilesDropOnCategory = useCallback((categoryId: number, files: File[]) => {
    const accepted = files.filter(isAcceptedFile)
    const rejected = files.length - accepted.length
    if (rejected > 0) {
      setWarnSnack(
        `${rejected} file${rejected > 1 ? 's' : ''} not supported (accepted: images, .zip)`,
      )
    }
    if (accepted.length > 0) {
      setFileDropCategoryId(categoryId)
      setDroppedFiles(accepted)
      setUploadOpen(true)
    }
  }, [])

  const handleReorderComplete = useCallback(async () => {
    logDrag('App.handleReorderComplete start', { dragActive: dragActiveRef.current })
    if (dragActiveRef.current) {
      pendingRefreshRef.current = true
      logDrag('App.handleReorderComplete deferred', { reason: 'dragActive' })
      return
    }
    pendingRefreshRef.current = false
    // Capture before fetching: a save committing while these requests are in
    // flight is newer than the fetched data and must survive the release.
    const marker = tileOrderingCoordinator.marker()
    const [catResult, imgResult] = await Promise.allSettled([
      refreshCategories(),
      refreshUncategorizedImages(),
    ])
    logDrag('App.handleReorderComplete fetched', {
      categories: catResult.status,
      images: imgResult.status,
      dragActive: dragActiveRef.current,
    })
    if (catResult.status === 'rejected') {
      setWarnSnack('Could not refresh categories after reorder.')
    }
    if (imgResult.status === 'rejected') {
      setWarnSnack('Could not refresh images after reorder.')
    }
    // If a new drag started while we were refreshing, the grid must not see
    // stale prop churn and this refresh may have been aborted, so queue a
    // re-run for after the drag ends.
    if (dragActiveRef.current) {
      pendingRefreshRef.current = true
      logDrag('App.handleReorderComplete deferred', { reason: 'dragActive after fetch' })
      return
    }
    // Once fresh authoritative data landed, drop the coordinator's cached
    // order for clean scopes so order changes made elsewhere (e.g. Manage
    // Categories) become visible immediately instead of on the next poll.
    if (catResult.status === 'fulfilled' && imgResult.status === 'fulfilled') {
      tileOrderingCoordinator.releaseCleanScopes(marker)
      logDrag('App.handleReorderComplete released clean scopes', { marker })
    }
  }, [refreshCategories, refreshUncategorizedImages])

  const handleDragActiveChange = useCallback((source: 'browse' | 'manage', active: boolean) => {
    if (source === 'browse') {
      browseDragActiveRef.current = active
    } else {
      manageDragActiveRef.current = active
    }
    const combined = browseDragActiveRef.current || manageDragActiveRef.current
    if (combined !== dragActiveRef.current) {
      setDragActive(combined)
      dragActiveRef.current = combined
    }
  }, [])

  const handleBrowseDragActiveChange = useCallback(
    (active: boolean) => handleDragActiveChange('browse', active),
    [handleDragActiveChange],
  )
  const handleManageDragActiveChange = useCallback(
    (active: boolean) => handleDragActiveChange('manage', active),
    [handleDragActiveChange],
  )

  // Run any coordinator-commit refresh that was deferred while a drag was
  // active as soon as the drag ends.
  useEffect(() => {
    if (!dragActive && pendingRefreshRef.current) {
      pendingRefreshRef.current = false
      void handleReorderComplete()
    }
  }, [dragActive, handleReorderComplete])

  // Every successful coordinator save refreshes the shared category tree and
  // uncategorized images so all consumers (e.g. Manage Categories, which can
  // write orders back) see the just-saved positions instead of stale
  // pre-save data.
  useEffect(
    () => tileOrderingCoordinator.onCommitted(() => void handleReorderComplete()),
    [handleReorderComplete],
  )

  const handleActiveAcceptServerOrder = useCallback(() => {
    if (activeReorderScope === undefined) return
    tileOrderingCoordinator.acceptServerOrder(activeReorderScope)
    void handleReorderComplete()
  }, [activeReorderScope, handleReorderComplete])

  // Track when native files are being dragged over the page so we can
  // show the prominent FileDropZone at the end of the card grid.
  useEffect(() => {
    if (!canEditContent) return
    const handleDragEnter = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      fileDragCounter.current += 1
      if (fileDragCounter.current === 1) setFileDragActive(true)
    }
    const handleDragLeave = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes('Files')) return
      fileDragCounter.current -= 1
      if (fileDragCounter.current === 0) setFileDragActive(false)
    }
    const handleDragOver = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
    }
    const handleDrop = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files')) e.preventDefault()
      fileDragCounter.current = 0
      // Defer state reset so React's synthetic event handlers on
      // FileDropZone can fire before the component unmounts.
      requestAnimationFrame(() => setFileDragActive(false))
    }
    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('drop', handleDrop, true)
    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('drop', handleDrop, true)
    }
  }, [canEditContent])

  const openAnnouncementsPage = useCallback(
    (announcementId?: number, composeGroupId?: number) => {
      setAnnouncementsFocusId(announcementId ?? null)
      setAnnouncementsComposeGroupId(composeGroupId ?? null)
      setPage('announcements')
      pushNavState(
        'announcements',
        [],
        null,
        announcementId != null ? { id: String(announcementId) } : undefined,
      )
    },
    [pushNavState],
  )

  const handleTabChange = useCallback(
    (v: Page) => {
      graphImageEpoch.current++
      runCanvasNavigation(() => {
        if (v === 'collections') setCollectionsRefreshToken((n) => n + 1)
        setPage(v)
        setBoardLocation({ boardId: null })
        setSelectedCollectionId(null)
        setCollectionFromBrowse(false)
        clearImage()
        setPath([])
        // `?type=` rides along only while a type filter is active (#1629);
        // the URL-sync effect keeps it in step with the filter afterwards.
        const typeParam =
          v === 'collections' && collectionsData.filters.type !== 'all'
            ? { type: collectionsData.filters.type }
            : undefined
        pushNavState(v, [], null, typeParam)
        if (v === 'browse') {
          loadCategories()
          loadUncategorizedImages()
        }
      })
    },
    [
      clearImage,
      pushNavState,
      loadCategories,
      loadUncategorizedImages,
      runCanvasNavigation,
      collectionsData.filters.type,
    ],
  )

  // Admin page ownerless notice (epic #2091 decision 18): open the
  // Collections page pre-filtered to orphaned rows so an admin can assign
  // owners directly. Seed from the defaults — carrying over a prior type,
  // search, or visibility filter could hide the very ownerless rows the
  // notice counts. `adminAccess` is not a narrowing facet: it is the
  // admin's explicit opt-in to see Private rows (which the ownerless
  // summary counts), so it carries over — never granted, never revoked.
  const handleOpenOrphanedCollections = useCallback(() => {
    collectionsData.setFilters({
      ...DEFAULT_COLLECTION_FILTERS,
      owner: 'orphaned',
      adminAccess: collectionsData.filters.adminAccess,
    })
    handleTabChange('collections')
  }, [collectionsData, handleTabChange])

  // Called only when already on browse (AppShell gates the click);
  // reloads data and resets to root.
  const handleHomeClick = useCallback(() => {
    runCanvasNavigation(() => {
      loadCategories()
      loadUncategorizedImages()
      clearImage()
      setPath([])
      pushNavState('browse')
    })
  }, [clearImage, pushNavState, loadCategories, loadUncategorizedImages, runCanvasNavigation])

  const handleOpenCollection = useCallback(
    (id: number, opts?: { fromBrowse?: boolean; adminAccess?: boolean }) => {
      runCanvasNavigation(() => {
        const fromBrowse = opts?.fromBrowse === true
        if (opts?.adminAccess === true) {
          const uid = currentUser?.id ?? null
          setElevatedCollectionIntent((prev) => {
            if (prev.userId === uid && prev.ids.has(id)) return prev
            const base = prev.userId === uid ? prev.ids : NO_ELEVATED_COLLECTION_IDS
            const next = new Set(base)
            next.add(id)
            return { userId: uid, ids: next }
          })
        }
        setPage('collections')
        setSelectedCollectionId(id)
        setSelectedCollectionItemId(null)
        setSelectedCollectionSlotId(null)
        clearImage()
        // From a Browse tile the detail sits "on top of" the current scope:
        // `path` keeps the Browse location, the URL carries `?cat=` so the
        // deep link restores it, and Close returns to Browse (#1529).
        setCollectionFromBrowse(fromBrowse)
        if (!fromBrowse) setPath([])
        pushNavState(
          'collections',
          fromBrowse ? path.map((c) => c.id) : [],
          null,
          { collection: String(id) },
          { collectionFromBrowse: fromBrowse },
        )
      })
    },
    [clearImage, path, pushNavState, runCanvasNavigation, currentUser],
  )

  // ── Manage structure collection actions (#2099) ──────────

  // One-shot intent carried into CollectionsPage: open the member manager
  // once the requested collection's detail has loaded.
  const [manageCollectionRequestId, setManageCollectionRequestId] = useState<number | null>(null)
  const handleCollectionManageNavigate = useCallback(
    (id: number) => {
      setManageCollectionRequestId(id)
      handleOpenCollection(id)
    },
    [handleOpenCollection],
  )

  const handleConvertCategoryToCollection = useCallback(
    async (categoryId: number) => {
      // The conversion files the new collection at the category's tile
      // position in the parent scope — the scope's composition changes, so
      // any cached tile-order revision is stale.
      const catPath = findCategoryPath(categories, categoryId)
      const parentId = catPath ? (catPath.at(-2)?.id ?? null) : null
      try {
        await convertCategoryToCollection(categoryId)
      } catch (err) {
        console.error('Failed to convert category to collection', err)
        setErrorSnack(userMessage(err, 'Failed to convert category to collection.'))
        return
      }
      tileOrderingCoordinator.invalidateRevision(parentId)
      // The converted category leaves the tree: if Browse is pointed at it
      // (or a descendant), fall back to its parent scope — the replacement
      // collection's tile lives there now. Mirrors the inline-delete path
      // truncation in useCategoryActions (the refresh reconciliation keeps
      // dead leaves stale by design, #1588).
      setPath((prev) => {
        const idx = prev.findIndex((seg) => seg.id === categoryId)
        return idx >= 0 ? prev.slice(0, idx) : prev
      })
      await refreshCategories()
    },
    [categories, refreshCategories, setErrorSnack],
  )

  // One-category duplicates report (#2103): the dialog self-fetches; each
  // conversion re-files the collection where the absorbed category sat and
  // deletes the category, so both scopes' revisions are stale and a Browse
  // path pointing at the removed category falls back to its parent —
  // mirrors the convert-to-collection truncation above.
  const [duplicatesReportOpen, setDuplicatesReportOpen] = useState(false)
  const handleDuplicatesConverted = useCallback(
    async (info: AbsorbConversionInfo) => {
      tileOrderingCoordinator.invalidateRevision(info.categoryParentId)
      if (info.previousFilingId !== info.categoryParentId) {
        tileOrderingCoordinator.invalidateRevision(info.previousFilingId)
      }
      setPath((prev) => {
        const idx = prev.findIndex((seg) => seg.id === info.categoryId)
        return idx >= 0 ? prev.slice(0, idx) : prev
      })
      await refreshCategories()
    },
    [refreshCategories],
  )

  const handleConvertCollectionToPersonal = useCallback(
    async (collection: CollectionSummary) => {
      try {
        await collectionsData.move(collection.id, null, collection.version)
      } catch (err) {
        console.error('Failed to convert collection to personal', err)
        setErrorSnack(userMessage(err, 'Failed to convert collection to personal.'))
        return
      }
      if (collection.categoryId != null) {
        tileOrderingCoordinator.invalidateRevision(collection.categoryId)
      }
      await refreshCategories()
      reloadMyCollectionsShelf()
    },
    [collectionsData, refreshCategories, reloadMyCollectionsShelf, setErrorSnack],
  )

  const handleConvertCollectionToCategory = useCallback(
    async (collection: CollectionSummary) => {
      try {
        // Omitting parent_category_id files the new category where the
        // collection was filed (#2096).
        await convertCollectionToCategory(collection.id, {})
      } catch (err) {
        console.error('Failed to convert collection to category', err)
        setErrorSnack(userMessage(err, 'Failed to convert collection to category.'))
        return
      }
      if (collection.categoryId != null) {
        tileOrderingCoordinator.invalidateRevision(collection.categoryId)
      }
      removedCollectionIdsRef.current.add(collection.id)
      // The collection is gone — an open detail would render an empty body.
      // Land Browse on the parent scope, where the replacement category's
      // tile now sits (the refreshed tree is not yet in this closure, so
      // resolve the parent from the pre-conversion tree).
      if (selectedCollectionId === collection.id) {
        // The selection can outlive the detail — Search category results
        // navigate Browse without clearing it. Rewriting history is only
        // correct while the current entry still identifies this collection;
        // otherwise the entry belongs to an unrelated destination (#2123).
        const detailDisplayed =
          page === 'collections' && parseCollectionIdParam(window.location.search) === collection.id
        if (detailDisplayed) {
          const parentPath =
            collection.categoryId != null
              ? (findCategoryPath(categories, collection.categoryId) ?? [])
              : []
          runCanvasNavigation(() => {
            setSelectedCollectionId(null)
            setSelectedCollectionItemId(null)
            setSelectedCollectionSlotId(null)
            setCollectionFromBrowse(false)
            setPath(parentPath)
            setPage('browse')
            // Replace — not push — so browser Back can't reopen the dead
            // `?collection=` entry left behind by a push (#2123 review).
            replaceNavState(
              'browse',
              parentPath.map((c) => c.id),
            )
          })
        } else {
          setSelectedCollectionId(null)
          setSelectedCollectionItemId(null)
          setSelectedCollectionSlotId(null)
          setCollectionFromBrowse(false)
        }
      }
      await refreshCategories()
      reloadMyCollectionsShelf()
    },
    [
      page,
      selectedCollectionId,
      categories,
      refreshCategories,
      reloadMyCollectionsShelf,
      replaceNavState,
      runCanvasNavigation,
      setErrorSnack,
    ],
  )

  const handleDeleteCollectionFromStructure = useCallback(
    async (collection: CollectionSummary) => {
      try {
        await collectionsData.remove(collection.id)
      } catch (err) {
        console.error('Failed to delete collection', err)
        setErrorSnack(userMessage(err, 'Failed to delete collection.'))
        return
      }
      if (collection.categoryId != null) {
        tileOrderingCoordinator.invalidateRevision(collection.categoryId)
      }
      removedCollectionIdsRef.current.add(collection.id)
      // `remove` clears the loaded detail but not the selection — close an
      // open detail on the deleted collection exactly like
      // `handleCloseCollection` so the page never renders an empty body.
      if (selectedCollectionId === collection.id) {
        // Same guard as conversion: only rewrite history while the current
        // entry still identifies this collection — a selection left behind
        // by Search navigation must not destroy an unrelated entry (#2123).
        const detailDisplayed =
          page === 'collections' && parseCollectionIdParam(window.location.search) === collection.id
        if (detailDisplayed) {
          runCanvasNavigation(() => {
            setSelectedCollectionId(null)
            setSelectedCollectionItemId(null)
            setSelectedCollectionSlotId(null)
            if (collectionFromBrowse) {
              setCollectionFromBrowse(false)
              setPage('browse')
              replaceNavState(
                'browse',
                path.map((c) => c.id),
              )
            } else {
              replaceNavState(
                'collections',
                [],
                null,
                collectionsData.filters.type === 'all'
                  ? undefined
                  : { type: collectionsData.filters.type },
              )
            }
          })
        } else {
          setSelectedCollectionId(null)
          setSelectedCollectionItemId(null)
          setSelectedCollectionSlotId(null)
          setCollectionFromBrowse(false)
        }
      }
      await refreshCategories()
      reloadMyCollectionsShelf()
    },
    [
      collectionsData,
      page,
      selectedCollectionId,
      collectionFromBrowse,
      path,
      refreshCategories,
      reloadMyCollectionsShelf,
      replaceNavState,
      runCanvasNavigation,
      setErrorSnack,
    ],
  )

  // Membership links for the standalone image view — the Links tab shows them
  // under the markers flag (the side panel exists only there); flag-off they
  // ride in the details drawer, which is that mode's details surface.
  const imageCollectionsMembership =
    selectedImageCollections.length > 0 ? (
      <Box>
        <Typography component="p" variant="body2" sx={{ fontWeight: 'medium' }}>
          This image is in these collections:
        </Typography>
        <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
          {selectedImageCollections.map((c) => (
            <Box component="li" key={c.id}>
              <Link
                href={`${window.location.pathname}?collection=${c.id}`}
                underline="hover"
                variant="body2"
                onClick={(e) => {
                  // Modifier/middle clicks follow the real href (new tab);
                  // a plain click navigates in-app.
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  e.preventDefault()
                  handleOpenCollection(c.id)
                }}
              >
                {c.name}
              </Link>
            </Box>
          ))}
        </Box>
      </Box>
    ) : undefined

  // With collection homes on (#2101), the details rows supersede the legacy
  // membership list: Location names/links the home, and "Also in" links the
  // other collections holding the image (home excluded). Flag-off the
  // surfaces render exactly as before.
  const collectionHomesOn = features?.collectionHomes === true
  const selectedImageAlsoIn = collectionHomesOn
    ? selectedImageCollections.filter((c) => c.id !== selectedImage?.homeCollectionId)
    : undefined
  const legacyMembership = collectionHomesOn ? undefined : imageCollectionsMembership

  const handleCloseCollection = useCallback(() => {
    runCanvasNavigation(() => {
      setSelectedCollectionId(null)
      setSelectedCollectionItemId(null)
      setSelectedCollectionSlotId(null)
      if (collectionFromBrowse) {
        // `path` still holds the Browse scope the tile was opened from (#1529).
        setCollectionFromBrowse(false)
        setPage('browse')
        pushNavState(
          'browse',
          path.map((c) => c.id),
        )
        return
      }
      setCollectionsRefreshToken((n) => n + 1)
      pushNavState(
        'collections',
        [],
        null,
        collectionsData.filters.type === 'all' ? undefined : { type: collectionsData.filters.type },
      )
    })
  }, [collectionFromBrowse, path, pushNavState, collectionsData.filters.type, runCanvasNavigation])

  // Detail-header breadcrumb (#1559): jump from the open collection to its
  // filed Browse scope (or the root for `Home`). Clears the detail like
  // `handleCloseCollection`, then navigates Browse to the target path.
  const handleNavigateBrowseFromCollection = useCallback(
    (categoryPath: Category[]) => {
      runCanvasNavigation(() => {
        setSelectedCollectionId(null)
        setSelectedCollectionItemId(null)
        setSelectedCollectionSlotId(null)
        setCollectionFromBrowse(false)
        setPath(categoryPath)
        setPage('browse')
        pushNavState(
          'browse',
          categoryPath.map((c) => c.id),
        )
      })
    },
    [pushNavState, runCanvasNavigation],
  )

  // Keep the move-snackbar refs pointing at the live callbacks.
  useEffect(() => {
    moveSnackNavigateRef.current = handleNavigateBrowseFromCollection
  }, [handleNavigateBrowseFromCollection])
  useEffect(() => {
    moveSnackOpenCollectionRef.current = (id: number) =>
      handleOpenCollection(id, { fromBrowse: false })
  }, [handleOpenCollection])

  // Browse collection editor (#1525 UX): the tile title's edit pencil opens
  // the shared CollectionEditDialog — the same form the Collections pages
  // use — and "+ New collection" opens it in create mode seeded with the
  // current Browse category. `editing` carries the full record (summaries
  // omit program/group scope), matching CollectionsPage.openEdit.
  const [collEditorOpen, setCollEditorOpen] = useState(false)
  const [collEditing, setCollEditing] = useState<Collection | null>(null)
  const [collCreateCategoryId, setCollCreateCategoryId] = useState<number | null>(null)
  const collEditRequestRef = useRef(0)
  // Navigation epoch: a pending detail fetch must not open the editor or
  // cover picker over a view the user already left — page changes, Browse
  // drill-downs, and opening an image all count. Keyed on the ID sequence
  // rather than object identity so a same-scope `setPath` refresh (e.g.
  // toggling category visibility) does not read as navigation.
  const collNavEpochRef = useRef(0)
  const collNavKey = `${page}/${path.map((c) => c.id).join('/')}/${selectedImage?.id ?? ''}`
  useEffect(() => {
    collNavEpochRef.current += 1
  }, [collNavKey])
  const {
    loadCollection: loadCollectionDetail,
    create: createCollection,
    update: updateCollection,
    remove: removeCollection,
    setCoverImage: setCollectionCoverImage,
  } = collectionsData

  const openBrowseCollectionEdit = useCallback(
    async (summary: { id: number }) => {
      // Only the most recent Edit click may open the form — and only while
      // the user hasn't navigated away since the click.
      const request = ++collEditRequestRef.current
      const navEpoch = collNavEpochRef.current
      try {
        const full = await loadCollectionDetail(summary.id)
        if (request !== collEditRequestRef.current || navEpoch !== collNavEpochRef.current) return
        setCollEditing(full)
        setCollEditorOpen(true)
      } catch (err) {
        if (request !== collEditRequestRef.current || navEpoch !== collNavEpochRef.current) return
        setErrorSnack(userMessage(err, 'Failed to load collection.'))
      }
    },
    [loadCollectionDetail],
  )

  const openBrowseCollectionCreate = useCallback(() => {
    // Supersede any Edit fetch still in flight so it cannot replace this form.
    collEditRequestRef.current++
    setCollEditing(null)
    setCollCreateCategoryId(liveCategoryPath.length > 0 ? liveCategoryPath.at(-1)!.id : null)
    setCollEditorOpen(true)
  }, [liveCategoryPath])

  // Browse ⋮ dispatch (#2139) — hoisted to a useCallback so the compiler's
  // refs rule can prove these calls run on events, not during render.
  const openBrowseCategory =
    liveCategoryPath.length > 0 ? liveCategoryPath[liveCategoryPath.length - 1] : null
  const browseConvertTarget =
    collectionHomesEnabled &&
    openBrowseCategory != null &&
    openBrowseCategory.parentId != null &&
    currentCategories.length === 0 &&
    currentCollections.length === 0
      ? openBrowseCategory
      : null
  const handleBrowseActionsSelect = useCallback(
    (key: string) => {
      if (key === 'new-collection') {
        openBrowseCollectionCreate()
      } else if (key === 'add-category') {
        setAddCatOpen(true)
      } else if (key === 'add-images') {
        setUploadOpen(true)
      } else if (key === 'convert-to-collection' && browseConvertTarget != null) {
        setPendingConvertCategory(browseConvertTarget)
      } else if (key === 'delete-category' && openBrowseCategory != null) {
        setPendingDeleteCategory({
          id: openBrowseCategory.id,
          label: openBrowseCategory.label,
          childCount: countDescendantSubcategories(openBrowseCategory),
        })
      }
    },
    [openBrowseCollectionCreate, browseConvertTarget, openBrowseCategory],
  )

  const handleBrowseCollectionSave = useCallback(
    async (values: CollectionFormValues, version: number | null, baseline: Collection | null) => {
      if (collEditing && version != null) {
        // Staging Private + unfiling in one save must unfile BEFORE the
        // visibility PATCH — the API rejects `private` on a filed collection
        // (422 private_collection_filed); the PATCH chains the moved
        // record's fresh version (#1982).
        let record: Collection = baseline ?? collEditing
        let patchVersion = version
        let patchBaseline: Collection | null = baseline
        let pendingMove: number | null | undefined =
          canEditContent && values.categoryId !== (baseline?.categoryId ?? null)
            ? values.categoryId
            : undefined
        // A program-owned-only collection can never be Private — the final
        // PATCH rejects it — so the hide/unfile prequel must not run; skip
        // straight to the PATCH and surface the real error (#2126 review).
        if (
          pendingMove === null &&
          values.visibility === 'private' &&
          (baseline ?? collEditing).owners.some((owner) => owner.kind === 'user')
        ) {
          // Shield the ungated window: a category gate only ever withholds a
          // collection from students, and `hidden` withholds it from the same
          // population, so hide BEFORE unfile — no intermediate state is
          // Public, unfiled and ungated. The visibility PATCH clears the flag
          // again; a failed save leaves the collection hidden rather than
          // exposed (#1982 review). The shield carries ONLY `hidden`:
          // building it from `record` keeps pending edits out of a PATCH
          // non-owner staff can still read, and keeps the emptied Private
          // scope lists from tripping the Restricted 422 (#1982 review
          // round 2).
          const shielded: CollectionFormValues = {
            name: record.name,
            description: record.description,
            type: record.type,
            visibility: record.visibility,
            programIds: record.programIds,
            groupIds: record.groupIds,
            categoryId: record.categoryId,
            hidden: true,
          }
          if (
            Object.keys(toCollectionPatch(shielded, patchBaseline, patchVersion)).some(
              (k) => k !== 'version',
            )
          ) {
            record = await updateCollection(collEditing.id, shielded, patchVersion, patchBaseline)
            patchVersion = record.version
            patchBaseline = record
          }
          // The move snackbar's category-only Undo cannot refile a Private
          // collection (the move endpoint 422s), so it is suppressed here.
          const moved = await moveCollectionTo?.(record, null, { snackbar: false })
          if (moved instanceof Error) throw moved
          if (moved) {
            record = moved
            patchVersion = moved.version
            patchBaseline = moved
          }
          pendingMove = undefined
        }
        // PATCH only real field diffs — a version-only body is a content
        // write the backend 403s for filing-only curators (CollectionsPage's
        // convention). A hidden-only diff still PATCHes.
        const updated = Object.keys(toCollectionPatch(values, patchBaseline, patchVersion)).some(
          (k) => k !== 'version',
        )
          ? await updateCollection(collEditing.id, values, patchVersion, patchBaseline)
          : // Filing-only save: the dialog's baseline may have been reloaded
            // past collEditing after a conflict — post the move against the
            // freshest record we have or the move 409s again.
            record
        setCollEditing(updated)
        // Category filing is a move, not a PATCH (#1566) — apply it after
        // the metadata save so the move posts the just-refreshed version.
        // `canEditContent`-gated like CollectionsPage: a student's filing
        // pick is inert (filing is curatorial, not owner-scoped).
        if (pendingMove !== undefined) {
          const moved = await moveCollectionTo?.(updated, pendingMove)
          if (moved instanceof Error) throw moved
          void loadCollectionDetail(collEditing.id).catch(() => {})
        }
      } else {
        const created = await createCollection(values)
        handleOpenCollection(created.id, { fromBrowse: true })
      }
      await refreshCategories()
      reloadMyCollectionsShelf()
    },
    [
      collEditing,
      updateCollection,
      createCollection,
      loadCollectionDetail,
      canEditContent,
      moveCollectionTo,
      handleOpenCollection,
      refreshCategories,
      reloadMyCollectionsShelf,
    ],
  )

  const handleBrowseCollectionDelete = useCallback(async () => {
    if (!collEditing) return
    await removeCollection(collEditing.id)
    setCollEditorOpen(false)
    await refreshCategories()
    reloadMyCollectionsShelf()
  }, [collEditing, removeCollection, refreshCategories, reloadMyCollectionsShelf])

  // Tile cover picker (CollectionCard's ImageIcon overlay — CategoryTile's
  // "Set card image" convention). The summary carries no member list, so
  // clicking loads the full record first — same pattern as the edit
  // pencil. Saving pins a member (or clears back to the first-member
  // fallback), then refreshes the tree so the tile repaints.
  const [coverPickerFor, setCoverPickerFor] = useState<Collection | null>(null)

  const openBrowseCoverPicker = useCallback(
    async (summary: { id: number }) => {
      const request = ++collEditRequestRef.current
      const navEpoch = collNavEpochRef.current
      try {
        const full = await loadCollectionDetail(summary.id)
        if (request !== collEditRequestRef.current || navEpoch !== collNavEpochRef.current) return
        setCoverPickerFor(full)
      } catch (err) {
        if (request !== collEditRequestRef.current || navEpoch !== collNavEpochRef.current) return
        setErrorSnack(userMessage(err, 'Failed to load collection images.'))
      }
    },
    [loadCollectionDetail],
  )

  const handleSetCollectionCoverImage = useCallback(
    (collection: { id: number }, imageId: number | null, blank = false) => {
      void setCollectionCoverImage(collection.id, imageId, blank)
        .then(() => {
          refreshCategories()
          reloadMyCollectionsShelf()
        })
        .catch((err: unknown) => setErrorSnack(userMessage(err, 'Failed to set cover image.')))
    },
    [setCollectionCoverImage, refreshCategories, reloadMyCollectionsShelf],
  )

  // Sequence viewer: `?collection={id}&item={image_id}` keeps the position
  // shareable and in history, so back steps through viewed items (#1416).
  const handleSelectCollectionItem = useCallback(
    (imageId: number, slotId?: number) => {
      runCanvasNavigation(() => {
        setSelectedCollectionItemId(imageId)
        setSelectedCollectionSlotId(slotId ?? null)
        if (selectedCollectionId != null) {
          pushNavState(
            'collections',
            collectionFromBrowse ? path.map((c) => c.id) : [],
            null,
            {
              collection: String(selectedCollectionId),
              item: String(imageId),
              ...(features?.markers && slotId != null ? { slot: String(slotId) } : {}),
            },
            { collectionFromBrowse },
          )
        }
      })
    },
    [
      collectionFromBrowse,
      path,
      pushNavState,
      selectedCollectionId,
      runCanvasNavigation,
      features?.markers,
    ],
  )

  // Drop an `?item=` that does not resolve to a visible member (deleted image,
  // or one hidden from this user); the URL sync effect then silently rewrites
  // the link to the bare `?collection={id}`.
  useEffect(() => {
    const detail = collectionsData.detail
    if (
      detail == null ||
      selectedCollectionItemId == null ||
      detail.images.some(
        (img) =>
          img.id === selectedCollectionItemId ||
          (selectedCollectionSlotId != null && img.slot?.id === selectedCollectionSlotId),
      )
    ) {
      return
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- drop a stale ?item= once the collection detail resolves
    setSelectedCollectionItemId(null)
    setSelectedCollectionSlotId(null)
  }, [collectionsData.detail, selectedCollectionItemId, selectedCollectionSlotId])

  // "Add to Collection" from the image view (#1415) and from search
  // multi-select (#1418) — both paths set the target image ids before opening.
  const [addToCollectionOpen, setAddToCollectionOpen] = useState(false)
  // Header ⋮ "Delete image" (#2139) — shared DeleteImageDialog confirms
  // before handleDeleteViewerImage runs (the edit modal's delete confirms
  // internally, the menu item does not).
  const [viewerDeleteOpen, setViewerDeleteOpen] = useState(false)
  const [viewerDeleteBusy, setViewerDeleteBusy] = useState(false)
  const [addToCollectionImageIds, setAddToCollectionImageIds] = useState<number[]>([])
  const addToCollectionActive =
    collectionsEnabled &&
    addToCollectionOpen &&
    addToCollectionImageIds.length > 0 &&
    currentUser != null
  const editableCollections = useEditableCollections(addToCollectionActive)

  // Visible collections indexed by the search modal (#1418); the backend
  // list is already access-filtered for the caller.
  const searchableCollections = useVisibleCollections(
    collectionsEnabled && searchOpen && currentUser != null,
  )

  // Filed collections are provided from the category tree through
  // `useBrowseData`; the personal drawer stays outside the sortable tile grid.

  // The collection Manage dialog's "+" (#1566): records the target so search
  // picks go straight into that collection instead of the picker dialog.
  // The target is set/cleared when Search *opens* — never on close — because
  // SearchModal calls onClose() before onAddImagesToCollection, so a close-
  // time clear would drop the target before the add callback reads it (#1567).
  // `stageAdd` is the dialog's staging channel — Manage commits membership
  // once on Done, so picks land in its draft rather than persisting here.
  const manageSearchTarget = useRef<{
    collection: Collection
    stageAdd: StageAddImages
  } | null>(null)
  // Manage-dialog adds open the modal with Select already on (#1567).
  const [searchInitialSelectMode, setSearchInitialSelectMode] = useState(false)
  const openSearch = useCallback(() => {
    manageSearchTarget.current = null
    setSearchInitialSelectMode(false)
    setSearchOpen(true)
  }, [])
  const requestCollectionImageSearch = useCallback(
    (collection: Collection, stageAdd: StageAddImages) => {
      manageSearchTarget.current = { collection, stageAdd }
      setSearchInitialSelectMode(true)
      setSearchOpen(true)
    },
    [],
  )

  const reportAddedToCollection = useCallback(
    (collection: { id: number; name: string }, addedCount: number) => {
      setSuccessSnack({
        message:
          addedCount === 1
            ? `Added to "${collection.name}".`
            : `Added ${addedCount} images to "${collection.name}".`,
        action: {
          label: 'View collection',
          onClick: () => {
            setSuccessSnack(null)
            handleOpenCollection(collection.id)
          },
        },
      })
    },
    [handleOpenCollection, setSuccessSnack],
  )

  const handleAddToCollection = useCallback(
    async (
      collection: { id: number; name: string },
      imageIdsOverride?: number[],
    ): Promise<boolean> => {
      const imageIds = imageIdsOverride ?? addToCollectionImageIds
      if (imageIds.length === 0) return true
      try {
        // collectionsData.addImages merges the result into the open detail,
        // so a Manage dialog left open behind the search modal updates live.
        const result = await collectionsData.addImages(collection.id, imageIds)
        if (result.status === 'added') {
          reportAddedToCollection(result.collection, result.addedCount)
          return true
        }
        if (result.status === 'already') {
          setInfoSnack(`This image is already in "${result.collection.name}".`)
          return true
        }
        setErrorSnack(
          collectionFullMessage(result.collection.name, result.collection.type, 'selection'),
        )
        return false
      } catch (err) {
        setErrorSnack(
          userMessage(err, "Couldn't add to the collection. Please try again.", {
            includeServerDetail: true,
          }),
        )
        return false
      }
    },
    [addToCollectionImageIds, collectionsData, reportAddedToCollection],
  )

  const handleSearchAddToCollection = useCallback((images: ImageItem[]) => {
    const target = manageSearchTarget.current
    manageSearchTarget.current = null
    if (target) {
      // Skip the picker — the manage dialog already identified the target.
      // Picks stage into its draft; Done persists them in the same
      // whole-replace PUT as any staged reorder/removal (#1567).
      const result = target.stageAdd(images)
      if (result.status === 'added') {
        setInfoSnack(
          result.addedCount === 1
            ? `Staged 1 image for "${target.collection.name}" — press Done to apply.`
            : `Staged ${result.addedCount} images for "${target.collection.name}" — press Done to apply.`,
        )
      } else if (result.status === 'already') {
        setInfoSnack(
          images.length === 1
            ? `This image is already in "${target.collection.name}".`
            : `Those images are already in "${target.collection.name}".`,
        )
      } else {
        setErrorSnack(
          collectionFullMessage(target.collection.name, target.collection.type, 'selection'),
        )
      }
      return
    }
    setAddToCollectionImageIds(images.map((img) => img.id))
    setAddToCollectionOpen(true)
  }, [])

  const handleCreateCollectionWithImage = useCallback(
    async (values: CollectionFormValues) => {
      const created = features?.markers
        ? await createCollectionWithImages(values, addToCollectionImageIds, true)
        : await createCollectionWithImages(values, addToCollectionImageIds)
      if (created.categoryId != null) refreshCategories()
      reloadMyCollectionsShelf()
      reportAddedToCollection(created, addToCollectionImageIds.length)
    },
    [
      addToCollectionImageIds,
      refreshCategories,
      reloadMyCollectionsShelf,
      reportAddedToCollection,
      features?.markers,
    ],
  )

  // "Open image" from the collection detail placeholder → the regular
  // `?image={id}` viewer, so back returns to the collection.
  const handleOpenCollectionImage = useCallback(
    (img: ImageItem) => {
      runCanvasNavigation(() => {
        setSelectedImage(img)
        const catPath = img.categoryId != null ? findCategoryPath(categories, img.categoryId) : null
        setPath(catPath ?? [])
        setSelectedCollectionId(null)
        setCollectionFromBrowse(false)
        setPage('browse')
        pushNavState('browse', catPath?.map((c) => c.id) ?? [], img.id)
      })
    },
    [categories, pushNavState, runCanvasNavigation],
  )

  // "Open image" from the collections graph (#1629): the graph only carries
  // image ids, so fetch the record first, then take the same `?image={id}`
  // viewer path as the collection detail. The epoch ref guards the async
  // hop (#1636 review): navigating anywhere, clicking another node, or
  // switching the collection detail before the fetch lands must not be
  // overwritten by the stale result (#1638 review).
  useEffect(() => {
    graphImageEpoch.current += 1
  }, [page, selectedCollectionId, boardLocation.boardId, currentUser?.id, features?.markers])
  const handleOpenGraphImage = useCallback(
    (imageId: number) => {
      const epoch = ++graphImageEpoch.current
      void apiFetchImage(imageId)
        .then((api) => {
          if (epoch === graphImageEpoch.current) handleOpenCollectionImage(apiImageToItem(api))
        })
        .catch((err) => {
          if (epoch === graphImageEpoch.current)
            setErrorSnack(userMessage(err, 'Failed to load the image.'))
        })
    },
    [handleOpenCollectionImage],
  )

  const handleOpenBoardMarker = useCallback(
    (item: ApiMarker) => {
      const epoch = ++graphImageEpoch.current
      void apiFetchImage(item.image_id)
        .then((api) => {
          if (epoch !== graphImageEpoch.current) return
          runCanvasNavigation(() => {
            clearPending()
            setOverlays([])
            setViewportState({ x: item.x, y: item.y, zoom: item.zoom, rotation: item.rotation })
            setSelectedImage(apiImageToItem(api))
            setPath([])
            setSelectedCollectionId(null)
            setCollectionFromBrowse(false)
            setMarkerFocus({ id: item.id, imageId: item.image_id, navigate: true, marker: item })
            setPage('browse')
            pushNavState('browse', [], item.image_id, markerViewParams(item))
          })
        })
        .catch((err) => {
          if (epoch === graphImageEpoch.current)
            setErrorSnack(userMessage(err, 'Failed to load the image.'))
        })
    },
    [clearPending, setOverlays, setViewportState, runCanvasNavigation, pushNavState],
  )

  // Saving/deleting from the shared edit modal can change an image's stored
  // scale; bump this so a mounted Measurement Review list refetches.
  const [measurementRefresh, setMeasurementRefresh] = useState(0)
  const bumpMeasurementRefresh = useCallback(() => setMeasurementRefresh((n) => n + 1), [])

  // Show loading spinner while users are loading
  if (usersLoading) {
    return (
      <Box
        sx={{
          display: 'flex',
          justifyContent: 'center',
          alignItems: 'center',
          minHeight: '100vh',
        }}
      >
        <CircularProgress />
      </Box>
    )
  }

  // Show login screen when no user is authenticated
  if (!currentUser) {
    return <LoginScreen onLogin={login} broadcast={loginBroadcast} />
  }

  const viewerReplaceUploadProgress = getReplaceUploadProgress('viewer')
  const browseReplaceUploadProgress = getReplaceUploadProgress('browse')

  return (
    <AppShell
      page={page}
      fillViewport={onViewerPage}
      onTabChange={handleTabChange}
      onHomeClick={handleHomeClick}
      canEditContent={canEditContent}
      canManageUsers={canManageUsers}
      canViewPeople={canViewPeople}
      collectionsEnabled={collectionsEnabled}
      collectionHomesEnabled={collectionHomesEnabled}
      markersEnabled={features?.markers === true}
      onBoardsMenu={setBoardsMenuAnchor}
      currentUser={currentUser}
      bannerSlot={
        bannerPost ? (
          <AnnouncementBanner
            key={bannerPost.id}
            title={bannerPost.title}
            message={bannerPost.message}
            mediaTokens={bannerPost.media_tokens}
            kind={bannerPost.kind}
            onDismiss={() => announcementsFeed.markSeen(bannerPost)}
            moreCount={bannerCandidates.length - 1}
            onMore={() => openAnnouncementsPage()}
          />
        ) : undefined
      }
      profileMenuExtras={
        <AboutMenuItems
          frontendVersion={frontendVersion}
          backendVersion={backendVersion}
          backupVersion={backupVersion}
          onOpenGuide={canEditContent ? () => handleTabChange('guide') : undefined}
          onNavigate={() => setProfileOpen(false)}
        />
      }
      profileOpen={profileOpen}
      setProfileOpen={setProfileOpen}
      avatarRef={avatarRef}
      openEditProfile={openEditProfile}
      logout={handleLogout}
      onChangePassword={() => setChangePasswordOpen(true)}
      onOpenCategories={() => setDialogOpen(true)}
      onOpenPrograms={() => setProgramModalOpen(true)}
      onOpenGroups={() => setGroupModalOpen(true)}
      onSearchOpen={openSearch}
      mode={mode}
      frontendVersion={frontendVersion}
      backendVersion={backendVersion}
      backupVersion={backupVersion}
      onReportIssue={() => setReportIssueOpen(true)}
      stickyFooter={myCollectionsDrawerEnabled}
      footerDockSlot={
        myCollectionsDrawerVisible ? (
          <MyCollectionsDrawer
            collections={myCollectionsShelf ?? []}
            categories={categories}
            programs={programs}
            groups={groups}
            open={myCollectionsDrawerOpen}
            pinned={myCollectionsDrawerPinned}
            reserveTriggerRow={onViewerPage}
            onOpenChange={setMyCollectionsDrawerOpen}
            onPinnedChange={setMyCollectionsDrawerPinned}
            onOpen={(collection) => {
              if (!myCollectionsDrawerPinned) setMyCollectionsDrawerOpen(false)
              handleOpenCollection(collection.id, { fromBrowse: myCollectionsOriginFromBrowse })
            }}
            onEdit={(collection) => void openBrowseCollectionEdit(collection)}
            onPickCoverImage={(collection) => void openBrowseCoverPicker(collection)}
            onNewCollection={() => setMyCollectionsCreateOpen(true)}
            newCollectionDisabled={myCollectionsTypesAtLimit.size === 2}
          />
        ) : null
      }
      notificationSlot={
        <AnnouncementsBell
          announcements={announcementsFeed.announcements}
          unseenCount={announcementsFeed.unseenCount}
          onOpenAnnouncements={(id) => openAnnouncementsPage(id)}
          onMarkSeen={announcementsFeed.markSeen}
        />
      }
    >
      {/* Main content */}
      <Box
        component="main"
        sx={{
          flexGrow: 1,
          ...(onViewerPage
            ? {
                display: { md: 'flex' },
                flexDirection: { md: 'column' },
                flex: { md: '1 1 0' },
              }
            : {}),
          py: 3,
          pb: myCollectionsDrawerVisible
            ? onViewerPage
              ? `${MY_COLLECTIONS_ROW_CONTENT_GAP_PX}px`
              : `${MY_COLLECTIONS_TRIGGER_CLEARANCE_PX}px`
            : 3,
          bgcolor: page === 'people' || page === 'admin' ? getSurfaceVariant(mode) : undefined,
        }}
      >
        <Container
          maxWidth={false}
          sx={{
            px: { xs: 2, sm: 3, lg: '72px', xl: '120px' },
            ...(onViewerPage
              ? {
                  display: { md: 'flex' },
                  flexDirection: { md: 'column' },
                  flex: { md: '1 1 0' },
                }
              : {}),
          }}
        >
          {page === 'boards' ? (
            <BoardsPage
              key={currentUser.id}
              enabled={features?.markers === true}
              currentUser={currentUser}
              programs={programs}
              groups={groups}
              accessLevelsEnabled={features?.accessLevels === true}
              boardId={boardLocation.boardId}
              onOpenMarker={handleOpenBoardMarker}
              collectionsEnabled={collectionsEnabled}
              categories={categories}
              onOpenCollection={handleOpenCollection}
              onNavigateCategory={(categoryPath) => {
                runCanvasNavigation(() => {
                  setPath(categoryPath)
                  setPage('browse')
                  pushNavState(
                    'browse',
                    categoryPath.map((c) => c.id),
                  )
                })
              }}
              onSelectBoard={(boardId) => {
                graphImageEpoch.current++
                setBoardLocation({ boardId })
                const params: Record<string, string> = {}
                if (boardId != null) params.board = String(boardId)
                pushNavState('boards', [], null, params)
              }}
            />
          ) : page === 'announcements' ? (
            <AnnouncementsPage
              currentUser={currentUser}
              feed={announcementsFeed}
              canCompose={canEditContent}
              focusId={announcementsFocusId}
              composeGroupId={announcementsComposeGroupId}
              onComposeGroupConsumed={() => setAnnouncementsComposeGroupId(null)}
            />
          ) : page === 'guide' && canEditContent ? (
            <GuidePage docRequest={guideDocRequest} />
          ) : page === 'admin' && canManageUsers ? (
            <AdminPage
              collectionHomesEnabled={features?.collectionHomes === true}
              accessLevelsEnabled={features?.accessLevels === true}
              programs={programs}
              onOpenOrphanedCollections={handleOpenOrphanedCollections}
              onOpenCollection={handleOpenCollection}
            />
          ) : page === 'measurement' && canEditContent ? (
            <MeasurementReviewPage
              onOpenImage={handleOpenGraphImage}
              onEditImage={openBrowseEditImageById}
              refreshToken={measurementRefresh}
            />
          ) : page === 'collections' && !collectionsEnabled ? null : page === 'collections' ? (
            <CollectionsPage
              markersEnabled={features?.markers === true}
              accessLevelsEnabled={features?.accessLevels === true}
              currentUser={currentUser}
              programs={programs}
              groups={groups}
              collections={collectionsData.collections}
              loading={collectionsData.loading}
              error={collectionsData.error}
              filters={collectionsData.filters}
              onFiltersChange={collectionsData.setFilters}
              ownerOptions={collectionsData.ownerOptions}
              total={collectionsData.total}
              sort={collectionsData.sort}
              onSortChange={collectionsData.setSort}
              page={collectionsData.page}
              onPageChange={collectionsData.setPage}
              pageSize={collectionsData.pageSize}
              onPageSizeChange={collectionsData.setPageSize}
              listMode={collectionsData.listMode}
              selectedCollectionId={selectedCollectionId}
              detail={collectionsData.detail}
              detailLoading={collectionsData.detailLoading}
              detailError={collectionsData.detailError}
              manageRequestId={manageCollectionRequestId}
              onManageRequestConsumed={() => setManageCollectionRequestId(null)}
              onOpenCollection={handleOpenCollection}
              onCloseCollection={handleCloseCollection}
              onOpenImage={handleOpenCollectionImage}
              onOpenBoard={handleOpenBoardDialog}
              markersReloadSignal={markersReloadTick}
              onOpenImageById={handleOpenGraphImage}
              selectedCollectionItemId={selectedCollectionItemId}
              selectedCollectionSlotId={features?.markers ? selectedCollectionSlotId : null}
              onSelectCollectionItem={handleSelectCollectionItem}
              onEditImage={canEditContent ? setBrowseEditImage : undefined}
              onReorderImages={async (id, imageIds, members) => {
                const updated = await collectionsData.reorderImages(id, imageIds, members)
                // Member adds/removals change the count shown on the owned
                // feed's cards (the My Collections sections under homes,
                // the drawer otherwise) — keep it in step.
                reloadMyCollectionsShelf()
                return updated
              }}
              onCollectionImageRenewed={handleCollectionImageRenewed}
              onViewerError={setErrorSnack}
              canAnnotateImages={canEditContent}
              canvasDraftRef={collectionCanvasDraftRef}
              onViewChange={setCollectionsListView}
              onSaveViewport={collectionsData.saveViewport}
              loadCollection={collectionsData.loadCollection}
              onCreate={async (values) => {
                const created = await collectionsData.create(values)
                if (created.categoryId != null) refreshCategories()
                reloadMyCollectionsShelf()
                return created
              }}
              onUpdate={async (id, values, version, baseline) => {
                const updated = await collectionsData.update(id, values, version, baseline)
                reloadMyCollectionsShelf()
                return updated
              }}
              onDelete={async (id) => {
                await collectionsData.remove(id)
                removedCollectionIdsRef.current.add(id)
                reloadMyCollectionsShelf()
              }}
              onSaveOwners={async (id, userIds) => {
                const updated = await collectionsData.saveOwners(id, userIds)
                reloadMyCollectionsShelf()
                return updated
              }}
              onTransfer={async (id, programId) => {
                const updated = await collectionsData.transfer(id, programId)
                reloadMyCollectionsShelf()
                return updated
              }}
              onPickCoverImage={(col) => void openBrowseCoverPicker(col)}
              onMoveCollection={canEditContent ? handleRequestMoveCollection : undefined}
              onMoveCollectionToCategory={canEditContent ? moveCollectionTo : undefined}
              onConvertCollectionToPersonal={
                canEditContent && collectionHomesEnabled
                  ? handleConvertCollectionToPersonal
                  : undefined
              }
              onConvertCollectionToCategory={
                canEditContent && collectionHomesEnabled
                  ? handleConvertCollectionToCategory
                  : undefined
              }
              onDeleteCollection={
                canEditContent && collectionHomesEnabled
                  ? handleDeleteCollectionFromStructure
                  : undefined
              }
              onRequestCollectionImageSearch={requestCollectionImageSearch}
              collectionHomesEnabled={features?.collectionHomes === true}
              myCollections={collectionHomesEnabled ? myCollectionsShelf : undefined}
              myCollectionsError={collectionHomesEnabled ? myCollectionsError : undefined}
              onManageCollection={handleCollectionManageNavigate}
              onRequestCollectionUpload={(col) => {
                setUploadCollectionId(col.id)
                setUploadOpen(true)
              }}
              categories={categories}
              onAddCategory={addCategoryInline}
              onEditCategory={editCategoryInline}
              onToggleCategoryVisibility={toggleCategoryVisibility}
              onNavigateCategory={handleNavigateBrowseFromCollection}
              onBulkUpdate={handleBulkUpdateCollections}
              onBulkDelete={handleBulkDeleteCollections}
              initialView={collectionsInitialView}
              onToggleHidden={(collection) =>
                collectionsData.setHidden(collection.id, !collection.hidden).then((updated) => {
                  // Filed collection tiles live in the category tree, so
                  // refresh it to update the hidden marker.
                  refreshCategories()
                  reloadMyCollectionsShelf()
                  return updated
                })
              }
            />
          ) : page === 'people' && canViewPeople ? (
            <PeoplePage
              readOnly={!canManageUsers}
              programs={programs}
              groups={groups}
              initialEditUserId={editUserId}
              onEditUserHandled={clearEditUserId}
              currentUserId={currentUser?.id}
            />
          ) : page === 'manage' && canEditContent ? (
            <ManagePage
              categories={categories}
              programs={programs}
              groups={groups}
              collectionsEnabled={collectionsEnabled}
              collectionHomesEnabled={features?.collectionHomes === true}
              imagesVersion={imagesVersion}
              onDismissFailedUpload={dismissJob}
              onEditCategory={editCategoryInline}
              onToggleVisibility={toggleCategoryVisibility}
              onViewImage={(img) => {
                runCanvasNavigation(() => {
                  setSelectedImage(apiImageToItem(img))
                  const catPath =
                    img.category_id != null ? findCategoryPath(categories, img.category_id) : null
                  setPath(catPath ?? [])
                  setPage('browse')
                  pushNavState('browse', catPath?.map((c) => c.id) ?? [], img.id)
                })
              }}
              onNavigateCategory={(categoryPath) => {
                runCanvasNavigation(() => {
                  setPath(categoryPath)
                  setPage('browse')
                  pushNavState(
                    'browse',
                    categoryPath.map((c) => c.id),
                  )
                })
              }}
              onCategoriesChanged={() => {
                loadCategories()
                loadUncategorizedImages()
              }}
              onError={(message) => setErrorSnack(message)}
              onAddCategory={addCategoryInline}
              onReplaceImage={addProcessingJob}
              onProcessingStarted={handleProcessingStarted}
              onUploadStarted={handleUploadStarted}
              onUploadProgress={handleUploadProgress}
              onBulkImportStarted={handleBulkImportStarted}
              onUploadFailed={handleUploadFailed}
              onUploadOpenChange={setManageUploadOpen}
              onImageRenewed={handleImageRenewed}
              onSearchProgram={(programName) => {
                setSearchInitialQuery(programName)
                setSearchInitialTypeFilter('program')
                openSearch()
              }}
              initialProgramFilter={manageProgramFilter}
              onInitialProgramFilterConsumed={clearManageProgramFilter}
            />
          ) : selectedImage ? (
            /* ---- Viewer mode ---- */
            <>
              {/* Breadcrumbs + action buttons */}
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  mb: 2,
                  // gap matches the action cluster's so the chips→buttons
                  // boundary spacing equals the button→⋮ spacing (#2139).
                  gap: 2,
                  flexShrink: 0,
                  // Buttons are size="small" (30.75px) — keep the row at the
                  // historical 36.5px so content position doesn't shift.
                  minHeight: 36.5,
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 1,
                    flex: '1 1 240px',
                    minWidth: 0,
                    maxWidth: '100%',
                  }}
                >
                  <MuiBreadcrumbs
                    aria-label="image breadcrumb"
                    sx={{
                      flex: '1 1 auto',
                      minWidth: 0,
                      maxWidth: '100%',
                      '& .MuiBreadcrumbs-ol': {
                        flexWrap: 'nowrap',
                      },
                      '& .MuiBreadcrumbs-li': {
                        display: 'flex',
                        alignItems: 'center',
                        minWidth: 0,
                      },
                      '& .MuiBreadcrumbs-separator': {
                        flexShrink: 0,
                      },
                    }}
                  >
                    <Link
                      component="button"
                      variant="body2"
                      underline="hover"
                      color="inherit"
                      onClick={() => {
                        runCanvasNavigation(() => {
                          clearImage()
                          setPath([])
                          pushNavState('browse')
                        })
                      }}
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      <HomeIcon fontSize="small" />
                      Home
                    </Link>
                    {imageBreadcrumb.hiddenCategories.length > 0 && (
                      <Tooltip title={imageSkippedCategoryLabels}>
                        <Typography
                          component="span"
                          role="img"
                          aria-label={`Skipped categories: ${imageSkippedCategoryLabels}`}
                          variant="body2"
                          color="text.secondary"
                          sx={{
                            cursor: 'help',
                            flexShrink: 0,
                          }}
                        >
                          ...
                        </Typography>
                      </Tooltip>
                    )}
                    {imageBreadcrumb.visibleCategories.map((cat, i) => {
                      const pathIndex = imageBreadcrumb.hiddenCategories.length + i
                      return (
                        <Link
                          key={cat.id}
                          component="button"
                          variant="body2"
                          underline="hover"
                          color="inherit"
                          onClick={() => {
                            runCanvasNavigation(() => {
                              clearImage()
                              setPath((prev) => prev.slice(0, pathIndex + 1))
                              pushNavState(
                                'browse',
                                path.slice(0, pathIndex + 1).map((c) => c.id),
                              )
                            })
                          }}
                          sx={{ cursor: 'pointer', ...breadcrumbItemTextSx }}
                        >
                          {cat.label}
                        </Link>
                      )
                    })}
                    <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                      <Typography variant="body2" color="text.primary" sx={breadcrumbCurrentTextSx}>
                        {selectedImage.name}
                      </Typography>
                      {/* Edit pencil on the final crumb — the same affordance
                          the category and collection breadcrumbs carry
                          (#1567, #2139). Disabled while canvas edit mode owns
                          the image. */}
                      {canEditContent && (
                        <Tooltip title={canvasEditActive ? 'Exit canvas edit mode first' : ''}>
                          <span>
                            <IconButton
                              size="small"
                              onClick={() => setImageEditOpen(true)}
                              disabled={canvasEditActive}
                              aria-label="Edit image details"
                              sx={{
                                ml: 0.25,
                                p: 0,
                                verticalAlign: 'middle',
                                ...inactiveViewerActionSx,
                              }}
                            >
                              <EditIcon sx={{ fontSize: 16 }} />
                            </IconButton>
                          </span>
                        </Tooltip>
                      )}
                    </Box>
                  </MuiBreadcrumbs>
                  {renderBreadcrumbChips(
                    breadcrumbProgramItems,
                    'program',
                    selectedImage.active ? imageViewerCategoryHiddenSx : inactiveViewerActionSx,
                  )}
                  {renderBreadcrumbChips(
                    breadcrumbGroupItems,
                    'group',
                    selectedImage.active ? imageViewerCategoryHiddenSx : inactiveViewerActionSx,
                  )}
                </Box>
                <Box
                  sx={{
                    display: 'flex',
                    gap: 2,
                    flexShrink: 0,
                    alignItems: 'center',
                  }}
                >
                  {canEditContent &&
                    (() => {
                      const categoryHidden = imageViewerHiddenByCategory
                      if (categoryHidden) {
                        return (
                          <Button
                            variant="text"
                            size="small"
                            startIcon={<VisibilityOff />}
                            disabled
                            aria-label="Visibility: Hidden by category"
                            sx={{
                              '&.Mui-disabled': { color: visColors.inactive },
                              ...imageViewerCategoryHiddenSx,
                            }}
                          >
                            Hidden by Category
                          </Button>
                        )
                      }
                      if (!selectedImage.active) {
                        return (
                          <Button
                            variant="text"
                            size="small"
                            startIcon={<VisibilityOff />}
                            onClick={() => {
                              toggleImageVisibility(selectedImage.id).catch(() => {})
                            }}
                            aria-label="Visibility: Show to students"
                            sx={{ color: visColors.inactive, filter: 'grayscale(100%)' }}
                          >
                            Show Image
                          </Button>
                        )
                      }
                      return (
                        <Button
                          variant="text"
                          size="small"
                          startIcon={<Visibility />}
                          onClick={() => {
                            toggleImageVisibility(selectedImage.id).catch(() => {})
                          }}
                          aria-label="Visibility: Hide from students"
                          color="primary"
                        >
                          Hide Image
                        </Button>
                      )
                    })()}
                  <HeaderActionsMenu
                    label="More image actions"
                    sx={inactiveViewerActionSx}
                    onSelect={(key) => {
                      if (key === 'add-to-collection') {
                        setAddToCollectionImageIds([selectedImage.id])
                        setAddToCollectionOpen(true)
                      } else if (key === 'share-view') {
                        copyShareLink()
                      } else if (key === 'delete-image') {
                        setViewerDeleteOpen(true)
                      }
                    }}
                    items={(() => {
                      // #2139: secondary verbs collapse into the ⋮ — Edit
                      // Details moved to the breadcrumb pencil so the only
                      // standing control besides the menu is Hide/Show.
                      const items: HeaderActionItem[] = []
                      if (collectionsEnabled) {
                        items.push({
                          key: 'add-to-collection',
                          label: 'Add to collection',
                          icon: <AddToPhotosIcon fontSize="small" />,
                          disabled: canvasEditActive,
                          tooltip: canvasEditActive
                            ? 'Exit canvas edit mode first'
                            : 'Add this image to a collection',
                        })
                      }
                      if (features?.markers !== true) {
                        // Until the Links drawer ships behind the markers
                        // flag, Share View lives here.
                        items.push({
                          key: 'share-view',
                          label: 'Share View',
                          icon: <LinkIcon fontSize="small" />,
                          tooltip: 'Copy shareable link to clipboard',
                        })
                      }
                      // Delete mirrors the Manage-images row icon (#2139) —
                      // curator-only like the edit pencil.
                      if (canEditContent) {
                        items.push({
                          key: 'delete-image',
                          label: 'Delete image',
                          icon: <DeleteIcon fontSize="small" color="error" />,
                          dividerBefore: items.length > 0,
                          disabled: canvasEditActive,
                          tooltip: canvasEditActive
                            ? 'Exit canvas edit mode first'
                            : 'Move this image to Recently deleted',
                        })
                      }
                      return items
                    })()}
                  />
                </Box>
              </Box>

              <Paper
                data-testid="image-viewer-frame"
                {...browseImageNav.frameHandlers}
                elevation={3}
                sx={{
                  borderRadius: 2,
                  overflow: 'hidden',
                  display: { md: 'flex' },
                  flexDirection: { md: 'column' },
                  flex: { md: '1 1 0' },
                  minHeight: { md: 260 },
                }}
              >
                <ImageViewer
                  onViewerReady={browseImageNav.onViewerReady}
                  fullScreenHandoffKey={`browse:${path[path.length - 1]?.id ?? 'root'}`}
                  markersEnabled={features?.markers === true}
                  onShareView={copyShareLink}
                  onOpenBoard={handleOpenBoardDialog}
                  markersReloadSignal={markersReloadTick}
                  markerFocus={
                    markerFocus && markerFocus.imageId === selectedImage.id ? markerFocus : null
                  }
                  key={selectedImage.id}
                  height={{ xs: '70vh', md: '100%' }}
                  tileSources={selectedImage.tileSources}
                  imageId={selectedImage.id}
                  categoryId={selectedImage.categoryId ?? undefined}
                  onTileSourceRenewed={handleImageRenewed}
                  onError={(message) => setErrorSnack(message)}
                  initialViewport={initialViewport}
                  onViewportChange={handleViewportChange}
                  measurement={selectedImageMeasurement}
                  initialOverlays={initialOverlays}
                  onOverlaysChange={handleOverlaysChange}
                  canEditContent={canEditContent}
                  overlaysLocked={lockEngaged}
                  onLockOverlays={handleLockOverlays}
                  onUnlockOverlays={handleUnlockOverlays}
                  onClearOverlays={canEditContent ? handleClearOverlays : undefined}
                  canvasAnnotations={localCanvasAnnotations ?? canvasAnnotations}
                  onCanvasAnnotationsChange={handleCanvasAnnotationsChangeForViewer}
                  onSaveCanvasAnnotations={handleSaveCanvasAnnotations}
                  canvasDraftDirty={canvasDraftDirty}
                  onCanvasEditModeChange={(active) => {
                    setCanvasEditActive(active)
                    if (active) {
                      setImageDetailsOpen(false)
                      imageInfoDrawer.setOpen(false)
                    }
                  }}
                  sidePanelDetails={
                    features?.markers === true ? (
                      <ViewerImageDetails
                        image={selectedImage}
                        programNames={ancestorProgramIds.map(
                          (pid) =>
                            programs.find((program) => program.id === pid)?.name ?? String(pid),
                        )}
                        groupNames={ancestorGroupIds.map(
                          (gid) => groups.find((group) => group.id === gid)?.name ?? String(gid),
                        )}
                        measurement={selectedImageMeasurement}
                        collectionHomesEnabled={collectionHomesOn}
                        alsoIn={selectedImageAlsoIn}
                        onOpenCollection={handleOpenCollection}
                      />
                    ) : undefined
                  }
                  sidePanelLinksMembership={
                    features?.markers === true ? legacyMembership : undefined
                  }
                  viewportControlLeft={
                    <SequenceInfoDrawer
                      title={selectedImage.name}
                      active={selectedImage.active}
                      description={selectedImage.description}
                      open={imageInfoDrawer.open}
                      onOpenChange={imageInfoDrawer.setOpen}
                      triggerRef={imageInfoTriggerRef}
                      drawerId={imageInfoDrawerId}
                      disabled={canvasEditActive}
                    />
                  }
                  viewportControl={
                    features?.markers === true ? null : (
                      <ImageDetailsTrigger
                        open={imageDetailsOpen}
                        onOpenChange={setImageDetailsOpen}
                        disabled={canvasEditActive}
                        triggerRef={imageDetailsTriggerRef}
                      />
                    )
                  }
                  viewportOverlay={
                    <>
                      {browseImageNav.overlay}
                      {features?.markers !== true && (
                        <ImageDetailsDrawer
                          image={selectedImage}
                          programNames={ancestorProgramIds.map(
                            (pid) =>
                              programs.find((program) => program.id === pid)?.name ?? String(pid),
                          )}
                          groupNames={ancestorGroupIds.map(
                            (gid) => groups.find((group) => group.id === gid)?.name ?? String(gid),
                          )}
                          measurement={selectedImageMeasurement}
                          sourceInfo={imageSourceInfo}
                          membership={legacyMembership}
                          collectionHomesEnabled={collectionHomesOn}
                          alsoIn={selectedImageAlsoIn}
                          onOpenCollection={handleOpenCollection}
                          open={imageDetailsOpen}
                          onOpenChange={setImageDetailsOpen}
                          triggerRef={imageDetailsTriggerRef}
                        />
                      )}
                    </>
                  }
                />
              </Paper>
            </>
          ) : (
            /* ---- Browse mode ---- */
            <>
              {path.length === 0 && (
                <NoticesShelf
                  announcements={announcementsFeed.announcements}
                  onOpenAnnouncements={(id) => openAnnouncementsPage(id)}
                  onMarkSeen={announcementsFeed.markSeen}
                />
              )}
              {/* Breadcrumbs + action buttons */}
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  mb: 2,
                  // gap matches the action cluster's so the chips→buttons
                  // boundary spacing equals the button→⋮ spacing (#2139).
                  gap: 2,
                  // Buttons are size="small" (30.75px) — keep the row at the
                  // historical 36.5px so content position doesn't shift.
                  minHeight: 36.5,
                }}
              >
                <Box
                  sx={{
                    display: 'flex',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 1,
                    flex: '1 1 240px',
                    minWidth: 0,
                    maxWidth: '100%',
                  }}
                >
                  <MuiBreadcrumbs
                    aria-label="category breadcrumb"
                    sx={{
                      flex: '1 1 auto',
                      minWidth: 0,
                      maxWidth: '100%',
                      '& .MuiBreadcrumbs-ol': {
                        flexWrap: 'nowrap',
                      },
                      '& .MuiBreadcrumbs-li': {
                        display: 'flex',
                        alignItems: 'center',
                        minWidth: 0,
                      },
                      '& .MuiBreadcrumbs-separator': {
                        flexShrink: 0,
                      },
                    }}
                  >
                    <Link
                      component="button"
                      variant="body2"
                      underline="hover"
                      color={path.length === 0 ? 'text.primary' : 'inherit'}
                      onClick={() => {
                        runCanvasNavigation(() => {
                          setPath([])
                          pushNavState('browse')
                        })
                      }}
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 0.5,
                        cursor: 'pointer',
                        flexShrink: 0,
                      }}
                    >
                      <HomeIcon fontSize="small" />
                      Home
                    </Link>
                    {categoryBreadcrumb.hiddenCategories.length > 0 && (
                      <Tooltip title={categorySkippedCategoryLabels}>
                        <Typography
                          component="span"
                          role="img"
                          aria-label={`Skipped categories: ${categorySkippedCategoryLabels}`}
                          variant="body2"
                          color="text.secondary"
                          sx={{
                            cursor: 'help',
                            flexShrink: 0,
                          }}
                        >
                          ...
                        </Typography>
                      </Tooltip>
                    )}
                    {categoryBreadcrumb.visibleCategories.map((cat, i) => {
                      const pathIndex = categoryBreadcrumb.hiddenCategories.length + i
                      const isLast = pathIndex === path.length - 1
                      return (
                        <Box
                          key={cat.id}
                          sx={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: 0.25,
                            minWidth: 0,
                          }}
                        >
                          {isLast ? (
                            <Box sx={{ display: 'flex', alignItems: 'center', minWidth: 0 }}>
                              <Typography
                                variant="body2"
                                color="text.primary"
                                sx={breadcrumbCurrentTextSx}
                              >
                                {cat.label}
                              </Typography>
                              <Typography
                                component="span"
                                variant="body2"
                                color="text.secondary"
                                sx={{ ml: 0.5, fontSize: '0.9em' }}
                              >
                                ({formatCategoryItemCountsForCategory(cat)})
                              </Typography>
                            </Box>
                          ) : (
                            <Link
                              component="button"
                              variant="body2"
                              underline="hover"
                              color="inherit"
                              onClick={() => {
                                runCanvasNavigation(() => {
                                  setPath((prev) => prev.slice(0, pathIndex + 1))
                                  pushNavState(
                                    'browse',
                                    path.slice(0, pathIndex + 1).map((c) => c.id),
                                  )
                                })
                              }}
                              sx={{ cursor: 'pointer', ...breadcrumbItemTextSx }}
                            >
                              {cat.label}
                            </Link>
                          )}
                          {isLast && canEditContent && (
                            <IconButton
                              size="small"
                              onClick={() => setEditNameCategory(cat)}
                              aria-label="Edit category"
                              sx={{
                                ml: 0.25,
                              }}
                            >
                              <EditIcon
                                sx={{
                                  fontSize: 16,
                                }}
                              />
                            </IconButton>
                          )}
                        </Box>
                      )
                    })}
                  </MuiBreadcrumbs>

                  {renderBreadcrumbChips(breadcrumbProgramItems, 'program', categoryPageHiddenSx)}
                  {renderBreadcrumbChips(breadcrumbGroupItems, 'group', categoryPageHiddenSx)}
                </Box>
                {canEditContent &&
                  (() => {
                    // Overflow-menu (#2139) item gates: New collection rides
                    // the collections flag; Add Category keeps its depth
                    // guard; Convert mirrors the Manage-structure row-menu
                    // rule (#2099) — a non-root leaf holding no filed
                    // collections (in-flight writes still 422 server-side).
                    const showNewCollectionItem = collectionsEnabled
                    const showAddCategoryItem =
                      (path.length === 0 || liveCategoryPath.length > 0) &&
                      liveCategoryPath.length < MAX_DEPTH
                    const actionItems: HeaderActionItem[] = []
                    if (showNewCollectionItem) {
                      actionItems.push({
                        key: 'new-collection',
                        label: 'New collection',
                        icon: <LibraryAddIcon fontSize="small" />,
                      })
                    }
                    if (showAddCategoryItem) {
                      actionItems.push({
                        key: 'add-category',
                        label: 'Add category',
                        icon: <CreateNewFolderIcon fontSize="small" />,
                      })
                    }
                    // Uploads demoted into the ⋮ to nudge image intake
                    // toward collections rather than categories (#2139).
                    actionItems.push({
                      key: 'add-images',
                      label: 'Upload images',
                      icon: <AddPhotoAlternateIcon fontSize="small" />,
                    })
                    if (browseConvertTarget != null) {
                      actionItems.push({
                        key: 'convert-to-collection',
                        label: 'Convert to collection',
                        dividerBefore: actionItems.length > 0,
                      })
                    }
                    // Delete mirrors the Manage-structure row icon (#2139):
                    // any open category, any depth; subtree collections
                    // block it inside the confirm dialog.
                    if (openBrowseCategory != null) {
                      actionItems.push({
                        key: 'delete-category',
                        label: 'Delete category',
                        icon: <DeleteIcon fontSize="small" color="error" />,
                        dividerBefore: browseConvertTarget == null && actionItems.length > 0,
                      })
                    }
                    return (
                      <Box
                        sx={{
                          display: 'flex',
                          gap: 2,
                          flexShrink: 0,
                          alignItems: 'center',
                        }}
                      >
                        {liveCategoryPath.length > 0 &&
                          (() => {
                            const current = liveCategoryPath[liveCategoryPath.length - 1]
                            const isDirectlyHidden = currentCategoryHiddenState.directlyHidden
                            const inheritedHidden =
                              !isDirectlyHidden && currentCategoryHiddenState.hiddenByAncestor
                            if (inheritedHidden) {
                              return (
                                <Button
                                  variant="text"
                                  size="small"
                                  startIcon={<VisibilityOff />}
                                  disabled
                                  aria-label="Visibility: Hidden by parent category"
                                  sx={{
                                    '&.Mui-disabled': { color: visColors.inactive },
                                    ...categoryPageHiddenSx,
                                  }}
                                >
                                  Hidden by Parent
                                </Button>
                              )
                            }
                            if (isDirectlyHidden) {
                              return (
                                <Button
                                  variant="text"
                                  size="small"
                                  startIcon={<VisibilityOff />}
                                  onClick={() => toggleCategoryVisibility(current.id)}
                                  aria-label="Visibility: Show category"
                                  sx={{ color: visColors.inactive, filter: 'grayscale(100%)' }}
                                >
                                  Show Category
                                </Button>
                              )
                            }
                            return (
                              <Button
                                variant="text"
                                size="small"
                                startIcon={<Visibility />}
                                onClick={() => toggleCategoryVisibility(current.id)}
                                aria-label="Visibility: Hide category"
                                color="primary"
                              >
                                Hide Category
                              </Button>
                            )
                          })()}
                        <HeaderActionsMenu
                          label="More browse actions"
                          sx={categoryPageHiddenSx}
                          items={actionItems}
                          onSelect={handleBrowseActionsSelect}
                        />
                      </Box>
                    )
                  })()}
              </Box>

              {/* Tile grid */}
              <SortableTileGrid
                allCategories={categories}
                currentCategories={currentCategories}
                currentImages={currentImages}
                uncategorizedImages={uncategorizedImages}
                currentCollections={currentCollections}
                path={path}
                canEditContent={canEditContent}
                fileDragActive={fileDragActive}
                programs={programs}
                groups={groups}
                onCategoryClick={handleCategoryTileClick}
                onMoveCategory={handleRequestMoveCategory}
                onSetCardImage={handleSetCardImage}
                onEditCategoryName={setEditNameCategory}
                onDropImageOnCategory={handleDropImageOnCategory}
                onDropCategoryOnCategory={handleDropCategoryOnCategory}
                onDropCollectionOnCategory={handleDropCollectionOnCategory}
                onDropImageOnCollection={handleDropImageOnCollection}
                onCollectionClick={(col) => handleOpenCollection(col.id, { fromBrowse: true })}
                onEditCollection={(col) => void openBrowseCollectionEdit(col)}
                onPickCollectionCover={(col) => void openBrowseCoverPicker(col)}
                onMoveCollection={handleRequestMoveCollection}
                onDropFilesOnCategory={handleFilesDropOnCategory}
                onImageClick={handleImageClick}
                onEditImageDetails={setBrowseEditImage}
                onImageRenewed={handleImageRenewed}
                onFilesDrop={handleFilesDropOnGrid}
                onGridDragOver={
                  canEditContent
                    ? (e) => {
                        if (e.dataTransfer.types.includes('Files')) {
                          e.preventDefault()
                          e.dataTransfer.dropEffect = 'copy'
                        }
                      }
                    : undefined
                }
                onGridDrop={
                  canEditContent
                    ? (e) => {
                        if (e.dataTransfer.types.includes('Files')) {
                          e.preventDefault()
                          const all = Array.from(e.dataTransfer.files)
                          handleFilesDropOnGrid(all)
                        }
                      }
                    : undefined
                }
                tileOrdering={browseTileOrderingProp}
                onDragActiveChange={handleBrowseDragActiveChange}
                currentUser={currentUser}
              />

              {categoriesLoading ? (
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'center',
                    mt: 4,
                  }}
                >
                  <CircularProgress />
                </Box>
              ) : (
                currentCategories.length === 0 &&
                currentImages.length === 0 &&
                currentCollections.length === 0 &&
                (path.length > 0 || uncategorizedImages.length === 0) && (
                  <Typography
                    variant="body1"
                    color="text.secondary"
                    sx={{ mt: 4, textAlign: 'center' }}
                  >
                    {canEditContent ? (
                      <>
                        This category is empty. Click the{' '}
                        <MoreVertIcon
                          fontSize="inherit"
                          sx={{ verticalAlign: '-0.125em' }}
                          aria-hidden
                        />{' '}
                        in the top right to add a collection, an image, or sub-category.
                      </>
                    ) : (
                      'This category is empty.'
                    )}
                  </Typography>
                )
              )}
            </>
          )}
        </Container>
      </Box>

      {/* Manage categories dialog */}
      <ManageCategoriesDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        categories={categories}
        uncategorizedImages={uncategorizedImages}
        onCategoryNavigate={handleManageCategoryNavigate}
        onAddCategory={addCategoryInline}
        onDeleteCategory={deleteCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
        onReorderTiles={reorderTilesFromManage}
        onReorderComplete={handleReorderComplete}
        onDragActiveChange={handleManageDragActiveChange}
        programs={programs}
        groups={groups}
        collectionHomesEnabled={features?.collectionHomes === true}
        onCollectionManage={handleCollectionManageNavigate}
        onRequestMoveCollection={canEditContent ? handleRequestMoveCollection : undefined}
        onConvertCategoryToCollection={
          canEditContent ? handleConvertCategoryToCollection : undefined
        }
        onConvertCollectionToPersonal={
          canEditContent ? handleConvertCollectionToPersonal : undefined
        }
        onConvertCollectionToCategory={
          canEditContent ? handleConvertCollectionToCategory : undefined
        }
        onDeleteCollection={canEditContent ? handleDeleteCollectionFromStructure : undefined}
        onOpenDuplicatesReport={
          canEditContent && collectionsEnabled ? () => setDuplicatesReportOpen(true) : undefined
        }
      />

      {/* Browse overflow menu convert (#2139): converting the open category
          truncates the Browse path to its parent inside the handler. */}
      <ConvertToCollectionDialog
        open={pendingConvertCategory != null}
        categoryLabel={pendingConvertCategory?.label}
        onCancel={() => setPendingConvertCategory(null)}
        onConfirm={() => {
          const cat = pendingConvertCategory
          setPendingConvertCategory(null)
          if (cat) void handleConvertCategoryToCollection(cat.id)
        }}
      />
      {pendingDeleteCategory != null && (
        <DeleteCategoryDialog
          category={pendingDeleteCategory}
          onCancel={() => setPendingDeleteCategory(null)}
          onConfirm={() => {
            const cat = pendingDeleteCategory
            setPendingDeleteCategory(null)
            if (cat) void deleteCategoryInline(cat.id)
          }}
        />
      )}

      {/* One-category duplicates report (#2103) */}
      <CollectionDuplicatesReportDialog
        open={duplicatesReportOpen}
        onClose={() => setDuplicatesReportOpen(false)}
        onConverted={handleDuplicatesConverted}
      />

      {/* Move category dialog */}
      <MoveCategoryDialog
        open={moveCatOpen}
        onClose={() => {
          setMoveCatOpen(false)
          setMovingCategory(null)
        }}
        onMove={handleMoveCategory}
        category={movingCategory}
        categories={categories}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
        programs={programs}
        groups={groups}
      />

      {/* Collection edit/create dialog opened from Browse — the tile
          title's edit pencil and the toolbar's "+ New collection". Shares
          the Collections pages' form; filing and hide ride the same
          picker/link conventions (#1566). */}
      <CollectionEditDialog
        open={collEditorOpen}
        onClose={() => setCollEditorOpen(false)}
        collection={collEditing}
        defaultCategoryId={collEditing == null ? collCreateCategoryId : null}
        accessLevelsEnabled={features?.accessLevels === true}
        collectionHomesEnabled={features?.collectionHomes === true}
        programs={programs}
        groups={groups}
        onSave={handleBrowseCollectionSave}
        onDelete={collEditing?.permissions.canDelete ? handleBrowseCollectionDelete : undefined}
        categories={categories}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
        onViewCollection={
          collEditing && collEditing.id !== selectedCollectionId
            ? () => {
                setCollEditorOpen(false)
                handleOpenCollection(collEditing.id, { fromBrowse: true })
              }
            : undefined
        }
      />

      {/* Tile cover picker — the summary carries no members, so the card's
          overlay button loads the detail record via openBrowseCoverPicker
          and this modal radios over its `images`. */}
      {coverPickerFor && (
        <CollectionCoverPickerModal
          open
          onClose={() => setCoverPickerFor(null)}
          onSave={(imageId, blank) => {
            const target = coverPickerFor
            setCoverPickerFor(null)
            handleSetCollectionCoverImage(target, imageId, blank)
          }}
          images={coverPickerFor.images}
          currentImageId={coverPickerFor.coverImageId}
          currentBlank={coverPickerFor.coverBlank}
        />
      )}

      {/* Move collection dialog (#1529) — files a collection into a Browse
          category or removes it from Browse; admin/instructor entry points only. */}
      <MoveCollectionDialog
        open={moveCollectionOpen}
        onClose={() => {
          setMoveCollectionOpen(false)
          setMovingCollection(null)
        }}
        onMove={handleMoveCollection}
        collection={movingCollection}
        categories={categories}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
        programs={programs}
        groups={groups}
        collectionHomesEnabled={features?.collectionHomes === true}
      />

      {/* Move restriction confirmation dialog */}
      {pendingMoveConfirm && (
        <MoveRestrictionConfirmDialog
          open
          onConfirm={confirmPendingMove}
          onCancel={cancelPendingMove}
          categoryLabel={pendingMoveConfirm.categoryLabel}
          destinationLabel={pendingMoveConfirm.destinationLabel}
          change={pendingMoveConfirm.change}
          programs={programs}
          groups={groups}
        />
      )}

      <Dialog
        open={discardNavigationOpen}
        aria-labelledby="discard-annotation-navigation-title"
        aria-describedby="discard-annotation-navigation-description"
        onClose={() => {
          setDiscardNavigationOpen(false)
          pendingNavigationRef.current = null
          pendingPopStateRef.current = null
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle id="discard-annotation-navigation-title">
          Discard annotation changes?
        </DialogTitle>
        <DialogContent id="discard-annotation-navigation-description">
          Your unsaved annotation changes will be lost.
        </DialogContent>
        <DialogActions>
          <Button
            size="small"
            onClick={() => {
              setDiscardNavigationOpen(false)
              pendingNavigationRef.current = null
              pendingPopStateRef.current = null
            }}
          >
            Keep Editing
          </Button>
          <Button
            size="small"
            color="error"
            onClick={confirmCanvasNavigationDiscard}
            disabled={canvasSaving}
          >
            Discard Changes
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirm for the viewer header ⋮ (#2139) — the linked-
          elsewhere warning only applies to homed images under the
          collection-homes flag. Conditional mount = fresh preflight per
          opening (no stale impact on reopen). */}
      {viewerDeleteOpen && selectedApiImage != null && (
        <DeleteImageDialog
          image={selectedApiImage}
          collectionHomesEnabled={collectionHomesEnabled}
          deleting={viewerDeleteBusy}
          onConfirm={() => {
            void (async () => {
              setViewerDeleteBusy(true)
              try {
                await handleDeleteViewerImage()
                setViewerDeleteOpen(false)
              } catch (err) {
                console.error('Failed to delete image', err)
              } finally {
                setViewerDeleteBusy(false)
              }
            })()
          }}
          onCancel={() => setViewerDeleteOpen(false)}
        />
      )}

      {/* Image edit modal (viewer page) — no View Image button since we're already viewing */}
      <EditImageModal
        open={imageEditOpen}
        onClose={() => setImageEditOpen(false)}
        onSave={handleSaveViewerImage}
        onDelete={selectedImage ? handleDeleteViewerImage : undefined}
        onReplace={handleReplaceViewerImage}
        onCancelReplace={cancelReplace}
        replaceUploadProgress={viewerReplaceUploadProgress}
        image={selectedApiImage}
        categories={categories}
        programs={programs}
        groups={groups}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
      />

      {/* Browse-view image edit modal */}
      <EditImageModal
        open={browseEditImage != null}
        onClose={() => setBrowseEditImage(null)}
        onSave={async (data) => {
          if (await handleSaveBrowseImage(data)) {
            bumpMeasurementRefresh()
            // The pencil in a collection viewer's details tab reuses this
            // modal — refetch the open detail so member name/description
            // fields don't show the pre-edit record.
            if (selectedCollectionId != null) {
              void loadCollectionDetail(selectedCollectionId).catch(() => {})
            }
          }
        }}
        onDelete={
          browseEditImage
            ? async () => {
                await handleDeleteBrowseImage()
                bumpMeasurementRefresh()
                if (selectedCollectionId != null) {
                  void loadCollectionDetail(selectedCollectionId).catch(() => {})
                }
              }
            : undefined
        }
        onReplace={handleReplaceBrowseImage}
        onCancelReplace={cancelReplace}
        replaceUploadProgress={browseReplaceUploadProgress}
        image={browseApiImage}
        categories={categories}
        programs={programs}
        groups={groups}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
        onViewImage={
          browseEditImage
            ? () => {
                runCanvasNavigation(() => {
                  setSelectedImage(browseEditImage)
                  setBrowseEditImage(null)
                  const catPath =
                    browseEditImage.categoryId != null
                      ? findCategoryPath(categories, browseEditImage.categoryId)
                      : null
                  setPath(catPath ?? [])
                  // The modal can be opened off the browse page (e.g. from
                  // Measurement Review), so switch the page explicitly.
                  setPage('browse')
                  pushNavState('browse', catPath?.map((c) => c.id) ?? [], browseEditImage.id)
                })
              }
            : undefined
        }
      />

      {/* Upload image modal */}
      <UploadImageModal
        open={uploadOpen}
        onClose={() => {
          setUploadOpen(false)
          setFileDropCategoryId(null)
          setUploadCollectionId(null)
          setDroppedFiles([])
        }}
        initialFiles={droppedFiles}
        onUploaded={() => {
          loadCategories()
          loadUncategorizedImages()
          // Uploads homed in a collection are NOT reloaded here: members only
          // exist once processing completes — the jobs hook fires
          // onCollectionImagesChanged at that moment (#2101).
        }}
        onUploadStarted={handleUploadStarted}
        onUploadProgress={handleUploadProgress}
        onUploadFailed={handleUploadFailed}
        onProcessingStarted={handleProcessingStarted}
        onBulkImportStarted={handleBulkImportStarted}
        categoryId={fileDropCategoryId ?? (path.length > 0 ? path[path.length - 1].id : null)}
        collectionId={uploadCollectionId}
        categories={categories}
        collectionHomesEnabled={features?.collectionHomes === true}
        programs={programs}
        groups={groups}
        onAddCategory={addCategoryInline}
        onEditCategory={editCategoryInline}
        onToggleVisibility={toggleCategoryVisibility}
      />

      {/* Add category dialog (home tab) */}
      <AddCategoryDialog
        open={addCatOpen}
        onClose={() => setAddCatOpen(false)}
        onAdd={async (label, programIds, groupIds, status) => {
          await addCategoryInline(
            label,
            path.length > 0 ? path[path.length - 1].id : null,
            programIds,
            groupIds,
            status,
          )
        }}
        parentLabel={path.length > 0 ? path[path.length - 1].label : undefined}
        siblingNames={currentCategories.map((c) => c.label)}
        programs={programs}
        inheritedProgramIds={ancestorProgramIds}
        groups={groups}
        inheritedGroupIds={ancestorGroupIds}
      />

      {/* Edit category name dialog (home tab) */}
      <EditCategoryDialog
        open={editNameCategory != null}
        onClose={() => setEditNameCategory(null)}
        onSave={async (newLabel, programIds, groupIds, status) => {
          if (!editNameCategory) return
          await editCategoryInline(editNameCategory.id, newLabel, programIds, groupIds, status)
          if (path.some((p) => p.id === editNameCategory.id)) {
            setPath((prev) =>
              prev.map((p) =>
                p.id === editNameCategory.id
                  ? {
                      ...p,
                      label: newLabel,
                      programIds: programIds ?? p.programIds,
                      groupIds: groupIds ?? p.groupIds,
                      ...(status !== undefined ? { status } : {}),
                    }
                  : p,
              ),
            )
          }
        }}
        currentLabel={editCategoryContext.freshLabel}
        siblingNames={editCategoryContext.siblingNames}
        programs={programs}
        currentProgramIds={editCategoryContext.freshProgramIds}
        inheritedProgramIds={editCategoryContext.inheritedProgramIds}
        groups={groups}
        currentGroupIds={editCategoryContext.freshGroupIds}
        inheritedGroupIds={editCategoryContext.inheritedGroupIds}
        categoryStatus={editNameCategory?.status}
        ancestorHidden={isCategoryHiddenInTree(categories, editNameCategory?.parentId)}
        childCategories={editCategoryContext.freshChildren}
      />

      {/* Self-edit profile modal */}
      <AddEditPersonModal
        open={editModalOpen}
        onClose={() => setEditModalOpen(false)}
        onSave={({ password, ...data }) =>
          handleSaveProfile({ ...data, ...(typeof password === 'string' ? { password } : {}) })
        }
        programs={programs}
        user={currentApiUser}
        selfProfile
      />

      {/* Program management modal (from Manage menu) */}
      <ProgramManagementModal
        open={programModalOpen}
        onClose={() => setProgramModalOpen(false)}
        programs={programs}
        onAdd={handleAddProgram}
        onEdit={handleEditProgram}
        onDelete={handleDeleteProgram}
      />

      {/* Group management modal (from Manage menu) */}
      <GroupManagementModal
        open={groupModalOpen}
        onClose={() => setGroupModalOpen(false)}
        onPostToGroup={(groupId) => {
          setGroupModalOpen(false)
          openAnnouncementsPage(undefined, groupId)
        }}
        groups={groups}
        onAdd={handleAddGroup}
        onEdit={handleEditGroup}
        onDelete={handleDeleteGroup}
        onCategoryNavigate={(id) => {
          setGroupModalOpen(false)
          handleManageCategoryNavigate(id)
        }}
        canManage={canManageGroup}
        onGroupUpdated={handleGroupUpdated}
      />

      {collectionsEnabled && currentUser && (
        <AddToCollectionDialog
          open={addToCollectionOpen}
          onClose={() => setAddToCollectionOpen(false)}
          imageIds={addToCollectionImageIds}
          collections={editableCollections.collections}
          loading={editableCollections.loading}
          error={editableCollections.error}
          programs={programs}
          groups={groups}
          categories={categories}
          accessLevelsEnabled={features?.accessLevels === true}
          onAddCategory={addCategoryInline}
          onEditCategory={editCategoryInline}
          onToggleVisibility={toggleCategoryVisibility}
          onAdd={handleAddToCollection}
          onCreate={handleCreateCollectionWithImage}
        />
      )}

      {collectionsEnabled && currentUser && (
        <CollectionEditDialog
          open={myCollectionsCreateOpen}
          onClose={() => setMyCollectionsCreateOpen(false)}
          collection={null}
          defaultType="sequence"
          typesAtLimit={myCollectionsTypesAtLimit}
          accessLevelsEnabled={features?.accessLevels === true}
          programs={programs}
          groups={groups}
          categories={categories}
          onAddCategory={addCategoryInline}
          onEditCategory={editCategoryInline}
          onToggleVisibility={toggleCategoryVisibility}
          onSave={async (values) => {
            const created = await collectionsData.create(values)
            if (created.categoryId != null) refreshCategories()
            reloadMyCollectionsShelf()
            setMyCollectionsCreateOpen(false)
            if (!myCollectionsDrawerPinned) setMyCollectionsDrawerOpen(false)
            handleOpenCollection(created.id, { fromBrowse: myCollectionsOriginFromBrowse })
          }}
        />
      )}

      {/* Report issue modal */}
      <ReportIssueModal
        open={reportIssueOpen}
        onClose={() => setReportIssueOpen(false)}
        page={page}
        frontendVersion={frontendVersion}
        onSuccess={(message, trackingUrl) => {
          setSuccessSnack({ message, trackingUrl })
        }}
        onError={(message) => setErrorSnack(message)}
      />

      {/* Search modal */}
      <SearchModal
        open={searchOpen}
        onClose={() => {
          setSearchOpen(false)
          setSearchInitialQuery(undefined)
          setSearchInitialTypeFilter(undefined)
          setSearchInitialSelectMode(false)
          // The manage-dialog add target intentionally survives close —
          // SearchModal fires onClose() before onAddImagesToCollection (#1567),
          // and every generic opener resets it via openSearch().
        }}
        initialQuery={searchInitialQuery}
        initialTypeFilter={searchInitialTypeFilter as TypeFilter | undefined}
        initialSelectMode={searchInitialSelectMode}
        categories={categories}
        uncategorizedImages={uncategorizedImages}
        programs={programs}
        users={searchUsers}
        collections={searchableCollections.collections}
        collectionsEnabled={collectionsEnabled}
        onSelectCollection={handleOpenCollection}
        markersEnabled={features?.markers === true}
        onSelectMarker={handleOpenBoardMarker}
        onSelectBoard={(boardId) =>
          runCanvasNavigation(() => {
            graphImageEpoch.current++
            setBoardLocation({ boardId })
            setPage('boards')
            pushNavState('boards', [], null, { board: String(boardId) })
          })
        }
        onAddImagesToCollection={handleSearchAddToCollection}
        excludeHidden={isStudent}
        suppressExtendedResults={isStudent || currentUser?.role === 'staff'}
        onSelectCategory={(catPath) => {
          runCanvasNavigation(() => {
            setPage('browse')
            setPath(catPath)
            clearImage()
            pushNavState(
              'browse',
              catPath.map((c) => c.id),
            )
          })
        }}
        onSelectImage={(image, catPath) => {
          runCanvasNavigation(() => {
            setPage('browse')
            setPath(catPath)
            setSelectedImage(image)
            setViewportState(undefined)
            setOverlays([])
            pushNavState(
              'browse',
              catPath.map((c) => c.id),
              image.id,
            )
          })
        }}
        onImageRenewed={handleImageRenewed}
        onSelectProgram={(programName) => {
          if (canEditContent) {
            runCanvasNavigation(() => {
              setManageProgramFilter(programName)
              setPage('manage')
              pushNavState('manage')
            })
          }
        }}
        onSelectUser={(userId) => {
          if (canManageUsers) {
            runCanvasNavigation(() => {
              setEditUserId(userId)
              setPage('people')
              pushNavState('people')
            })
          }
        }}
        onSelectGuide={(slug, anchor) => {
          if (!canEditContent) return
          runCanvasNavigation(() => {
            setPage('guide')
            pushNavState('guide', [], null, { doc: slug })
            guideDocSeqRef.current += 1
            setGuideDocRequest({ slug, anchor, seq: guideDocSeqRef.current })
          })
        }}
      />

      <BoardsPopover
        anchorEl={boardsMenuAnchor}
        currentUser={currentUser}
        onClose={() => setBoardsMenuAnchor(null)}
        onOpenBoard={(id) => {
          setBoardsMenuAnchor(null)
          handleOpenBoardDialog(id, null)
        }}
        onOpenBoardsPage={() => {
          setBoardsMenuAnchor(null)
          handleTabChange('boards')
        }}
      />
      {/* Board dialog opened from a viewer drawer heading or the AppBar Boards
          popover — stays on the current page. */}
      <BoardDialog
        boardId={boardDialogId}
        currentUser={currentUser}
        programs={programs}
        groups={groups}
        container={boardDialogContainer}
        adminAccess={
          features?.accessLevels === true &&
          currentUser?.role === 'admin' &&
          readViewAllSession(currentUser?.id)
        }
        onClose={() => setBoardDialogId(null)}
        onChanged={() => setMarkersReloadTick((tick) => tick + 1)}
        onOpenMarker={(item) => {
          setBoardDialogId(null)
          handleOpenBoardMarker(item)
        }}
        onManage={() => {
          setBoardDialogId(null)
          handleTabChange('boards')
        }}
      />

      {/* Share-link snackbar */}
      <Snackbar
        open={snackOpen}
        autoHideDuration={3000}
        onClose={() => setSnackOpen(false)}
        message="Link copied to clipboard"
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        sx={{
          zIndex: 1500,
          bottom: {
            xs: `${24 + (visibleJobs.length + reorderCount) * 88}px !important`,
          },
        }}
      />

      {/* Move-undo snackbar */}
      <Snackbar
        open={moveSnack !== null}
        autoHideDuration={8000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setMoveSnack(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ zIndex: 1500 }}
      >
        <Alert
          severity="success"
          onClose={() => setMoveSnack(null)}
          variant="filled"
          action={
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              {moveSnack?.onView && (
                <Button
                  variant="outlined"
                  color="inherit"
                  size="small"
                  onClick={() => {
                    moveSnack.onView?.()
                    setMoveSnack(null)
                  }}
                  aria-label="View"
                >
                  View
                </Button>
              )}
              <Button
                variant="outlined"
                color="inherit"
                size="small"
                onClick={moveSnack?.onUndo}
                aria-label="Undo move"
              >
                Undo
              </Button>
            </Box>
          }
        >
          {moveSnack?.message}
        </Alert>
      </Snackbar>

      {/* Warning snackbar (e.g. unsupported file drops) */}
      <Snackbar
        open={warnSnack !== null}
        autoHideDuration={6000}
        onClose={() => setWarnSnack(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ zIndex: 1500 }}
      >
        <Alert severity="warning" onClose={() => setWarnSnack(null)} variant="filled">
          {warnSnack}
        </Alert>
      </Snackbar>

      {/* Error snackbar */}
      <Snackbar
        open={errorSnack !== null}
        autoHideDuration={6000}
        onClose={() => setErrorSnack(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ zIndex: 1500 }}
      >
        <Alert severity="error" onClose={() => setErrorSnack(null)} variant="filled">
          {errorSnack}
        </Alert>
      </Snackbar>

      {/* Success snackbar */}
      <Snackbar
        open={successSnack !== null}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setSuccessSnack(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ zIndex: 1500 }}
      >
        <Alert
          severity="success"
          onClose={() => setSuccessSnack(null)}
          variant="filled"
          action={
            successSnack?.action ? (
              <Button size="small" color="inherit" onClick={successSnack.action.onClick}>
                {successSnack.action.label}
              </Button>
            ) : successSnack?.trackingUrl ? (
              <Button
                size="small"
                color="inherit"
                href={successSnack.trackingUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                Track
              </Button>
            ) : undefined
          }
        >
          {successSnack?.message}
        </Alert>
      </Snackbar>

      {/* Info snackbar (e.g. no-op "already in collection") */}
      <Snackbar
        open={infoSnack !== null}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setInfoSnack(null)
        }}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        sx={{ zIndex: 1500 }}
      >
        <Alert severity="info" onClose={() => setInfoSnack(null)} variant="filled">
          {infoSnack}
        </Alert>
      </Snackbar>

      {/* Image upload + processing snackbars (one per job, stacked) */}
      {jobSnackbars.map((job, index) => {
        const uploadFraction =
          job.status === 'uploading' && job.uploadId != null
            ? getUploadProgress(job.uploadId) || (job.uploadProgress ?? 0)
            : 0
        const displayProgress = getDisplayProgress(job)
        const statusMsg = getStatusMessage(job)
        return (
          <Snackbar
            key={job.id}
            open
            autoHideDuration={
              job.status === 'processing' ||
              job.status === 'uploading' ||
              job.status === 'importing' ||
              job.status === 'failed'
                ? null
                : 6000
            }
            onClose={(_event, reason) => {
              if (reason === 'clickaway') return
              dismissJob(job.id)
            }}
            anchorOrigin={{
              vertical: 'bottom',
              horizontal: 'right',
            }}
            sx={{
              zIndex: 1500,
              bottom: { xs: `${24 + index * 88}px !important` },
            }}
          >
            <Alert
              severity={
                job.status === 'completed' ? 'success' : job.status === 'failed' ? 'error' : 'info'
              }
              variant="filled"
              sx={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
              }}
              icon={
                job.status === 'processing' ||
                job.status === 'uploading' ||
                job.status === 'importing' ? (
                  <CircularProgress size={20} sx={{ color: 'inherit' }} />
                ) : undefined
              }
              onClose={() => dismissJob(job.id)}
            >
              {job.status === 'uploading' && (
                <Box sx={{ width: '100%', minWidth: 220 }}>
                  <Typography variant="body2" sx={{ mb: 0.5 }}>
                    {`Uploading: ${job.filename} — ${Math.round(uploadFraction * 100)}%`}
                  </Typography>
                  <LinearProgress
                    variant="determinate"
                    value={Math.round(uploadFraction * 100)}
                    sx={{
                      height: 6,
                      borderRadius: 1,
                      bgcolor: 'rgba(255,255,255,0.3)',
                      '& .MuiLinearProgress-bar': {
                        bgcolor: '#fff',
                      },
                    }}
                  />
                </Box>
              )}
              {job.status === 'processing' && (
                <Box sx={{ width: '100%', minWidth: 220 }}>
                  <Typography variant="body2" sx={{ mb: 0.5 }}>
                    {`Processing: ${job.filename} — ${displayProgress}%`}
                  </Typography>
                  {statusMsg && (
                    <Typography
                      variant="caption"
                      sx={{
                        opacity: 0.85,
                        display: 'block',
                        mb: 0.25,
                      }}
                    >
                      {statusMsg}
                    </Typography>
                  )}
                  <LinearProgress
                    variant="determinate"
                    value={displayProgress}
                    sx={{
                      height: 6,
                      borderRadius: 1,
                      bgcolor: 'rgba(255,255,255,0.3)',
                      '& .MuiLinearProgress-bar': {
                        bgcolor: '#fff',
                      },
                    }}
                  />
                </Box>
              )}
              {job.status === 'importing' && (
                <Box sx={{ width: '100%', minWidth: 220 }}>
                  <Typography variant="body2" sx={{ mb: 0.5 }}>
                    {`Importing: ${job.filename} — ${displayProgress}%`}
                  </Typography>
                  {job.totalCount != null && (
                    <Typography
                      variant="caption"
                      sx={{
                        opacity: 0.85,
                        display: 'block',
                        mb: 0.25,
                      }}
                    >
                      {`${job.completedCount ?? 0} of ${job.totalCount} completed${
                        job.failedCount ? `, ${job.failedCount} failed` : ''
                      }`}
                    </Typography>
                  )}
                  <LinearProgress
                    variant="determinate"
                    value={displayProgress}
                    sx={{
                      height: 6,
                      borderRadius: 1,
                      bgcolor: 'rgba(255,255,255,0.3)',
                      '& .MuiLinearProgress-bar': {
                        bgcolor: '#fff',
                      },
                    }}
                  />
                </Box>
              )}
              {job.status === 'completed' && (
                <>
                  {job.kind === 'bulk-import'
                    ? `"${job.filename}" import completed${
                        job.failedCount
                          ? ` with ${job.failedCount} failed.${
                              bulkImportErrorSummary(job.errors)
                                ? ` ${bulkImportErrorSummary(job.errors)}`
                                : ''
                            }`
                          : ' successfully!'
                      }`
                    : `"${job.filename}" processed successfully! `}
                  {job.imageId != null && (
                    <Link
                      component="button"
                      color="inherit"
                      underline="always"
                      sx={{
                        fontWeight: 'bold',
                        verticalAlign: 'baseline',
                        cursor: 'pointer',
                        color: '#42a5f5',
                        pl: '10px',
                      }}
                      onClick={() => {
                        void (async () => {
                          // Categories may not have refreshed yet; reload and search fresh data
                          let destination:
                            { image: ImageItem; categoryPath: Category[] } | undefined
                          try {
                            const freshTree = await refreshCategories()
                            const result = findImageInTree(freshTree, job.imageId!)
                            if (result) {
                              destination = {
                                image: result.image,
                                categoryPath: result.path,
                              }
                            }
                          } catch {
                            // Fall through to uncategorized check
                          }
                          if (!destination) {
                            try {
                              const freshUncat = await refreshUncategorizedImages()
                              const uncatImg = freshUncat.find((img) => img.id === job.imageId)
                              if (uncatImg) {
                                destination = {
                                  image: uncatImg,
                                  categoryPath: [],
                                }
                              }
                            } catch {
                              // Image not found
                            }
                          }
                          if (destination) {
                            const { image, categoryPath } = destination
                            runCanvasNavigation(() => {
                              setPage('browse')
                              setPath(categoryPath)
                              setSelectedImage(image)
                              setViewportState(undefined)
                              setOverlays([])
                              pushNavState(
                                'browse',
                                categoryPath.map((c) => c.id),
                                image.id,
                              )
                              dismissJob(job.id)
                            })
                          }
                        })()
                      }}
                    >
                      View image
                    </Link>
                  )}
                </>
              )}
              {job.status === 'failed' &&
                (job.errorMessage ||
                  (job.kind === 'bulk-import'
                    ? `"${job.filename}" import failed.`
                    : `"${job.filename}" processing failed.`))}
            </Alert>
          </Snackbar>
        )
      })}

      {/* Many simultaneous failures collapse into one summary. */}
      {collapseImageFailures && (
        <Snackbar
          open
          autoHideDuration={null}
          onClose={(_event, reason) => {
            if (reason === 'clickaway') return
            dismissImageFailures(imageFailureJobs)
          }}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          sx={{
            zIndex: 1500,
            bottom: { xs: `${24 + jobSnackbars.length * 88}px !important` },
          }}
        >
          <Alert
            severity="error"
            variant="filled"
            sx={{ width: '100%', display: 'flex', alignItems: 'center' }}
            action={
              <>
                <Button size="small" color="inherit" onClick={() => setFailedUploadsOpen(true)}>
                  Details
                </Button>
                <IconButton
                  size="small"
                  color="inherit"
                  aria-label="Dismiss failed uploads"
                  onClick={() => dismissImageFailures(imageFailureJobs)}
                >
                  <CloseIcon fontSize="small" />
                </IconButton>
              </>
            }
          >
            {`${imageFailureJobs.length} uploads failed.`}
          </Alert>
        </Snackbar>
      )}

      <FailedUploadsDialog
        open={failedUploadsOpen}
        onClose={() => setFailedUploadsOpen(false)}
        onDismiss={dismissJob}
      />

      {canEditContent && (
        <ReorderSnackbar
          offsetIndex={visibleJobs.length}
          status={activeTileOrdering.status}
          serverOrderAvailable={activeTileOrdering.serverOrderAvailable}
          onRetry={activeTileOrdering.retry}
          onAcceptServerOrder={handleActiveAcceptServerOrder}
          onReapplyLocalOrder={activeTileOrdering.reapplyLocalOrder}
          otherScopesFailed={activeTileOrdering.otherScopesFailed}
          onRetryFailedScopes={activeTileOrdering.retryFailedScopes}
          onCountChange={setReorderCount}
        />
      )}
      {changePasswordOpen && (
        <ChangePasswordDialog
          open
          onClose={() => setChangePasswordOpen(false)}
          onSuccess={async () => {
            await refreshCurrentUser()
            setChangePasswordOpen(false)
            setSuccessSnack({ message: 'Password changed successfully.' })
          }}
        />
      )}
    </AppShell>
  )
}
