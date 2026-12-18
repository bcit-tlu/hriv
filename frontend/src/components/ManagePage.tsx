import { Fragment, useEffect, useState, useCallback, useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Paper from '@mui/material/Paper'
import Switch from '@mui/material/Switch'
import Table from '@mui/material/Table'
import TableBody from '@mui/material/TableBody'
import TableCell from '@mui/material/TableCell'
import TableContainer from '@mui/material/TableContainer'
import TableHead from '@mui/material/TableHead'
import TablePagination from '@mui/material/TablePagination'
import TableRow from '@mui/material/TableRow'
import TableSortLabel from '@mui/material/TableSortLabel'
import Tooltip from '@mui/material/Tooltip'
import Chip from '@mui/material/Chip'
import Typography from '@mui/material/Typography'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import CheckCircleIcon from '@mui/icons-material/CheckCircle'
import DeleteIcon from '@mui/icons-material/Delete'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import InfoIcon from '@mui/icons-material/Info'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import VisibilityIcon from '@mui/icons-material/Visibility'
import ViewColumnIcon from '@mui/icons-material/ViewColumn'
import {
  fetchImages,
  fetchImageCollectionsMap,
  fetchLinkedElsewhere,
  updateImage,
  deleteImage,
  replaceImage,
  bulkUpdateImages,
  bulkDeleteImages,
  userMessage,
} from '../api'
import type { ApiBulkImportJob, ApiImage, ApiImageCollectionRef } from '../api'
import { invalidateMovedImageScopes, tileOrderingCoordinator } from '../tileOrdering'
import type { Category, Group, Program } from '../types'
import { splitDirectAncestorGroupIds, splitDirectAncestorProgramIds } from '../categoryUtils'
import { formatFileSize, formatRelativeTime } from '../formatUtils'
import { getVisibilityColors } from '../theme'
import { getInheritedRestrictionSx } from '../restrictionStyles'
import { getCategoryHiddenStateFromPath } from '../treeUtils'
import { ROWS_PER_PAGE_OPTIONS, useRowsPerPagePreference } from '../useRowsPerPagePreference'
import { useTableColumnPreferences } from '../useTableColumnPreferences'
import { useColorMode } from '../useColorMode'
import BulkEditImagesModal from './BulkEditImagesModal'
import CollectionLink from './CollectionLink'
import ColumnVisibilityDialog, { type ColumnVisibilityOption } from './ColumnVisibilityDialog'
import FailedUploadsDialog from './FailedUploadsDialog'
import EditImageModal from './EditImageModal'
import type { ImageFormData, ReplaceImageData } from './EditImageModal'
import FilterBar from './FilterBar'
import CategoryBreadcrumb, { buildCategoryPaths } from './CategoryBreadcrumb'
import CategoryFilterTreePanel from './CategoryFilterTreePanel'
import FilterOptionPanel from './FilterOptionPanel'
import FilterPopoverButton, { filterSurfaceBg } from './FilterPopoverButton'
import FilterTextPanel from './FilterTextPanel'
import MoveImageDialog from './MoveImageDialog'
import type { PickerDestination } from './categoryOptionUtils'
import NoteDisplay from './NoteDisplay'
import RenewingThumbnail from './RenewingThumbnail'
import UploadImageModal from './UploadImageModal'
import { mergeRenewedApiImageUrls } from '../tileTokenRenewal'
import { objectiveFromMetadata, objectiveLabel } from '../measurementUnits'
import {
  getFilterTerms,
  hasFilterTerms,
  matchesTextFilter,
  removeFilterTerm,
} from '../tableFilterUtils'
import {
  getStoredIntSet,
  getStoredTextFilters,
  loadStoredTableFilters,
  useTableFilterPreferences,
} from '../useTableFilterPreferences'

type SortableColumn =
  | 'id'
  | 'name'
  | 'category'
  | 'copyright'
  | 'description'
  | 'instructor_note'
  | 'program'
  | 'group'
  | 'collections'
  | 'active'
  | 'updated_at'
  | 'created_at'
  | 'uploaded_by'
  | 'dimensions'
  | 'file_size'
  | 'annotations'
type SortDirection = 'asc' | 'desc'
type ManageTableColumn =
  | 'thumbnail'
  | 'id'
  | 'name'
  | 'category'
  | 'copyright'
  | 'description'
  | 'instructor_note'
  | 'program'
  | 'group'
  | 'collections'
  | 'active'
  | 'updated_at'
  | 'created_at'
  | 'uploaded_by'
  | 'dimensions'
  | 'file_size'
  | 'measurement'
  | 'objective'
  | 'annotations'

const MANAGE_COLUMN_OPTIONS: readonly ColumnVisibilityOption<ManageTableColumn>[] = [
  { key: 'thumbnail', label: 'Thumbnail' },
  { key: 'id', label: 'ID' },
  { key: 'name', label: 'Name' },
  { key: 'category', label: 'Category' },
  { key: 'copyright', label: 'Copyright' },
  { key: 'description', label: 'Description' },
  { key: 'instructor_note', label: 'Instructor note' },
  { key: 'program', label: 'Program' },
  { key: 'group', label: 'Groups' },
  { key: 'collections', label: 'Collections' },
  { key: 'active', label: 'Visibility' },
  { key: 'updated_at', label: 'Modified' },
  { key: 'created_at', label: 'Created' },
  { key: 'uploaded_by', label: 'Uploaded by' },
  { key: 'dimensions', label: 'Dimensions' },
  { key: 'file_size', label: 'File Size' },
  { key: 'measurement', label: 'Measurement' },
  { key: 'objective', label: 'Objective' },
  { key: 'annotations', label: 'Annotations' },
]

const MANAGE_DEFAULT_VISIBLE_COLUMNS: readonly ManageTableColumn[] = [
  'thumbnail',
  'name',
  'category',
  'group',
  'active',
  'updated_at',
]
const MANAGE_ALL_COLUMNS: readonly ManageTableColumn[] = MANAGE_COLUMN_OPTIONS.map(
  (column) => column.key,
)

const MANAGE_COLUMN_FILTER_KEYS: Partial<Record<ManageTableColumn, string>> = {
  id: 'id',
  name: 'name',
  copyright: 'copyright',
  description: 'description',
  instructor_note: 'instructor_note',
}

function hasCanvasAnnotations(img: ApiImage): boolean {
  return (
    Array.isArray(img.metadata_extra?.canvas_annotations) &&
    img.metadata_extra.canvas_annotations.length > 0
  )
}

/** Up to three collection names, then a remainder count folding in the
 * unviewable ones — mirrors `linkedElsewhereSummary` (#2101 warnings). */
function formatLinkingCollections(names: string[], hiddenCount = 0): string {
  const shown = names.slice(0, 3)
  const remainder = names.length - shown.length + hiddenCount
  if (shown.length === 0) return `${remainder} other collection${remainder === 1 ? '' : 's'}`
  let text = shown.join(', ')
  if (remainder > 0) text += `, and ${remainder} more`
  return text
}

type ManageStoredFilters = {
  text?: Record<string, unknown>
  programs?: unknown[]
  groups?: unknown[]
  collections?: unknown[]
  visibility?: unknown[]
  categories?: unknown[]
  homeCollections?: unknown[]
}

function getStoredVisibilityFilters(
  storedFilters: ManageStoredFilters | null,
): Set<VisibilityFilterValue> {
  const visibility = storedFilters?.visibility
  if (!Array.isArray(visibility)) return new Set()
  return new Set(
    visibility.filter(
      (value): value is VisibilityFilterValue => value === 'active' || value === 'inactive',
    ),
  )
}

function buildManageFilterSnapshot(
  filters: Record<string, string>,
  selectedPrograms: Set<number>,
  selectedGroups: Set<number>,
  selectedCollections: Set<number>,
  selectedVisibility: Set<VisibilityFilterValue>,
  selectedCategories: Set<number>,
  selectedHomeCollections: Set<number>,
) {
  return {
    text: filters,
    programs: [...selectedPrograms],
    groups: [...selectedGroups],
    collections: [...selectedCollections],
    visibility: [...selectedVisibility],
    categories: [...selectedCategories],
    homeCollections: [...selectedHomeCollections],
  }
}

type VisibilityFilterValue = 'active' | 'inactive'

interface ManagePageProps {
  categories: Category[]
  programs: Program[]
  groups?: Group[]
  /** COLLECTIONS_ENABLED — gates the opt-in Collections column (#1586). */
  collectionsEnabled?: boolean
  /** Collection homes (epic #2091, #2098) — the shared destination
   *  picker lists home-capable collections as destinations. */
  collectionHomesEnabled?: boolean
  imagesVersion?: number
  /** Drop the matching failure notification when a failed upload is dismissed. */
  onDismissFailedUpload?: (sourceImageId: number) => void
  onViewImage?: (image: ApiImage) => void
  onOpenCollection?: (id: number) => void
  onImageRenewed?: (image: ApiImage) => void
  onNavigateCategory?: (categoryPath: Category[]) => void
  onCategoriesChanged?: () => void
  onError?: (message: string) => void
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
  onToggleVisibility?: (categoryId: number) => Promise<void>
  onReplaceImage?: (sourceImageId: number, filename: string, fileSize: number) => void
  onProcessingStarted?: (
    sourceImageId: number,
    filename: string,
    fileSize: number,
    uploadId: number,
    collectionId?: number,
  ) => void
  onUploadStarted?: (uploadId: number, filename: string, fileSize: number) => void
  onUploadProgress?: (uploadId: number, fraction: number) => void
  onBulkImportStarted?: (
    job: ApiBulkImportJob,
    filename: string,
    fileSize: number,
    uploadId: number,
  ) => void
  onUploadFailed?: (uploadId: number, error: string) => void
  onUploadOpenChange?: (isOpen: boolean) => void
  onSearchProgram?: (programName: string) => void
  initialProgramFilter?: string
  onInitialProgramFilterConsumed?: () => void
}

export default function ManagePage({
  categories,
  programs,
  groups = [],
  collectionsEnabled = false,
  collectionHomesEnabled = false,
  imagesVersion,
  onDismissFailedUpload,
  onViewImage,
  onOpenCollection,
  onImageRenewed,
  onNavigateCategory,
  onCategoriesChanged,
  onError,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  onReplaceImage,
  onProcessingStarted,
  onUploadStarted,
  onUploadProgress,
  onBulkImportStarted,
  onUploadFailed,
  onUploadOpenChange,
  onSearchProgram,
  initialProgramFilter,
  onInitialProgramFilterConsumed,
}: ManagePageProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)
  const [images, setImages] = useState<ApiImage[]>([])
  const [loading, setLoading] = useState(true)
  const [selected, setSelected] = useState<Set<number>>(new Set())

  // Sort state
  const [sortColumn, setSortColumn] = useState<SortableColumn>('id')
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc')

  const storedFilters = useMemo(
    () => loadStoredTableFilters<ManageStoredFilters>('manage-images'),
    [],
  )
  // Filter state seeds synchronously from storage unless navigation wins.
  const [filters, setFilters] = useState<Record<string, string>>(() => {
    const next = getStoredTextFilters(storedFilters)
    delete next.category
    return next
  })
  const [selectedPrograms, setSelectedPrograms] = useState<Set<number>>(() =>
    initialProgramFilter ? new Set<number>() : getStoredIntSet(storedFilters, 'programs'),
  )
  const [selectedGroups, setSelectedGroups] = useState<Set<number>>(() =>
    getStoredIntSet(storedFilters, 'groups'),
  )
  // A disabled feature keeps the Collection facet inert: a restored
  // selection would filter rows against a membership map that never
  // loads, emptying the table with no visible facet to clear (#1698).
  const [selectedCollections, setSelectedCollections] = useState<Set<number>>(() =>
    collectionsEnabled ? getStoredIntSet(storedFilters, 'collections') : new Set<number>(),
  )
  const [selectedVisibility, setSelectedVisibility] = useState<Set<VisibilityFilterValue>>(() =>
    getStoredVisibilityFilters(storedFilters),
  )
  const [selectedCategories, setSelectedCategories] = useState<Set<number>>(() =>
    getStoredIntSet(storedFilters, 'categories'),
  )
  // Location filter's collection facet (#2101): collections images are
  // HOMED in. Same inert-when-disabled rule as the Collection facet — a
  // restored selection must never filter rows against a flag-off table.
  const [selectedHomeCollections, setSelectedHomeCollections] = useState<Set<number>>(() =>
    collectionHomesEnabled ? getStoredIntSet(storedFilters, 'homeCollections') : new Set<number>(),
  )
  const hasActiveFilters =
    Object.values(filters).some((v) => hasFilterTerms(v)) ||
    selectedPrograms.size > 0 ||
    selectedGroups.size > 0 ||
    selectedCollections.size > 0 ||
    selectedVisibility.size > 0 ||
    selectedCategories.size > 0 ||
    selectedHomeCollections.size > 0

  const categoryPaths = useMemo(() => buildCategoryPaths(categories), [categories])
  const collectionCategoryIds = useMemo(() => {
    const ids = new Map<number, number>()
    for (const { category } of categoryPaths.values()) {
      for (const collection of category.collections) ids.set(collection.id, category.id)
    }
    return ids
  }, [categoryPaths])

  // Edit modal state
  const [editOpen, setEditOpen] = useState(false)
  const [editingImage, setEditingImage] = useState<ApiImage | null>(null)

  // Bulk edit modal state
  const [bulkEditOpen, setBulkEditOpen] = useState(false)

  // Upload modal state
  const [uploadOpen, setUploadOpen] = useState(false)

  // Notify parent when upload modal open state changes (#409)
  useEffect(() => {
    onUploadOpenChange?.(uploadOpen)
  }, [uploadOpen, onUploadOpenChange])

  // Replace-image abort controller and progress
  const replaceAbortRef = useRef<AbortController | null>(null)
  const [replaceProgress, setReplaceProgress] = useState<number | undefined>(undefined)

  // Move modal state
  const [moveOpen, setMoveOpen] = useState(false)
  const [movingImage, setMovingImage] = useState<ApiImage | null>(null)

  const [columnDialogOpen, setColumnDialogOpen] = useState(false)
  const [failedUploadsOpen, setFailedUploadsOpen] = useState(false)
  // The Collections column is gated by the feature flag: outside the known
  // set it drops out of visibility, order, and the chooser entirely.
  const allColumns = useMemo<readonly ManageTableColumn[]>(
    () =>
      collectionsEnabled
        ? MANAGE_ALL_COLUMNS
        : MANAGE_ALL_COLUMNS.filter((column) => column !== 'collections'),
    [collectionsEnabled],
  )
  const { visibleColumns, setColumnVisible, columnOrder, orderedVisibleColumns, setColumnOrder } =
    useTableColumnPreferences<ManageTableColumn>({
      tableKey: 'manage-images',
      allColumns,
      defaultVisibleColumns: MANAGE_DEFAULT_VISIBLE_COLUMNS,
    })
  const visibleColumnCount = useMemo(
    () => allColumns.filter((column) => visibleColumns[column]).length,
    [allColumns, visibleColumns],
  )
  // Dialog options follow the persisted column order (#1577) so drag
  // reordering in the chooser matches the rendered table order.
  const collectionColumnLabel = collectionHomesEnabled ? 'Linked Collections' : 'Collections'
  const collectionFilterLabel = collectionHomesEnabled ? 'Linked Collection' : 'Collection'
  const orderedColumnOptions = useMemo(() => {
    const byKey = new Map(MANAGE_COLUMN_OPTIONS.map((option) => [option.key, option]))
    return (
      columnOrder
        .map((key) => byKey.get(key))
        .filter((option): option is ColumnVisibilityOption<ManageTableColumn> => option != null)
        // Keep the chooser in sync with the Location and Linked Collections headers.
        .map((option) => {
          if (!collectionHomesEnabled) return option
          if (option.key === 'category') return { ...option, label: 'Location' }
          if (option.key === 'collections') return { ...option, label: collectionColumnLabel }
          return option
        })
    )
  }, [columnOrder, collectionHomesEnabled, collectionColumnLabel])

  // Pagination state (rows-per-page persists per user via localStorage)
  const [rowsPerPage, setRowsPerPage] = useRowsPerPagePreference('manage-images')
  const [currentPage, setCurrentPage] = useState(0)

  // Apply initial program filter from external navigation (e.g. search)
  const [prevInitialProgramFilter, setPrevInitialProgramFilter] = useState<string | undefined>(
    undefined,
  )
  if (initialProgramFilter !== prevInitialProgramFilter) {
    setPrevInitialProgramFilter(initialProgramFilter)
    if (initialProgramFilter) {
      setSelectedPrograms(
        new Set(
          programs
            .filter((program) => program.name === initialProgramFilter)
            .map((program) => program.id),
        ),
      )
      setColumnVisible('program', true)
      setCurrentPage(0)
      onInitialProgramFilterConsumed?.()
    }
  }

  // Action menu state
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const [menuImage, setMenuImage] = useState<ApiImage | null>(null)

  // Delete confirmation dialog state
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [deleteDialogImage, setDeleteDialogImage] = useState<ApiImage | null>(null)
  const [deleting, setDeleting] = useState(false)
  // Homed-image delete warning (#2101): collections linking the image,
  // fetched on dialog open. Tagged with the image id so a late response
  // for a previously-targeted image renders nothing.
  const [deleteImageLinks, setDeleteImageLinks] = useState<{
    imageId: number
    names: string[]
    hiddenCount: number
  } | null>(null)

  const loadImages = useCallback(async () => {
    try {
      setLoading(true)
      const data = await fetchImages()
      setImages(data)
    } catch (err) {
      console.error('Failed to load images', err)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadImages() // eslint-disable-line react-hooks/set-state-in-effect -- standard data-fetch trigger on dependency change
  }, [loadImages, imagesVersion])

  // Collection membership per row — fetched only while the opt-in
  // Collections column is visible (the bulk endpoint stays off the hot
  // images list). Reloads with `images` so post-mutation refreshes keep
  // membership current.
  const [imageCollectionsById, setImageCollectionsById] = useState<
    Record<number, ApiImageCollectionRef[]>
  >({})
  const [collectionMapLoaded, setCollectionMapLoaded] = useState(false)
  const collectionsColumnVisible = Boolean(visibleColumns['collections'])
  useEffect(() => {
    if (!collectionsEnabled || !collectionsColumnVisible) return
    let cancelled = false
    fetchImageCollectionsMap()
      .then((map) => {
        if (!cancelled) {
          setImageCollectionsById(map)
          setCollectionMapLoaded(true)
        }
      })
      .catch((err) => console.error('Failed to load image collections', err))
    return () => {
      cancelled = true
    }
  }, [collectionsEnabled, collectionsColumnVisible, images])

  useEffect(() => {
    if (collectionsEnabled) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- drop a stale selection when the feature flag flips off
    setSelectedCollections((prev) => (prev.size === 0 ? prev : new Set()))
  }, [collectionsEnabled])

  useEffect(() => {
    if (collectionHomesEnabled) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- drop a stale selection when the homes flag flips off
    setSelectedHomeCollections((prev) => (prev.size === 0 ? prev : new Set()))
  }, [collectionHomesEnabled])

  // Location filter's collection facet (#2101): distinct homes across the
  // loaded rows, resolved server-side — nothing hidden leaks.
  const homeCollectionFilterOptions = useMemo(() => {
    const byId = new Map<number, string>()
    for (const img of images) {
      const id = img.location?.home_collection_id
      const name = img.location?.home_collection_name
      if (id != null && name != null && !byId.has(id)) byId.set(id, name.trim())
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .filter((option) => option.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
  }, [images])

  // Prune restored selections once rows have loaded — never before, or the
  // restore would be wiped ahead of the data (images load inside the page,
  // unlike the categories prop).
  useEffect(() => {
    if (loading) return
    const validIds = new Set(homeCollectionFilterOptions.map((option) => option.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available collections
    setSelectedHomeCollections((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [homeCollectionFilterOptions, loading])

  const filterSnapshot = useMemo(
    () =>
      buildManageFilterSnapshot(
        filters,
        selectedPrograms,
        selectedGroups,
        selectedCollections,
        selectedVisibility,
        selectedCategories,
        selectedHomeCollections,
      ),
    [
      filters,
      selectedCategories,
      selectedCollections,
      selectedGroups,
      selectedHomeCollections,
      selectedPrograms,
      selectedVisibility,
    ],
  )
  useTableFilterPreferences({
    tableKey: 'manage-images',
    value: filterSnapshot,
  })

  useEffect(() => {
    const validIds = new Set(programs.map((program) => program.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available programs
    setSelectedPrograms((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [programs])

  useEffect(() => {
    const validIds = new Set(groups.map((group) => group.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available groups
    setSelectedGroups((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [groups])

  useEffect(() => {
    const validIds = new Set(categoryPaths.keys())
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available categories
    setSelectedCategories((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [categoryPaths])

  // Sort handler
  const handleSort = (column: SortableColumn) => {
    if (sortColumn === column) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortColumn(column)
      setSortDirection('asc')
    }
  }

  // Helper to get full category path string for sorting and filtering
  const getCategoryLabel = useCallback(
    (img: ApiImage): string => {
      if (img.category_id == null) return ''
      const seg = categoryPaths.get(img.category_id)
      if (!seg) return ''
      const fullPath = [...seg.ancestors, seg.category]
      return fullPath.map((c) => c.label).join(' : ')
    },
    [categoryPaths],
  )

  // Collect effective program restrictions from the category tree using narrowing
  // semantics: each category with own programIds narrows (intersects) the set.
  // "direct" = programs from the image's own category, "ancestor" = remaining inherited.
  const getInheritedProgramIds = useCallback(
    (img: ApiImage): { direct: number[]; ancestor: number[] } => {
      if (img.category_id == null) return { direct: [], ancestor: [] }
      const seg = categoryPaths.get(img.category_id)
      if (!seg) return { direct: [], ancestor: [] }
      return splitDirectAncestorProgramIds([...seg.ancestors, seg.category])
    },
    [categoryPaths],
  )

  const programNameById = useMemo(
    () =>
      new Map(
        programs
          .map((program) => [program.id, program.name.trim()] as const)
          .filter(([, name]) => name.length > 0),
      ),
    [programs],
  )

  const getProgramNameList = useCallback(
    (img: ApiImage): string[] => {
      const { direct, ancestor } = getInheritedProgramIds(img)
      return [...direct, ...ancestor]
        .map((pid) => programNameById.get(pid) ?? '')
        .filter((name) => name.length > 0)
    },
    [getInheritedProgramIds, programNameById],
  )

  // Helper to get program names for sorting/filtering
  const getProgramNames = useCallback(
    (img: ApiImage): string => getProgramNameList(img).join(', '),
    [getProgramNameList],
  )

  const getInheritedGroupIds = useCallback(
    (img: ApiImage): { direct: number[]; ancestor: number[] } => {
      if (img.category_id == null) return { direct: [], ancestor: [] }
      const seg = categoryPaths.get(img.category_id)
      if (!seg) return { direct: [], ancestor: [] }
      return splitDirectAncestorGroupIds([...seg.ancestors, seg.category])
    },
    [categoryPaths],
  )

  const groupNameById = useMemo(
    () =>
      new Map(
        groups
          .map((group) => [group.id, group.name.trim()] as const)
          .filter(([, name]) => name.length > 0),
      ),
    [groups],
  )

  const getGroupNameList = useCallback(
    (img: ApiImage): string[] => {
      const { direct, ancestor } = getInheritedGroupIds(img)
      return [...direct, ...ancestor]
        .map((gid) => groupNameById.get(gid) ?? '')
        .filter((name) => name.length > 0)
    },
    [getInheritedGroupIds, groupNameById],
  )

  const getGroupNames = useCallback(
    (img: ApiImage): string => getGroupNameList(img).join(', '),
    [getGroupNameList],
  )

  // Linked Collections (#2101) excludes the image's home — homed membership is the
  // Location column's content. Flag-off nothing is homed, so the exclusion
  // is a no-op there.
  const getCollectionNameList = useCallback(
    (img: ApiImage): string[] =>
      (imageCollectionsById[img.id] ?? [])
        .filter((ref) => ref.id !== img.home_collection_id)
        .map((ref) => ref.name),
    [imageCollectionsById],
  )

  // Location column (#2101): for homed images the home collection's filing
  // path plus the collection itself; otherwise the category path as before.
  const getLocationLabel = useCallback(
    (img: ApiImage): string => {
      const homeName = img.location?.home_collection_name
      if (img.home_collection_id != null && homeName != null) {
        const filing = img.location?.category_path
        return filing != null ? `${filing} › ${homeName}` : homeName
      }
      return getCategoryLabel(img)
    },
    [getCategoryLabel],
  )

  const getCollectionNames = useCallback(
    (img: ApiImage): string => getCollectionNameList(img).join(', '),
    [getCollectionNameList],
  )

  // Facet options are the distinct collections present in the table — the
  // map only covers caller-visible memberships, so nothing hidden leaks.
  // Linked Collections (#2101): home memberships are the Location
  // column's content, so a collection that only ever appears as a row's
  // home never surfaces as an option. Flag-off nothing is homed, so the
  // exclusion is a no-op there.
  const collectionFilterOptions = useMemo(() => {
    const byId = new Map<number, string>()
    for (const img of images) {
      for (const ref of imageCollectionsById[img.id] ?? []) {
        if (ref.id === img.home_collection_id) continue
        if (!byId.has(ref.id)) byId.set(ref.id, ref.name.trim())
      }
    }
    return [...byId.entries()]
      .map(([id, name]) => ({ id, name }))
      .filter((option) => option.name.length > 0)
      .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id)
  }, [imageCollectionsById, images])

  // Stored collection selections are only pruned once the membership map
  // has loaded — otherwise the restore would be wiped before data arrives.
  useEffect(() => {
    if (!collectionMapLoaded) return
    const validIds = new Set(collectionFilterOptions.map((option) => option.id))
    // eslint-disable-next-line react-hooks/set-state-in-effect -- keep selections aligned with available collections
    setSelectedCollections((prev) => {
      const pruned = new Set([...prev].filter((id) => validIds.has(id)))
      return pruned.size === prev.size ? prev : pruned
    })
  }, [collectionFilterOptions, collectionMapLoaded])

  const programFilterOptions = useMemo(
    () =>
      programs
        .map((program) => ({ id: program.id, name: program.name.trim() }))
        .filter((program) => program.name.length > 0)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id),
    [programs],
  )
  const groupFilterOptions = useMemo(
    () =>
      groups
        .map((group) => ({ id: group.id, name: group.name.trim() }))
        .filter((group) => group.name.length > 0)
        .sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id),
    [groups],
  )
  const selectedProgramOptions = useMemo(
    () => programFilterOptions.filter((program) => selectedPrograms.has(program.id)),
    [programFilterOptions, selectedPrograms],
  )
  const selectedGroupOptions = useMemo(
    () => groupFilterOptions.filter((group) => selectedGroups.has(group.id)),
    [groupFilterOptions, selectedGroups],
  )
  const selectedProgramValues = useMemo(
    () => selectedProgramOptions.map((program) => String(program.id)),
    [selectedProgramOptions],
  )
  const selectedGroupValues = useMemo(
    () => selectedGroupOptions.map((group) => String(group.id)),
    [selectedGroupOptions],
  )
  const selectedCollectionOptions = useMemo(
    () => collectionFilterOptions.filter((collection) => selectedCollections.has(collection.id)),
    [collectionFilterOptions, selectedCollections],
  )
  const selectedCollectionValues = useMemo(
    () => selectedCollectionOptions.map((collection) => String(collection.id)),
    [selectedCollectionOptions],
  )
  const selectedVisibilityValues = useMemo(
    () =>
      ['active', 'inactive'].filter((value): value is VisibilityFilterValue =>
        selectedVisibility.has(value as VisibilityFilterValue),
      ),
    [selectedVisibility],
  )
  const selectedCategoryOptions = useMemo(
    () =>
      [...selectedCategories]
        .map((id) => categoryPaths.get(id)?.category)
        .filter((category): category is Category => category != null),
    [categoryPaths, selectedCategories],
  )
  const selectedHomeCollectionOptions = useMemo(
    () => homeCollectionFilterOptions.filter((c) => selectedHomeCollections.has(c.id)),
    [homeCollectionFilterOptions, selectedHomeCollections],
  )

  // Filtered and sorted images
  const filteredImages = useMemo(() => {
    if (!hasActiveFilters) return images
    return images.filter((img) => {
      const match = (field: string, value: string) => {
        const filter = filters[field]
        return matchesTextFilter(value, filter ?? '')
      }
      if (!match('id', String(img.id))) return false
      if (!match('name', img.name)) return false
      if (!match('copyright', img.copyright ?? '')) return false
      if (!match('description', img.description ?? '')) return false
      if (!match('instructor_note', img.instructor_note ?? '')) return false
      if (selectedCategories.size > 0) {
        if (img.home_collection_id != null) {
          // Homed rows (#2101): the image carries no category_id — its
          // location is the home collection's filing path. The payload
          // exposes that path only as the server's `›`-joined string, so
          // match it against each selected category's chain: a row matches
          // when the filing path is, or descends below, a selected path.
          const filingPath = img.location?.category_path
          if (filingPath == null) return false
          const matches = [...selectedCategories].some((id) => {
            const seg = categoryPaths.get(id)
            if (!seg) return false
            const selectedPath = [...seg.ancestors, seg.category].map((c) => c.label).join(' › ')
            return filingPath === selectedPath || filingPath.startsWith(`${selectedPath} › `)
          })
          if (!matches) return false
        } else {
          if (img.category_id == null) return false
          const seg = categoryPaths.get(img.category_id)
          if (!seg) return false
          const candidateIds = new Set<number>([seg.category.id, ...seg.ancestors.map((a) => a.id)])
          if (![...selectedCategories].some((value) => candidateIds.has(value))) return false
        }
      }
      if (selectedHomeCollections.size > 0) {
        if (img.home_collection_id == null || !selectedHomeCollections.has(img.home_collection_id))
          return false
      }
      if (selectedPrograms.size > 0) {
        const { direct, ancestor } = getInheritedProgramIds(img)
        const imagePrograms = new Set([...direct, ...ancestor])
        if (![...selectedPrograms].some((value) => imagePrograms.has(value))) return false
      }
      if (selectedGroups.size > 0) {
        const { direct, ancestor } = getInheritedGroupIds(img)
        const imageGroups = new Set([...direct, ...ancestor])
        if (![...selectedGroups].some((value) => imageGroups.has(value))) return false
      }
      if (selectedCollections.size > 0) {
        // Match the same non-home memberships the Linked Collections cell renders —
        // homed rows answer to the Location facet, not this one.
        const memberIds = (imageCollectionsById[img.id] ?? []).filter(
          (ref) => ref.id !== img.home_collection_id,
        )
        if (!memberIds.some((ref) => selectedCollections.has(ref.id))) return false
      }
      if (selectedVisibility.size > 0) {
        const visibilityValue: VisibilityFilterValue = img.active ? 'active' : 'inactive'
        if (!selectedVisibility.has(visibilityValue)) return false
      }
      return true
    })
  }, [
    filters,
    categoryPaths,
    getInheritedGroupIds,
    getInheritedProgramIds,
    hasActiveFilters,
    imageCollectionsById,
    images,
    selectedCollections,
    selectedGroups,
    selectedCategories,
    selectedHomeCollections,
    selectedPrograms,
    selectedVisibility,
  ])

  const sortedImages = useMemo(() => {
    const sorted = [...filteredImages]
    sorted.sort((a, b) => {
      let cmp = 0
      switch (sortColumn) {
        case 'id':
          cmp = a.id - b.id
          break
        case 'name':
          cmp = a.name.localeCompare(b.name)
          break
        case 'category':
          cmp = getLocationLabel(a).localeCompare(getLocationLabel(b))
          break
        case 'copyright':
          cmp = (a.copyright ?? '').localeCompare(b.copyright ?? '')
          break
        case 'description':
          cmp = (a.description ?? '').localeCompare(b.description ?? '')
          break
        case 'instructor_note':
          cmp = (a.instructor_note ?? '').localeCompare(b.instructor_note ?? '')
          break
        case 'program':
          cmp = getProgramNames(a).localeCompare(getProgramNames(b))
          break
        case 'group':
          cmp = getGroupNames(a).localeCompare(getGroupNames(b))
          break
        case 'collections':
          cmp = getCollectionNames(a).localeCompare(getCollectionNames(b))
          break
        case 'active':
          cmp = Number(a.active) - Number(b.active)
          break
        case 'updated_at':
          cmp = new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime()
          break
        case 'created_at':
          cmp = new Date(a.created_at).getTime() - new Date(b.created_at).getTime()
          break
        case 'uploaded_by':
          cmp = (a.uploaded_by_name ?? '').localeCompare(b.uploaded_by_name ?? '')
          break
        case 'dimensions':
          cmp = (a.width ?? 0) * (a.height ?? 0) - (b.width ?? 0) * (b.height ?? 0)
          break
        case 'file_size':
          cmp = (a.file_size ?? 0) - (b.file_size ?? 0)
          break
        case 'annotations':
          cmp = Number(hasCanvasAnnotations(a)) - Number(hasCanvasAnnotations(b))
          break
      }
      return sortDirection === 'asc' ? cmp : -cmp
    })
    return sorted
  }, [
    filteredImages,
    sortColumn,
    sortDirection,
    getLocationLabel,
    getProgramNames,
    getGroupNames,
    getCollectionNames,
  ])

  // Auto-correct currentPage when dataset shrinks (e.g. after delete/bulk-delete)
  const maxPage = Math.max(0, Math.ceil(sortedImages.length / rowsPerPage) - 1)
  if (currentPage > maxPage) {
    setCurrentPage(maxPage)
  }

  const handleFilterChange = (column: string, value: string) => {
    setFilters((prev) => ({ ...prev, [column]: value }))
    setCurrentPage(0)
  }

  const handleRemoveFilterTerm = (column: string, term: string) => {
    setFilters((prev) => ({ ...prev, [column]: removeFilterTerm(prev[column] ?? '', term) }))
    setCurrentPage(0)
  }

  const handleClearFilters = () => {
    setFilters({})
    setSelectedPrograms(new Set())
    setSelectedGroups(new Set())
    setSelectedCollections(new Set())
    setSelectedVisibility(new Set())
    setSelectedCategories(new Set())
    setSelectedHomeCollections(new Set())
    setCurrentPage(0)
  }

  const handleColumnVisibilityToggle = useCallback(
    (column: ManageTableColumn) => {
      const nextVisible = !visibleColumns[column]
      setColumnVisible(column, nextVisible)
      if (!nextVisible) {
        setCurrentPage(0)
        if (column === 'program') {
          setSelectedPrograms(new Set())
        } else if (column === 'group') {
          setSelectedGroups(new Set())
        } else if (column === 'collections') {
          setSelectedCollections(new Set())
        } else if (column === 'active') {
          setSelectedVisibility(new Set())
        } else if (column === 'category') {
          // The Location filter combines the category tree and the home
          // collection facet — hiding the column clears both halves.
          setSelectedCategories(new Set())
          setSelectedHomeCollections(new Set())
        } else {
          const filterKey = MANAGE_COLUMN_FILTER_KEYS[column]
          if (filterKey) {
            setFilters((prev) => {
              if (!prev[filterKey]) return prev
              const next = { ...prev }
              delete next[filterKey]
              return next
            })
          }
        }
      }
    },
    [setColumnVisible, visibleColumns],
  )

  const pageImages = sortedImages.slice(
    currentPage * rowsPerPage,
    currentPage * rowsPerPage + rowsPerPage,
  )

  const renderPagination = (position: 'top' | 'bottom') => (
    <TablePagination
      rowsPerPageOptions={ROWS_PER_PAGE_OPTIONS}
      component="div"
      count={sortedImages.length}
      rowsPerPage={rowsPerPage}
      page={currentPage}
      onPageChange={(_, newPage) => setCurrentPage(newPage)}
      onRowsPerPageChange={(e) => {
        setRowsPerPage(parseInt(e.target.value, 10))
        setCurrentPage(0)
      }}
      sx={position === 'top' ? { borderBottom: 1, borderColor: 'divider' } : undefined}
    />
  )

  const selectedInView = useMemo(
    () => pageImages.filter((img) => selected.has(img.id)).length,
    [pageImages, selected],
  )

  // Selection handlers — scoped to current page only
  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      setSelected((prev) => {
        const next = new Set(prev)
        pageImages.forEach((img) => next.add(img.id))
        return next
      })
    } else {
      setSelected((prev) => {
        const next = new Set(prev)
        pageImages.forEach((img) => next.delete(img.id))
        return next
      })
    }
  }

  const handleSelectOne = (imageId: number, checked: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (checked) {
        next.add(imageId)
      } else {
        next.delete(imageId)
      }
      return next
    })
  }

  // Bulk edit handlers
  const handleBulkSave = async (data: {
    category_id?: number | null
    home_collection_id?: number | null
    copyright?: string
    description?: string
    instructor_note?: string
    active?: boolean
  }) => {
    try {
      await bulkUpdateImages({
        image_ids: Array.from(selected),
        ...data,
      })
      // A bulk category move bumps the tile-order revision of every source
      // scope and the destination server-side, so any revision the ordering
      // coordinator still caches for them is stale and would make the next
      // reorder falsely 409.
      if (data.category_id !== undefined || data.home_collection_id !== undefined) {
        const targetCategory = data.category_id ?? null
        const affected = new Set<number | null>()
        for (const img of images) {
          if (selected.has(img.id) && (img.category_id ?? null) !== targetCategory) {
            affected.add(img.category_id ?? null)
            affected.add(targetCategory)
          }
        }
        for (const scope of affected) tileOrderingCoordinator.invalidateRevision(scope)
      }
      setBulkEditOpen(false)
      setSelected(new Set())
      await loadImages()
      onCategoriesChanged?.()
    } catch (err) {
      console.error('Failed to bulk update images', err)
      throw err
    }
  }

  const handleBulkDelete = async () => {
    try {
      await bulkDeleteImages({ image_ids: Array.from(selected) })
      setBulkEditOpen(false)
      setSelected(new Set())
      await loadImages()
      onCategoriesChanged?.()
    } catch (err) {
      console.error('Failed to bulk delete images', err)
      throw err
    }
  }

  // Row click -> open edit modal
  const handleRowClick = (image: ApiImage) => {
    setEditingImage(image)
    setEditOpen(true)
  }

  // Save edited image metadata
  const handleSaveImage = async (data: ImageFormData): Promise<boolean> => {
    if (!editingImage) return false
    try {
      await updateImage(editingImage.id, data)
      invalidateMovedImageScopes(editingImage.category_id ?? null, data.category_id)
      setEditOpen(false)
      setEditingImage(null)
      await loadImages()
      return true
    } catch (err) {
      console.error('Failed to update image', err)
      onError?.(userMessage(err, 'Failed to update image.'))
      return false
    }
  }

  const isImageCategoryHidden = useCallback(
    (img: ApiImage): boolean => {
      if (img.category_id == null) return false
      const seg = categoryPaths.get(img.category_id)
      if (!seg) return false
      return getCategoryHiddenStateFromPath([...seg.ancestors, seg.category]).hidden
    },
    [categoryPaths],
  )

  // Toggle active status via switch
  const handleToggleActive = async (image: ApiImage) => {
    const nextActive = !image.active
    setImages((prev) =>
      prev.map((item) => (item.id === image.id ? { ...item, active: nextActive } : item)),
    )
    try {
      const updated = await updateImage(image.id, { active: nextActive }, image.version)
      setImages((prev) =>
        prev.map((item) =>
          item.id === image.id
            ? {
                ...item,
                active: updated.active,
                version: updated.version,
                updated_at: updated.updated_at,
              }
            : item,
        ),
      )
    } catch (err) {
      setImages((prev) =>
        prev.map((item) => (item.id === image.id ? { ...item, active: image.active } : item)),
      )
      console.error('Failed to toggle image status', err)
      throw err
    }
  }

  // Move image handler — the destination is discriminated (epic #2091):
  // category, collection home, or Browse root. `keepLink` keeps a homed
  // image as a linked member of the collection it leaves (decision 8).
  const handleMoveImage = async (destination: PickerDestination, keepLink: boolean) => {
    if (!movingImage) return
    try {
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
        // Browse root — the explicit home null unhomes a homed image; the
        // category null is the plain unfile for the rest.
        body.category_id = null
        body.home_collection_id = null
      }
      if (keepLink) body.keep_link = true
      await updateImage(movingImage.id, body)
      invalidateMovedImageScopes(
        movingImage.category_id ?? null,
        destination.kind === 'category' ? destination.categoryId : null,
      )
      setMoveOpen(false)
      setMovingImage(null)
      await loadImages()
      onCategoriesChanged?.()
    } catch (err) {
      console.error('Failed to move image', err)
    }
  }

  // Action menu handlers
  const handleMenuOpen = (e: React.MouseEvent<HTMLElement>, image: ApiImage) => {
    setMenuAnchor(e.currentTarget)
    setMenuImage(image)
  }

  const handleMenuClose = () => {
    setMenuAnchor(null)
    setMenuImage(null)
  }

  const handleImageRenewed = useCallback(
    (fresh: ApiImage) => {
      setImages((prev) =>
        prev.map((current) =>
          current.id === fresh.id ? mergeRenewedApiImageUrls(current, fresh) : current,
        ),
      )
      setEditingImage((prev) =>
        prev?.id === fresh.id ? mergeRenewedApiImageUrls(prev, fresh) : prev,
      )
      setMovingImage((prev) =>
        prev?.id === fresh.id ? mergeRenewedApiImageUrls(prev, fresh) : prev,
      )
      setMenuImage((prev) => (prev?.id === fresh.id ? mergeRenewedApiImageUrls(prev, fresh) : prev))
      onImageRenewed?.(fresh)
    },
    [onImageRenewed],
  )

  const handleMenuView = () => {
    if (menuImage && onViewImage) {
      onViewImage(menuImage)
    }
    handleMenuClose()
  }

  const handleMenuDetails = () => {
    if (menuImage) {
      setEditingImage(menuImage)
      setEditOpen(true)
    }
    handleMenuClose()
  }

  const handleMenuMove = () => {
    if (menuImage) {
      setMovingImage(menuImage)
      setMoveOpen(true)
    }
    handleMenuClose()
  }

  const handleMenuDelete = () => {
    const image = menuImage
    handleMenuClose()
    if (image) {
      setDeleteDialogImage(image)
      setDeleteDialogOpen(true)
      setDeleting(false)
      setDeleteImageLinks(null)
      if (collectionHomesEnabled && image.home_collection_id != null) {
        // linked-elsewhere names the linking collections the caller may
        // view AND counts the rest — plain image-collections would silently
        // drop links into private collections.
        void fetchLinkedElsewhere(image.home_collection_id)
          .then(({ images: entries }) => {
            const entry = entries.find((e) => e.image_id === image.id)
            const names = (entry?.collections ?? []).map((c) => c.name)
            // Tagged with the image id — the dialog renders the row only
            // while it still targets this image.
            setDeleteImageLinks({
              imageId: image.id,
              names,
              hiddenCount: entry?.hidden_count ?? 0,
            })
          })
          .catch((err) => console.error('Failed to load image collections', err))
      }
    }
  }

  const handleConfirmDeleteImage = async () => {
    if (!deleteDialogImage) return
    setDeleting(true)
    try {
      await deleteImage(deleteDialogImage.id)
      setSelected((prev) => {
        const next = new Set(prev)
        next.delete(deleteDialogImage.id)
        return next
      })
      setDeleteDialogOpen(false)
      setDeleteDialogImage(null)
      setDeleting(false)
      await loadImages()
      onCategoriesChanged?.()
    } catch (err) {
      console.error('Failed to delete image', err)
      setDeleting(false)
    }
  }

  const handleCloseDeleteDialog = () => {
    setDeleteDialogOpen(false)
    setDeleteDialogImage(null)
    setDeleting(false)
    setDeleteImageLinks(null)
  }

  if (loading && images.length === 0) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', mt: 6 }}>
        <CircularProgress />
      </Box>
    )
  }

  // Per-column render maps (#1577): the FilterBar controls, table headers,
  // and row cells are rendered in the user's persisted column order via
  // `orderedVisibleColumns` — visibility filtering happens there, so the
  // map entries themselves render unconditionally.
  const sortableHeaderCell = (column: SortableColumn, label: string, hint?: string) => {
    const sortLabel = (
      <TableSortLabel
        active={sortColumn === column}
        direction={sortColumn === column ? sortDirection : 'asc'}
        onClick={() => handleSort(column)}
      >
        {label}
      </TableSortLabel>
    )
    return (
      <TableCell sortDirection={sortColumn === column ? sortDirection : false}>
        {hint ? (
          <Tooltip describeChild title={hint}>
            {sortLabel}
          </Tooltip>
        ) : (
          sortLabel
        )}
      </TableCell>
    )
  }

  const columnHeaderCells: Record<ManageTableColumn, ReactNode> = {
    thumbnail: <TableCell sx={{ width: 48, p: 0.5 }} />,
    id: sortableHeaderCell('id', 'ID'),
    name: sortableHeaderCell('name', 'Name'),
    category: sortableHeaderCell('category', collectionHomesEnabled ? 'Location' : 'Category'),
    copyright: sortableHeaderCell('copyright', 'Copyright'),
    description: sortableHeaderCell('description', 'Description'),
    instructor_note: sortableHeaderCell('instructor_note', 'Instructor note'),
    program: sortableHeaderCell('program', 'Program'),
    group: sortableHeaderCell('group', 'Groups'),
    collections: sortableHeaderCell(
      'collections',
      collectionColumnLabel,
      collectionHomesEnabled
        ? 'Collections that link to this image. Location shows where the original lives.'
        : undefined,
    ),
    active: sortableHeaderCell('active', 'Visibility'),
    updated_at: sortableHeaderCell('updated_at', 'Modified'),
    created_at: sortableHeaderCell('created_at', 'Created'),
    uploaded_by: sortableHeaderCell('uploaded_by', 'Uploaded by'),
    dimensions: sortableHeaderCell('dimensions', 'Dimensions'),
    file_size: sortableHeaderCell('file_size', 'File Size'),
    measurement: <TableCell>Measurement</TableCell>,
    objective: <TableCell>Objective</TableCell>,
    annotations: sortableHeaderCell('annotations', 'Annotations'),
  }

  const columnFilterControls: Partial<Record<ManageTableColumn, ReactNode>> = {
    id: (
      <FilterPopoverButton
        label="ID"
        activeCount={getFilterTerms(filters['id'] ?? '').length}
        panelWidth={160}
      >
        <FilterTextPanel
          value={filters['id'] ?? ''}
          onChange={(value) => handleFilterChange('id', value)}
          placeholder="Filter by ID"
          ariaLabel="ID"
          helperText="Separate terms with commas"
          width={160}
        />
      </FilterPopoverButton>
    ),
    name: (
      <FilterPopoverButton
        label="Name"
        activeCount={getFilterTerms(filters['name'] ?? '').length}
        panelWidth={260}
      >
        <FilterTextPanel
          value={filters['name'] ?? ''}
          onChange={(value) => handleFilterChange('name', value)}
          placeholder="Filter by name"
          ariaLabel="Name"
          helperText="Separate terms with commas"
          width={260}
        />
      </FilterPopoverButton>
    ),
    category: (
      <FilterPopoverButton
        label={collectionHomesEnabled ? 'Location' : 'Category'}
        activeCount={selectedCategories.size + selectedHomeCollections.size}
        panelWidth={300}
      >
        <CategoryFilterTreePanel
          categories={categories}
          selectedIds={selectedCategories}
          onToggle={(id) => {
            setSelectedCategories((prev) => {
              const next = new Set(prev)
              if (next.has(id)) {
                next.delete(id)
              } else {
                next.add(id)
              }
              return next
            })
            setCurrentPage(0)
          }}
        />
        {/* Location also covers collection homes (#2101): the collection
            facet matches rows HOMED in the picked collections. */}
        {collectionHomesEnabled && homeCollectionFilterOptions.length > 0 && (
          <>
            <Divider sx={{ my: 1 }} />
            <Typography variant="caption" component="p" color="text.secondary" sx={{ px: 1 }}>
              Collections
            </Typography>
            <FilterOptionPanel
              options={homeCollectionFilterOptions.map((collection) => ({
                value: String(collection.id),
                label: collection.name,
              }))}
              selectedValues={[...selectedHomeCollections].map(String)}
              onChange={(values) => {
                setSelectedHomeCollections(new Set(values.map((value) => Number(value))))
                setCurrentPage(0)
              }}
            />
          </>
        )}
      </FilterPopoverButton>
    ),
    copyright: (
      <FilterPopoverButton
        label="Copyright"
        activeCount={getFilterTerms(filters['copyright'] ?? '').length}
        panelWidth={260}
      >
        <FilterTextPanel
          value={filters['copyright'] ?? ''}
          onChange={(value) => handleFilterChange('copyright', value)}
          placeholder="Filter by copyright"
          ariaLabel="Copyright"
          helperText="Separate terms with commas"
          width={260}
        />
      </FilterPopoverButton>
    ),
    description: (
      <FilterPopoverButton
        label="Description"
        activeCount={getFilterTerms(filters['description'] ?? '').length}
        panelWidth={260}
      >
        <FilterTextPanel
          value={filters['description'] ?? ''}
          onChange={(value) => handleFilterChange('description', value)}
          placeholder="Filter by description"
          ariaLabel="Description"
          helperText="Separate terms with commas"
          width={260}
        />
      </FilterPopoverButton>
    ),
    instructor_note: (
      <FilterPopoverButton
        label="Instructor note"
        activeCount={getFilterTerms(filters['instructor_note'] ?? '').length}
        panelWidth={260}
      >
        <FilterTextPanel
          value={filters['instructor_note'] ?? ''}
          onChange={(value) => handleFilterChange('instructor_note', value)}
          placeholder="Filter by instructor note"
          ariaLabel="Instructor note"
          helperText="Separate terms with commas"
          width={260}
        />
      </FilterPopoverButton>
    ),
    program: (
      <FilterPopoverButton label="Program" activeCount={selectedPrograms.size} panelWidth={260}>
        <FilterOptionPanel
          options={programFilterOptions.map((program) => ({
            value: String(program.id),
            label: program.name,
          }))}
          selectedValues={selectedProgramValues}
          onChange={(values) => {
            setSelectedPrograms(new Set(values.map((value) => Number(value))))
            setCurrentPage(0)
          }}
        />
      </FilterPopoverButton>
    ),
    group: (
      <FilterPopoverButton label="Group" activeCount={selectedGroups.size} panelWidth={260}>
        <FilterOptionPanel
          options={groupFilterOptions.map((group) => ({
            value: String(group.id),
            label: group.name,
          }))}
          selectedValues={selectedGroupValues}
          onChange={(values) => {
            setSelectedGroups(new Set(values.map((value) => Number(value))))
            setCurrentPage(0)
          }}
        />
      </FilterPopoverButton>
    ),
    collections: (
      <FilterPopoverButton
        label={collectionFilterLabel}
        activeCount={selectedCollections.size}
        panelWidth={260}
      >
        <FilterOptionPanel
          options={collectionFilterOptions.map((collection) => ({
            value: String(collection.id),
            label: collection.name,
          }))}
          selectedValues={selectedCollectionValues}
          onChange={(values) => {
            setSelectedCollections(new Set(values.map((value) => Number(value))))
            setCurrentPage(0)
          }}
        />
      </FilterPopoverButton>
    ),
    active: (
      <FilterPopoverButton
        label="Visibility"
        activeCount={selectedVisibility.size}
        panelWidth={180}
      >
        <FilterOptionPanel
          options={[
            { label: 'Visible', value: 'active' },
            { label: 'Hidden', value: 'inactive' },
          ]}
          selectedValues={selectedVisibilityValues}
          onChange={(values) => {
            setSelectedVisibility(new Set(values as VisibilityFilterValue[]))
            setCurrentPage(0)
          }}
        />
      </FilterPopoverButton>
    ),
  }

  return (
    <Box>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          mb: 3,
          flexWrap: 'wrap',
          gap: 1,
          // Buttons are size="small" (30.75px) — keep the row at the
          // historical 36.5px so the FilterBar position doesn't shift.
          minHeight: 36.5,
        }}
      >
        <Typography variant="h5">Images</Typography>
        <Box sx={{ display: 'flex', gap: 2, flexShrink: 0, alignItems: 'center' }}>
          {selected.size > 0 && (
            <Button
              variant="contained"
              color="secondary"
              size="small"
              onClick={() => setBulkEditOpen(true)}
            >
              Bulk Edit ({selected.size} selected)
            </Button>
          )}
          <Button size="small" color="secondary" onClick={() => setFailedUploadsOpen(true)}>
            Failed uploads
          </Button>
          <Button
            variant="contained"
            size="small"
            startIcon={<AddPhotoAlternateIcon />}
            onClick={() => setUploadOpen(true)}
          >
            Upload Images
          </Button>
        </Box>
      </Box>

      <FilterBar
        clearAction={
          hasActiveFilters ? (
            <Button
              size="small"
              color="secondary"
              onClick={handleClearFilters}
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
              {Object.entries(filters)
                .filter(([, value]) => hasFilterTerms(value))
                .map(([key, value]) => {
                  const labels: Record<string, string> = {
                    id: 'ID',
                    name: 'Name',
                    copyright: 'Copyright',
                    description: 'Description',
                    instructor_note: 'Instructor note',
                  }
                  return getFilterTerms(value).map((term) => (
                    <Chip
                      key={`${key}:${term}`}
                      data-testid="filter-chip"
                      label={`${labels[key] ?? key}: ${term}`}
                      size="small"
                      onDelete={() => handleRemoveFilterTerm(key, term)}
                      sx={{
                        bgcolor: (theme) =>
                          theme.palette.mode === 'dark'
                            ? 'rgba(165, 36, 56, 0.22)'
                            : 'rgba(165, 36, 56, 0.08)',
                        color: 'secondary.main',
                        border: '1px solid',
                        borderColor: 'secondary.main',
                        '& .MuiChip-deleteIcon': {
                          color: 'secondary.main',
                        },
                      }}
                    />
                  ))
                })}
              {selectedCategoryOptions.map((category) => (
                <Chip
                  key={`category:${category.id}`}
                  data-testid="filter-chip"
                  label={`Category: ${category.label}`}
                  size="small"
                  onDelete={() => {
                    setSelectedCategories((prev) => {
                      const next = new Set(prev)
                      next.delete(category.id)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
              {selectedHomeCollectionOptions.map((collection) => (
                <Chip
                  key={`home-collection:${collection.id}`}
                  data-testid="filter-chip"
                  label={`Collection home: ${collection.name}`}
                  size="small"
                  onDelete={() => {
                    setSelectedHomeCollections((prev) => {
                      const next = new Set(prev)
                      next.delete(collection.id)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
              {selectedProgramOptions.map((program) => (
                <Chip
                  key={`program:${program.id}`}
                  data-testid="filter-chip"
                  label={`Program: ${program.name}`}
                  size="small"
                  onDelete={() => {
                    setSelectedPrograms((prev) => {
                      const next = new Set(prev)
                      next.delete(program.id)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
              {selectedGroupOptions.map((group) => (
                <Chip
                  key={`group:${group.id}`}
                  data-testid="filter-chip"
                  label={`Group: ${group.name}`}
                  size="small"
                  onDelete={() => {
                    setSelectedGroups((prev) => {
                      const next = new Set(prev)
                      next.delete(group.id)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
              {selectedCollectionOptions.map((collection) => (
                <Chip
                  key={`collection:${collection.id}`}
                  data-testid="filter-chip"
                  label={`${collectionFilterLabel}: ${collection.name}`}
                  size="small"
                  onDelete={() => {
                    setSelectedCollections((prev) => {
                      const next = new Set(prev)
                      next.delete(collection.id)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
              {selectedVisibilityValues.map((value) => (
                <Chip
                  key={`visibility:${value}`}
                  data-testid="filter-chip"
                  label={`Visibility: ${value === 'active' ? 'Visible' : 'Hidden'}`}
                  size="small"
                  onDelete={() => {
                    setSelectedVisibility((prev) => {
                      const next = new Set(prev)
                      next.delete(value)
                      return next
                    })
                    setCurrentPage(0)
                  }}
                  sx={{
                    bgcolor: (theme) =>
                      theme.palette.mode === 'dark'
                        ? 'rgba(165, 36, 56, 0.22)'
                        : 'rgba(165, 36, 56, 0.08)',
                    color: 'secondary.main',
                    border: '1px solid',
                    borderColor: 'secondary.main',
                    '& .MuiChip-deleteIcon': {
                      color: 'secondary.main',
                    },
                  }}
                />
              ))}
            </>
          ) : undefined
        }
        summaryActions={
          hasActiveFilters ? (
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
              {`${sortedImages.length} of ${images.length} ${images.length === 1 ? 'image' : 'images'}`}
            </Typography>
          ) : undefined
        }
        actions={
          <>
            <Button
              size="small"
              startIcon={<ViewColumnIcon fontSize="small" />}
              aria-label="Choose columns"
              onClick={() => setColumnDialogOpen(true)}
            >
              Choose columns
            </Button>
          </>
        }
      >
        {orderedVisibleColumns.map(
          (column) =>
            columnFilterControls[column] != null && (
              <Fragment key={column}>{columnFilterControls[column]}</Fragment>
            ),
        )}
        {!orderedVisibleColumns.some((column) => columnFilterControls[column] != null) && (
          <Typography variant="body2" color="text.secondary">
            Choose a visible filterable column to add controls here.
          </Typography>
        )}
      </FilterBar>

      {images.length === 0 ? (
        <Typography variant="body1" color="text.secondary">
          No images found.
        </Typography>
      ) : (
        <TableContainer component={Paper} variant="outlined">
          {renderPagination('top')}
          <Table size="small">
            <TableHead
              sx={{ '& .MuiTableCell-head': { bgcolor: (theme) => filterSurfaceBg(theme) } }}
            >
              <TableRow>
                <TableCell padding="checkbox">
                  <Checkbox
                    indeterminate={selectedInView > 0 && selectedInView < pageImages.length}
                    checked={pageImages.length > 0 && selectedInView === pageImages.length}
                    onChange={(e) => handleSelectAll(e.target.checked)}
                  />
                </TableCell>
                {orderedVisibleColumns.map((column) => (
                  <Fragment key={column}>{columnHeaderCells[column]}</Fragment>
                ))}
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {pageImages.map((img) => {
                const filingId =
                  img.location?.home_collection_id != null
                    ? collectionCategoryIds.get(img.location.home_collection_id)
                    : undefined
                const categoryHidden = isImageCategoryHidden(img)
                const dimmed = !img.active || categoryHidden
                const dimAttr = dimmed ? { 'data-dimmed': true } : undefined
                // Per-column cells keyed like `columnHeaderCells` (#1577);
                // rendered below in the user's persisted column order.
                const bodyCells: Record<ManageTableColumn, ReactNode> = {
                  thumbnail: (
                    <TableCell
                      data-interactive="true"
                      sx={{ p: 0.5 }}
                      onClick={(e) => {
                        if (onViewImage) {
                          e.stopPropagation()
                          onViewImage(img)
                        }
                      }}
                    >
                      <RenewingThumbnail
                        image={img}
                        alt={img.name}
                        onImageRenewed={handleImageRenewed}
                        sx={{
                          width: 40,
                          height: 40,
                          objectFit: 'cover',
                          borderRadius: 0.5,
                          display: 'block',
                          cursor: onViewImage ? 'pointer' : 'default',
                          ...(!img.active || categoryHidden ? { filter: 'grayscale(100%)' } : {}),
                        }}
                      />
                    </TableCell>
                  ),
                  id: <TableCell {...dimAttr}>{img.id}</TableCell>,
                  name: <TableCell {...dimAttr}>{img.name}</TableCell>,
                  category: (
                    <TableCell {...dimAttr}>
                      {img.location?.home_collection_id != null &&
                      img.location.home_collection_name != null ? (
                        <>
                          {filingId != null ? (
                            <>
                              <CategoryBreadcrumb
                                location
                                categoryId={filingId}
                                categoryPaths={categoryPaths}
                                onNavigate={onNavigateCategory}
                              />
                              {' › '}
                            </>
                          ) : (
                            img.location.category_path && `${img.location.category_path} › `
                          )}
                          <CollectionLink
                            home
                            underline="always"
                            id={img.location.home_collection_id}
                            name={img.location.home_collection_name}
                            onOpenCollection={onOpenCollection}
                          />
                        </>
                      ) : img.home_collection_id != null ? (
                        (img.location?.category_path ?? '—')
                      ) : (
                        <CategoryBreadcrumb
                          location={collectionHomesEnabled}
                          categoryId={img.category_id}
                          categoryPaths={categoryPaths}
                          onNavigate={onNavigateCategory}
                          hiddenColor={visColors.inactive}
                        />
                      )}
                    </TableCell>
                  ),
                  copyright: <TableCell {...dimAttr}>{img.copyright ?? '—'}</TableCell>,
                  description: (
                    <TableCell {...dimAttr} sx={{ maxWidth: 260, minWidth: 180 }}>
                      {img.description ? (
                        <NoteDisplay note={img.description} collapsedLines={2} />
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                  instructor_note: (
                    <TableCell {...dimAttr} sx={{ maxWidth: 260, minWidth: 180 }}>
                      {img.instructor_note ? (
                        <NoteDisplay note={img.instructor_note} collapsedLines={2} />
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                  program: (
                    <TableCell {...dimAttr} onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const { direct, ancestor } = getInheritedProgramIds(img)
                        if (direct.length === 0 && ancestor.length === 0) return 'All programs'
                        const chipClick = (id: number) => {
                          if (onSearchProgram) {
                            onSearchProgram(programNameById.get(id) ?? '')
                          } else {
                            setSelectedPrograms((prev) => new Set(prev).add(id))
                            setCurrentPage(0)
                          }
                        }
                        return (
                          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                            {direct
                              .map((pid) => programs.find((p) => p.id === pid))
                              .filter((p): p is Program => p != null)
                              .map((p) => (
                                <Chip
                                  key={p.id}
                                  data-testid="program-chip"
                                  label={p.name}
                                  size="small"
                                  onClick={() => chipClick(p.id)}
                                  {...(img.active
                                    ? { color: 'primary', sx: { cursor: 'pointer' } }
                                    : {
                                        sx: {
                                          cursor: 'pointer',
                                          bgcolor: visColors.inactiveChipBg,
                                          color: '#fff',
                                        },
                                      })}
                                />
                              ))}
                            {ancestor
                              .map((pid) => programs.find((p) => p.id === pid))
                              .filter((p): p is Program => p != null)
                              .map((p) => (
                                <Chip
                                  key={p.id}
                                  data-testid="program-chip"
                                  label={p.name}
                                  size="small"
                                  onClick={() => chipClick(p.id)}
                                  {...(img.active
                                    ? {
                                        color: 'primary',
                                        sx: getInheritedRestrictionSx(true, {
                                          cursor: 'pointer',
                                        }),
                                      }
                                    : {
                                        sx: getInheritedRestrictionSx(true, {
                                          cursor: 'pointer',
                                          bgcolor: visColors.inactiveChipBg,
                                          color: '#fff',
                                        }),
                                      })}
                                />
                              ))}
                          </Box>
                        )
                      })()}
                    </TableCell>
                  ),
                  collections: (
                    <TableCell {...dimAttr} onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const refs = (imageCollectionsById[img.id] ?? []).filter(
                          (ref) => ref.id !== img.home_collection_id,
                        )
                        if (refs.length === 0) return '—'
                        return (
                          <Box sx={{ minWidth: 140, maxWidth: 320, overflowWrap: 'anywhere' }}>
                            {refs.map((ref, index) => (
                              <Fragment key={ref.id}>
                                {index > 0 && ', '}
                                <CollectionLink
                                  id={ref.id}
                                  name={ref.name}
                                  onOpenCollection={onOpenCollection}
                                  underline="always"
                                />
                              </Fragment>
                            ))}
                          </Box>
                        )
                      })()}
                    </TableCell>
                  ),
                  group: (
                    <TableCell {...dimAttr} onClick={(e) => e.stopPropagation()}>
                      {(() => {
                        const { direct, ancestor } = getInheritedGroupIds(img)
                        if (direct.length === 0 && ancestor.length === 0) return 'All groups'
                        const chipClick = (id: number) => {
                          setSelectedGroups((prev) => new Set(prev).add(id))
                          setCurrentPage(0)
                        }
                        return (
                          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5 }}>
                            {direct
                              .map((gid) => groups.find((g) => g.id === gid))
                              .filter((g): g is Group => g != null)
                              .map((g) => (
                                <Chip
                                  key={g.id}
                                  data-testid="group-chip"
                                  label={g.name}
                                  size="small"
                                  color="secondary"
                                  onClick={() => chipClick(g.id)}
                                  sx={{
                                    cursor: 'pointer',
                                    ...(img.active
                                      ? {}
                                      : {
                                          bgcolor: visColors.inactiveChipBg,
                                          color: '#fff',
                                        }),
                                  }}
                                />
                              ))}
                            {ancestor
                              .map((gid) => groups.find((g) => g.id === gid))
                              .filter((g): g is Group => g != null)
                              .map((g) => (
                                <Chip
                                  key={g.id}
                                  data-testid="group-chip"
                                  label={g.name}
                                  size="small"
                                  color="secondary"
                                  onClick={() => chipClick(g.id)}
                                  sx={
                                    img.active
                                      ? getInheritedRestrictionSx(true, { cursor: 'pointer' })
                                      : getInheritedRestrictionSx(true, {
                                          cursor: 'pointer',
                                          bgcolor: visColors.inactiveChipBg,
                                          color: '#fff',
                                        })
                                  }
                                />
                              ))}
                          </Box>
                        )
                      })()}
                    </TableCell>
                  ),
                  active: (
                    <TableCell data-interactive="true" onClick={(e) => e.stopPropagation()}>
                      <Tooltip
                        title={categoryHidden ? 'Hidden by category' : ''}
                        disableHoverListener={!categoryHidden}
                      >
                        <span>
                          <Switch
                            size="small"
                            checked={img.active}
                            onChange={() => {
                              handleToggleActive(img).catch(() => {})
                            }}
                            disabled={categoryHidden}
                          />
                        </span>
                      </Tooltip>
                    </TableCell>
                  ),
                  updated_at: (
                    <TableCell {...dimAttr}>
                      <span title={new Date(img.updated_at).toLocaleString()}>
                        {formatRelativeTime(img.updated_at)}
                      </span>
                    </TableCell>
                  ),
                  created_at: (
                    <TableCell {...dimAttr}>
                      <span title={new Date(img.created_at).toLocaleString()}>
                        {formatRelativeTime(img.created_at)}
                      </span>
                    </TableCell>
                  ),
                  uploaded_by: <TableCell {...dimAttr}>{img.uploaded_by_name ?? '—'}</TableCell>,
                  dimensions: (
                    <TableCell {...dimAttr}>
                      {img.width != null && img.height != null
                        ? `${img.width} × ${img.height}`
                        : '—'}
                    </TableCell>
                  ),
                  file_size: (
                    <TableCell {...dimAttr}>
                      {img.file_size != null ? formatFileSize(img.file_size) : '—'}
                    </TableCell>
                  ),
                  measurement: (
                    <TableCell {...dimAttr}>
                      {(() => {
                        const meta = img.metadata_extra
                        const scale = meta?.measurement_scale
                        const unit = meta?.measurement_unit
                        if (scale == null) return '—'
                        return unit ? `${scale} px/${unit}` : `${scale} px`
                      })()}
                    </TableCell>
                  ),
                  objective: (
                    <TableCell {...dimAttr}>
                      {objectiveLabel(objectiveFromMetadata(img.metadata_extra)) || '—'}
                    </TableCell>
                  ),
                  annotations: (
                    <TableCell {...dimAttr}>
                      {hasCanvasAnnotations(img) ? (
                        <span
                          role="img"
                          aria-label="Has annotations"
                          style={{ display: 'inline-flex', verticalAlign: 'middle' }}
                        >
                          <CheckCircleIcon color="success" sx={{ fontSize: 18 }} />
                        </span>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                  ),
                }
                return (
                  <TableRow
                    key={img.id}
                    hover
                    selected={selected.has(img.id)}
                    sx={{
                      cursor: 'pointer',
                      '& td[data-dimmed]': { color: visColors.inactive },
                      '& td[data-dimmed] a, & td[data-dimmed] button': { color: 'inherit' },
                    }}
                    onClick={() => handleRowClick(img)}
                  >
                    <TableCell
                      data-interactive="true"
                      padding="checkbox"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <Checkbox
                        checked={selected.has(img.id)}
                        onChange={(e) => handleSelectOne(img.id, e.target.checked)}
                      />
                    </TableCell>
                    {orderedVisibleColumns.map((column) => (
                      <Fragment key={column}>{bodyCells[column]}</Fragment>
                    ))}
                    <TableCell
                      data-interactive="true"
                      align="right"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <IconButton
                        size="small"
                        aria-label="actions"
                        onClick={(e) => handleMenuOpen(e, img)}
                      >
                        <MoreVertIcon fontSize="small" />
                      </IconButton>
                    </TableCell>
                  </TableRow>
                )
              })}
              {pageImages.length === 0 && (
                <TableRow>
                  <TableCell colSpan={visibleColumnCount + 2} align="center" sx={{ py: 6 }}>
                    <Typography variant="body2" color="text.secondary">
                      No images match the selected filters.
                    </Typography>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {renderPagination('bottom')}
        </TableContainer>
      )}

      <ColumnVisibilityDialog
        open={columnDialogOpen}
        title="Choose image table columns"
        columns={orderedColumnOptions}
        visibleColumns={visibleColumns}
        onClose={() => setColumnDialogOpen(false)}
        onToggleColumn={handleColumnVisibilityToggle}
        onReorderColumns={setColumnOrder}
      />

      {/* Action menu */}
      <Menu anchorEl={menuAnchor} open={Boolean(menuAnchor)} onClose={handleMenuClose}>
        <MenuItem onClick={handleMenuView} disabled={!onViewImage}>
          <ListItemIcon>
            <VisibilityIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>View</ListItemText>
        </MenuItem>
        <MenuItem onClick={handleMenuDetails}>
          <ListItemIcon>
            <InfoIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Details</ListItemText>
        </MenuItem>
        <MenuItem onClick={handleMenuMove}>
          <ListItemIcon>
            <DriveFileMoveIcon fontSize="small" />
          </ListItemIcon>
          <ListItemText>Move</ListItemText>
        </MenuItem>
        <MenuItem onClick={handleMenuDelete}>
          <ListItemIcon>
            <DeleteIcon fontSize="small" color="primary" />
          </ListItemIcon>
          <ListItemText sx={{ color: 'primary.main' }}>Delete</ListItemText>
        </MenuItem>
      </Menu>

      {/* Edit image modal */}
      <EditImageModal
        open={editOpen}
        onClose={() => {
          setEditOpen(false)
          setEditingImage(null)
        }}
        onSave={async (data) => {
          if (await handleSaveImage(data)) {
            onCategoriesChanged?.()
          }
        }}
        onDelete={
          editingImage
            ? async () => {
                await deleteImage(editingImage.id)
                setSelected((prev) => {
                  const next = new Set(prev)
                  next.delete(editingImage.id)
                  return next
                })
                setEditOpen(false)
                setEditingImage(null)
                await loadImages()
                onCategoriesChanged?.()
              }
            : undefined
        }
        onReplace={
          editingImage
            ? async ({ file, formData }: ReplaceImageData) => {
                const abort = new AbortController()
                replaceAbortRef.current = abort
                setReplaceProgress(0)
                try {
                  const result = await replaceImage(
                    editingImage.id,
                    file,
                    (fraction) => {
                      setReplaceProgress(fraction)
                    },
                    abort.signal,
                    formData,
                  )
                  onReplaceImage?.(result.id, file.name, file.size)
                  invalidateMovedImageScopes(editingImage.category_id ?? null, formData.category_id)
                  setEditOpen(false)
                  setEditingImage(null)
                  await loadImages()
                  onCategoriesChanged?.()
                } catch (err) {
                  if (err instanceof DOMException && err.name === 'AbortError') {
                    setEditOpen(false)
                    setEditingImage(null)
                    return
                  }
                  throw err
                } finally {
                  replaceAbortRef.current = null
                  setReplaceProgress(undefined)
                }
              }
            : undefined
        }
        onCancelReplace={() => replaceAbortRef.current?.abort()}
        replaceUploadProgress={replaceProgress}
        image={editingImage}
        categories={categories}
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        onViewImage={
          editingImage && onViewImage
            ? () => {
                const img = editingImage
                setEditOpen(false)
                setEditingImage(null)
                onViewImage(img)
              }
            : undefined
        }
      />

      {/* Upload image modal */}
      <UploadImageModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={() => {
          loadImages()
          onCategoriesChanged?.()
        }}
        categories={categories}
        collectionHomesEnabled={collectionHomesEnabled}
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        onProcessingStarted={onProcessingStarted}
        onUploadStarted={onUploadStarted}
        onUploadProgress={onUploadProgress}
        onBulkImportStarted={onBulkImportStarted}
        onUploadFailed={onUploadFailed}
      />

      {/* Bulk edit images modal */}
      <BulkEditImagesModal
        open={bulkEditOpen}
        onClose={() => setBulkEditOpen(false)}
        onSave={handleBulkSave}
        onDelete={handleBulkDelete}
        categories={categories}
        selectedCount={selected.size}
        collectionHomesEnabled={collectionHomesEnabled}
        homedSelectedCount={
          collectionHomesEnabled
            ? [...selected].filter(
                (id) => images.find((i) => i.id === id)?.home_collection_id != null,
              ).length
            : 0
        }
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        allCategoryHidden={
          selected.size > 0 &&
          [...selected].every((id) => {
            const img = images.find((i) => i.id === id)
            return img != null && isImageCategoryHidden(img)
          })
        }
      />

      {/* Delete confirmation dialog */}
      <Dialog
        open={deleteDialogOpen}
        onClose={() => {
          if (!deleting) handleCloseDeleteDialog()
        }}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle>Delete Image</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            You are about to delete <strong>{deleteDialogImage?.name}</strong>.
          </Typography>
          {collectionHomesEnabled && deleteDialogImage?.home_collection_id != null && (
            <Typography variant="body2" color="text.secondary">
              This image lives in{' '}
              <strong>{deleteDialogImage.location?.home_collection_name ?? 'a collection'}</strong>{' '}
              — deleting removes it there.
              {deleteImageLinks?.imageId === deleteDialogImage.id &&
                (deleteImageLinks.names.length > 0 || deleteImageLinks.hiddenCount > 0) &&
                ` It is also linked in ${formatLinkingCollections(deleteImageLinks.names, deleteImageLinks.hiddenCount)} — it disappears from all of them.`}
            </Typography>
          )}
          <Typography variant="body2" color="text.secondary">
            To delete multiple images at once, select them and use the <strong>Bulk Edit</strong>{' '}
            option.
          </Typography>
          <Divider />
          <Box>
            <Button
              size="small"
              color="error"
              variant="contained"
              onClick={handleConfirmDeleteImage}
              disabled={deleting}
              fullWidth
            >
              Delete Image
            </Button>
            <Typography
              variant="caption"
              color="text.secondary"
              sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
            >
              This moves the image to Recently deleted. An admin can restore it.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={handleCloseDeleteDialog} disabled={deleting}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>

      <FailedUploadsDialog
        open={failedUploadsOpen}
        onClose={() => setFailedUploadsOpen(false)}
        onDismiss={onDismissFailedUpload}
      />

      {/* Move image modal */}
      <MoveImageDialog
        open={moveOpen}
        onClose={() => {
          setMoveOpen(false)
          setMovingImage(null)
        }}
        onMove={handleMoveImage}
        image={movingImage}
        categories={categories}
        collectionHomesEnabled={collectionHomesEnabled}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        programs={programs}
        groups={groups}
      />
    </Box>
  )
}
