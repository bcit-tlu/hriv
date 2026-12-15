import type { CollectionMember, SlotViewport } from '../types'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Breadcrumbs from '@mui/material/Breadcrumbs'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import CircularProgress from '@mui/material/CircularProgress'
import IconButton from '@mui/material/IconButton'
import InputAdornment from '@mui/material/InputAdornment'
import Link from '@mui/material/Link'
import MenuItem from '@mui/material/MenuItem'
import Tab from '@mui/material/Tab'
import TablePagination from '@mui/material/TablePagination'
import Tabs from '@mui/material/Tabs'
import TextField from '@mui/material/TextField'
import ToggleButton from '@mui/material/ToggleButton'
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import LibraryAddIcon from '@mui/icons-material/LibraryAdd'
import CollectionsIcon from '@mui/icons-material/Collections'
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder'
import DeleteIcon from '@mui/icons-material/Delete'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import EditIcon from '@mui/icons-material/Edit'
import HubIcon from '@mui/icons-material/Hub'
import PersonOutlineIcon from '@mui/icons-material/PersonOutline'
import SearchIcon from '@mui/icons-material/Search'
import SwapHorizIcon from '@mui/icons-material/SwapHoriz'
import TableRowsIcon from '@mui/icons-material/TableRows'
import ViewColumnIcon from '@mui/icons-material/ViewColumn'
import ViewModuleIcon from '@mui/icons-material/ViewModule'
import HomeIcon from '@mui/icons-material/Home'
import {
  ApiError,
  deleteImage,
  fetchCollection,
  fetchCollections,
  fetchCollectionsGraph,
  fetchLinkedElsewhere,
  updateImage,
  userMessage,
  type ApiCollectionsGraph,
  type ApiImage,
} from '../api'
import {
  apiCollectionSummaryToSummary,
  canCollectionBeHome,
  COLLECTION_SCOPE_LABELS,
  COLLECTION_TYPE_LABELS,
  COLLECTIONS_AT_CAP_TOOLTIP,
  collectionNeedsAdminAccess,
  collectionScopeKind,
  describeCollectionOwner,
  describeCollectionOwners,
  studentTypesAtCap,
} from '../collectionUtils'
import { ACCESS_LEVEL_LABELS } from '../accessLevel'
import {
  useCollectionsViewPreference,
  type CollectionsGraphOrder,
  type CollectionsView,
} from '../useCollectionsViewPreference'
import CollectionsGraph from '../collectionsGraph/CollectionsGraph'
import { buildGraphModel } from '../collectionsGraph/buildModel'
import type { GraphModel } from '../collectionsGraph/types'
import { graphToggleSx } from '../collectionsGraph/toggleStyles'
import CollectionsTable, {
  COLLECTIONS_TABLE_COLUMN_OPTIONS,
  COLLECTIONS_TABLE_COLUMNS,
  DEFAULT_VISIBLE_COLLECTIONS_TABLE_COLUMNS,
  DEFAULT_VISIBLE_CURATOR_COLLECTIONS_TABLE_COLUMNS,
  type CollectionsTableColumn,
} from './CollectionsTable'
import BulkEditCollectionsDialog from './BulkEditCollectionsDialog'
import CategoryFilterTreePanel from './CategoryFilterTreePanel'
import ColumnVisibilityDialog, { type ColumnVisibilityOption } from './ColumnVisibilityDialog'
import FilterBar from './FilterBar'
import FilterOptionPanel from './FilterOptionPanel'
import FilterPopoverButton from './FilterPopoverButton'
import FilterTextPanel from './FilterTextPanel'
import HeaderActionsMenu, { type HeaderActionItem } from './HeaderActionsMenu'
import HideShowButton from './HideShowButton'
import ShowItemConfirmDialog from './ShowItemConfirmDialog'
import { buildCategoryPaths } from './CategoryBreadcrumb'
import {
  narrowGroupIds,
  narrowProgramIds,
  getCollapsedCategoryBreadcrumb,
  breadcrumbItemTextSx,
  breadcrumbCurrentTextSx,
} from '../categoryUtils'
import { getCategoryHiddenStateFromPath } from '../treeUtils'
import { getInheritedRestrictionSx } from '../restrictionStyles'
import {
  DEFAULT_COLLECTION_FILTERS,
  toCollectionPatch,
  type CollectionListFilters,
  type CollectionOwnerFilter,
  type CollectionSort,
} from '../useCollectionsData'
import { usePinnedDrawerState } from '../usePinnedDrawerState'
import { ROWS_PER_PAGE_OPTIONS } from '../useRowsPerPagePreference'
import { useTableColumnPreferences } from '../useTableColumnPreferences'
import type {
  Category,
  Collection,
  CollectionOwner,
  CollectionScopeKind,
  CollectionSummary,
  CollectionType,
  CollectionVisibility,
  Group,
  ImageItem,
  Program,
  User,
} from '../types'
import CollectionCard from './CollectionCard'
import AccessCue from './AccessCue'
import { accessCueRenders } from '../accessLevel'
import UserName, { OwnerNames } from './UserName'
import CollectionEditDialog, { type CollectionFormValues } from './CollectionEditDialog'
import CollectionGraphDialog from './CollectionGraphDialog'
import CollectionManageDialog, { type StageAddImages } from './CollectionManageDialog'
import type { PickerDestination } from './categoryOptionUtils'
import CollectionOwnersDialog from './CollectionOwnersDialog'
import ConvertToCategoryDialog from './ConvertToCategoryDialog'
import ConvertToPersonalCollectionDialog from './ConvertToPersonalCollectionDialog'
import DeleteCollectionDialog from './DeleteCollectionDialog'
import SequenceCollectionViewer from './SequenceCollectionViewer'
import SynchronizedCollectionViewer from './SynchronizedCollectionViewer'
import type { CanvasDraftHandle } from '../useCanvasAnnotations'

export interface CollectionsPageProps {
  markersEnabled?: boolean
  /** `accessLevels` deployment flag (#1981), threaded to the collection editor. */
  accessLevelsEnabled?: boolean
  currentUser: User | null
  programs: Program[]
  groups: Group[]
  /** List state (owned by `useCollectionsData`). */
  collections: CollectionSummary[]
  loading: boolean
  error: string | null
  filters: CollectionListFilters
  onFiltersChange: (filters: CollectionListFilters) => void
  ownerOptions: CollectionOwner[]
  /**
   * Server-side sort/paging state (#1631), owned by `useCollectionsData`:
   * `collections` is the current page (or the full visible set in graph
   * mode) and `total` is the X-Total-Count across pages. Cards and Table
   * share this one page state, so switching views keeps the page.
   */
  total: number
  sort: CollectionSort
  onSortChange: (sort: CollectionSort) => void
  page: number
  onPageChange: (page: number) => void
  pageSize: number
  onPageSizeChange: (pageSize: number) => void
  /** The data hook's fetch mode — `paged` in Cards/Table, `full` in Graph
   *  (#1631). Gates the graph-payload effect so page flips and background
   *  polls of a single page never refetch it. */
  listMode: 'paged' | 'full'
  /** Detail placeholder state; `selectedCollectionId` null renders the list. */
  selectedCollectionId: number | null
  detail: Collection | null
  detailLoading: boolean
  detailError: string | null
  /** One-shot intent (#2099): open the member manager for this collection
   *  once its detail has loaded — cleared via `onManageRequestConsumed`. */
  manageRequestId?: number | null
  onManageRequestConsumed?: () => void
  onOpenCollection: (id: number) => void
  onCloseCollection: () => void
  onOpenImage: (image: ImageItem) => void
  /** Pencil beside the panel's "Image details" heading → the image's edit
   *  details dialog (the browse EditImageModal). Curator-gated upstream. */
  onEditImage?: (image: ImageItem) => void
  /** Opens the Board dialog for a collection viewer's drawer group heading;
   * carries the viewer's container for full-page mode. */
  onOpenBoard?: (boardId: number, container?: HTMLElement | null) => void
  /** Bumped when the in-place Board dialog mutates Marker/Board data so a
   * mounted collection viewer reloads its markers. */
  markersReloadSignal?: number
  /** Graph-view image clicks carry only an id (#1629) — the caller fetches
   *  the record and takes the normal `?image={id}` viewer path. */
  onOpenImageById?: (imageId: number) => void
  /** Sequence viewer state (`?item=` position) and mutations (#1416). */
  selectedCollectionItemId: number | null
  selectedCollectionSlotId?: number | null
  onSelectCollectionItem: (imageId: number, slotId?: number) => void
  /**
   * Whole-replace member order — the Manage dialog's Done commits its staged
   * draft (reorder + removals + additions) through this one PUT (#1567).
   */
  onReorderImages: (
    id: number,
    imageIds: number[],
    members?: CollectionMember[],
  ) => Promise<unknown>
  onCollectionImageRenewed: (collectionId: number, image: ApiImage) => void
  onViewerError: (message: string) => void
  /**
   * `canEditContent` from auth (#1863) — admins/instructors get the
   * sequence viewer's annotation/overlay editing; students stay read-only.
   * Orthogonal to `collection.permissions.canEdit` (curation).
   */
  canAnnotateImages?: boolean
  /**
   * Shared handle the sequence viewer registers its canvas-draft state on
   * (#1863) so App's navigation guards cover item switching and closing.
   */
  canvasDraftRef?: React.MutableRefObject<CanvasDraftHandle | null>
  /** Reports the current Cards/Table/Graph view so the shell can fill the
   *  viewport in graph view (#1630 feedback). */
  onViewChange?: (view: CollectionsView) => void
  /** Synchronized viewer mutation — whole-replace `viewport_state` (#1417). */
  onSaveViewport: (
    id: number,
    viewportState: Record<string, unknown>,
    slotViewports?: Record<string, SlotViewport | null>,
  ) => Promise<unknown>
  /** Mutations — reject with an ApiError to surface the message in the dialog. */
  loadCollection: (id: number) => Promise<Collection>
  onCreate: (values: CollectionFormValues) => Promise<Collection>
  onUpdate: (
    id: number,
    values: CollectionFormValues,
    version: number,
    baseline: Collection | null,
  ) => Promise<Collection>
  onDelete: (id: number) => Promise<void>
  /** Replace the user-owner set (`PUT …/owners`, #1531) — `canTransfer`-gated. */
  onSaveOwners: (id: number, userIds: number[]) => Promise<unknown>
  /** Program-owner reassignment (`POST …/transfer`, #1531) — `canTransfer`-gated. */
  onTransfer: (id: number, programId: number | null) => Promise<unknown>
  /**
   * Open the tile cover picker (CategoryTile's "Set card image"
   * convention). The summary carries no member list, so the caller loads
   * the collection detail before rendering the modal; the card's
   * `canEdit` gate decides visibility.
   */
  onPickCoverImage?: (collection: CollectionSummary) => void
  /**
   * File into a Browse category (#1529). Role-gated here (any
   * admin/instructor — filing is curatorial, not ownership-bound); App owns
   * the dialog + snackbar.
   */
  onMoveCollection?: (collection: CollectionSummary) => void
  /**
   * Category filing saved straight from the Edit dialog's picker (#1566) —
   * routes through the shared move path (POST …/move + snackbar + undo).
   * Resolves to the moved record so a save can chain its fresh version;
   * `Error` means the move failed and the save must not close cleanly.
   */
  onMoveCollectionToCategory?: (
    collection: CollectionSummary,
    categoryId: number | null,
    options?: { snackbar?: boolean },
  ) => Promise<Collection | Error | undefined>
  /**
   * Row-menu structure verbs for the open collection's header ⋮ (#2139):
   * Move refiles within Browse; convert/delete run through App's shared
   * handlers, which already land the open detail correctly (#2123). */
  onConvertCollectionToPersonal?: (collection: CollectionSummary) => Promise<void>
  onConvertCollectionToCategory?: (collection: CollectionSummary) => Promise<void>
  onDeleteCollection?: (collection: CollectionSummary) => Promise<void>
  /**
   * Manage dialog "+" affordance (#1566): opens the global search modal so
   * picked images land in this collection through the standard add flow.
   */
  /**
   * Opens global search targeted at the collection; `stageAdd` is the Manage
   * dialog's draft-staging channel — picks join the draft, and Done persists
   * them in one whole-replace PUT (#1567).
   */
  onRequestCollectionImageSearch?: (collection: Collection, stageAdd: StageAddImages) => void
  /** `collection_homes` flag (epic #2091, #2101) — upload-into-collection,
   *  linked-member badges, homed-member Move/Delete. Off: unchanged. */
  collectionHomesEnabled?: boolean
  /** The caller's owned collections (`mine`, unpaged) — the My Collections
   *  sections feed (#2102). Supplied only when `collectionHomesEnabled`;
   *  null until loaded. */
  myCollections?: CollectionSummary[] | null
  /** The sections feed failed to load (#2102) — shown in place of the
   *  sections so a fetch error never reads as "no collections yet". */
  myCollectionsError?: boolean
  /** Opens a collection's member manager (#2102): navigates to the
   *  collection and raises the one-shot manage intent (#2099) so the Manage
   *  dialog opens once the detail loads. */
  onManageCollection?: (collectionId: number) => void
  /**
   * "Upload Images" affordance (#2101): opens the upload modal with the
   *  collection pre-set as the destination. Invoked only when the open
   *  collection can be a home and the caller may edit it. */
  onRequestCollectionUpload?: (collection: Collection) => void
  /** Browse category tree — resolves the detail breadcrumb's location (#1559). */
  categories: Category[]
  /** Edit dialog category picker's inline affordances (#1566). */
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<number | void>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<void>
  onToggleCategoryVisibility?: (categoryId: number) => Promise<void>
  /**
   * Navigate to a Browse category path (`[]` = root). The detail header's
   * breadcrumb uses this: `Home : …ancestors : collection name` (#1559).
   */
  onNavigateCategory: (categoryPath: Category[]) => void
  /**
   * Curatorial hide/show (#1559): PATCHes `hidden` on the open collection.
   * Rejects with an ApiError; the page surfaces the message via
   * `onViewerError` and re-disables the link while in flight.
   */
  onToggleHidden: (collection: CollectionSummary) => Promise<unknown>
  /**
   * Table-view bulk edit (#1578): refile and/or hide the selected rows in
   * one atomic call. Rejects with an ApiError; the dialog shows it.
   */
  onBulkUpdate?: (
    ids: number[],
    data: { category_id?: number | null; hidden?: boolean },
    /** The full selected rows — may include rows on other pages (#1631). */
    rows: CollectionSummary[],
  ) => Promise<void>
  /** Table-view bulk delete (#1578) — every row must be `canDelete`. */
  onBulkDelete?: (ids: number[]) => Promise<void>
  /** View to open on mount instead of Cards (old `?page=manage-collections` links). */
  initialView?: CollectionsView
}

// Icon + text label per view button (sentence case, like other buttons).
// py keeps the toggle group at the size="small" button height (30.75px) —
// tops and bottoms align with the title row's other buttons.
const viewToggleSx = { gap: 0.75, px: 1.25, py: '3px', textTransform: 'none' } as const

function ownerFilterKey(owner: CollectionOwnerFilter): string {
  if (owner === 'any' || owner === 'orphaned') return owner
  return owner.kind === 'user' ? `u${owner.userId}` : `p${owner.programId}`
}

/**
 * Shared header for the collection detail views, mirroring the Image View
 * page (#1559, #1564): one top row with the Browse-style category-location
 * breadcrumb — `Home : …ancestors : collection name (N images)` — plus the
 * restricted program/group chips on the left and the action buttons on the
 * right. Below it, the type/visibility/hidden pills sit left of the owner
 * line and description. There is no `<h1>` — the collection name is the
 * breadcrumb's trailing item, like the image name on the image view.
 */
function CollectionDetailHeader({
  collection,
  programs,
  groups,
  categoryPath,
  onNavigateCategory,
  onEdit,
  onTransfer,
  onManage,
  onUpload,
  onOpenGraph,
  onMove,
  onConvertPersonal,
  onConvertCategory,
  onDeleteCollection,
  onToggleHidden,
  canFile,
  categoryHidden,
  syncActionsRef,
  thumbnailsVisible,
  onToggleThumbnails,
  currentUser,
  accessLevelsEnabled,
}: {
  collection: Collection
  programs: Program[]
  groups: Group[]
  /** Signed-in viewer — the access cue shows to students only on items
   *  they own (a user owner-row). */
  currentUser?: User | null
  categoryPath: Category[]
  onNavigateCategory: (categoryPath: Category[]) => void
  /** Admin/instructor filing right (#1567) — opens the edit dialog for the
   *  category picker even on collections they can't edit. */
  canFile?: boolean
  onEdit?: () => void
  onTransfer?: () => void
  /** Opens the member Manage dialog (#1566) — replaces the Reorder toggle. */
  onManage?: () => void
  /** Upload straight into the collection (#2101) — the upload modal opens
   *  with the destination pre-set. Passed only for home-capable sequence
   *  collections the caller may edit. */
  onUpload?: () => void
  /** Opens the Graph View dialog (#1630) — read-only, shown to everyone. */
  onOpenGraph?: () => void
  /** Structure verbs mirrored from the Manage-structure row menu (#2139):
   *  the page wires each only when the matching gate passes (filed, type,
   *  canEdit/canDelete) — presence is the menu's gate. */
  onMove?: () => void
  onConvertPersonal?: () => void
  onConvertCategory?: () => void
  onDeleteCollection?: () => void
  /** One-click hide/show on the page itself (#2147) — Show still confirms
   *  the restored audience at page level via `handleToggleHidden`. */
  onToggleHidden?: (collection: Collection) => void
  /** The filed category (or an ancestor) is hidden — the collection is
   *  invisible to students regardless of its own `hidden` flag, so the
   *  header desaturates like the image view (and `CollectionEditDialog`
   *  shows the locked "Hidden by Category" state). */
  categoryHidden?: boolean
  /** Ref for the slot beside the description that hosts the synchronized
   *  viewer's Restore/Save controls via portal (#1683). */
  syncActionsRef?: (el: HTMLElement | null) => void
  /** Sequence viewer: the filmstrip is visible — the toggle shows "Hide
   *  thumbnails". */
  thumbnailsVisible?: boolean
  /** Sequence viewer: persists the filmstrip preference per user. */
  onToggleThumbnails?: () => void
  /** `accessLevels` deployment flag — gates the admin view-all banner (#1985). */
  accessLevelsEnabled?: boolean
}) {
  const programOwner = collection.owners.find((o) => o.kind === 'program')
  // 'Managed by …' for program- and user-managed collections alike (#1567);
  // an ownerless collection keeps the bare 'No owner' readout.
  const ownerLabel = programOwner ? (
    `Managed by program ${programOwner.name}`
  ) : collection.owners.length > 0 ? (
    <>
      Managed by <OwnerNames owners={collection.owners} />
    </>
  ) : (
    'No owner'
  )
  // Hidden collections desaturate their controls like the hidden-image view's
  // `inactiveViewerActionSx` (#1566) — chips, Manage/Edit/Owners, and the
  // Hide link; the viewer imagery stays in color (same as the image page).
  // A collection under a hidden category gets the same treatment.
  const hiddenSx = collection.hidden || categoryHidden ? { filter: 'grayscale(100%)' } : undefined
  // Restriction chips follow the image view / category tile convention
  // (#1567): the collection's own scope renders solid and the filed
  // category's effective scope renders at the inherited opacity.
  const ownProgramIds = collection.visibility === 'restricted' ? collection.programIds : []
  const ownGroupIds = collection.visibility === 'restricted' ? collection.groupIds : []
  const ownProgramSet = new Set(ownProgramIds)
  const ownGroupSet = new Set(ownGroupIds)
  // Long filed paths collapse like the image view's breadcrumb — the leaf
  // keeps one visible ancestor and the rest hide behind a "…" crumb.
  const collapsedPath = getCollapsedCategoryBreadcrumb(categoryPath, 1)
  const skippedCategoryLabels = collapsedPath.hiddenCategories.map((cat) => cat.label).join(' / ')
  const programChips = [
    ...ownProgramIds.map((id) => ({ id, inherited: false })),
    ...narrowProgramIds(categoryPath)
      .filter((id) => !ownProgramSet.has(id))
      .map((id) => ({ id, inherited: true })),
  ]
  const groupChips = [
    ...ownGroupIds.map((id) => ({ id, inherited: false })),
    ...narrowGroupIds(categoryPath)
      .filter((id) => !ownGroupSet.has(id))
      .map((id) => ({ id, inherited: true })),
  ]
  // When the scope chips carry the restriction — or the level renders no
  // cue at all (public; hidden state reads through the greyscale; a
  // non-owner student) — the cue suppresses itself, and its empty wrapper
  // would still count as a flex item, doubling the gap beside the student
  // badge, so skip it too (#1979).
  const hasScopeChips = programChips.length > 0 || groupChips.length > 0
  // Ownership for the student cue rule: a user owner-row only — program
  // ownership never grants ownership to a student (epic #1975 §1).
  const ownedByViewer =
    currentUser != null &&
    collection.owners.some((o) => o.kind === 'user' && o.userId === currentUser.id)
  const cueProps = {
    visibility: collection.visibility,
    hidden: collection.hidden,
    accessLevel: collection.accessLevel,
    hasScopeChips,
    viewer: currentUser,
    owned: ownedByViewer,
  }
  const visibilityPillSuppressed = !accessCueRenders(cueProps)
  return (
    <>
      {/* Admin view-all (#1985): an elevated row is Private to owners the
          viewer isn't among — the banner marks why they can see it at all. */}
      {accessLevelsEnabled === true && collectionNeedsAdminAccess(collection, currentUser) && (
        <Alert severity="info" sx={{ mb: 1 }}>
          This collection is Private — only its owners can see it.
        </Alert>
      )}
      {/* Top container mirrors the image view header (#1564): breadcrumb +
          image count + restriction chips on the left, actions on the right.
          Segments navigate to the Browse scope; the trailing item carries
          the collection name plus a muted image count like the category
          page's `(N images)`. */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          mb: 1,
          // gap matches the action cluster's so the chips→buttons boundary
          // spacing equals the button→⋮ spacing (#2139).
          gap: 2,
          // size="small" buttons are 30.75px — same 36.5px row the
          // browse/image headers keep so the rows line up (#2139).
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
          {/* `flex: 1` lets the breadcrumb consume the slack so the
              restriction chips land flush-left of the action buttons —
              the exact mechanism the image/category headers use (#1567). */}
          <Breadcrumbs
            aria-label="collection breadcrumb"
            data-testid="collection-breadcrumb"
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
              onClick={() => onNavigateCategory([])}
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
            {collapsedPath.hiddenCategories.length > 0 && (
              <Tooltip title={skippedCategoryLabels}>
                <Typography
                  component="span"
                  role="img"
                  aria-label={`Skipped categories: ${skippedCategoryLabels}`}
                  variant="body2"
                  color="text.secondary"
                  sx={{ cursor: 'help', flexShrink: 0 }}
                >
                  ...
                </Typography>
              </Tooltip>
            )}
            {collapsedPath.visibleCategories.map((cat, i) => {
              const pathIndex = collapsedPath.hiddenCategories.length + i
              return (
                <Link
                  key={cat.id}
                  component="button"
                  variant="body2"
                  underline="hover"
                  color="inherit"
                  onClick={() => onNavigateCategory(categoryPath.slice(0, pathIndex + 1))}
                  sx={{ cursor: 'pointer', ...breadcrumbItemTextSx }}
                >
                  {cat.label}
                </Link>
              )
            })}
            <Box component="span" sx={{ minWidth: 0 }}>
              <Typography
                component="span"
                variant="body2"
                color="text.primary"
                sx={breadcrumbCurrentTextSx}
              >
                {collection.name}
              </Typography>
              <Typography
                component="span"
                variant="body2"
                color="text.secondary"
                sx={{ ml: 0.5, fontSize: '0.9em' }}
              >
                ({collection.images.length} {collection.images.length === 1 ? 'image' : 'images'})
              </Typography>
              {/* Edit pencil on the final crumb — the Edit Category
                  breadcrumb-pencil pattern (#1567). Opens for owners
                  (canEdit) and curatorial filers (canFile). `p: 0` keeps
                  the button at icon height so the crumb's line box stays
                  text-sized — the ol centers every crumb's content box,
                  so a taller pencil would lift the name off baseline. */}
              {(collection.permissions.canEdit || canFile) && onEdit && (
                <IconButton
                  size="small"
                  onClick={onEdit}
                  aria-label="Edit collection"
                  sx={{ ml: 0.25, p: 0, verticalAlign: 'middle', ...hiddenSx }}
                >
                  <EditIcon sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </Box>
          </Breadcrumbs>
          {/* Restriction chips sit right after the breadcrumb — the same
              slot the image view renders them in: the collection's own
              scope solid, the filed category's scope at inherited opacity
              (#1567). */}
          {programChips.map((item) => (
            <Chip
              key={`p${item.id}`}
              size="small"
              color="primary"
              data-testid="detail-program-chip"
              label={programs.find((p) => p.id === item.id)?.name ?? `Program ${item.id}`}
              sx={getInheritedRestrictionSx(item.inherited, hiddenSx)}
            />
          ))}
          {groupChips.map((item) => (
            <Chip
              key={`g${item.id}`}
              size="small"
              color="secondary"
              data-testid="detail-group-chip"
              label={groups.find((g) => g.id === item.id)?.name ?? `Group ${item.id}`}
              sx={getInheritedRestrictionSx(item.inherited, hiddenSx)}
            />
          ))}
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
          {/* One-click hide/show (#2147) — mirrors the Edit dialog's
              HideShowButton rules: hide authority comes from
              `permissions.canHide`, a collection under a hidden category
              reports the locked "Hidden by Category" state, and private
              can't pair with hidden. The button carries its own hidden
              styling so it stays out of the grayscale cluster. */}
          {onToggleHidden &&
            (collection.permissions.canHide || collection.hidden || categoryHidden) && (
              <HideShowButton
                noun="Collection"
                hidden={collection.hidden}
                onToggle={() => onToggleHidden(collection)}
                disabled={
                  !collection.permissions.canHide ||
                  collection.visibility === 'private' ||
                  categoryHidden === true
                }
                disabledLabel={
                  categoryHidden
                    ? 'Hidden by Category'
                    : !collection.permissions.canHide
                      ? 'Hidden'
                      : undefined
                }
              />
            )}
          {/* Manage opens the member dialog (reorder/add/remove, #1566) — it
              replaces the old sequence-only Reorder toggle and applies to
              both collection types. Solid red like the header's other
              primary action — it stays visible while the secondary verbs
              collapse into the right-edge ⋮ (#2139). */}
          {onManage && collection.permissions.canEdit && (
            <Button
              variant="contained"
              size="small"
              startIcon={<ViewModuleIcon />}
              onClick={onManage}
              data-testid="collection-manage-open"
              sx={hiddenSx}
            >
              Manage Images
            </Button>
          )}
          {/* Overflow (#2139): Graph View — read-only, shown to everyone on
              a synchronized collection (on a sequence collection it lives
              in the viewer panel's Links tab) — and Upload straight into
              the collection (#2101), which only home-capable sequence
              collections offer (the parent decides). The Manage-structure
              row-menu verbs (Move Collection / convert / delete) follow.
              A single surviving item renders as its button. */}
          <HeaderActionsMenu
            label="More collection actions"
            sx={hiddenSx}
            onSelect={(key) => {
              if (key === 'graph-view') {
                onOpenGraph?.()
              } else if (key === 'upload') {
                onUpload?.()
              } else if (key === 'move-collection') {
                onMove?.()
              } else if (key === 'convert-personal') {
                onConvertPersonal?.()
              } else if (key === 'convert-category') {
                onConvertCategory?.()
              } else if (key === 'delete-collection') {
                onDeleteCollection?.()
              }
            }}
            items={(() => {
              const items: HeaderActionItem[] = []
              if (onOpenGraph && collection.type === 'synchronized') {
                items.push({
                  key: 'graph-view',
                  label: 'Graph View',
                  icon: <HubIcon fontSize="small" />,
                  testId: 'collection-graph-open',
                })
              }
              if (onUpload && collection.permissions.canEdit) {
                items.push({
                  key: 'upload',
                  // Upload verb; menu items use sentence case (#2139).
                  label: 'Upload images',
                  icon: <AddPhotoAlternateIcon fontSize="small" />,
                  testId: 'collection-upload-open',
                })
              }
              const structure: HeaderActionItem[] = []
              if (onMove) {
                structure.push({
                  key: 'move-collection',
                  label: 'Move collection',
                  icon: <DriveFileMoveIcon fontSize="small" />,
                })
              }
              if (onConvertPersonal) {
                structure.push({
                  key: 'convert-personal',
                  label: 'Convert to personal collection',
                  icon: <PersonOutlineIcon fontSize="small" />,
                })
              }
              if (onConvertCategory) {
                structure.push({
                  key: 'convert-category',
                  label: 'Convert to category',
                  icon: <CreateNewFolderIcon fontSize="small" />,
                })
              }
              if (onDeleteCollection) {
                structure.push({
                  key: 'delete-collection',
                  label: 'Delete collection',
                  icon: <DeleteIcon fontSize="small" color="error" />,
                })
              }
              return [...items, ...structure]
            })()}
          />
        </Box>
      </Box>

      {/* Second row (#1564): access cue + student-curated badge on the
          left; the owner line, its owners-edit glyph and the sequence
          thumbnails toggle sit right-aligned on the row's right — the
          toggle at the far edge. Public items render no cue (#1979); a
          hidden collection's grey
          eye-off chip rides the same greyscale treatment as the rest of
          the header. */}
      <Box
        sx={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'flex-start',
          gap: 1,
          mt: 2,
          mb: 2,
        }}
      >
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 1,
            flex: '1 1 240px',
            minWidth: 0,
          }}
        >
          {!visibilityPillSuppressed && (
            <Box sx={hiddenSx}>
              <AccessCue {...cueProps} />
            </Box>
          )}
          {collection.description && (
            <Typography variant="body1" sx={{ minWidth: 0, whiteSpace: 'pre-wrap' }}>
              {collection.description}
            </Typography>
          )}
        </Box>
        {/* For a synchronized collection the row also hosts the viewer's
            Restore/Set-as-default controls — they portal into this slot
            (`syncActionsRef`) instead of a blocking band above the panes
            (#1683). */}
        {collection.type === 'synchronized' && (
          <Box
            ref={syncActionsRef}
            data-testid="synchronized-viewer-actions"
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              gap: 1,
            }}
          />
        )}
        <Box
          sx={{
            ml: 'auto',
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 1.5,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <Typography variant="body2" color="text.secondary">
              {ownerLabel}
            </Typography>
            {/* Owners management lives on the owner line — the
                transfer-horizontal glyph beside the name opens the owners
                dialog (#1567). */}
            {collection.permissions.canTransfer && onTransfer && (
              <Tooltip title="Manage owners">
                <IconButton
                  size="small"
                  onClick={onTransfer}
                  aria-label="Manage owners"
                  data-testid="collection-owners-edit"
                  sx={{ ml: 0.25, p: 0.25, ...hiddenSx }}
                >
                  <SwapHorizIcon fontSize="small" />
                </IconButton>
              </Tooltip>
            )}
          </Box>
          {collection.type === 'sequence' && onToggleThumbnails && (
            <Button
              variant="text"
              size="small"
              onClick={onToggleThumbnails}
              data-testid="collection-thumbnails-toggle"
              aria-pressed={thumbnailsVisible}
              sx={hiddenSx}
            >
              {thumbnailsVisible ? 'Hide thumbnails' : 'Show thumbnails'}
            </Button>
          )}
        </Box>
      </Box>
      {collection.memberCount > 0 && collection.images.length === 0 && (
        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ mb: 1, fontStyle: 'italic' }}
          data-testid="collection-all-restricted"
        >
          All images in this collection are currently restricted.
        </Typography>
      )}
    </>
  )
}

export default function CollectionsPage({
  markersEnabled = false,
  accessLevelsEnabled,
  currentUser,
  programs,
  groups,
  collections,
  loading,
  error,
  filters,
  onFiltersChange,
  ownerOptions,
  total,
  sort,
  onSortChange,
  page,
  onPageChange,
  pageSize,
  onPageSizeChange,
  listMode,
  selectedCollectionId,
  detail,
  detailLoading,
  detailError,
  manageRequestId = null,
  onManageRequestConsumed,
  onOpenCollection,
  onCloseCollection,
  onOpenImage,
  onOpenBoard,
  markersReloadSignal,
  selectedCollectionItemId,
  selectedCollectionSlotId = null,
  onSelectCollectionItem,
  onReorderImages,
  onCollectionImageRenewed,
  onViewerError,
  canAnnotateImages,
  canvasDraftRef,
  onViewChange,
  onSaveViewport,
  loadCollection,
  onCreate,
  onUpdate,
  onDelete,
  onSaveOwners,
  onTransfer,
  onPickCoverImage,
  onMoveCollection,
  onMoveCollectionToCategory,
  onConvertCollectionToPersonal,
  onConvertCollectionToCategory,
  onDeleteCollection,
  onRequestCollectionImageSearch,
  collectionHomesEnabled = false,
  myCollections = null,
  myCollectionsError = false,
  onManageCollection,
  onRequestCollectionUpload,
  categories,
  onAddCategory,
  onEditCategory,
  onToggleCategoryVisibility,
  onNavigateCategory,
  onToggleHidden,
  onOpenImageById,
  onEditImage,
  onBulkUpdate,
  onBulkDelete,
  initialView,
}: CollectionsPageProps) {
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<Collection | null>(null)
  const [editLoadError, setEditLoadError] = useState<string | null>(null)
  const [transferTarget, setTransferTarget] = useState<CollectionSummary | null>(null)
  const [togglingHidden, setTogglingHidden] = useState(false)
  // The synchronized detail's header exposes a slot beside the description;
  // the viewer portals its Restore/Save controls into it (#1683).
  const [syncActionsEl, setSyncActionsEl] = useState<HTMLElement | null>(null)
  // Member-management dialog (#1566) — reorder/add/remove live here now that
  // the sequence viewer's inline reorder mode is gone.
  const [manageOpen, setManageOpen] = useState(false)
  // Header ⋮ structure verbs (#2139) — the shared dialogs self-fetch their
  // impact while the pending subject is set.
  const [pendingConvertPersonal, setPendingConvertPersonal] = useState<Collection | null>(null)
  const [pendingConvertToCategory, setPendingConvertToCategory] = useState<Collection | null>(null)
  const [pendingDeleteCollection, setPendingDeleteCollection] = useState<Collection | null>(null)
  // Upload-into-collection (#2101): only a home-capable sequence collection
  // the caller may edit offers it — never synchronized collections. The
  // image write endpoints require admin/instructor, so student/staff
  // co-owners (edit authority alone) never see the affordance.
  const canWriteImages = currentUser?.role === 'admin' || currentUser?.role === 'instructor'
  const detailCanHomeUpload =
    collectionHomesEnabled &&
    canWriteImages &&
    detail != null &&
    detail.type === 'sequence' &&
    detail.permissions.canEdit &&
    canCollectionBeHome(detail)
  // Homed-member Move/Delete (#2101) — immediate writes through the shared
  // destination picker, then the open detail reloads so the filmstrip and
  // counts catch up. The Manage dialog mirrors the write into its draft.
  const handleDialogMoveImage = useCallback(
    async (image: CollectionMember, destination: PickerDestination, keepLink: boolean) => {
      const body: {
        category_id?: number | null
        home_collection_id?: number | null
        keep_link?: boolean
      } = {}
      if (destination.kind === 'collection') {
        body.home_collection_id = destination.collectionId
      } else if (destination.kind === 'category') {
        body.category_id = destination.categoryId
      } else {
        // Browse root — both nulls unhome+unfile (epic #2091 decision 8).
        body.category_id = null
        body.home_collection_id = null
      }
      if (keepLink) body.keep_link = true
      await updateImage(image.id, body)
      if (detail != null) await loadCollection(detail.id)
    },
    [detail, loadCollection],
  )
  const handleDialogDeleteImage = useCallback(
    async (image: CollectionMember) => {
      await deleteImage(image.id)
      if (detail != null) await loadCollection(detail.id)
    },
    [detail, loadCollection],
  )
  // Delete-confirmation preflight: the other collections linking the image
  // (the home collection's linked-elsewhere lookup filtered to this image).
  const fetchDialogImageLinks = useCallback(
    async (image: CollectionMember) => {
      if (detail == null) return null
      const impact = await fetchLinkedElsewhere(detail.id)
      const entry = impact.images.find((e) => e.image_id === image.id)
      return entry != null
        ? { collections: entry.collections, hiddenCount: entry.hidden_count }
        : null
    },
    [detail],
  )
  // Per-row admin opt-in (#1985): the flag must gate every elevation
  // inference — with access levels off the server 404s `admin_access`, and
  // a Private-not-owned row is then just a normally visible collection.
  const collectionAccess = (
    c: Pick<CollectionSummary, 'visibility' | 'owners'> | null | undefined,
  ) =>
    c != null &&
    accessLevelsEnabled === true &&
    currentUser?.role === 'admin' &&
    collectionNeedsAdminAccess(c, currentUser)
  const [graphDialogOpen, setGraphDialogOpen] = useState(false)
  const editRequestRef = useRef(0)
  // Render-phase adjustment: close the graph dialog when the detail
  // collection changes or closes, so Back → Forward cannot resurrect it
  // without another click (#1638 review).
  const [graphDialogFor, setGraphDialogFor] = useState<number | null>(null)
  if (graphDialogFor !== (detail?.id ?? null)) {
    setGraphDialogFor(detail?.id ?? null)
    if (graphDialogOpen) setGraphDialogOpen(false)
  }
  // One-shot manage intent (#2099): the structure dialog's row click lands
  // here. Opening the member manager is a same-component render-phase
  // adjustment (the graph-dialog pattern above) gated on edit permission —
  // read-only viewers land on the collection detail without the editor,
  // which they could stage but never save. Consuming the request mutates
  // the parent's state, so it runs in an effect; the ref pins consumption
  // to once per request even while the parent's clear is still in flight
  // (the effect re-runs when the dialog opens), and a cleared request
  // re-arms it.
  if (
    manageRequestId != null &&
    detail != null &&
    detail.id === manageRequestId &&
    detail.permissions.canEdit &&
    !manageOpen
  ) {
    setManageOpen(true)
  }
  const consumedManageRequestRef = useRef<number | null>(null)
  useEffect(() => {
    if (manageRequestId == null) {
      consumedManageRequestRef.current = null
      return
    }
    if (detail == null || detail.id !== manageRequestId) return
    if (consumedManageRequestRef.current === manageRequestId) return
    consumedManageRequestRef.current = manageRequestId
    onManageRequestConsumed?.()
  }, [manageRequestId, detail, onManageRequestConsumed])

  const categoryPaths = useMemo(() => buildCategoryPaths(categories), [categories])
  // Details-drawer program/group names per member (#1862): same narrowing
  // semantics as the browse breadcrumb, resolved against the member's filed
  // category. Unfiled members and categories absent from the caller's tree
  // resolve to empty lists — the drawer omits those rows.
  const memberInfoNames = useMemo(() => {
    const byId = new Map<number, { programNames: string[]; groupNames: string[] }>()
    for (const image of detail?.images ?? []) {
      const seg = image.categoryId != null ? categoryPaths.get(image.categoryId) : undefined
      const path = seg ? [...seg.ancestors, seg.category] : []
      byId.set(image.id, {
        programNames: narrowProgramIds(path).map(
          (id) => programs.find((program) => program.id === id)?.name ?? String(id),
        ),
        groupNames: narrowGroupIds(path).map(
          (id) => groups.find((group) => group.id === id)?.name ?? String(id),
        ),
      })
    }
    return byId
  }, [categoryPaths, detail?.images, programs, groups])
  const detailCategoryPath = useMemo(() => {
    if (detail?.categoryId == null) return []
    const seg = categoryPaths.get(detail.categoryId)
    return seg ? [...seg.ancestors, seg.category] : []
  }, [categoryPaths, detail])
  // Hidden-subtree rule: a collection filed under a hidden category is
  // invisible to students even when its own `hidden` flag is clear — the
  // header and the sequence filmstrip surface that inherited state.
  const detailCategoryHidden = useMemo(
    () => getCategoryHiddenStateFromPath(detailCategoryPath).hidden,
    [detailCategoryPath],
  )

  const [showConfirm, setShowConfirm] = useState<CollectionSummary | null>(null)
  const applyToggleHidden = (target: CollectionSummary): Promise<unknown> => {
    if (togglingHidden) return Promise.resolve()
    setTogglingHidden(true)
    return onToggleHidden(target)
      .catch((err: unknown) => onViewerError(userMessage(err, 'Failed to update the collection.')))
      .finally(() => setTogglingHidden(false))
  }
  // Hide stays one-click; Show names the audience it restores before it
  // commits (epic #1975 §4, #1982) — from the table's visibility toggle;
  // on a detail page hiding happens in the Edit dialog's header instead.
  const handleToggleHidden = (target: CollectionSummary): Promise<unknown> => {
    if (target.hidden) {
      setShowConfirm(target)
      return Promise.resolve()
    }
    return applyToggleHidden(target)
  }

  const isAdmin = currentUser?.role === 'admin'
  const showOwnerFilter = currentUser != null && currentUser.role !== 'student'
  const isStudent = currentUser?.role === 'student'
  // Epic #2091 (#2102): with collection homes the cards view becomes the
  // caller's own collections — split into the My Collections / Course
  // Collections tabs — and Table/Graph (the old fleet surfaces) become
  // staff-only.
  const homesMode = collectionHomesEnabled === true
  // Sequence filmstrip visibility — per-user furniture preference, shared
  // by the header toggle and the viewer, and persisted like the drawers.
  const sequenceThumbnails = usePinnedDrawerState(
    currentUser?.id != null ? String(currentUser.id) : 'anonymous',
    'sequence-thumbnails',
    detail?.type === 'sequence',
    true,
  )

  // ── Unified page view state (#1629) ──────────────────────────────
  const [viewPrefs, setViewPrefs] = useCollectionsViewPreference(currentUser?.id ?? null, {
    initialView,
  })
  // Under collection homes (#2102) the cards view is the My Collections
  // sections and Table/Graph are staff-only — a student never leaves the
  // sections even if a persisted pref or a legacy `?page=manage-collections`
  // seed says otherwise.
  const effectiveView: CollectionsView = homesMode && isStudent ? 'cards' : viewPrefs.view
  // The shell fills the viewport for the graph view, so it needs the
  // current view reported upward (the pref itself is per-user state).
  useEffect(() => {
    onViewChange?.(effectiveView)
  }, [onViewChange, effectiveView])
  // The Name field types into local state and commits to `filters.q` after
  // a short debounce (#1631) — Cards/Table apply it server-side while the
  // graph only highlights. Clear all / chip deletes commit immediately.
  const [searchText, setSearchText] = useState(filters.q)
  const searchDebounce = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const filtersRef = useRef(filters)
  useEffect(() => {
    filtersRef.current = filters
  }, [filters])
  // External `filters.q` changes (chip delete, Clear all, a user switch)
  // resync the text field.
  const [searchSynced, setSearchSynced] = useState(filters.q)
  if (searchSynced !== filters.q) {
    setSearchSynced(filters.q)
    setSearchText(filters.q)
  }
  const commitSearch = (value: string, immediate = false) => {
    if (searchDebounce.current != null) clearTimeout(searchDebounce.current)
    searchDebounce.current = undefined
    if (immediate) {
      onFiltersChange({ ...filtersRef.current, q: value })
      return
    }
    searchDebounce.current = setTimeout(() => {
      searchDebounce.current = undefined
      onFiltersChange({ ...filtersRef.current, q: value })
    }, 300)
  }
  useEffect(
    () => () => {
      if (searchDebounce.current != null) clearTimeout(searchDebounce.current)
    },
    [],
  )
  // Table-view bulk selection (#1578) — a row map so selections survive
  // page changes (#1631): ids absent from the current page stay selected,
  // while ids present on the page refresh their rows.
  const [selectedRowsMap, setSelectedRowsMap] = useState<Map<number, CollectionSummary>>(
    () => new Map(),
  )
  if (selectedRowsMap.size > 0) {
    let changed = false
    const next = new Map(selectedRowsMap)
    for (const c of collections) {
      const existing = next.get(c.id)
      if (existing != null && existing !== c) {
        next.set(c.id, c)
        changed = true
      }
    }
    if (changed) setSelectedRowsMap(next)
  }
  // Filters, sort and view changes swap the listed set — the selection
  // clears so a stale off-page row cannot ride a later bulk call. Page and
  // page-size changes intentionally do not clear it.
  const selectionScope = `${JSON.stringify(filters)}|${sort.key}|${sort.direction}|${effectiveView}`
  const [selectionScopeApplied, setSelectionScopeApplied] = useState(selectionScope)
  if (selectionScopeApplied !== selectionScope) {
    setSelectionScopeApplied(selectionScope)
    if (selectedRowsMap.size > 0) setSelectedRowsMap(new Map())
  }
  const selectedIds = useMemo(() => new Set(selectedRowsMap.keys()), [selectedRowsMap])
  const selectedRows = useMemo(() => [...selectedRowsMap.values()], [selectedRowsMap])
  // The table's `onSelectedChange` only knows the current page's ids —
  // merge so off-page selections are kept (#1631).
  const mergeSelected = (next: Set<number>) => {
    const merged = new Map(selectedRowsMap)
    for (const c of collections) {
      if (next.has(c.id)) merged.set(c.id, c)
      else merged.delete(c.id)
    }
    setSelectedRowsMap(merged)
  }
  // A bulk call 404s when a selected row was deleted by someone else while
  // it sat off-page — revalidate every selected id against the API, drop
  // only the confirmed-missing ones (a stale page can still show a deleted
  // row, and an off-page row may be fine), and rethrow an ApiError whose
  // detail explains the refresh; the dialog surfaces it via `userMessage`.
  const pruneMissingSelection = async (err: unknown): Promise<unknown> => {
    if (!(err instanceof ApiError) || err.status !== 404) return err
    const ids = [...selectedRowsMap.keys()]
    const probes = await Promise.allSettled(
      ids.map((id) => fetchCollection(id, filters.adminAccess)),
    )
    const missing = new Set<number>()
    probes.forEach((probe, i) => {
      if (
        probe.status === 'rejected' &&
        probe.reason instanceof ApiError &&
        probe.reason.status === 404
      ) {
        missing.add(ids[i])
      }
    })
    if (missing.size === 0) {
      return new ApiError(
        404,
        'The server could not identify which selected collection is missing. Please refresh the list and reselect.',
      )
    }
    setSelectedRowsMap((prev) => {
      const next = new Map(prev)
      for (const id of missing) next.delete(id)
      return next
    })
    const n = missing.size
    const message =
      n === 1
        ? '1 selected collection no longer exists and was removed from the selection. Please try again.'
        : `${n} selected collections no longer exist and were removed from the selection. Please try again.`
    if (missing.size === ids.length) {
      // Nothing left to edit — a retry would send an empty bulk request.
      // Close the dialog and surface the explanation via the snack instead.
      setBulkEditOpen(false)
      onViewerError(message)
    }
    return new ApiError(404, message)
  }
  const [bulkEditOpen, setBulkEditOpen] = useState(false)
  const [graphPayload, setGraphPayload] = useState<ApiCollectionsGraph | null>(null)
  const [graphError, setGraphError] = useState<string | null>(null)

  // The graph payload fetches lazily the first time Graph is selected,
  // then refetches only when the order or the listed collections change —
  // switching view alone never invalidates the model, so positions and
  // zoom survive Cards → Graph → Cards round-trips (#1636 review). It only
  // runs in the hook's `full` list mode (#1631): in paged mode
  // `collections` is one page, so page flips and background polls must
  // not refetch — entering Graph flips the mode and the resulting full
  // rows swap triggers the one fetch the graph needs.
  const fetchedGraph = useRef<{ order: number; collections: typeof collections } | null>(null)
  useEffect(() => {
    if (selectedCollectionId != null) return
    if (listMode !== 'full' || effectiveView !== 'graph') return
    const f = fetchedGraph.current
    if (f != null && f.order === viewPrefs.order && f.collections === collections) return
    const mine = { order: viewPrefs.order, collections }
    fetchedGraph.current = mine
    let cancelled = false
    let settled = false
    fetchCollectionsGraph(viewPrefs.order, undefined, filters.adminAccess)
      .then((payload) => {
        settled = true
        if (!cancelled) {
          setGraphPayload(payload)
          setGraphError(null)
        }
      })
      .catch((err: unknown) => {
        settled = true
        if (!cancelled) {
          if (fetchedGraph.current === mine) fetchedGraph.current = null
          setGraphError(userMessage(err, 'Failed to load the collections graph.'))
        }
      })
    return () => {
      cancelled = true
      // A cancelled in-flight run must not leave its key recorded — on
      // re-entry the same rows array would otherwise suppress the refetch
      // and leave the canvas empty forever.
      if (!settled && fetchedGraph.current === mine) fetchedGraph.current = null
    }
  }, [
    listMode,
    effectiveView,
    viewPrefs.order,
    collections,
    selectedCollectionId,
    filters.adminAccess,
  ])

  const renewCoverThumb = useMemo(
    () => (id: number) =>
      fetchCollection(id, filters.adminAccess).then((c) => ({ id: c.id, thumb: c.cover_thumb })),
    [filters.adminAccess],
  )

  // List rows already carry the server-side filters (type / mine / owner) —
  // intersecting the payload with their ids is how those filters reach the
  // graph; search only highlights (#1629). The previous model seeds each
  // rebuild so settled positions survive refetches and Shared-only toggles
  // (#1636) — stored in render-phase-adjusted state (same sanctioned
  // "you might not need an effect" pattern as the type seed).
  const [graphState, setGraphState] = useState<{
    payload: ApiCollectionsGraph | null
    collections: typeof collections
    sharedOnly: boolean
    model: GraphModel | null
  }>({ payload: null, collections, sharedOnly: viewPrefs.sharedOnly, model: null })
  if (
    graphState.payload !== graphPayload ||
    graphState.collections !== collections ||
    graphState.sharedOnly !== viewPrefs.sharedOnly
  ) {
    setGraphState({
      payload: graphPayload,
      collections,
      sharedOnly: viewPrefs.sharedOnly,
      model: graphPayload
        ? buildGraphModel(
            graphPayload,
            new Set(collections.map((c) => c.id)),
            viewPrefs.sharedOnly,
            graphState.model ?? undefined,
          )
        : null,
    })
  }
  const graphModel = graphState.model

  const graphTooltipInfo = useMemo(() => {
    const byId = new Map(collections.map((c) => [c.id, c]))
    return {
      categoryLabel: (categoryId: number | null) => {
        if (categoryId == null) return ''
        const seg = categoryPaths.get(categoryId)
        return seg ? [...seg.ancestors, seg.category].map((c) => c.label).join(' › ') : ''
      },
      ownerLabel: (id: number) => {
        const c = byId.get(id)
        return c ? describeCollectionOwners(c.owners) : undefined
      },
      collectionName: (id: number) =>
        byId.get(id)?.name ?? graphPayload?.collections.find((c) => c.id === id)?.name,
    }
  }, [collections, categoryPaths, graphPayload])
  // Graph category nodes navigate straight to the category's Browse page.
  const openCategoryById = useCallback(
    (id: number) => {
      const seg = categoryPaths.get(id)
      if (seg) onNavigateCategory([...seg.ancestors, seg.category])
    },
    [categoryPaths, onNavigateCategory],
  )
  // Filing collections into categories is curatorial: any admin/instructor
  // may move any collection (unlike edit/delete, which are owner-scoped).
  const canFileCollections = currentUser?.role === 'admin' || currentUser?.role === 'instructor'
  const [typesAtLimit, setTypesAtLimit] = useState<ReadonlySet<CollectionType>>(() => new Set())

  useEffect(() => {
    if (currentUser?.role !== 'student') {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset stale cap for non-students
      setTypesAtLimit(new Set())
      return
    }

    if (homesMode) {
      // The App-owned `mine` feed already lists exactly this set — reuse it
      // instead of issuing a duplicate request (#2102).
      setTypesAtLimit(
        myCollections != null ? studentTypesAtCap(myCollections, currentUser) : new Set(),
      )
      return
    }

    let cancelled = false
    void fetchCollections({ mine: true })
      .then((rows) => {
        if (!cancelled) {
          setTypesAtLimit(
            studentTypesAtCap((rows ?? []).map(apiCollectionSummaryToSummary), currentUser),
          )
        }
      })
      .catch(() => {
        if (!cancelled) setTypesAtLimit(new Set())
      })

    return () => {
      cancelled = true
    }
  }, [collections, currentUser, homesMode, myCollections])

  const openCreate = () => {
    // Supersede any Edit fetch still in flight so it cannot replace this form.
    editRequestRef.current++
    setEditLoadError(null)
    setEditing(null)
    setEditorOpen(true)
  }

  const openEdit = async (summary: CollectionSummary) => {
    // Only the most recent Edit click may open the form.
    const request = ++editRequestRef.current
    setEditLoadError(null)
    try {
      // Summaries omit program/group scope, so fetch the full record first.
      const full = detail?.id === summary.id ? detail : await loadCollection(summary.id)
      if (request !== editRequestRef.current) return
      setEditing(full)
      setEditorOpen(true)
    } catch (err) {
      if (request !== editRequestRef.current) return
      setEditLoadError(userMessage(err, 'Failed to load collection.'))
    }
  }

  // Delete lives inside the edit dialog only (#1554) — mirrors
  // EditImageModal's delete-in-dialog convention.
  const deleteFromDialog = async () => {
    if (!editing) return
    await onDelete(editing.id)
    setEditorOpen(false)
    if (selectedCollectionId === editing.id) onCloseCollection()
  }

  const handleSave = async (
    values: CollectionFormValues,
    version: number | null,
    baseline: Collection | null,
  ) => {
    if (editing && version != null) {
      // Order for the one combined transition that can't PATCH first:
      // staging Private + unfiling in the same save must unfile BEFORE the
      // visibility PATCH, because the API rejects `private` on a filed
      // collection (422 private_collection_filed). The PATCH then chains
      // the moved record's fresh version (#1982).
      let record: Collection = baseline ?? editing
      let patchVersion = version
      let patchBaseline: Collection | null = baseline
      let pendingMove: number | null | undefined =
        values.categoryId !== (baseline?.categoryId ?? null) ? values.categoryId : undefined
      // A program-owned-only collection can never be Private — the final
      // PATCH rejects it — so the hide/unfile prequel must not run; skip
      // straight to the PATCH and surface the real error (#2126 review).
      if (
        pendingMove === null &&
        values.visibility === 'private' &&
        (baseline ?? editing).owners.some((owner) => owner.kind === 'user')
      ) {
        // Shield the ungated window: a category gate only ever withholds a
        // collection from students, and `hidden` withholds it from the same
        // population, so hide BEFORE unfile — no intermediate state is
        // Public, unfiled and ungated. The visibility PATCH clears the flag
        // again; a failed save leaves the collection hidden rather than
        // exposed (#1982 review). The shield carries ONLY `hidden`: building
        // it from `record` keeps pending edits (name/description) out of a
        // PATCH non-owner staff can still read, and keeps the emptied
        // Private scope lists from tripping the Restricted 422 (#1982
        // review round 2).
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
          record = await onUpdate(editing.id, shielded, patchVersion, patchBaseline)
          patchVersion = record.version
          patchBaseline = record
        }
        // The move snackbar's category-only Undo cannot refile a Private
        // collection (the move endpoint 422s), so it is suppressed here.
        const moved = await onMoveCollectionToCategory?.(record, null, { snackbar: false })
        if (moved instanceof Error) throw moved
        if (moved) {
          record = moved
          patchVersion = moved.version
          patchBaseline = moved
        }
        pendingMove = undefined
      }
      // PATCH only real field diffs (#1567 review): a version-only body is a
      // content write the backend 403s for filing-only curators (and a no-op
      // bump for everyone else). A hidden-only diff still PATCHes — hide is
      // curatorial, not owner-scoped.
      const updated = Object.keys(toCollectionPatch(values, patchBaseline, patchVersion)).some(
        (k) => k !== 'version',
      )
        ? await onUpdate(editing.id, values, patchVersion, patchBaseline)
        : record
      // Advance the record the dialog is seeded from (#1567): if the chained
      // move below fails, the editor stays open with baseline/version already
      // at the saved state — a retry diffs clean instead of replaying a
      // stale-version PATCH.
      setEditing(updated)
      // Category filing is a move, not a PATCH (#1566) — apply it after the
      // metadata save so the move posts the just-refreshed version. A failed
      // move must not read as a successful save: the move op already showed
      // its error snackbar, so rethrow the API error — the dialog stays open
      // with the real message (and its 409 conflict-reload path) (#1567).
      if (pendingMove !== undefined) {
        const moved = await onMoveCollectionToCategory?.(updated, pendingMove)
        if (moved instanceof Error) throw moved
        // Filing bypasses `update`, which is what normally refreshes the open
        // detail — refetch so the breadcrumb and the next filing's version
        // don't work from the pre-move record (#1567). Best-effort: the save
        // already succeeded, so a refresh failure must not read as one.
        void loadCollection(editing.id).catch(() => {})
      }
    } else {
      const created = await onCreate(values)
      onOpenCollection(created.id)
    }
  }

  // Owner facet options for the FilterBar popover: "My collections" first
  // (every role), then the known owners for non-students and the
  // admin-only orphaned state — the same choices the old Select/chips row
  // exposed (#1629 follow-up).
  const ownerFacetOptions: {
    value: string
    label: string
    labelNode?: ReactNode
    filter: CollectionOwnerFilter | 'mine'
  }[] = [
    { value: 'mine', label: 'My collections', filter: 'mine' },
    ...(showOwnerFilter
      ? ownerOptions.map((o) => ({
          value: ownerFilterKey(o),
          label: describeCollectionOwner(o),
          // The disc marks a person — only user owners can be students.
          labelNode: o.kind === 'user' ? <UserName name={o.name} role={o.role} /> : undefined,
          filter: o as CollectionOwnerFilter,
        }))
      : []),
    ...(isAdmin
      ? [{ value: 'orphaned', label: 'No owner (orphaned)', filter: 'orphaned' as const }]
      : []),
  ]
  const ownerSelected = filters.mine
    ? ['mine']
    : filters.owner === 'any'
      ? []
      : [ownerFilterKey(filters.owner)]

  // Choose Columns (table view) — per-user persisted visibility + order,
  // the same hook/storage convention as the Manage tables (#1577).
  // Curators get the Visibility (hide) switch by default; students never
  // see hidden collections, so the column is not offered to them at all.
  const {
    visibleColumns,
    toggleColumn,
    columnOrder,
    orderedVisibleColumns: storedVisibleColumns,
    setColumnOrder,
  } = useTableColumnPreferences<CollectionsTableColumn>({
    tableKey: 'collections',
    allColumns: COLLECTIONS_TABLE_COLUMNS,
    defaultVisibleColumns: canFileCollections
      ? DEFAULT_VISIBLE_CURATOR_COLLECTIONS_TABLE_COLUMNS
      : DEFAULT_VISIBLE_COLLECTIONS_TABLE_COLUMNS,
  })
  const orderedVisibleColumns = isStudent
    ? storedVisibleColumns.filter((c) => c !== 'visibility')
    : storedVisibleColumns
  const [columnDialogOpen, setColumnDialogOpen] = useState(false)
  const orderedColumnOptions = useMemo(() => {
    const byKey = new Map(COLLECTIONS_TABLE_COLUMN_OPTIONS.map((o) => [o.key, o]))
    return columnOrder
      .filter((key) => !isStudent || key !== 'visibility')
      .map((key) => byKey.get(key))
      .filter((o): o is ColumnVisibilityOption<CollectionsTableColumn> => o != null)
  }, [columnOrder, isStudent])

  // ── My Collections sections (#2102, homes mode) ──────────────────
  // The cards view under collection homes lists the caller's own
  // collections split into personal (unfiled) and course (filed) tabs.
  // The feed is the unpaged `mine` list owned by App — small under the
  // student caps and personal by construction — so search and sort run
  // client-side rather than through the fleet facets.
  const [mineSearch, setMineSearch] = useState('')
  const [mineSort, setMineSort] = useState<'updated' | 'name' | 'created' | 'images'>('updated')
  // The personal/course split is a tab strip (#2102 follow-up) rather than
  // stacked sections — in-memory only, defaulting to My Collections.
  const [mineTab, setMineTab] = useState<'my' | 'course'>('my')
  const mineRows = useMemo(() => myCollections ?? [], [myCollections])
  const visibleMineRows = useMemo(() => {
    const needle = mineSearch.trim().toLowerCase()
    const rows =
      needle === ''
        ? mineRows
        : mineRows.filter(
            (c) =>
              c.name.toLowerCase().includes(needle) ||
              (c.description ?? '').toLowerCase().includes(needle),
          )
    const sorted = [...rows]
    if (mineSort === 'name') sorted.sort((a, b) => a.name.localeCompare(b.name))
    else if (mineSort === 'created') sorted.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    else if (mineSort === 'images') sorted.sort((a, b) => b.imageCount - a.imageCount)
    else sorted.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    return sorted
  }, [mineRows, mineSearch, mineSort])
  const personalRows = useMemo(
    () => visibleMineRows.filter((c) => c.categoryId == null),
    [visibleMineRows],
  )
  const courseRows = useMemo(
    () => visibleMineRows.filter((c) => c.categoryId != null),
    [visibleMineRows],
  )
  const renderMineCard = (c: CollectionSummary) => {
    const seg = c.categoryId != null ? categoryPaths.get(c.categoryId) : undefined
    const catPath = seg ? [...seg.ancestors, seg.category] : []
    return (
      <Box key={c.id} sx={{ width: 300, maxWidth: '100%' }}>
        <CollectionCard
          collection={c}
          onOpen={(col) => onOpenCollection(col.id)}
          onEdit={(col) => void openEdit(col)}
          onPickCoverImage={onPickCoverImage}
          onManage={onManageCollection != null ? (col) => onManageCollection(col.id) : undefined}
          // My Collections tiles carry no move action (#2102 follow-up) —
          // filing a personal collection happens in its Edit dialog. Course
          // tiles keep the refile verb.
          onMove={canFileCollections && c.categoryId != null ? onMoveCollection : undefined}
          programs={programs}
          inheritedProgramIds={narrowProgramIds(catPath)}
          groups={groups}
          inheritedGroupIds={narrowGroupIds(catPath)}
          categoryHidden={getCategoryHiddenStateFromPath(catPath).hidden}
          currentUser={currentUser}
          adminAccess={filters.adminAccess || collectionAccess(c)}
        />
        {/* A course collection shows its category path so nothing the
            caller owns is unreachable from here (#2102). */}
        {catPath.length > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
            {catPath.map((cat) => cat.label).join(' › ')}
          </Typography>
        )}
      </Box>
    )
  }
  const viewerFlexSx = {
    display: { md: 'flex' },
    flexDirection: { md: 'column' },
    flex: { md: '1 1 0' },
    minHeight: { md: 0 },
  } as const
  const hasLoadedViewerDetail =
    selectedCollectionId != null && detail != null && detailError == null
  // The list graph fills the page like the detail viewers (#1630 feedback).
  const graphViewActive = selectedCollectionId == null && effectiveView === 'graph'

  let body: ReactNode
  if (selectedCollectionId != null) {
    if (detailLoading && !detail) {
      body = (
        <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
          <CircularProgress aria-label="Loading collection" />
        </Box>
      )
    } else if (detailError) {
      body = (
        <Box data-testid="collection-detail-error">
          <Alert
            severity="error"
            action={
              <Button color="inherit" size="small" onClick={onCloseCollection}>
                Back
              </Button>
            }
          >
            {detailError}
          </Alert>
        </Box>
      )
    } else if (detail && detail.type === 'sequence') {
      body = (
        <Box data-testid="collection-detail" sx={viewerFlexSx}>
          <Box sx={{ flexShrink: 0 }}>
            <CollectionDetailHeader
              collection={detail}
              programs={programs}
              groups={groups}
              categoryPath={detailCategoryPath}
              onNavigateCategory={onNavigateCategory}
              canFile={canFileCollections}
              onEdit={() => void openEdit(detail)}
              onTransfer={() => setTransferTarget(detail)}
              onManage={() => setManageOpen(true)}
              onUpload={
                detailCanHomeUpload && onRequestCollectionUpload != null
                  ? () => onRequestCollectionUpload(detail)
                  : undefined
              }
              onMove={
                detail.categoryId != null && onMoveCollection != null
                  ? () => onMoveCollection(detail)
                  : undefined
              }
              onConvertPersonal={
                detail.categoryId != null && onConvertCollectionToPersonal != null
                  ? () => setPendingConvertPersonal(detail)
                  : undefined
              }
              onConvertCategory={
                detail.type === 'sequence' &&
                detail.categoryId != null &&
                detail.permissions.canEdit &&
                onConvertCollectionToCategory != null
                  ? () => setPendingConvertToCategory(detail)
                  : undefined
              }
              onDeleteCollection={
                detail.permissions.canDelete && onDeleteCollection != null
                  ? () => setPendingDeleteCollection(detail)
                  : undefined
              }
              onToggleHidden={(c) => void handleToggleHidden(c)}
              categoryHidden={detailCategoryHidden}
              thumbnailsVisible={sequenceThumbnails.open}
              onToggleThumbnails={() => sequenceThumbnails.setOpen((open) => !open)}
              currentUser={currentUser}
              accessLevelsEnabled={accessLevelsEnabled}
            />
          </Box>
          <SequenceCollectionViewer
            markersEnabled={markersEnabled}
            collection={detail}
            itemId={selectedCollectionItemId}
            slotId={selectedCollectionSlotId}
            onSelectItem={onSelectCollectionItem}
            onOpenImage={onOpenImage}
            onEditImage={onEditImage}
            onOpenGraph={() => setGraphDialogOpen(true)}
            onOpenCollection={onOpenCollection}
            thumbnailsVisible={sequenceThumbnails.open}
            onOpenBoard={onOpenBoard}
            markersReloadSignal={markersReloadSignal}
            onImageRenewed={(image) => onCollectionImageRenewed(detail.id, image)}
            onError={onViewerError}
            memberInfoNames={memberInfoNames}
            adminAccess={filters.adminAccess || collectionAccess(detail)}
            hidden={detail.hidden || detailCategoryHidden}
            canEditContent={canAnnotateImages ?? false}
            canvasDraftRef={canvasDraftRef}
            homesEnabled={collectionHomesEnabled && currentUser?.role !== 'student'}
          />
        </Box>
      )
    } else if (detail && detail.type === 'synchronized') {
      body = (
        <Box data-testid="collection-detail" sx={viewerFlexSx}>
          <Box sx={{ flexShrink: 0 }}>
            <CollectionDetailHeader
              collection={detail}
              programs={programs}
              groups={groups}
              categoryPath={detailCategoryPath}
              onNavigateCategory={onNavigateCategory}
              canFile={canFileCollections}
              onEdit={() => void openEdit(detail)}
              onTransfer={() => setTransferTarget(detail)}
              onManage={() => setManageOpen(true)}
              onOpenGraph={() => setGraphDialogOpen(true)}
              onMove={
                detail.categoryId != null && onMoveCollection != null
                  ? () => onMoveCollection(detail)
                  : undefined
              }
              onConvertPersonal={
                detail.categoryId != null && onConvertCollectionToPersonal != null
                  ? () => setPendingConvertPersonal(detail)
                  : undefined
              }
              // The endpoint rejects synchronized collections outright —
              // no convert-to-category item on this header at all.
              onConvertCategory={undefined}
              onDeleteCollection={
                detail.permissions.canDelete && onDeleteCollection != null
                  ? () => setPendingDeleteCollection(detail)
                  : undefined
              }
              onToggleHidden={(c) => void handleToggleHidden(c)}
              categoryHidden={detailCategoryHidden}
              syncActionsRef={setSyncActionsEl}
              currentUser={currentUser}
              accessLevelsEnabled={accessLevelsEnabled}
            />
          </Box>
          <SynchronizedCollectionViewer
            markersEnabled={markersEnabled}
            collection={detail}
            onSaveViewport={(viewportState, slotViewports) =>
              slotViewports
                ? onSaveViewport(detail.id, viewportState, slotViewports)
                : onSaveViewport(detail.id, viewportState)
            }
            onOpenImage={onOpenImage}
            onOpenBoard={onOpenBoard}
            markersReloadSignal={markersReloadSignal}
            onImageRenewed={(image) => onCollectionImageRenewed(detail.id, image)}
            onError={onViewerError}
            memberInfoNames={memberInfoNames}
            actionsContainer={syncActionsEl}
            homesEnabled={collectionHomesEnabled}
          />
        </Box>
      )
    } else {
      body = null
    }
  } else {
    // Name, Visibility, Scope and Category are server-side facets for
    // Cards/Table (#1631) — `collections` is already the filtered page.
    // The graph view keeps the full visible set and uses the same facets
    // for highlight only (ancestor-aware, like the old client filter):
    // nodes are never removed.
    const searchQ = filters.q.trim().toLowerCase()
    const visibilityFacet = new Set<CollectionVisibility>(filters.visibility)
    const categoryFacet = new Set<number>(filters.categoryIds)
    const matchesClientFilters = (c: CollectionSummary): boolean => {
      if (visibilityFacet.size > 0 && !visibilityFacet.has(c.visibility)) return false
      if (filters.hidden != null && c.hidden !== filters.hidden) return false
      if (categoryFacet.size > 0) {
        const seg = c.categoryId != null ? categoryPaths.get(c.categoryId) : undefined
        if (!seg) return false
        if (![seg.category, ...seg.ancestors].some((cat) => categoryFacet.has(cat.id))) {
          return false
        }
      }
      if (filters.scope.length > 0 && !filters.scope.includes(collectionScopeKind(c))) return false
      return (
        searchQ === '' ||
        `${c.name} ${c.description ?? ''} ${describeCollectionOwners(c.owners)}`
          .toLowerCase()
          .includes(searchQ)
      )
    }
    const searchHelper =
      effectiveView === 'graph'
        ? 'Highlights matches in the graph; nodes are not removed.'
        : 'Filters by name, description and owner.'
    const hasActiveFilters =
      filters.type !== 'all' ||
      filters.mine ||
      filters.owner !== 'any' ||
      filters.q.trim() !== '' ||
      filters.visibility.length > 0 ||
      filters.hidden != null ||
      filters.categoryIds.length > 0 ||
      filters.scope.length > 0
    const clearAllFilters = () => {
      // Cancel any pending debounce so a stale q commit cannot resurrect
      // it, then reset every facet in one change.
      if (searchDebounce.current != null) clearTimeout(searchDebounce.current)
      searchDebounce.current = undefined
      setSearchText('')
      onFiltersChange({ ...DEFAULT_COLLECTION_FILTERS })
    }
    const setCategoryFacet = (id: number) => {
      const next = filters.categoryIds.includes(id)
        ? filters.categoryIds.filter((c) => c !== id)
        : [...filters.categoryIds, id]
      onFiltersChange({ ...filters, categoryIds: next.sort((a, b) => a - b) })
    }
    const ownerSummaryLabel = filters.mine
      ? 'My collections'
      : filters.owner === 'orphaned'
        ? 'No owner'
        : filters.owner === 'any'
          ? ''
          : describeCollectionOwner(filters.owner)

    // Cards / Table / Graph view toggle (#1629). Under collection homes
    // (#2102) the cards view is the tabbed My Collections sections and the
    // toggle loses its Cards entry — the tab strip is the way back from
    // the staff-only fleet surfaces, so the toggle renders beside the tabs
    // instead of in the header row. The view is intentionally not
    // persisted — the page always loads on Cards while Table/Graph are
    // being evaluated (#1629 follow-up).
    const viewToggle = (
      <ToggleButtonGroup
        size="small"
        exclusive
        value={viewPrefs.view}
        onChange={(_, v: CollectionsView | null) => {
          if (v) setViewPrefs((p) => ({ ...p, view: v }))
        }}
        aria-label="Collections view"
        data-testid="collections-view-toggle"
        sx={graphToggleSx}
      >
        {!homesMode && (
          <ToggleButton value="cards" aria-label="Cards view" sx={viewToggleSx}>
            <ViewModuleIcon fontSize="small" />
            Cards
          </ToggleButton>
        )}
        <ToggleButton value="table" aria-label="Table view" sx={viewToggleSx}>
          <TableRowsIcon fontSize="small" />
          Table
        </ToggleButton>
        <ToggleButton value="graph" aria-label="Graph view" sx={viewToggleSx}>
          <HubIcon fontSize="small" />
          Graph
        </ToggleButton>
      </ToggleButtonGroup>
    )

    body = (
      <>
        <Box
          sx={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            mb: 3,
            flexShrink: 0,
            // Buttons are size="small" (30.75px) — keep the row at the
            // historical 36.5px so the FilterBar position doesn't shift.
            minHeight: 36.5,
          }}
        >
          <Typography variant="h5" component="h1">
            Collections
          </Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5 }}>
            {/* Under collection homes (#2102) the toggle lives beside the
                tab strip below; the legacy layout keeps it in the header. */}
            {!homesMode && viewToggle}
            {effectiveView === 'table' && selectedIds.size > 0 && (
              <Button
                variant="contained"
                color="secondary"
                size="small"
                onClick={() => setBulkEditOpen(true)}
              >
                Bulk Edit ({selectedIds.size} selected)
              </Button>
            )}
            <Tooltip title={typesAtLimit.size === 2 ? COLLECTIONS_AT_CAP_TOOLTIP : ''}>
              <span>
                <Button
                  variant="contained"
                  size="small"
                  startIcon={<LibraryAddIcon />}
                  onClick={openCreate}
                  disabled={typesAtLimit.size === 2}
                >
                  New collection
                </Button>
              </span>
            </Tooltip>
          </Box>
        </Box>

        {/* My Collections / Course Collections tab strip (#2102 follow-up):
            the primary organization of the sections under collection homes,
            replacing the view toggle's Mine entry. The strip stays visible
            on the Table/Graph fleet surfaces — no tab is selected there,
            and picking one returns to the cards sections. Students keep
            their flat grid with no strip. */}
        {homesMode && !isStudent && (
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 1,
              mb: 2,
              flexShrink: 0,
            }}
          >
            <Tabs
              value={effectiveView === 'cards' ? mineTab : false}
              onChange={(_, v: 'my' | 'course') => {
                setMineTab(v)
                // Picking a tab from a fleet surface returns to the sections.
                if (effectiveView !== 'cards') setViewPrefs((p) => ({ ...p, view: 'cards' }))
              }}
              aria-label="Collection sections"
              data-testid="my-collections-tabs"
            >
              <Tab value="my" label="My Collections" />
              <Tab value="course" label="Course Collections" />
            </Tabs>
            {viewToggle}
          </Box>
        )}

        {/* Shared filter bar (#1629): the popover facets feed all three
            views — in Cards/Table every facet is a server-side request
            parameter (#1631); the graph keeps the full set and uses Name,
            Visibility, Scope and Category for highlight only. Under
            collection homes (#2102) the cards view is the My Collections
            sections — structurally scoped to the caller's own collections —
            so the fleet facets only apply to Table/Graph. */}
        {!(homesMode && effectiveView === 'cards') && (
          <FilterBar
            clearAction={
              hasActiveFilters ? (
                <Button
                  size="small"
                  color="secondary"
                  onClick={clearAllFilters}
                  sx={{
                    minWidth: 0,
                    px: 0,
                    fontWeight: 600,
                    textTransform: 'none',
                    whiteSpace: 'nowrap',
                  }}
                >
                  Clear all
                </Button>
              ) : undefined
            }
            summary={
              hasActiveFilters ? (
                <>
                  {filters.type !== 'all' && (
                    <Chip
                      data-testid="filter-chip"
                      label={`Type: ${COLLECTION_TYPE_LABELS[filters.type]}`}
                      size="small"
                      onDelete={() => onFiltersChange({ ...filters, type: 'all' })}
                    />
                  )}
                  {(filters.mine || filters.owner !== 'any') && (
                    <Chip
                      data-testid="filter-chip"
                      label={
                        typeof filters.owner === 'object' && filters.owner.kind === 'user' ? (
                          <>
                            Owner: <UserName name={filters.owner.name} role={filters.owner.role} />
                          </>
                        ) : (
                          `Owner: ${ownerSummaryLabel}`
                        )
                      }
                      size="small"
                      onDelete={() => onFiltersChange({ ...filters, mine: false, owner: 'any' })}
                    />
                  )}
                  {filters.q.trim() !== '' && (
                    <Chip
                      data-testid="filter-chip"
                      label={`Name: ${filters.q}`}
                      size="small"
                      onDelete={() => {
                        setSearchText('')
                        commitSearch('', true)
                      }}
                      sx={{
                        bgcolor: (theme) =>
                          theme.palette.mode === 'dark'
                            ? 'rgba(165, 36, 56, 0.22)'
                            : 'rgba(165, 36, 56, 0.08)',
                        color: 'secondary.main',
                        border: '1px solid',
                        borderColor: 'secondary.main',
                        '& .MuiChip-deleteIcon': { color: 'secondary.main' },
                      }}
                    />
                  )}
                  {filters.categoryIds.map((id) => {
                    const seg = categoryPaths.get(id)
                    const label = seg
                      ? [...seg.ancestors, seg.category].map((cat) => cat.label).join(':')
                      : `Category ${id}`
                    return (
                      <Chip
                        key={`category:${id}`}
                        data-testid="filter-chip"
                        label={`Category: ${label}`}
                        size="small"
                        onDelete={() =>
                          onFiltersChange({
                            ...filters,
                            categoryIds: filters.categoryIds.filter((c) => c !== id),
                          })
                        }
                      />
                    )
                  })}
                  {filters.visibility.map((v) => (
                    <Chip
                      key={`vis:${v}`}
                      data-testid="filter-chip"
                      label={`Visibility: ${ACCESS_LEVEL_LABELS[v]}`}
                      size="small"
                      onDelete={() =>
                        onFiltersChange({
                          ...filters,
                          visibility: filters.visibility.filter((c) => c !== v),
                        })
                      }
                    />
                  ))}
                  {filters.hidden != null && (
                    <Chip
                      key="hidden"
                      data-testid="filter-chip"
                      label={`Hidden: ${filters.hidden ? 'Hidden only' : 'Shown only'}`}
                      size="small"
                      onDelete={() => onFiltersChange({ ...filters, hidden: null })}
                    />
                  )}
                  {filters.scope.map((s) => (
                    <Chip
                      key={`scope:${s}`}
                      data-testid="filter-chip"
                      label={`Scope: ${COLLECTION_SCOPE_LABELS[s]}`}
                      size="small"
                      onDelete={() =>
                        onFiltersChange({
                          ...filters,
                          scope: filters.scope.filter((c) => c !== s),
                        })
                      }
                    />
                  ))}
                </>
              ) : undefined
            }
            actions={
              // Always rendered so the bar keeps the same height in every
              // view — hidden-but-space-reserving outside table view.
              <Button
                size="small"
                startIcon={<ViewColumnIcon fontSize="small" />}
                aria-label="Choose columns"
                aria-hidden={effectiveView !== 'table'}
                tabIndex={effectiveView === 'table' ? undefined : -1}
                sx={effectiveView === 'table' ? undefined : { visibility: 'hidden' }}
                onClick={() => setColumnDialogOpen(true)}
              >
                Choose columns
              </Button>
            }
          >
            <FilterPopoverButton label="Name" activeCount={filters.q.trim() !== '' ? 1 : 0}>
              <FilterTextPanel
                value={searchText}
                onChange={(value) => {
                  setSearchText(value)
                  // An emptied box commits at once — no 300 ms window where
                  // the cleared search still filters server-side.
                  commitSearch(value, value === '')
                }}
                placeholder="Filter by name, description or owner"
                ariaLabel="Filter collections by name"
                helperText={searchHelper}
              />
            </FilterPopoverButton>
            <FilterPopoverButton label="Type" activeCount={filters.type === 'all' ? 0 : 1}>
              <FilterOptionPanel
                multiple={false}
                options={(['sequence', 'synchronized'] as const).map((t) => ({
                  value: t,
                  label: COLLECTION_TYPE_LABELS[t],
                }))}
                selectedValues={filters.type === 'all' ? [] : [filters.type]}
                onChange={(values) =>
                  onFiltersChange({
                    ...filters,
                    type: (values[0] as CollectionType | undefined) ?? 'all',
                  })
                }
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Owner"
              activeCount={filters.mine || filters.owner !== 'any' ? 1 : 0}
              panelWidth={280}
            >
              <FilterOptionPanel
                multiple={false}
                options={ownerFacetOptions.map((o) => ({
                  value: o.value,
                  label: o.label,
                  labelNode: o.labelNode,
                }))}
                selectedValues={ownerSelected}
                onChange={(values) => {
                  const choice = ownerFacetOptions.find((o) => o.value === values[0])
                  if (choice == null) {
                    onFiltersChange({ ...filters, mine: false, owner: 'any' })
                  } else if (choice.filter === 'mine') {
                    onFiltersChange({ ...filters, mine: true, owner: 'any' })
                  } else {
                    onFiltersChange({ ...filters, mine: false, owner: choice.filter })
                  }
                }}
                searchPlaceholder={ownerFacetOptions.length > 6 ? 'Search owners' : undefined}
              />
            </FilterPopoverButton>
            <FilterPopoverButton label="Visibility" activeCount={filters.visibility.length}>
              <FilterOptionPanel
                options={(['private', 'public', 'restricted'] as const).map((v) => ({
                  value: v,
                  label: ACCESS_LEVEL_LABELS[v],
                }))}
                selectedValues={[...filters.visibility]}
                onChange={(values) =>
                  // Sorted so the hook's cache keys stay stable regardless of
                  // click order.
                  onFiltersChange({
                    ...filters,
                    visibility: (values as CollectionVisibility[]).sort(),
                  })
                }
              />
            </FilterPopoverButton>
            {/* The Hidden facet is its own filter (#1982) — hidden is a
              curatorial flag, not a visibility value, and the API reads it
              as the `hidden` query param rather than part of `visibility`. */}
            <FilterPopoverButton label="Hidden" activeCount={filters.hidden != null ? 1 : 0}>
              <FilterOptionPanel
                multiple={false}
                options={[
                  { value: 'hidden', label: 'Hidden only' },
                  { value: 'shown', label: 'Shown only' },
                ]}
                selectedValues={filters.hidden == null ? [] : [filters.hidden ? 'hidden' : 'shown']}
                onChange={(values) =>
                  onFiltersChange({
                    ...filters,
                    hidden: values[0] === 'hidden' ? true : values[0] === 'shown' ? false : null,
                  })
                }
              />
            </FilterPopoverButton>
            {/* Scope splits the student-curated marker from every other
              curator kind — the rows that carry the scope-cluster badge
              vs the ones that don't. */}
            <FilterPopoverButton label="Scope" activeCount={filters.scope.length}>
              <FilterOptionPanel
                options={(['student', 'instructor_admin'] as const).map((s) => ({
                  value: s,
                  label: COLLECTION_SCOPE_LABELS[s],
                }))}
                selectedValues={[...filters.scope]}
                onChange={(values) =>
                  // Sorted so the hook's cache keys stay stable regardless of
                  // click order.
                  onFiltersChange({
                    ...filters,
                    scope: (values as CollectionScopeKind[]).sort(),
                  })
                }
              />
            </FilterPopoverButton>
            <FilterPopoverButton
              label="Category"
              activeCount={filters.categoryIds.length}
              panelWidth={300}
            >
              <Box sx={{ maxHeight: 320, overflow: 'auto' }}>
                <CategoryFilterTreePanel
                  categories={categories}
                  selectedIds={new Set(filters.categoryIds)}
                  onToggle={setCategoryFacet}
                />
              </Box>
            </FilterPopoverButton>
            {accessLevelsEnabled === true && currentUser?.role === 'admin' && (
              <Chip
                size="small"
                sx={{ px: 0.5 }}
                label="Admin view"
                title="Admin view-all — collections owned privately by others become visible"
                variant={filters.adminAccess ? 'filled' : 'outlined'}
                color={filters.adminAccess ? 'primary' : 'default'}
                aria-pressed={filters.adminAccess}
                onClick={() => onFiltersChange({ ...filters, adminAccess: !filters.adminAccess })}
              />
            )}
          </FilterBar>
        )}

        {/* A fleet-list error matters only where the fleet list is the
            content — in the My Collections sections (#2102) the feed comes
            from `myCollections` and reports its own error. */}
        {error && !(homesMode && effectiveView === 'cards') ? (
          <Alert severity="error">{error}</Alert>
        ) : (
          <>
            {homesMode && effectiveView === 'cards' ? (
              <>
                {/* My Collections sections (#2102): the caller's own
                    collections in personal/course sections; search and sort
                    run client-side over the unpaged feed. */}
                <Box
                  sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1.5, mb: 2 }}
                >
                  <TextField
                    size="small"
                    value={mineSearch}
                    onChange={(e) => setMineSearch(e.target.value)}
                    placeholder="Search my collections"
                    slotProps={{
                      htmlInput: { 'aria-label': 'Search my collections' },
                      input: {
                        startAdornment: (
                          <InputAdornment position="start">
                            <SearchIcon fontSize="small" />
                          </InputAdornment>
                        ),
                      },
                    }}
                    sx={{ minWidth: 220 }}
                  />
                  <TextField
                    select
                    size="small"
                    value={mineSort}
                    onChange={(e) => setMineSort(e.target.value as typeof mineSort)}
                    slotProps={{
                      select: {
                        SelectDisplayProps: {
                          'aria-label': 'Sort my collections',
                        } as object,
                      },
                    }}
                    sx={{ minWidth: 170 }}
                  >
                    <MenuItem value="updated">Recently updated</MenuItem>
                    <MenuItem value="name">Name (A–Z)</MenuItem>
                    <MenuItem value="created">Newest first</MenuItem>
                    <MenuItem value="images">Most images</MenuItem>
                  </TextField>
                </Box>
                {myCollections == null ? (
                  <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
                    <CircularProgress aria-label="Loading collections" />
                  </Box>
                ) : myCollectionsError ? (
                  <Alert severity="error">
                    Your collections could not be loaded. Try reloading the page.
                  </Alert>
                ) : visibleMineRows.length === 0 ? (
                  <Box
                    data-testid="collections-empty"
                    sx={{ textAlign: 'center', color: 'text.secondary', mt: 8 }}
                  >
                    <CollectionsIcon sx={{ fontSize: 56, opacity: 0.5 }} />
                    <Typography variant="h6" sx={{ mt: 1 }}>
                      {mineSearch.trim() !== '' ? 'No matching collections' : 'No collections yet'}
                    </Typography>
                    <Typography variant="body2" sx={{ mt: 0.5 }}>
                      {mineSearch.trim() !== '' ? (
                        'No collections match your search.'
                      ) : (
                        <>
                          <Link
                            component="button"
                            variant="body2"
                            underline="hover"
                            onClick={openCreate}
                            sx={{ verticalAlign: 'baseline' }}
                          >
                            Create a collection
                          </Link>{' '}
                          to group images for side-by-side comparison or a guided sequence.
                        </>
                      )}
                    </Typography>
                  </Box>
                ) : isStudent ? (
                  // Students see one flat grid — filing is curatorial, so
                  // everything they own is effectively personal (#2102).
                  <Box
                    data-testid="my-collections-grid"
                    sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}
                  >
                    {visibleMineRows.map(renderMineCard)}
                  </Box>
                ) : mineTab === 'my' ? (
                  // My Collections tab — the personal (unfiled) grid.
                  personalRows.length === 0 ? (
                    <Typography color="text.secondary">No personal collections yet.</Typography>
                  ) : (
                    <Box
                      data-testid="my-collections-personal-grid"
                      sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}
                    >
                      {personalRows.map(renderMineCard)}
                    </Box>
                  )
                ) : // Course Collections tab — the filed grid, each card
                // captioned with its category path.
                courseRows.length === 0 ? (
                  <Typography color="text.secondary">No course collections you own yet.</Typography>
                ) : (
                  <Box
                    data-testid="my-collections-courses-grid"
                    sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}
                  >
                    {courseRows.map(renderMineCard)}
                  </Box>
                )}
              </>
            ) : (
              <>
                {collections.length === 0 && (loading || total > 0) && effectiveView !== 'graph' ? (
                  <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
                    <CircularProgress aria-label="Loading collections" />
                  </Box>
                ) : collections.length === 0 && effectiveView !== 'graph' ? (
                  <Box
                    data-testid="collections-empty"
                    sx={{ textAlign: 'center', color: 'text.secondary', mt: 8 }}
                  >
                    <CollectionsIcon sx={{ fontSize: 56, opacity: 0.5 }} />
                    <Typography variant="h6" sx={{ mt: 1 }}>
                      {hasActiveFilters ? 'No matching collections' : 'No collections yet'}
                    </Typography>
                    <Typography variant="body2" sx={{ mt: 0.5 }}>
                      {hasActiveFilters ? (
                        'No collections match the current filters.'
                      ) : (
                        <>
                          <Link
                            component="button"
                            variant="body2"
                            underline="hover"
                            onClick={openCreate}
                            sx={{ verticalAlign: 'baseline' }}
                          >
                            Create a collection
                          </Link>{' '}
                          to group images for side-by-side comparison or a guided sequence.
                        </>
                      )}
                    </Typography>
                  </Box>
                ) : null}
                {effectiveView === 'cards' && collections.length > 0 && (
                  <Box
                    data-testid="collections-grid"
                    sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}
                  >
                    {collections.map((c) => {
                      const seg = c.categoryId != null ? categoryPaths.get(c.categoryId) : undefined
                      const catPath = seg ? [...seg.ancestors, seg.category] : []
                      return (
                        <Box key={c.id} sx={{ width: 300, maxWidth: '100%' }}>
                          <CollectionCard
                            collection={c}
                            onOpen={(col) => onOpenCollection(col.id)}
                            onEdit={(col) => void openEdit(col)}
                            onPickCoverImage={onPickCoverImage}
                            onMove={canFileCollections ? onMoveCollection : undefined}
                            programs={programs}
                            inheritedProgramIds={narrowProgramIds(catPath)}
                            groups={groups}
                            inheritedGroupIds={narrowGroupIds(catPath)}
                            categoryHidden={getCategoryHiddenStateFromPath(catPath).hidden}
                            currentUser={currentUser}
                            adminAccess={filters.adminAccess || collectionAccess(c)}
                          />
                        </Box>
                      )
                    })}
                  </Box>
                )}
                {/* Cards/Table share the server-side page controls (#1631):
                the table renders its own footer; Cards gets the same
                TablePagination under the grid. It stays mounted while a
                page reloads so the footer doesn't blink between pages. */}
                {effectiveView === 'cards' && (collections.length > 0 || loading || total > 0) && (
                  <TablePagination
                    component="div"
                    count={total}
                    page={page}
                    onPageChange={(_, p) => onPageChange(p)}
                    rowsPerPage={pageSize}
                    onRowsPerPageChange={(e) =>
                      onPageSizeChange(Number.parseInt(e.target.value, 10))
                    }
                    rowsPerPageOptions={[...ROWS_PER_PAGE_OPTIONS]}
                  />
                )}
                {effectiveView === 'table' && (collections.length > 0 || total > 0) && (
                  // Stay mounted (hidden) while an empty page waits for the
                  // hook's step-back reload so the table doesn't flash away.
                  <Box sx={{ display: collections.length > 0 ? undefined : 'none' }}>
                    <CollectionsTable
                      collections={collections}
                      categoryPaths={categoryPaths}
                      currentUser={currentUser}
                      onOpenCollection={onOpenCollection}
                      renewCoverThumb={renewCoverThumb}
                      columns={orderedVisibleColumns}
                      programs={programs}
                      groups={groups}
                      onNavigateCategory={onNavigateCategory}
                      onEdit={(c) => void openEdit(c)}
                      onManageOwners={setTransferTarget}
                      onToggleHidden={handleToggleHidden}
                      onError={onViewerError}
                      selected={selectedIds}
                      onSelectedChange={onBulkUpdate || onBulkDelete ? mergeSelected : undefined}
                      sortKey={sort.key}
                      sortDir={sort.direction}
                      onSortChange={(key, direction) => onSortChange({ key, direction })}
                      page={page}
                      rowsPerPage={pageSize}
                      total={total}
                      onPageChange={onPageChange}
                      onRowsPerPageChange={onPageSizeChange}
                    />
                  </Box>
                )}
              </>
            )}
            {/* Graph state (positions, zoom, selection) survives view
                switches and collection round-trips: the canvas stays mounted
                (hidden) once a model exists; positions ride on the model and
                the transform lives for the component's mount (#1627, #1636).
                Order-3 isolated categories render even with zero
                collections, so the graph branch bypasses the empty state. */}
            {/* Graph section fills the remaining page height in graph
                view (#1630 feedback); hidden-but-mounted otherwise so the
                canvas keeps its positions and transform. */}
            <Box
              data-testid="collections-graph-section"
              sx={{
                display: effectiveView === 'graph' ? 'flex' : 'none',
                flexDirection: 'column',
                flex: '1 1 0',
                minHeight: 0,
              }}
            >
              {graphError && (
                <Alert severity="error" sx={{ mb: 1, flexShrink: 0 }}>
                  {graphError}
                </Alert>
              )}
              {!graphModel && !graphError && (
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'center',
                    alignItems: 'center',
                    flex: '1 1 0',
                  }}
                >
                  <CircularProgress aria-label="Loading collections graph" />
                </Box>
              )}
              {graphModel && (
                <CollectionsGraph
                  model={graphModel}
                  onOpenCollection={onOpenCollection}
                  onOpenImage={onOpenImageById}
                  onOpenCategory={openCategoryById}
                  searchQuery={filters.q}
                  matchesSearch={(id) => {
                    const c = collections.find((r) => r.id === id)
                    return c != null && matchesClientFilters(c)
                  }}
                  filterActive={
                    filters.visibility.length > 0 ||
                    filters.categoryIds.length > 0 ||
                    filters.scope.length > 0
                  }
                  tooltipInfo={graphTooltipInfo}
                  overlay={
                    <>
                      {/* Order toggle — 1st / 2nd / 3rd (#1627); Shared only
                          needs 2nd order. */}
                      <ToggleButtonGroup
                        size="small"
                        exclusive
                        value={viewPrefs.order}
                        onChange={(_, v: CollectionsGraphOrder | null) => {
                          if (v) setViewPrefs((p) => ({ ...p, order: v }))
                        }}
                        aria-label="Graph order"
                        data-testid="graph-order-toggle"
                        sx={graphToggleSx}
                      >
                        <Tooltip title="Collections">
                          <ToggleButton value={1} aria-label="1st order">
                            1st
                          </ToggleButton>
                        </Tooltip>
                        <Tooltip title="+ images">
                          <ToggleButton value={2} aria-label="2nd order">
                            2nd
                          </ToggleButton>
                        </Tooltip>
                        <Tooltip title="+ categories">
                          <ToggleButton value={3} aria-label="3rd order">
                            3rd
                          </ToggleButton>
                        </Tooltip>
                      </ToggleButtonGroup>
                      <ToggleButton
                        size="small"
                        value="sharedOnly"
                        selected={viewPrefs.sharedOnly}
                        disabled={viewPrefs.order === 1}
                        onChange={() => setViewPrefs((p) => ({ ...p, sharedOnly: !p.sharedOnly }))}
                        aria-label="Shared only"
                        data-testid="graph-shared-only"
                        sx={graphToggleSx}
                      >
                        Shared only
                      </ToggleButton>
                    </>
                  }
                />
              )}
            </Box>
          </>
        )}
      </>
    )
  }

  return (
    <Box
      data-testid="collections-page"
      sx={hasLoadedViewerDetail || graphViewActive ? viewerFlexSx : undefined}
    >
      {editLoadError && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setEditLoadError(null)}>
          {editLoadError}
        </Alert>
      )}
      {body}

      <ColumnVisibilityDialog
        open={columnDialogOpen}
        title="Choose columns"
        columns={orderedColumnOptions}
        visibleColumns={visibleColumns}
        minimumVisibleColumns={1}
        onClose={() => setColumnDialogOpen(false)}
        onToggleColumn={toggleColumn}
        onReorderColumns={setColumnOrder}
      />

      <CollectionEditDialog
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        collection={editing}
        defaultType={filters.type === 'all' ? 'sequence' : filters.type}
        typesAtLimit={typesAtLimit}
        accessLevelsEnabled={accessLevelsEnabled}
        collectionHomesEnabled={collectionHomesEnabled}
        programs={programs}
        groups={groups}
        onSave={handleSave}
        onDelete={editing?.permissions.canDelete ? deleteFromDialog : undefined}
        categories={categories}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleCategoryVisibility}
        onViewCollection={
          editing && editing.id !== selectedCollectionId
            ? () => {
                setEditorOpen(false)
                onOpenCollection(editing.id)
              }
            : undefined
        }
      />

      {/* The Manage dialog stages membership edits locally (#1567); Done
          commits them through one whole-replace PUT — only then does the
          detail behind it change. */}
      <CollectionManageDialog
        markersEnabled={markersEnabled}
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        collection={detail}
        onSaveMembers={(imageIds, members) =>
          detail
            ? members
              ? onReorderImages(detail.id, imageIds, members)
              : onReorderImages(detail.id, imageIds)
            : Promise.resolve()
        }
        onAddImages={
          detail && onRequestCollectionImageSearch
            ? (stageAdd) => onRequestCollectionImageSearch(detail, stageAdd)
            : undefined
        }
        collectionHomesEnabled={collectionHomesEnabled}
        onUploadImages={
          detailCanHomeUpload && onRequestCollectionUpload != null && detail != null
            ? () => onRequestCollectionUpload(detail)
            : undefined
        }
        onMoveImage={collectionHomesEnabled && canWriteImages ? handleDialogMoveImage : undefined}
        onDeleteImage={
          collectionHomesEnabled && canWriteImages ? handleDialogDeleteImage : undefined
        }
        fetchImageLinks={collectionHomesEnabled ? fetchDialogImageLinks : undefined}
        categories={categories}
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleCategoryVisibility}
        onImageRenewed={(image) => detail && onCollectionImageRenewed(detail.id, image)}
        onError={onViewerError}
        adminAccess={detail != null && (filters.adminAccess || collectionAccess(detail))}
      />

      {/* Graph View dialog (#1630) — local perspective graph; its stack is
          dialog-local so the page URL never changes while navigating. */}
      <CollectionGraphDialog
        open={graphDialogOpen && detail != null}
        collectionId={detail?.id ?? 0}
        collectionName={detail?.name ?? ''}
        categoryPaths={categoryPaths}
        adminAccess={filters.adminAccess || (detail != null && collectionAccess(detail))}
        onClose={() => setGraphDialogOpen(false)}
        onOpenImage={onOpenImageById ?? (() => undefined)}
        onOpenCategory={openCategoryById}
        onOpenCollection={(id) => {
          setGraphDialogOpen(false)
          onOpenCollection(id)
        }}
      />

      {/* Bulk edit (#1578) — curator fields for admin/instructor; delete
          requires single-delete authority on every selected row. */}
      <BulkEditCollectionsDialog
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        onSave={async (data) => {
          if (!onBulkUpdate) return
          // A 404-pruned selection can empty between renders — never send
          // an empty bulk request.
          if (selectedIds.size === 0) {
            setBulkEditOpen(false)
            return
          }
          try {
            await onBulkUpdate([...selectedIds], data, selectedRows)
          } catch (err) {
            throw await pruneMissingSelection(err)
          }
          setBulkEditOpen(false)
          setSelectedRowsMap(new Map())
        }}
        onDelete={async () => {
          if (!onBulkDelete) return
          if (selectedIds.size === 0) {
            setBulkEditOpen(false)
            return
          }
          try {
            await onBulkDelete([...selectedIds])
          } catch (err) {
            throw await pruneMissingSelection(err)
          }
          setBulkEditOpen(false)
          setSelectedRowsMap(new Map())
        }}
        categories={categories}
        selectedCount={selectedIds.size}
        privateSelectedCount={selectedRows.filter((c) => c.visibility === 'private').length}
        canCurate={canFileCollections}
        canDeleteAll={selectedRows.length > 0 && selectedRows.every((c) => c.permissions.canDelete)}
        allCategoryHidden={
          selectedRows.length > 0 &&
          selectedRows.every((c) => {
            const seg = c.categoryId != null ? categoryPaths.get(c.categoryId) : undefined
            return (
              seg != null && getCategoryHiddenStateFromPath([...seg.ancestors, seg.category]).hidden
            )
          })
        }
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleCategoryVisibility}
      />

      <CollectionOwnersDialog
        open={transferTarget != null}
        onClose={() => setTransferTarget(null)}
        collection={transferTarget}
        programs={programs}
        onSaveOwners={onSaveOwners}
        onTransfer={onTransfer}
      />

      {/* Header ⋮ structure verbs (#2139) — the shared confirms self-fetch
          their impact; App's handlers land the open detail correctly after
          convert/delete (#2123). Conditional mount gives each opening a
          fresh preflight — a same-subject reopen can never confirm on the
          previous run's stale impact (devin-review). */}
      {pendingConvertPersonal != null && (
        <ConvertToPersonalCollectionDialog
          collection={pendingConvertPersonal}
          onCancel={() => setPendingConvertPersonal(null)}
          onConfirm={() => {
            const col = pendingConvertPersonal
            setPendingConvertPersonal(null)
            if (col) void onConvertCollectionToPersonal?.(col)
          }}
        />
      )}
      {pendingConvertToCategory != null && (
        <ConvertToCategoryDialog
          collection={pendingConvertToCategory}
          onCancel={() => setPendingConvertToCategory(null)}
          onConfirm={() => {
            const col = pendingConvertToCategory
            setPendingConvertToCategory(null)
            if (col) void onConvertCollectionToCategory?.(col)
          }}
        />
      )}
      {pendingDeleteCollection != null && (
        <DeleteCollectionDialog
          collection={pendingDeleteCollection}
          onCancel={() => setPendingDeleteCollection(null)}
          onConfirm={() => {
            const col = pendingDeleteCollection
            setPendingDeleteCollection(null)
            if (col) void onDeleteCollection?.(col)
          }}
        />
      )}

      <ShowItemConfirmDialog
        open={showConfirm != null}
        item="collection"
        visibility={showConfirm?.visibility ?? 'public'}
        programIds={showConfirm?.programIds ?? []}
        groupIds={showConfirm?.groupIds ?? []}
        programs={programs}
        groups={groups}
        busy={togglingHidden}
        onConfirm={() => {
          const target = showConfirm
          setShowConfirm(null)
          if (target) void applyToggleHidden(target)
        }}
        onCancel={() => setShowConfirm(null)}
      />
    </Box>
  )
}
