import { useState, useMemo, useCallback, useEffect, useReducer, useRef } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import IconButton from '@mui/material/IconButton'
import Link from '@mui/material/Link'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import AddIcon from '@mui/icons-material/Add'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import CollectionsIcon from '@mui/icons-material/Collections'
import DeleteIcon from '@mui/icons-material/Delete'
import DragIndicatorIcon from '@mui/icons-material/DragIndicator'
import EditIcon from '@mui/icons-material/Edit'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Visibility from '@mui/icons-material/Visibility'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import ListItemIcon from '@mui/material/ListItemIcon'
import type { Category, CollectionSummary, Group, ImageItem, Program } from '../types'
import {
  fetchCategoryDeleteImpact,
  fetchCollectionDeleteImpact,
  fetchConvertToCategoryImpact,
  type CategoryDeleteImpact,
  type LinkedOriginalMove,
  type CollectionDeleteImpact,
  type ConvertToCategoryImpact,
  type TileOrderItemRef,
} from '../api'
import { narrowGroupIds, narrowProgramIds } from '../categoryUtils'
import { linkedElsewhereSummary } from '../collectionUtils'
import { findCategoryPath, isCategoryHiddenInTree } from '../treeUtils'
import { getVisibilityColors } from '../theme'
import { MAX_DEPTH } from '../types'
import { useColorMode } from '../useColorMode'
import AccessCue from './AccessCue'
import AddCategoryDialog from './AddCategoryDialog'
import CategoryRestrictionIcons from './CategoryRestrictionIcons'
import EditCategoryDialog from './EditCategoryDialog'
import MoveOriginalsDialog, { type OriginalRow } from './MoveOriginalsDialog'
import {
  flattenCategoryOptions,
  flattenDestinationOptions,
  formatCategoryItemCounts,
  getAncestorHiddenIds,
  type FlatCategoryOption,
} from './categoryOptionUtils'
import {
  collectCategorySortOrders,
  collectCollectionsByParent,
  collectImagesByParent,
  diffCollectionMoves,
  diffParentMoves,
  flattenStructureOptions,
  interleavedTileOrders,
  reorderFlatOptions,
} from './manageCategoriesDialogUtils'
import type {
  CollectionMove,
  FlatOption,
  ParentMove,
  ScopeOrder,
  StructureRow,
} from './manageCategoriesDialogUtils'
import { tileOrderingCoordinator } from '../tileOrdering'
import { useCategoryTreeExpansionPreferences } from '../useCategoryTreeExpansionPreferences'

/** Collect all descendant IDs of a given category from the flat list. */
function getDescendantIds(options: StructureRow[], dragId: number): Set<number> {
  const ids = new Set<number>()
  const idx = options.findIndex((o) => o.id === dragId)
  if (idx < 0) return ids
  const baseDepth = options[idx].depth
  for (let i = idx + 1; i < options.length; i++) {
    if (options[i].depth <= baseDepth) break
    ids.add(options[i].id)
  }
  return ids
}

interface DropTarget {
  index: number
  depth: number
  parentId: number | null
}

/** Mixed category + collection refs per ordering scope in flat-list row
 *  order (#2099) — the dropped list's view of every structure member, so a
 *  cross-type reorder persists even when each per-type order is unchanged. */
function groupStructureRefsByParent(rows: StructureRow[]): Map<string, TileOrderItemRef[]> {
  const map = new Map<string, TileOrderItemRef[]>()
  for (const row of rows) {
    const key = String(row.parentId)
    if (!map.has(key)) map.set(key, [])
    map
      .get(key)!
      .push(
        row.kind === 'collection'
          ? { type: 'collection', id: -row.id }
          : { type: 'category', id: row.id },
      )
  }
  return map
}

/**
 * Compute the drop target from cursor position relative to the list.
 *
 * Collection-leaf rules (#2099, epic #2091 decision 2): nothing nests under
 * a collection — when the row above is a leaf the depth clamps to the leaf's
 * own depth, and the upward parent scan skips leaves. A dragged collection
 * can also never reach depth 0 (unfiled = personal is a Move-dialog action,
 * not a drag), so a drop that resolves to the root is no target at all.
 */
function computeDropTarget(
  options: StructureRow[],
  collapsedDescendantIds: Set<number>,
  dragId: number,
  listElement: HTMLElement,
  clientY: number,
  clientX: number,
): DropTarget | null {
  const dragKind = options.find((o) => o.id === dragId)?.kind ?? 'category'
  const descendantIds = getDescendantIds(options, dragId)
  const visibleOptions = options.filter(
    (o) => !collapsedDescendantIds.has(o.id) && o.id !== dragId && !descendantIds.has(o.id),
  )
  const listItems = Array.from(listElement.querySelectorAll<HTMLElement>('[data-category-id]'))
  const visibleElements = listItems.filter((el) => {
    const elId = Number(el.dataset.categoryId)
    return !collapsedDescendantIds.has(elId) && elId !== dragId && !descendantIds.has(elId)
  })

  let insertAfterVisIdx = -1
  for (let i = 0; i < visibleElements.length; i++) {
    const rect = visibleElements[i].getBoundingClientRect()
    const midY = rect.top + rect.height / 2
    if (clientY > midY) {
      insertAfterVisIdx = i
    } else {
      break
    }
  }

  let targetIndex: number
  if (insertAfterVisIdx < 0) {
    targetIndex = 0
  } else if (insertAfterVisIdx >= visibleOptions.length) {
    targetIndex = options.length
  } else {
    const afterOption = visibleOptions[insertAfterVisIdx]
    const origIdx = options.findIndex((o) => o.id === afterOption.id)
    targetIndex = origIdx + 1
  }

  const listRect = listElement.getBoundingClientRect()
  const relX = clientX - listRect.left
  // Rows render at pl = 16px + depth * 24px (the drop indicator draws at
  // the same `16 + depth * 24`). Measuring from the list edge without the
  // 16px base reads every row one level too deep — a leftward outdent
  // below the parent could never reach depth 0 from the row surface,
  // snapping the dragged child back (#2123 feel-test).
  const rawDepth = Math.max(0, Math.round((relX - 16) / 24))

  let minDepth = 0
  let maxDepth = 0

  if (insertAfterVisIdx < 0) {
    minDepth = 0
    maxDepth = 0
  } else {
    const above = visibleOptions[insertAfterVisIdx]
    if (above) {
      // Category rows cap one level below leaves: collections sit at
      // parentCategory.depth + 1, so a collection filed under a deepest
      // category (depth MAX_DEPTH - 1) lives at MAX_DEPTH. Clamping a
      // collection drag to the category ceiling would refile it to the
      // parent instead of reordering it among its siblings.
      maxDepth = Math.min(
        above.kind === 'collection' ? above.depth : above.depth + 1,
        dragKind === 'collection' ? MAX_DEPTH : MAX_DEPTH - 1,
      )
    }
    const belowVisIdx = insertAfterVisIdx + 1
    if (belowVisIdx < visibleOptions.length) {
      minDepth = Math.min(visibleOptions[belowVisIdx].depth, maxDepth)
    }
  }
  if (dragKind === 'collection') {
    minDepth = Math.max(minDepth, 1)
  }

  const depth = Math.max(minDepth, Math.min(rawDepth, maxDepth))

  let parentId: number | null = null
  if (depth > 0 && insertAfterVisIdx >= 0) {
    for (let i = insertAfterVisIdx; i >= 0; i--) {
      if (visibleOptions[i].depth === depth - 1 && visibleOptions[i].kind !== 'collection') {
        parentId = visibleOptions[i].id
        break
      }
      if (visibleOptions[i].depth < depth - 1) break
    }
  }

  // A collection can only land inside a category — never at the root.
  if (dragKind === 'collection' && parentId == null) return null

  return { index: targetIndex, depth, parentId }
}

interface ManageCategoriesDialogProps {
  open: boolean
  onClose: () => void
  categories: Category[]
  uncategorizedImages?: ImageItem[]
  onCategoryNavigate?: (categoryId: number) => void
  onAddCategory: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => Promise<number | void>
  onDeleteCategory: (categoryId: number) => Promise<void>
  onMoveOriginals?: (moves: LinkedOriginalMove[], remaining: number) => Promise<unknown>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => Promise<void>
  programs?: Program[]
  groups?: Group[]
  onToggleVisibility?: (categoryId: number) => Promise<void>
  /**
   * Persist a drop through the shared ordering contract (epic #975, issue
   * #982): parent changes first, then the full interleaved order of every
   * affected scope via the tile-ordering coordinator. `collectionMoves`
   * (#2099) carries collections refiled to another category.
   */
  onReorderTiles?: (
    moves: ParentMove[],
    scopes: ScopeOrder[],
    collectionMoves?: CollectionMove[],
  ) => Promise<void> | void
  onReorderComplete?: () => Promise<void> | void
  /** Called when a category drag starts or ends so the app can pause refreshes. */
  onDragActiveChange?: (active: boolean) => void
  /** Epic #2091: collection leaves, structure menus and conversion actions.
   *  Off — the dialog is exactly the legacy Manage Categories dialog. */
  collectionHomesEnabled?: boolean
  /** Follow the name to the collection detail, without editing it. */
  onCollectionNavigate?: (collectionId: number) => void
  /** Explicit Manage Images action in the row menu. */
  onCollectionManage?: (collectionId: number) => void
  /** Open the Move Collection dialog for a collection row. */
  onRequestMoveCollection?: (collection: CollectionSummary) => void
  onConvertCategoryToCollection?: (categoryId: number) => Promise<void>
  onConvertCollectionToPersonal?: (collection: CollectionSummary) => Promise<void>
  onConvertCollectionToCategory?: (collection: CollectionSummary) => Promise<void>
  onDeleteCollection?: (collection: CollectionSummary) => Promise<void>
  /** Open the one-category duplicates report (#2103). */
  onOpenDuplicatesReport?: () => void
}

export default function ManageCategoriesDialog({
  open,
  onClose,
  categories,
  uncategorizedImages = [],
  onCategoryNavigate,
  onAddCategory,
  onDeleteCategory,
  onMoveOriginals,
  onEditCategory,
  onToggleVisibility,
  onReorderTiles,
  onReorderComplete,
  onDragActiveChange,
  programs = [],
  groups = [],
  collectionHomesEnabled = false,
  onCollectionNavigate,
  onCollectionManage,
  onRequestMoveCollection,
  onConvertCategoryToCollection,
  onConvertCollectionToPersonal,
  onConvertCollectionToCategory,
  onDeleteCollection,
  onOpenDuplicatesReport,
}: ManageCategoriesDialogProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)

  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addParentId, setAddParentId] = useState<number | null>(null)
  const [addParentLabel, setAddParentLabel] = useState<string | undefined>(undefined)

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<StructureRow | null>(null)
  const [deleteImpact, setDeleteImpact] = useState<CategoryDeleteImpact | null>(null)
  const [deleteImpactLoading, setDeleteImpactLoading] = useState(false)
  const [review, setReview] = useState<OriginalRow[] | null>(null)
  const moveOptions = useMemo(() => {
    if (
      !pendingDelete ||
      !onMoveOriginals ||
      !collectionHomesEnabled ||
      !deleteImpact?.linked_elsewhere.length ||
      deleteImpact.collections.length
    )
      return []
    const source = findCategoryPath(categories, pendingDelete.id)?.at(-1)
    if (!source) return []
    const sources = new Map<number, number>()
    for (const [id, images] of collectImagesByParent([source], [])) {
      for (const image of images) sources.set(image.id, Number(id))
    }
    const homes = new Map<number, CollectionSummary>()
    for (const { collection } of flattenDestinationOptions(categories, new Set([source.id]))) {
      if (collection) homes.set(collection.id, collection)
    }
    return deleteImpact.linked_elsewhere.map(({ image_id, image_name, collections }) => ({
      image: { id: image_id, name: image_name, categoryId: sources.get(image_id) },
      destinations: sources.has(image_id)
        ? collections.flatMap(({ id }) => homes.get(id) ?? [])
        : [],
    }))
  }, [categories, pendingDelete, deleteImpact, onMoveOriginals, collectionHomesEnabled])
  const canMoveLinked = moveOptions.some((row) => row.destinations.length > 0)

  // Row overflow menu (#2099): convert actions on category rows; the full
  // action set on collection leaves.
  const [rowMenu, setRowMenu] = useState<{ anchor: HTMLElement; row: StructureRow } | null>(null)

  // Conversion/delete confirmation state for structure actions (#2099).
  const [pendingConvertCategory, setPendingConvertCategory] = useState<StructureRow | null>(null)
  const [pendingConvertToCategory, setPendingConvertToCategory] =
    useState<CollectionSummary | null>(null)
  const [convertToCategoryImpact, setConvertToCategoryImpact] =
    useState<ConvertToCategoryImpact | null>(null)
  const [convertToCategoryImpactLoading, setConvertToCategoryImpactLoading] = useState(false)
  const [pendingDeleteCollection, setPendingDeleteCollection] = useState<CollectionSummary | null>(
    null,
  )
  const [collectionDeleteImpact, setCollectionDeleteImpact] =
    useState<CollectionDeleteImpact | null>(null)
  const [collectionDeleteImpactLoading, setCollectionDeleteImpactLoading] = useState(false)
  // Convert-to-personal confirm (#2101) — the delete-impact payload is the
  // exact "what does this collection hold" data the warning needs.
  const [pendingConvertPersonal, setPendingConvertPersonal] = useState<CollectionSummary | null>(
    null,
  )
  const [convertPersonalImpact, setConvertPersonalImpact] = useState<CollectionDeleteImpact | null>(
    null,
  )
  const [convertPersonalImpactLoading, setConvertPersonalImpactLoading] = useState(false)

  const [editDialogOpen, setEditDialogOpen] = useState(false)
  const [editingCategoryId, setEditingCategoryId] = useState<number | null>(null)

  // Re-render when the shared tile-ordering coordinator changes so sibling
  // order reflects the newest local intent (optimistic/pending order) instead
  // of snapping back to the last-loaded sort_order while a save is in flight.
  const [coordinatorVersion, bumpCoordinatorVersion] = useReducer((v: number) => v + 1, 0)
  useEffect(
    () => tileOrderingCoordinator.subscribe(bumpCoordinatorVersion),
    [bumpCoordinatorVersion],
  )

  const baseOptions = useMemo((): StructureRow[] => {
    if (collectionHomesEnabled) return flattenStructureOptions(categories)
    // Legacy shape — collection-free rows carrying the extra fields as
    // zeroes so the row renderer can stay uniform.
    return flattenCategoryOptions(categories).map((o) => ({
      ...o,
      kind: 'category' as const,
      descendantCollectionCount: 0,
      directChildCount: 0,
      directCollectionCount: 0,
    }))
  }, [categories, collectionHomesEnabled])
  type OptimisticOptions = {
    id: number
    baseOptions: StructureRow[]
    options: StructureRow[]
  }
  const [optimisticOptions, setOptimisticOptions] = useState<OptimisticOptions | null>(null)
  const optimisticOptionsRef = useRef<OptimisticOptions | null>(null)
  const options = useMemo(
    () =>
      optimisticOptions?.baseOptions === baseOptions
        ? optimisticOptions.options
        : reorderFlatOptions(
            baseOptions,
            (parentId) => tileOrderingCoordinator.getScope(parentId).displayOrder,
          ),
    // coordinatorVersion invalidates the memo whenever the coordinator's
    // per-scope display orders change (the coordinator is read imperatively,
    // so the linter cannot see the dependency).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [baseOptions, coordinatorVersion, optimisticOptions],
  )
  const [dragId, setDragId] = useState<number | null>(null)
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  // Track drag generations so an older drop that resolves during a newer drag
  // cannot emit onDragActiveChange(false) and clear the newer drag.
  const dragGenRef = useRef(0)
  const currentDragGenRef = useRef<number | null>(null)
  const activeDropGensRef = useRef<Set<number>>(new Set())
  const optimisticIdRef = useRef(0)

  /** Set of category IDs whose ancestor is hidden (for cascading visibility). */
  const ancestorHiddenIds = useMemo(() => getAncestorHiddenIds(options), [options])
  const { collapsedDescendantIds, visibleOptions, isExpanded, toggleExpanded } =
    useCategoryTreeExpansionPreferences(options)

  const addSiblingNames = useMemo(
    () => options.filter((o) => o.parentId === addParentId).map((o) => o.label),
    [options, addParentId],
  )

  // Derive editingCategory from ID + options so it stays fresh without an extra render
  const editingCategory = useMemo(
    () =>
      editingCategoryId != null ? (options.find((o) => o.id === editingCategoryId) ?? null) : null,
    [editingCategoryId, options],
  )

  const editSiblingNames = useMemo(
    () =>
      editingCategory
        ? options
            .filter((o) => o.parentId === editingCategory.parentId && o.id !== editingCategory.id)
            .map((o) => o.label)
        : [],
    [options, editingCategory],
  )

  const addInheritedProgramIds = useMemo(() => {
    if (addParentId == null) return []
    const ancestors: FlatCategoryOption[] = []
    let curId: number | null = addParentId
    while (curId != null) {
      const anc: FlatCategoryOption | undefined = options.find((o) => o.id === curId)
      if (!anc) break
      ancestors.push(anc)
      curId = anc.parentId
    }
    ancestors.reverse()
    return narrowProgramIds(ancestors)
  }, [addParentId, options])

  const inheritedProgramIds = useMemo(() => {
    if (!editingCategory) return []
    const ancestors: FlatCategoryOption[] = []
    let curParentId: number | null = editingCategory.parentId
    while (curParentId != null) {
      const ancestor: FlatCategoryOption | undefined = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      ancestors.push(ancestor)
      curParentId = ancestor.parentId
    }
    ancestors.reverse()
    return narrowProgramIds(ancestors)
  }, [editingCategory, options])

  const currentProgramIds = useMemo(
    () => editingCategory?.programIds ?? [],
    [editingCategory?.programIds],
  )

  const addInheritedGroupIds = useMemo(() => {
    if (addParentId == null) return []
    const ancestors: FlatCategoryOption[] = []
    let curId: number | null = addParentId
    while (curId != null) {
      const anc: FlatCategoryOption | undefined = options.find((o) => o.id === curId)
      if (!anc) break
      ancestors.push(anc)
      curId = anc.parentId
    }
    ancestors.reverse()
    return narrowGroupIds(ancestors)
  }, [addParentId, options])

  const inheritedGroupIds = useMemo(() => {
    if (!editingCategory) return []
    const ancestors: FlatCategoryOption[] = []
    let curParentId: number | null = editingCategory.parentId
    while (curParentId != null) {
      const ancestor: FlatCategoryOption | undefined = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      ancestors.push(ancestor)
      curParentId = ancestor.parentId
    }
    ancestors.reverse()
    return narrowGroupIds(ancestors)
  }, [editingCategory, options])

  const currentGroupIds = useMemo(
    () => editingCategory?.groupIds ?? [],
    [editingCategory?.groupIds],
  )

  const editAncestorHidden = useMemo(() => {
    if (!editingCategory) return false
    let curParentId: number | null = editingCategory.parentId
    while (curParentId != null) {
      const ancestor = options.find((o) => o.id === curParentId)
      if (!ancestor) break
      if (ancestor.status === 'hidden') return true
      curParentId = ancestor.parentId
    }
    return false
  }, [editingCategory, options])

  const editingChildCategories = useMemo(() => {
    if (!editingCategory) return []
    const path = findCategoryPath(categories, editingCategory.id)
    const node = path?.[path.length - 1]
    return node?.children ?? []
  }, [editingCategory, categories])

  const handleAddClick = (parentId: number | null, parentLabel?: string) => {
    setAddParentId(parentId)
    setAddParentLabel(parentLabel)
    setAddDialogOpen(true)
  }

  const handleAddCategory = async (
    label: string,
    programIds: number[],
    groupIds: number[],
    status?: 'active' | 'hidden',
  ) => {
    await onAddCategory(label, addParentId, programIds, groupIds, status)
  }

  const handleDeleteClick = useCallback((opt: StructureRow) => {
    setPendingDelete(opt)
    setDeleteImpact(null)
    setConfirmDeleteOpen(true)
    setDeleteImpactLoading(true)
  }, [])

  useEffect(() => {
    if (!pendingDelete) return
    // Preflight for the confirmation copy and blocking-collections guard;
    // a failed fetch degrades to count-free wording rather than blocking.
    let cancelled = false
    fetchCategoryDeleteImpact(pendingDelete.id)
      .then((impact) => {
        if (!cancelled) setDeleteImpact(impact)
      })
      .catch(() => {
        if (!cancelled) setDeleteImpact(null)
      })
      .finally(() => {
        if (!cancelled) setDeleteImpactLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [pendingDelete])

  const handleConfirmDelete = useCallback(async () => {
    if (pendingDelete) {
      await onDeleteCategory(pendingDelete.id)
    }
    setConfirmDeleteOpen(false)
    setPendingDelete(null)
    setDeleteImpact(null)
    setDeleteImpactLoading(false)
  }, [pendingDelete, onDeleteCategory])

  const handleCancelDelete = useCallback(() => {
    setReview(null)
    setConfirmDeleteOpen(false)
    setPendingDelete(null)
    setDeleteImpact(null)
    setDeleteImpactLoading(false)
  }, [])

  const handleEditClick = useCallback((opt: FlatOption) => {
    setEditingCategoryId(opt.id)
    setEditDialogOpen(true)
  }, [])

  const handleEditSave = useCallback(
    async (
      newLabel: string,
      programIds?: number[],
      groupIds?: number[],
      status?: 'active' | 'hidden',
    ) => {
      if (editingCategory && onEditCategory) {
        await onEditCategory(editingCategory.id, newLabel, programIds, groupIds, status)
      }
    },
    [editingCategory, onEditCategory],
  )

  // ── Structure actions (#2099) ───────────────────────────

  const closeRowMenu = useCallback(() => setRowMenu(null), [])

  const handleConvertCategoryClick = useCallback((opt: StructureRow) => {
    setRowMenu(null)
    setPendingConvertCategory(opt)
  }, [])

  const handleConfirmConvertCategory = useCallback(async () => {
    if (pendingConvertCategory && onConvertCategoryToCollection) {
      await onConvertCategoryToCollection(pendingConvertCategory.id)
    }
    setPendingConvertCategory(null)
  }, [pendingConvertCategory, onConvertCategoryToCollection])

  // Convert-to-personal warns before acting (#2101): unfiling a collection
  // that holds images lands it Hidden until refiled (epic decision 12).
  const handleConvertToPersonal = useCallback((collection: CollectionSummary) => {
    setRowMenu(null)
    setPendingConvertPersonal(collection)
    setConvertPersonalImpact(null)
    setConvertPersonalImpactLoading(true)
    fetchCollectionDeleteImpact(collection.id)
      .then(setConvertPersonalImpact)
      .catch(() => setConvertPersonalImpact(null))
      .finally(() => setConvertPersonalImpactLoading(false))
  }, [])

  const handleConfirmConvertToPersonal = useCallback(async () => {
    if (pendingConvertPersonal && onConvertCollectionToPersonal) {
      await onConvertCollectionToPersonal(pendingConvertPersonal)
    }
    setPendingConvertPersonal(null)
    setConvertPersonalImpact(null)
    setConvertPersonalImpactLoading(false)
  }, [pendingConvertPersonal, onConvertCollectionToPersonal])

  const handleConvertToCategoryClick = useCallback((collection: CollectionSummary) => {
    setRowMenu(null)
    setPendingConvertToCategory(collection)
    setConvertToCategoryImpact(null)
    // Preflight for the confirmation copy; a failed fetch degrades to
    // count-free wording rather than blocking the conversion. Confirm is
    // disabled while the impact loads so the destructive-effects warning
    // (dropped links, lost saved views/labels) is never skipped.
    setConvertToCategoryImpactLoading(true)
    fetchConvertToCategoryImpact(collection.id)
      .then(setConvertToCategoryImpact)
      .catch(() => setConvertToCategoryImpact(null))
      .finally(() => setConvertToCategoryImpactLoading(false))
  }, [])

  const handleConfirmConvertToCategory = useCallback(async () => {
    if (pendingConvertToCategory && onConvertCollectionToCategory) {
      await onConvertCollectionToCategory(pendingConvertToCategory)
    }
    setPendingConvertToCategory(null)
    setConvertToCategoryImpact(null)
    setConvertToCategoryImpactLoading(false)
  }, [pendingConvertToCategory, onConvertCollectionToCategory])

  const handleDeleteCollectionClick = useCallback((collection: CollectionSummary) => {
    setRowMenu(null)
    setPendingDeleteCollection(collection)
    setCollectionDeleteImpact(null)
    setCollectionDeleteImpactLoading(true)
    fetchCollectionDeleteImpact(collection.id)
      .then(setCollectionDeleteImpact)
      .catch(() => setCollectionDeleteImpact(null))
      .finally(() => setCollectionDeleteImpactLoading(false))
  }, [])

  const handleConfirmDeleteCollection = useCallback(async () => {
    if (pendingDeleteCollection && onDeleteCollection) {
      await onDeleteCollection(pendingDeleteCollection)
    }
    setPendingDeleteCollection(null)
    setCollectionDeleteImpact(null)
    setCollectionDeleteImpactLoading(false)
  }, [pendingDeleteCollection, onDeleteCollection])

  // ── Drag-and-drop handlers ──────────────────────────────

  const handleDragStart = useCallback(
    (e: React.DragEvent, id: number) => {
      const gen = ++dragGenRef.current
      currentDragGenRef.current = gen
      activeDropGensRef.current.delete(gen)
      setDragId(id)
      onDragActiveChange?.(true)
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', String(id))
    },
    [onDragActiveChange],
  )

  const handleDragEnd = useCallback(() => {
    const gen = currentDragGenRef.current
    setDragId(null)
    setDropTarget(null)
    if (gen != null && !activeDropGensRef.current.has(gen) && gen === dragGenRef.current) {
      currentDragGenRef.current = null
      onDragActiveChange?.(false)
    }
  }, [onDragActiveChange])

  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault()
      e.dataTransfer.dropEffect = 'move'
      if (dragId == null || !listRef.current) return
      const target = computeDropTarget(
        options,
        collapsedDescendantIds,
        dragId,
        listRef.current,
        e.clientY,
        e.clientX,
      )
      setDropTarget(target)
    },
    [dragId, options, collapsedDescendantIds],
  )

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault()
      // Track this drop's generation so the finally block only signals
      // onDragActiveChange(false) for the current drag, and so an older drop
      // that resolves during a newer drag cannot clear the newer drag.
      const gen = currentDragGenRef.current
      if (gen != null) activeDropGensRef.current.add(gen)
      try {
        setDragId(null)
        setDropTarget(null)
        if (dragId == null || dropTarget == null || !onReorderTiles || !listRef.current) {
          return
        }
        // Browsers fire dragover on a timer cadence, not per pointer move —
        // the dragover-derived indicator state can lag the pointer at
        // mouseup (#2123 feel-test: the line showed the stale boundary
        // while the drop landed past it). Recompute from the drop event's
        // own coordinates so the persisted result matches the release point.
        const resolvedTarget = computeDropTarget(
          options,
          collapsedDescendantIds,
          dragId,
          listRef.current,
          e.clientY,
          e.clientX,
        )
        if (resolvedTarget == null) return

        const descendantIds = getDescendantIds(options, dragId)
        const draggedIdx = options.findIndex((o) => o.id === dragId)
        if (draggedIdx < 0) {
          return
        }

        const draggedItems: StructureRow[] = [options[draggedIdx]]
        for (let i = draggedIdx + 1; i < options.length; i++) {
          if (options[i].depth <= options[draggedIdx].depth) break
          draggedItems.push(options[i])
        }

        const remaining = options.filter((o) => o.id !== dragId && !descendantIds.has(o.id))

        const depthDelta = resolvedTarget.depth - draggedItems[0].depth
        const adjustedDragged = draggedItems.map((item, idx) => ({
          ...item,
          depth: item.depth + depthDelta,
          parentId: idx === 0 ? resolvedTarget.parentId : item.parentId,
        }))

        let insertIdx = remaining.length
        for (let i = 0; i < remaining.length; i++) {
          const origIdx = options.findIndex((o) => o.id === remaining[i].id)
          if (origIdx >= resolvedTarget.index) {
            insertIdx = i
            break
          }
        }

        const newList = [
          ...remaining.slice(0, insertIdx),
          ...adjustedDragged,
          ...remaining.slice(insertIdx),
        ]

        const imagesByParent = collectImagesByParent(categories, uncategorizedImages)
        const collectionsByParent = collectCollectionsByParent(categories)
        // Category-oriented helpers see category rows only — collection
        // leaves travel via `collectionMoves` / `newStructureRefsByParent`
        // and must never land in a category PATCH.
        const newCatRows = newList.filter((o) => o.kind !== 'collection')
        const oldCatRows = options.filter((o) => o.kind !== 'collection')
        const moves = diffParentMoves(newCatRows, oldCatRows)
        const collectionMoves = collectionHomesEnabled ? diffCollectionMoves(newList, options) : []
        const draggedRow = options[draggedIdx]
        const newStructureRefsByParent = collectionHomesEnabled
          ? groupStructureRefsByParent(newList)
          : undefined
        const scopes = interleavedTileOrders(
          newCatRows,
          oldCatRows,
          imagesByParent,
          collectionsByParent,
          collectCategorySortOrders(categories),
          (parentId) => tileOrderingCoordinator.getScope(parentId).displayOrder,
          {
            type: draggedRow.kind === 'collection' ? 'collection' : 'category',
            id: draggedRow.kind === 'collection' ? -draggedRow.id : draggedRow.id,
          },
          newStructureRefsByParent,
        )

        if (moves.length === 0 && scopes.length === 0 && collectionMoves.length === 0) return
        const optimisticSnapshot = {
          id: ++optimisticIdRef.current,
          baseOptions,
          options: newList,
        }
        optimisticOptionsRef.current = optimisticSnapshot
        setOptimisticOptions(optimisticSnapshot)
        try {
          await onReorderTiles(moves, scopes, collectionMoves)
        } catch {
          // Error/cancel is handled by the owner; revert the optimistic tree order.
          const ownsSnapshot = optimisticOptionsRef.current?.id === optimisticSnapshot.id
          if (ownsSnapshot) {
            optimisticOptionsRef.current = null
            setOptimisticOptions(null)
          }
          if (ownsSnapshot || moves.length > 0) {
            await onReorderComplete?.()
          }
          return
        }
        const ownsSnapshot = optimisticOptionsRef.current?.id === optimisticSnapshot.id
        if (ownsSnapshot) {
          optimisticOptionsRef.current = null
          setOptimisticOptions(null)
        }
        // Success path: for pure reorders the coordinator persists
        // asynchronously and triggers the authoritative refresh itself once
        // the save commits (via its committed listener), so refreshing here
        // would only re-fetch pre-save data. Parent moves, however, were
        // already durably committed by the awaited PATCH and get no commit
        // notification if the follow-up order save conflicts/fails, so they
        // need their refresh here (releaseCleanScopes keeps any newer
        // coordinator state safe from the re-fetched data).
        if (moves.length > 0) await onReorderComplete?.()
      } finally {
        if (gen != null) activeDropGensRef.current.delete(gen)
        if (gen != null && gen === dragGenRef.current) {
          currentDragGenRef.current = null
          onDragActiveChange?.(false)
        }
      }
    },
    [
      dragId,
      dropTarget,
      options,
      baseOptions,
      categories,
      uncategorizedImages,
      collapsedDescendantIds,
      collectionHomesEnabled,
      onReorderTiles,
      onReorderComplete,
      onDragActiveChange,
    ],
  )

  // Compute the Y position and indentation for the drop indicator line.
  /* eslint-disable react-hooks/refs -- DOM measurement needed for drop indicator positioning during active drag */
  const dropIndicatorStyle = useMemo(() => {
    const listElement = listRef.current
    if (dropTarget == null || dragId == null || !listElement) return null
    const descendantIds = getDescendantIds(options, dragId)
    const listItems = Array.from(listElement.querySelectorAll<HTMLElement>('[data-category-id]'))

    const visibleElements = listItems.filter((el) => {
      const elId = Number(el.dataset.categoryId)
      return !collapsedDescendantIds.has(elId) && elId !== dragId && !descendantIds.has(elId)
    })

    const visibleOptions = options.filter(
      (o) => !collapsedDescendantIds.has(o.id) && o.id !== dragId && !descendantIds.has(o.id),
    )

    let visibleInsertIdx = visibleOptions.length
    for (let i = 0; i < visibleOptions.length; i++) {
      const origIdx = options.findIndex((o) => o.id === visibleOptions[i].id)
      if (origIdx >= dropTarget.index) {
        visibleInsertIdx = i
        break
      }
    }

    const listRect = listElement.getBoundingClientRect()
    let topPos: number

    if (visibleInsertIdx === 0 && visibleElements.length > 0) {
      const firstRect = visibleElements[0].getBoundingClientRect()
      topPos = firstRect.top - listRect.top - 1
    } else if (visibleInsertIdx >= visibleElements.length) {
      if (visibleElements.length > 0) {
        const lastRect = visibleElements[visibleElements.length - 1].getBoundingClientRect()
        topPos = lastRect.bottom - listRect.top - 1
      } else {
        topPos = 0
      }
    } else {
      const itemRect = visibleElements[visibleInsertIdx].getBoundingClientRect()
      topPos = itemRect.top - listRect.top - 1
    }

    // Rows render [30px expander slot][drag handle][label] inside their
    // depth padding, so a fixed left offset puts the line's start ~30px
    // left of every grip even when the drop nests under the row (#2123
    // feel-test). Measure a real handle and shift it by the depth
    // difference so the line starts exactly where the dropped row's grip
    // will land. Fall back to the documented anatomy when nothing is
    // measurable (e.g. dragging the only row).
    let left = 16 + dropTarget.depth * 24 + 30
    const anchorEl = visibleElements[Math.min(visibleInsertIdx, visibleElements.length - 1)]
    if (anchorEl) {
      const anchorDepth = options.find((o) => o.id === Number(anchorEl.dataset.categoryId))?.depth
      const grip = anchorEl.querySelector<HTMLElement>('[data-testid="DragIndicatorIcon"]')
      if (anchorDepth != null && grip) {
        left =
          grip.getBoundingClientRect().left - listRect.left + (dropTarget.depth - anchorDepth) * 24
      }
    }

    return {
      top: topPos,
      left,
    }
  }, [dropTarget, dragId, options, collapsedDescendantIds])
  /* eslint-enable react-hooks/refs */

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
        <DialogTitle>Manage Categories</DialogTitle>
        <DialogContent>
          <List
            dense
            disablePadding
            ref={listRef}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            sx={{ position: 'relative' }}
          >
            {/* Top-level add button */}
            <ListItem
              sx={{ pl: 2 }}
              secondaryAction={
                <Tooltip title="Add top-level category">
                  <IconButton edge="end" size="small" onClick={() => handleAddClick(null)}>
                    <AddIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              }
            >
              <ListItemText
                primary={<em>Top level</em>}
                primaryTypographyProps={{ color: 'text.secondary' }}
              />
            </ListItem>

            {visibleOptions.map((opt) => {
              const isLeaf = opt.kind === 'collection'
              const collection = opt.collection
              const inheritedHidden = ancestorHiddenIds.has(opt.id)
              const effectivelyHidden = isLeaf
                ? (collection?.hidden ?? false) || inheritedHidden
                : opt.status === 'hidden' || inheritedHidden
              const isExpandedNow = isExpanded(opt.id)
              // A category whose only children are collection leaves still
              // needs the expand toggle (devin-review on #2122, same shape).
              const hasChildren =
                !isLeaf &&
                (opt.childCount > 0 || (collectionHomesEnabled && opt.directCollectionCount > 0))
              const convertCategoryEligible =
                collectionHomesEnabled &&
                !isLeaf &&
                onConvertCategoryToCollection != null &&
                opt.parentId != null &&
                opt.directChildCount === 0 &&
                opt.directCollectionCount === 0
              const leafMenuAvailable =
                isLeaf &&
                collection != null &&
                ((collection.permissions.canEdit && onCollectionManage != null) ||
                  onRequestMoveCollection != null ||
                  onConvertCollectionToPersonal != null ||
                  (collection.type === 'sequence' &&
                    collection.permissions.canEdit &&
                    onConvertCollectionToCategory != null) ||
                  (collection.permissions.canDelete && onDeleteCollection != null))
              const hasRowMenu = convertCategoryEligible || leafMenuAvailable
              return (
                <ListItem
                  key={opt.id}
                  data-category-id={opt.id}
                  draggable={!!onReorderTiles}
                  onDragStart={(e) => handleDragStart(e, opt.id)}
                  onDragEnd={handleDragEnd}
                  sx={{
                    pl: 2 + opt.depth * 3,
                    pr: 18,
                    opacity: dragId === opt.id ? 0.4 : 1,
                    transition: 'opacity 0.15s',
                  }}
                  secondaryAction={
                    <Box sx={{ display: 'flex', gap: 0.5 }}>
                      {!isLeaf &&
                        onToggleVisibility &&
                        (() => {
                          if (inheritedHidden) {
                            return (
                              <Tooltip title="Hidden by parent category">
                                <span>
                                  <Tooltip title="Hidden by parent category">
                                    <span
                                      role="img"
                                      aria-label="Visibility: Hidden by parent category"
                                    >
                                      <VisibilityOff
                                        fontSize="small"
                                        sx={{ color: visColors.inactive }}
                                      />
                                    </span>
                                  </Tooltip>
                                </span>
                              </Tooltip>
                            )
                          }
                          return (
                            <Tooltip
                              title={
                                opt.status === 'hidden'
                                  ? 'Visibility: Show category'
                                  : 'Visibility: Hide category'
                              }
                            >
                              <IconButton
                                edge="end"
                                size="small"
                                aria-label={
                                  opt.status === 'hidden'
                                    ? 'Visibility: Show category'
                                    : 'Visibility: Hide category'
                                }
                                onClick={() => onToggleVisibility(opt.id)}
                              >
                                {opt.status === 'hidden' ? (
                                  <VisibilityOff
                                    fontSize="small"
                                    sx={{ color: visColors.inactive }}
                                  />
                                ) : (
                                  <Visibility fontSize="small" sx={{ color: visColors.active }} />
                                )}
                              </IconButton>
                            </Tooltip>
                          )
                        })()}
                      {isLeaf && inheritedHidden && !collection?.hidden && (
                        <Tooltip title="Hidden by parent category">
                          <span
                            role="img"
                            aria-label="Visibility: Hidden by parent category"
                            style={{ display: 'inline-flex' }}
                          >
                            <VisibilityOff fontSize="small" sx={{ color: visColors.inactive }} />
                          </span>
                        </Tooltip>
                      )}
                      {!isLeaf && onEditCategory && (
                        <Tooltip title="Edit category">
                          <IconButton edge="end" size="small" onClick={() => handleEditClick(opt)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {!isLeaf && opt.depth + 1 < MAX_DEPTH && (
                        <Tooltip title="Add child category">
                          <IconButton
                            edge="end"
                            size="small"
                            onClick={() => handleAddClick(opt.id, opt.label)}
                          >
                            <AddIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {!isLeaf && (
                        <Tooltip title="Delete category">
                          <IconButton
                            edge="end"
                            size="small"
                            onClick={() => handleDeleteClick(opt)}
                          >
                            <DeleteIcon
                              fontSize="small"
                              sx={{
                                color: effectivelyHidden ? visColors.inactive : 'primary.main',
                              }}
                            />
                          </IconButton>
                        </Tooltip>
                      )}
                      {hasRowMenu && (
                        <Tooltip title="More actions">
                          <IconButton
                            edge="end"
                            size="small"
                            aria-label={`More actions for ${opt.label}`}
                            onClick={(e) => setRowMenu({ anchor: e.currentTarget, row: opt })}
                          >
                            <MoreVertIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                    </Box>
                  }
                >
                  {hasChildren ? (
                    <IconButton
                      edge="start"
                      size="small"
                      aria-label={`${isExpandedNow ? 'Collapse' : 'Expand'} ${opt.label}`}
                      onClick={() => toggleExpanded(opt.id)}
                      sx={{ mr: 0.5, flexShrink: 0 }}
                    >
                      {isExpandedNow ? (
                        <ExpandMoreIcon fontSize="small" />
                      ) : (
                        <ChevronRightIcon fontSize="small" />
                      )}
                    </IconButton>
                  ) : (
                    <Box sx={{ width: 30, flexShrink: 0 }} />
                  )}
                  {onReorderTiles && (
                    <DragIndicatorIcon
                      fontSize="small"
                      sx={{ color: 'text.secondary', mr: 0.5, flexShrink: 0, cursor: 'grab' }}
                    />
                  )}
                  <ListItemText
                    primary={
                      <>
                        {opt.depth > 0 && (
                          <Typography component="span" color="text.secondary">
                            {'\u2514 '}
                          </Typography>
                        )}
                        {isLeaf && (
                          <CollectionsIcon
                            fontSize="small"
                            sx={{
                              mr: 0.5,
                              verticalAlign: 'text-bottom',
                              color: effectivelyHidden ? visColors.inactive : 'text.secondary',
                            }}
                          />
                        )}
                        {isLeaf ? (
                          onCollectionNavigate && collection ? (
                            <Link
                              component="button"
                              type="button"
                              underline="hover"
                              color={effectivelyHidden ? visColors.inactive : 'inherit'}
                              onClick={() => onCollectionNavigate(collection.id)}
                              sx={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                cursor: 'pointer',
                                p: 0,
                                border: 0,
                                background: 'none',
                                font: 'inherit',
                                textAlign: 'left',
                              }}
                            >
                              {opt.label}
                            </Link>
                          ) : (
                            <Typography
                              component="span"
                              sx={{ color: effectivelyHidden ? visColors.inactive : undefined }}
                            >
                              {opt.label}
                            </Typography>
                          )
                        ) : onCategoryNavigate ? (
                          <Link
                            component="button"
                            type="button"
                            underline="hover"
                            color={effectivelyHidden ? visColors.inactive : 'inherit'}
                            onClick={() => onCategoryNavigate(opt.id)}
                            sx={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              cursor: 'pointer',
                              p: 0,
                              border: 0,
                              background: 'none',
                              font: 'inherit',
                              textAlign: 'left',
                            }}
                          >
                            {opt.label}
                          </Link>
                        ) : (
                          <Typography
                            component="span"
                            sx={{ color: effectivelyHidden ? visColors.inactive : undefined }}
                          >
                            {opt.label}
                          </Typography>
                        )}
                        <Typography
                          component="span"
                          variant="body2"
                          color="text.secondary"
                          sx={{ ml: 0.5, fontSize: '0.9em' }}
                        >
                          (
                          {isLeaf
                            ? formatCategoryItemCounts(0, opt.imageCount)
                            : formatCategoryItemCounts(
                                opt.childCount,
                                opt.imageCount,
                                collectionHomesEnabled ? opt.descendantCollectionCount : 0,
                              )}
                          )
                        </Typography>
                        <CategoryRestrictionIcons
                          hasProgramRestriction={
                            opt.programIds.length > 0 || opt.inheritedProgramRestriction
                          }
                          inheritedProgramRestriction={opt.inheritedProgramRestriction}
                          hasGroupRestriction={
                            opt.groupIds.length > 0 || opt.inheritedGroupRestriction
                          }
                          inheritedGroupRestriction={opt.inheritedGroupRestriction}
                          hidden={effectivelyHidden}
                          onProgramClick={
                            !isLeaf && onEditCategory ? () => handleEditClick(opt) : undefined
                          }
                          onGroupClick={
                            !isLeaf && onEditCategory ? () => handleEditClick(opt) : undefined
                          }
                        />
                        {isLeaf && collection != null && (
                          <AccessCue
                            variant="icon"
                            visibility={collection.visibility}
                            hidden={collection.hidden}
                            accessLevel={collection.accessLevel}
                            hasScopeChips={
                              opt.programIds.length > 0 ||
                              opt.groupIds.length > 0 ||
                              opt.inheritedProgramRestriction ||
                              opt.inheritedGroupRestriction
                            }
                            sx={{ ml: 0.5, verticalAlign: 'text-bottom' }}
                          />
                        )}
                      </>
                    }
                  />
                </ListItem>
              )
            })}

            {options.length === 0 && (
              <ListItem>
                <ListItemText
                  primary="No categories yet."
                  primaryTypographyProps={{ color: 'text.secondary', fontStyle: 'italic' }}
                />
              </ListItem>
            )}

            {/* Drop indicator line */}
            {dropIndicatorStyle && dragId != null && (
              <Box
                sx={{
                  position: 'absolute',
                  top: dropIndicatorStyle.top,
                  left: dropIndicatorStyle.left,
                  right: 16,
                  height: 2,
                  bgcolor: 'primary.main',
                  borderRadius: 1,
                  pointerEvents: 'none',
                  zIndex: 10,
                  '&::before': {
                    content: '""',
                    position: 'absolute',
                    left: -4,
                    top: -3,
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    bgcolor: 'primary.main',
                  },
                }}
              />
            )}
          </List>
        </DialogContent>
        <DialogActions>
          {collectionHomesEnabled && onOpenDuplicatesReport != null && (
            <Button size="small" sx={{ mr: 'auto' }} onClick={onOpenDuplicatesReport}>
              One-category duplicates…
            </Button>
          )}
          <Button size="small" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      <AddCategoryDialog
        open={addDialogOpen}
        onClose={() => setAddDialogOpen(false)}
        onAdd={handleAddCategory}
        parentLabel={addParentLabel}
        ancestorHidden={addDialogOpen && isCategoryHiddenInTree(categories, addParentId)}
        siblingNames={addSiblingNames}
        programs={programs}
        inheritedProgramIds={addInheritedProgramIds}
        groups={groups}
        inheritedGroupIds={addInheritedGroupIds}
      />

      {onEditCategory && (
        <EditCategoryDialog
          open={editDialogOpen && editingCategory != null}
          onClose={() => {
            setEditDialogOpen(false)
            setEditingCategoryId(null)
          }}
          onSave={handleEditSave}
          currentLabel={editingCategory?.label ?? ''}
          siblingNames={editSiblingNames}
          programs={programs}
          currentProgramIds={currentProgramIds}
          inheritedProgramIds={inheritedProgramIds}
          groups={groups}
          currentGroupIds={currentGroupIds}
          inheritedGroupIds={inheritedGroupIds}
          categoryStatus={editingCategory?.status}
          ancestorHidden={editAncestorHidden}
          childCategories={editingChildCategories}
        />
      )}

      {/* Row overflow menu (#2099): the convert action on category rows;
          the full action set on collection leaves. */}
      <Menu anchorEl={rowMenu?.anchor ?? null} open={rowMenu != null} onClose={closeRowMenu}>
        {rowMenu != null &&
          rowMenu.row.kind === 'category' &&
          onConvertCategoryToCollection != null && (
            <MenuItem onClick={() => handleConvertCategoryClick(rowMenu.row)}>
              Convert to collection
            </MenuItem>
          )}
        {rowMenu != null &&
          rowMenu.row.kind === 'collection' &&
          rowMenu.row.collection != null &&
          (() => {
            const collection = rowMenu.row.collection!
            return [
              collection.permissions.canEdit && onCollectionManage != null ? (
                <MenuItem
                  key="manage"
                  onClick={() => {
                    closeRowMenu()
                    onCollectionManage(collection.id)
                  }}
                >
                  Manage Images
                </MenuItem>
              ) : null,
              onRequestMoveCollection != null ? (
                <MenuItem
                  key="move"
                  onClick={() => {
                    closeRowMenu()
                    onRequestMoveCollection(collection)
                  }}
                >
                  Move
                </MenuItem>
              ) : null,
              onConvertCollectionToPersonal != null ? (
                <MenuItem key="personal" onClick={() => void handleConvertToPersonal(collection)}>
                  Convert to personal collection
                </MenuItem>
              ) : null,
              collection.type === 'sequence' &&
              collection.permissions.canEdit &&
              onConvertCollectionToCategory != null ? (
                <MenuItem key="convert" onClick={() => handleConvertToCategoryClick(collection)}>
                  Convert to category
                </MenuItem>
              ) : null,
              collection.permissions.canDelete && onDeleteCollection != null ? (
                <MenuItem key="delete" onClick={() => handleDeleteCollectionClick(collection)}>
                  <ListItemIcon sx={{ minWidth: 32 }}>
                    <DeleteIcon fontSize="small" color="error" />
                  </ListItemIcon>
                  Delete
                </MenuItem>
              ) : null,
            ]
          })()}
      </Menu>

      {/* Convert category → collection (#2099, epic #2091 decision 24's
          escape hatch). Eligibility is enforced server-side; the menu item
          only renders for leaf categories with no filed collections. */}
      <Dialog open={pendingConvertCategory != null} onClose={() => setPendingConvertCategory(null)}>
        <DialogTitle>Convert to collection</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Convert <strong>{pendingConvertCategory?.label}</strong> to a collection?
          </DialogContentText>
          <DialogContentText sx={{ mt: 1 }}>
            Its images become members of a new sequence collection filed where the category is now,
            carrying the category&apos;s name, cover, restrictions and visibility. Students see one
            tile instead of two. The category is removed.
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingConvertCategory(null)}>
            Cancel
          </Button>
          <Button
            size="small"
            onClick={() => void handleConfirmConvertCategory()}
            variant="contained"
          >
            Convert
          </Button>
        </DialogActions>
      </Dialog>

      {/* Convert collection → category (#2099, epic #2091 decision 23) —
          linked members are dropped, saved views and labels are lost. */}
      <Dialog
        open={pendingConvertToCategory != null}
        onClose={() => setPendingConvertToCategory(null)}
      >
        <DialogTitle>Convert to category</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Convert <strong>{pendingConvertToCategory?.name}</strong> to a category?
          </DialogContentText>
          <DialogContentText sx={{ mt: 1 }}>
            Images that live in this collection move into a new category filed where the collection
            is now. The collection is removed.
          </DialogContentText>
          {(convertToCategoryImpact?.linked_members.length ?? 0) > 0 && (
            <DialogContentText sx={{ mt: 1 }}>
              These linked images are dropped from it (they stay where they live):{' '}
              {convertToCategoryImpact!.linked_members
                .slice(0, 5)
                .map((m) => m.image_name)
                .join(', ')}
              {convertToCategoryImpact!.linked_members.length > 5 &&
                `, and ${convertToCategoryImpact!.linked_members.length - 5} more`}
              .
            </DialogContentText>
          )}
          {convertToCategoryImpact != null &&
            (convertToCategoryImpact.saved_view_count > 0 ||
              convertToCategoryImpact.label_count > 0) && (
              <DialogContentText sx={{ mt: 1 }} color="error">
                {convertToCategoryImpact.saved_view_count} saved view
                {convertToCategoryImpact.saved_view_count === 1 ? '' : 's'} and{' '}
                {convertToCategoryImpact.label_count} label
                {convertToCategoryImpact.label_count === 1 ? '' : 's'} are lost.
              </DialogContentText>
            )}
          {!convertToCategoryImpactLoading && convertToCategoryImpact == null && (
            <DialogContentText sx={{ mt: 1 }} color="error">
              Any linked images are dropped from it (they stay where they live). Saved views and
              labels on the collection are lost.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingConvertToCategory(null)}>
            Cancel
          </Button>
          <Button
            size="small"
            onClick={() => void handleConfirmConvertToCategory()}
            color="error"
            variant="contained"
            disabled={convertToCategoryImpactLoading}
          >
            Convert
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete collection (#2099): homed images go to Recently deleted,
          linked members die with the collection (epic #2091 decision 13). */}
      <Dialog
        open={pendingDeleteCollection != null}
        onClose={() => setPendingDeleteCollection(null)}
      >
        <DialogTitle>Delete Collection</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete <strong>{pendingDeleteCollection?.name}</strong>?
          </DialogContentText>
          {(collectionDeleteImpact?.homed_count ?? 0) > 0 && (
            <DialogContentText sx={{ mt: 1 }}>
              {collectionDeleteImpact!.homed_count} image
              {collectionDeleteImpact!.homed_count === 1 ? ' lives' : 's live'} in this collection —{' '}
              {collectionDeleteImpact!.homed_count === 1 ? 'it moves' : 'they move'} to Recently
              deleted. An admin can restore them.
            </DialogContentText>
          )}
          {(collectionDeleteImpact?.linked_count ?? 0) > 0 && (
            <DialogContentText sx={{ mt: 1 }}>
              {collectionDeleteImpact!.linked_count} linked member
              {collectionDeleteImpact!.linked_count === 1 ? ' is' : 's are'} removed with the
              collection; the images stay where they live.
            </DialogContentText>
          )}
          {collectionDeleteImpact != null &&
            collectionDeleteImpact.linked_elsewhere.length > 0 &&
            (() => {
              const summary = linkedElsewhereSummary(collectionDeleteImpact.linked_elsewhere)
              return summary != null ? (
                <DialogContentText sx={{ mt: 1 }}>
                  Some of these images are also linked in other collections ({summary}) — the links
                  remain and the images reappear there if restored.
                </DialogContentText>
              ) : null
            })()}
          {!collectionDeleteImpactLoading && collectionDeleteImpact == null && (
            <DialogContentText sx={{ mt: 1 }}>
              Images that live in this collection move to Recently deleted; linked members are
              removed with the collection.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingDeleteCollection(null)}>
            Cancel
          </Button>
          <Button
            size="small"
            onClick={() => void handleConfirmDeleteCollection()}
            color="error"
            variant="contained"
            disabled={collectionDeleteImpactLoading}
          >
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      {/* Convert collection → personal (#2101): unfiling a holder lands it
          Hidden until refiled (epic #2091 decision 12); links elsewhere are
          unaffected. */}
      <Dialog open={pendingConvertPersonal != null} onClose={() => setPendingConvertPersonal(null)}>
        <DialogTitle>Convert to personal collection</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Convert <strong>{pendingConvertPersonal?.name}</strong> to a personal collection? It
            leaves Browse — members can still open it from Collections.
          </DialogContentText>
          {(convertPersonalImpact?.homed_count ?? 0) > 0 && (
            <DialogContentText sx={{ mt: 1 }}>
              Because it holds {convertPersonalImpact!.homed_count} image
              {convertPersonalImpact!.homed_count === 1 ? '' : 's'}, it becomes hidden — including
              from students — until you file it into a category again. The images stay inside it.
            </DialogContentText>
          )}
          {convertPersonalImpact != null &&
            convertPersonalImpact.linked_elsewhere.length > 0 &&
            (() => {
              const summary = linkedElsewhereSummary(convertPersonalImpact.linked_elsewhere)
              return summary != null ? (
                <DialogContentText sx={{ mt: 1 }}>
                  Some of these images are also linked in other collections ({summary}) — those
                  links are unaffected.
                </DialogContentText>
              ) : null
            })()}
          {!convertPersonalImpactLoading && convertPersonalImpact == null && (
            <DialogContentText sx={{ mt: 1 }}>
              If it holds images, converting hides it — including from students — until you file it
              into a category again.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={() => setPendingConvertPersonal(null)}>
            Cancel
          </Button>
          <Button
            size="small"
            onClick={() => void handleConfirmConvertToPersonal()}
            color="error"
            variant="contained"
            disabled={convertPersonalImpactLoading}
          >
            Convert
          </Button>
        </DialogActions>
      </Dialog>

      {/* Confirm delete dialog */}
      <Dialog open={confirmDeleteOpen && !review} onClose={handleCancelDelete}>
        <DialogTitle>Delete Category</DialogTitle>
        <DialogContent>
          {(deleteImpact?.collections.length ?? 0) > 0 ? (
            <>
              <DialogContentText>
                <strong>{pendingDelete?.label}</strong> cannot be deleted — a category cannot be
                deleted while it or any of its sub-categories contains a collection.
              </DialogContentText>
              <DialogContentText sx={{ mt: 1 }}>
                Convert or remove these collections first:
              </DialogContentText>
              <List dense disablePadding sx={{ mt: 0.5 }}>
                {deleteImpact!.collections.map((c) => (
                  <ListItem key={c.id} disableGutters sx={{ py: 0, pl: 2 }}>
                    <ListItemText primary={c.name} />
                  </ListItem>
                ))}
              </List>
            </>
          ) : (
            <>
              <DialogContentText>
                Are you sure you want to delete <strong>{pendingDelete?.label}</strong>?
              </DialogContentText>
              <DialogContentText sx={{ mt: 1 }}>
                The images in this category and its sub-categories
                {deleteImpact != null &&
                  ` (${deleteImpact.image_count} image${deleteImpact.image_count === 1 ? '' : 's'})`}{' '}
                will be moved to Recently deleted. An admin can restore them.
              </DialogContentText>
              {(pendingDelete?.childCount ?? 0) > 0 && (
                <DialogContentText sx={{ mt: 1 }} color="error">
                  This category has {pendingDelete?.childCount} sub-categor
                  {pendingDelete?.childCount === 1 ? 'y' : 'ies'} that will also be permanently
                  deleted.
                </DialogContentText>
              )}
              {deleteImpact != null &&
                deleteImpact.linked_elsewhere.length > 0 &&
                (() => {
                  const summary = linkedElsewhereSummary(deleteImpact.linked_elsewhere)
                  return summary != null ? (
                    <DialogContentText sx={{ mt: 1 }}>
                      {deleteImpact.linked_elsewhere.length}{' '}
                      {deleteImpact.linked_elsewhere.length === 1 ? 'image is' : 'images are'} also
                      linked in other collections ({summary}).{' '}
                      <strong>These images will disappear from those collections.</strong> The
                      collections and links stay intact. Restoring the originals makes them appear
                      again.{' '}
                      {canMoveLinked
                        ? 'Move the originals first to keep them available without rebuilding your collections.'
                        : 'To keep them available, cancel and move the originals to another category in Manage Images.'}
                    </DialogContentText>
                  ) : null
                })()}
            </>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          <Button size="small" onClick={handleCancelDelete}>
            {(deleteImpact?.collections.length ?? 0) > 0 ? 'Close' : 'Cancel'}
          </Button>
          {canMoveLinked && (
            <Button size="small" variant="contained" onClick={() => setReview(moveOptions)}>
              Move linked images...
            </Button>
          )}
          {(deleteImpact?.collections.length ?? 0) === 0 && (
            <Button
              size="small"
              onClick={handleConfirmDelete}
              color="error"
              variant={canMoveLinked ? 'outlined' : 'contained'}
              disabled={deleteImpactLoading}
            >
              {deleteImpact?.linked_elsewhere.length ? 'Delete anyway' : 'Delete'}
            </Button>
          )}
        </DialogActions>
      </Dialog>
      {review && deleteImpact && onMoveOriginals && (
        <MoveOriginalsDialog
          rows={review}
          categories={categories}
          programs={programs}
          groups={groups}
          categoryTotal={deleteImpact.image_count}
          onCancel={() => setReview(null)}
          onMove={async (moves) => {
            await onMoveOriginals(moves, deleteImpact.image_count - moves.length)
            handleCancelDelete()
          }}
        />
      )}
    </>
  )
}
