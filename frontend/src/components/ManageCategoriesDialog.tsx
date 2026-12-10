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
import DeleteIcon from '@mui/icons-material/Delete'
import DragIndicatorIcon from '@mui/icons-material/DragIndicator'
import EditIcon from '@mui/icons-material/Edit'
import ExpandMoreIcon from '@mui/icons-material/ExpandMore'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import Visibility from '@mui/icons-material/Visibility'
import type { Category, Group, ImageItem, Program } from '../types'
import { fetchCategoryDeleteImpact, type CategoryDeleteImpact } from '../api'
import { narrowGroupIds, narrowProgramIds } from '../categoryUtils'
import { findCategoryPath } from '../treeUtils'
import { getVisibilityColors } from '../theme'
import { MAX_DEPTH } from '../types'
import { useColorMode } from '../useColorMode'
import AddCategoryDialog from './AddCategoryDialog'
import CategoryRestrictionIcons from './CategoryRestrictionIcons'
import EditCategoryDialog from './EditCategoryDialog'
import {
  flattenCategoryOptions,
  formatCategoryItemCounts,
  getAncestorHiddenIds,
  type FlatCategoryOption,
} from './categoryOptionUtils'
import {
  collectCategorySortOrders,
  collectCollectionsByParent,
  collectImagesByParent,
  diffParentMoves,
  interleavedTileOrders,
  reorderFlatOptions,
} from './manageCategoriesDialogUtils'
import type { FlatOption, ParentMove, ScopeOrder } from './manageCategoriesDialogUtils'
import { tileOrderingCoordinator } from '../tileOrdering'
import { useCategoryTreeExpansionPreferences } from '../useCategoryTreeExpansionPreferences'

/** Collect all descendant IDs of a given category from the flat list. */
function getDescendantIds(options: FlatOption[], dragId: number): Set<number> {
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

/**
 * Compute the drop target from cursor position relative to the list.
 */
function computeDropTarget(
  options: FlatOption[],
  collapsedDescendantIds: Set<number>,
  dragId: number,
  listElement: HTMLElement,
  clientY: number,
  clientX: number,
): DropTarget | null {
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
  const rawDepth = Math.max(0, Math.round(relX / 24))

  let minDepth = 0
  let maxDepth = 0

  if (insertAfterVisIdx < 0) {
    minDepth = 0
    maxDepth = 0
  } else {
    const above = visibleOptions[insertAfterVisIdx]
    if (above) {
      maxDepth = Math.min(above.depth + 1, MAX_DEPTH - 1)
    }
    const belowVisIdx = insertAfterVisIdx + 1
    if (belowVisIdx < visibleOptions.length) {
      minDepth = Math.min(visibleOptions[belowVisIdx].depth, maxDepth)
    }
  }

  const depth = Math.max(minDepth, Math.min(rawDepth, maxDepth))

  let parentId: number | null = null
  if (depth > 0 && insertAfterVisIdx >= 0) {
    for (let i = insertAfterVisIdx; i >= 0; i--) {
      if (visibleOptions[i].depth === depth - 1) {
        parentId = visibleOptions[i].id
        break
      }
      if (visibleOptions[i].depth < depth - 1) break
    }
  }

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
   * affected scope via the tile-ordering coordinator.
   */
  onReorderTiles?: (moves: ParentMove[], scopes: ScopeOrder[]) => Promise<void> | void
  onReorderComplete?: () => Promise<void> | void
  /** Called when a category drag starts or ends so the app can pause refreshes. */
  onDragActiveChange?: (active: boolean) => void
  /** RECYCLE_BIN_ENABLED — delete confirmation reports the binned-image
   *  count from the delete-impact preflight instead of the uncategorized
   *  fallback (epic #2084, issue #2089). */
  recycleBinEnabled?: boolean
}

export default function ManageCategoriesDialog({
  open,
  onClose,
  categories,
  uncategorizedImages = [],
  onCategoryNavigate,
  onAddCategory,
  onDeleteCategory,
  onEditCategory,
  onToggleVisibility,
  onReorderTiles,
  onReorderComplete,
  onDragActiveChange,
  programs = [],
  groups = [],
  recycleBinEnabled = false,
}: ManageCategoriesDialogProps) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)

  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [addParentId, setAddParentId] = useState<number | null>(null)
  const [addParentLabel, setAddParentLabel] = useState<string | undefined>(undefined)

  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false)
  const [pendingDelete, setPendingDelete] = useState<FlatOption | null>(null)
  const [deleteImpact, setDeleteImpact] = useState<CategoryDeleteImpact | null>(null)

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

  const baseOptions = useMemo(
    () => flattenCategoryOptions(categories) as FlatOption[],
    [categories],
  )
  type OptimisticOptions = {
    id: number
    baseOptions: FlatOption[]
    options: FlatOption[]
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

  const handleDeleteClick = useCallback(
    (opt: FlatOption) => {
      setPendingDelete(opt)
      setDeleteImpact(null)
      setConfirmDeleteOpen(true)
      if (recycleBinEnabled) {
        // Preflight count for the confirmation copy; a failed fetch degrades
        // to count-free wording rather than blocking the delete.
        fetchCategoryDeleteImpact(opt.id)
          .then(setDeleteImpact)
          .catch(() => setDeleteImpact(null))
      }
    },
    [recycleBinEnabled],
  )

  const handleConfirmDelete = useCallback(async () => {
    if (pendingDelete) {
      await onDeleteCategory(pendingDelete.id)
    }
    setConfirmDeleteOpen(false)
    setPendingDelete(null)
    setDeleteImpact(null)
  }, [pendingDelete, onDeleteCategory])

  const handleCancelDelete = useCallback(() => {
    setConfirmDeleteOpen(false)
    setPendingDelete(null)
    setDeleteImpact(null)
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
        if (dragId == null || dropTarget == null || !onReorderTiles) {
          return
        }

        const descendantIds = getDescendantIds(options, dragId)
        const draggedIdx = options.findIndex((o) => o.id === dragId)
        if (draggedIdx < 0) {
          return
        }

        const draggedItems: FlatOption[] = [options[draggedIdx]]
        for (let i = draggedIdx + 1; i < options.length; i++) {
          if (options[i].depth <= options[draggedIdx].depth) break
          draggedItems.push(options[i])
        }

        const remaining = options.filter((o) => o.id !== dragId && !descendantIds.has(o.id))

        const depthDelta = dropTarget.depth - draggedItems[0].depth
        const adjustedDragged = draggedItems.map((item, idx) => ({
          ...item,
          depth: item.depth + depthDelta,
          parentId: idx === 0 ? dropTarget.parentId : item.parentId,
        }))

        let insertIdx = remaining.length
        for (let i = 0; i < remaining.length; i++) {
          const origIdx = options.findIndex((o) => o.id === remaining[i].id)
          if (origIdx >= dropTarget.index) {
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
        const moves = diffParentMoves(newList, options)
        const scopes = interleavedTileOrders(
          newList,
          options,
          imagesByParent,
          collectionsByParent,
          collectCategorySortOrders(categories),
          (parentId) => tileOrderingCoordinator.getScope(parentId).displayOrder,
          dragId,
        )

        if (moves.length === 0 && scopes.length === 0) return
        const optimisticSnapshot = {
          id: ++optimisticIdRef.current,
          baseOptions,
          options: newList,
        }
        optimisticOptionsRef.current = optimisticSnapshot
        setOptimisticOptions(optimisticSnapshot)
        try {
          await onReorderTiles(moves, scopes)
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
      return elId !== dragId && !descendantIds.has(elId)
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

    return {
      top: topPos,
      left: 16 + dropTarget.depth * 24,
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
              const inheritedHidden = ancestorHiddenIds.has(opt.id)
              const effectivelyHidden = opt.status === 'hidden' || inheritedHidden
              const isExpandedNow = isExpanded(opt.id)
              const hasChildren = opt.childCount > 0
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
                      {onToggleVisibility &&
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
                      {onEditCategory && (
                        <Tooltip title="Edit category">
                          <IconButton edge="end" size="small" onClick={() => handleEditClick(opt)}>
                            <EditIcon fontSize="small" />
                          </IconButton>
                        </Tooltip>
                      )}
                      {opt.depth + 1 < MAX_DEPTH && (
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
                      <Tooltip title="Delete category">
                        <IconButton edge="end" size="small" onClick={() => handleDeleteClick(opt)}>
                          <DeleteIcon
                            fontSize="small"
                            sx={{ color: effectivelyHidden ? visColors.inactive : 'primary.main' }}
                          />
                        </IconButton>
                      </Tooltip>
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
                        {onCategoryNavigate ? (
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
                          ({formatCategoryItemCounts(opt.childCount, opt.imageCount)})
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
                          onProgramClick={onEditCategory ? () => handleEditClick(opt) : undefined}
                          onGroupClick={onEditCategory ? () => handleEditClick(opt) : undefined}
                        />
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

      {/* Confirm delete dialog */}
      <Dialog open={confirmDeleteOpen} onClose={handleCancelDelete}>
        <DialogTitle>Delete Category</DialogTitle>
        <DialogContent>
          <DialogContentText>
            Are you sure you want to delete <strong>{pendingDelete?.label}</strong>?
          </DialogContentText>
          {recycleBinEnabled ? (
            <DialogContentText sx={{ mt: 1 }}>
              The images in this category and its sub-categories
              {deleteImpact != null &&
                ` (${deleteImpact.image_count} image${deleteImpact.image_count === 1 ? '' : 's'})`}{' '}
              will be moved to Recently deleted. An admin can restore them.
            </DialogContentText>
          ) : (
            <DialogContentText sx={{ mt: 1 }}>
              All images in this category will become uncategorized (they will not be deleted).
            </DialogContentText>
          )}
          {(pendingDelete?.childCount ?? 0) > 0 && (
            <DialogContentText sx={{ mt: 1 }} color="error">
              This category has {pendingDelete?.childCount} sub-categor
              {pendingDelete?.childCount === 1 ? 'y' : 'ies'} that will also be permanently deleted.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={handleCancelDelete}>
            Cancel
          </Button>
          <Button size="small" onClick={handleConfirmDelete} color="error" variant="contained">
            Delete
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
