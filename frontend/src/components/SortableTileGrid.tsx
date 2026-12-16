import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import AddToPhotosIcon from '@mui/icons-material/AddToPhotos'
import {
  DragDropProvider,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
} from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { arrayMove, move } from '@dnd-kit/helpers'
import { CollisionPriority } from '@dnd-kit/abstract'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import type { SortableDisabled } from '@dnd-kit/dom/sortable'
import type { Draggable } from '@dnd-kit/abstract'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'

import type { Category, CollectionSummary, Group, ImageItem, Program, User } from '../types'
import type { ApiImage, TileOrderItemRef } from '../api'
import type { ReorderDragContext } from '../tileOrdering'
import { DndMonitor, logDrag, recordTileRender } from '../dndInstrumentation'
import { narrowGroupIds, narrowProgramIds } from '../categoryUtils'
import { findLiveCategoryPath, getCategoryHiddenStateFromPath } from '../treeUtils'
import CategoryTile from './CategoryTile'
import CollectionCard from './CollectionCard'
import ImageTile from './ImageTile'
import FileDropZone from './FileDropZone'
import {
  buildDescendantMap,
  buildTileItems,
  DROP_COL_PREFIX,
  DROP_PREFIX,
  farHalfReorderCollision,
  nearHalfMoveCollision,
  orderTileItems,
  tileId,
} from './sortableTileGridUtils'
import type { TileItem } from './sortableTileGridUtils'

// Stable default so omitting `groups` cannot produce a fresh array on every
// render and defeat the render-callback memoization below.
const NO_GROUPS: Group[] = []

interface SortableTileProps {
  id: string
  index: number
  disabled: boolean | SortableDisabled
  children: React.ReactNode
}

// Drag-only mode for a non-curator's image tile (#1530): an image is
// draggable toward an editable collection's "Add to collection" zone, but
// its droppable side stays off so it can never act as a reorder target —
// reorder and category moves remain `canEditContent`-gated.
const IMG_DRAG_ONLY: SortableDisabled = { draggable: false, droppable: true }

// Optimistic reflow: each tile is a sortable, so the grid reflows continuously
// during a drag to preview the resulting order. The dragged source dims and the
// optimistic-sorting plugin slides neighbours into place. Reflow only fires once
// the pointer crosses a tile's centre on the far side (`farHalfReorderCollision`);
// on the near half the detector returns no collision, so move wins there ("Move
// here" over a category tile) and the drag sits still over an image tile.
// See docs/drag-and-drop.md.
function SortableTile({ id, index, disabled, children }: SortableTileProps) {
  const { ref, isDragSource } = useSortable({
    id,
    index,
    disabled,
    type: 'tile',
    collisionDetector: farHalfReorderCollision,
  })

  // The grab cursor keys off the *draggable* side only — a drag-only tile
  // (`IMG_DRAG_ONLY`) still reads as grabbable.
  const dragOff = disabled === true || (typeof disabled === 'object' && disabled.draggable === true)

  return (
    <Box
      ref={ref}
      sx={{
        opacity: isDragSource ? 0.4 : 1,
        position: 'relative',
        width: 300,
        maxWidth: '100%',
        cursor: dragOff ? undefined : isDragSource ? 'grabbing' : 'grab',
      }}
      onDragStart={(e) => e.preventDefault()}
    >
      {children}
    </Box>
  )
}

interface GridTileProps {
  item: TileItem
  index: number
  disabled: boolean | SortableDisabled
  renderCategoryTile: (cat: Category, wrapDroppable?: boolean) => React.ReactNode
  renderImageTile: (img: ImageItem) => React.ReactNode
  renderCollectionTile: (collection: CollectionSummary) => React.ReactNode
}

// Memoized: grid-level state changes (drag start/end sets `activeItem`) must
// not re-render every mounted tile — at production scale (600+ tiles) that
// re-render is a main-thread stall at the start and end of every drag. The
// render callbacks are stable (useCallback), so a tile only re-renders when
// its own item, index, or disabled state changes.
const GridTile = memo(function GridTile({
  item,
  index,
  disabled,
  renderCategoryTile,
  renderImageTile,
  renderCollectionTile,
}: GridTileProps) {
  // Dev-trace render counter (issue #1100): a no-op unless a traced drag is
  // active. Commit-phase hook so Strict Mode's double-invoked render bodies
  // don't inflate the count — see dndInstrumentation.ts.
  useEffect(() => {
    recordTileRender(tileId(item))
  })
  return (
    <SortableTile id={tileId(item)} index={index} disabled={disabled}>
      {item.type === 'category'
        ? renderCategoryTile(item.data, true)
        : item.type === 'collection'
          ? renderCollectionTile(item.data)
          : renderImageTile(item.data)}
    </SortableTile>
  )
})

interface TileDropZoneProps {
  droppableId: string
  disabled: boolean
  accept: (source: Draggable) => boolean
  ariaLabel: string
  overlayIcon: React.ReactNode
  overlayLabel: string
  children: React.ReactNode
}

// Full-tile near-half move/add zone shared by category and collection tiles.
// The detector only collides on the entry side of the tile centre; the far
// half falls through to the sortable's `farHalfReorderCollision`, so this
// wrapper never changes reorder geometry — see docs/drag-and-drop.md.
function TileDropZone({
  droppableId,
  disabled,
  accept,
  ariaLabel,
  overlayIcon,
  overlayLabel,
  children,
}: TileDropZoneProps) {
  const { ref, isDropTarget } = useDroppable({
    id: droppableId,
    disabled,
    collisionDetector: nearHalfMoveCollision,
    collisionPriority: CollisionPriority.High,
    accept,
  })

  return (
    <Box
      ref={ref}
      role="region"
      aria-label={ariaLabel}
      sx={{
        position: 'relative',
        outline: '3px dashed',
        outlineColor: isDropTarget ? 'primary.main' : 'transparent',
        outlineOffset: 3,
        transform: isDropTarget ? 'scale(1.03)' : 'scale(1)',
        transition: 'outline-color 0.2s, transform 0.15s',
        borderRadius: 'inherit',
      }}
    >
      {children}
      {isDropTarget && (
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            zIndex: 1100,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            borderRadius: 'inherit',
            pointerEvents: 'none',
            gap: 0.5,
          }}
        >
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: 'primary.main',
              color: 'primary.contrastText',
            }}
          >
            {overlayIcon}
          </Box>
          <Typography variant="caption" sx={{ fontWeight: 600, color: 'primary.main' }}>
            {overlayLabel}
          </Typography>
        </Box>
      )}
    </Box>
  )
}

interface DroppableCategoryZoneProps {
  categoryId: number
  disabled: boolean
  blockedIdsMap: Map<number, Set<number>>
  children: React.ReactNode
}

function DroppableCategoryZone({
  categoryId,
  disabled,
  blockedIdsMap,
  children,
}: DroppableCategoryZoneProps) {
  const acceptFilter = useCallback(
    (source: Draggable) => {
      const sourceId = String(source.id)
      if (!sourceId.startsWith('cat-')) return true

      const catId = Number(sourceId.slice(4))
      const blockedTargets = blockedIdsMap.get(catId)
      return !blockedTargets?.has(categoryId)
    },
    [blockedIdsMap, categoryId],
  )

  return (
    <TileDropZone
      droppableId={`${DROP_PREFIX}${categoryId}`}
      disabled={disabled}
      accept={acceptFilter}
      ariaLabel="Move into category"
      overlayIcon={<DriveFileMoveIcon sx={{ fontSize: 22 }} />}
      overlayLabel="Move here"
    >
      {children}
    </TileDropZone>
  )
}

interface DroppableCollectionZoneProps {
  collectionId: number
  disabled: boolean
  children: React.ReactNode
}

// Add-member zone on a collection tile (#1530): accepts image drags only —
// a `cat-`/`col-` source is rejected here so the far-half sortable keeps
// reorder ownership of that gesture.
function DroppableCollectionZone({
  collectionId,
  disabled,
  children,
}: DroppableCollectionZoneProps) {
  const acceptFilter = useCallback((source: Draggable) => String(source.id).startsWith('img-'), [])

  return (
    <TileDropZone
      droppableId={`${DROP_COL_PREFIX}${collectionId}`}
      disabled={disabled}
      accept={acceptFilter}
      ariaLabel="Add to collection"
      overlayIcon={<AddToPhotosIcon sx={{ fontSize: 22 }} />}
      overlayLabel="Add to collection"
    >
      {children}
    </TileDropZone>
  )
}

export interface SortableTileGridProps {
  allCategories: Category[]
  currentCategories: Category[]
  currentImages: ImageItem[]
  uncategorizedImages: ImageItem[]
  /**
   * Collections filed into the current category scope (#1529). Defaults to
   * none so the root scope and surfaces that predate collections keep working.
   */
  currentCollections?: CollectionSummary[]
  path: Category[]
  canEditContent: boolean
  fileDragActive: boolean
  programs: Program[]
  groups?: Group[]

  onCategoryClick: (cat: Category) => void
  onMoveCategory?: (cat: Category) => void
  onSetCardImage?: (categoryId: number, imageId: number | null, customCover?: string) => void
  onEditCategoryName?: (cat: Category) => void
  onDropImageOnCategory?: (imageId: number, categoryId: number) => void
  onDropCategoryOnCategory?: (categoryId: number, targetCategoryId: number) => void
  onDropFilesOnCategory?: (categoryId: number, files: File[]) => void

  onCollectionClick?: (collection: CollectionSummary) => void
  /** Opens the Edit Collection dialog — the card's `canEdit` gate decides. */
  onEditCollection?: (collection: CollectionSummary) => void
  /** Opens the tile cover picker — the card's `canEdit` gate decides, like
   *  the edit pencil. The parent loads the detail record for the member
   *  list before rendering the modal. */
  onPickCollectionCover?: (collection: CollectionSummary) => void
  /** Opens the Move Collection dialog — admin/instructor-only call sites. */
  onMoveCollection?: (collection: CollectionSummary) => void
  /** A `col-` tile dropped on a category's near-half move zone (#1529). */
  onDropCollectionOnCategory?: (collectionId: number, targetCategoryId: number) => void
  /** An `img-` tile dropped on a collection's near-half "Add to collection" zone (#1530). */
  onDropImageOnCollection?: (imageId: number, collectionId: number) => void

  onImageClick: (img: ImageItem) => void
  onEditImageDetails?: (img: ImageItem) => void
  onImageRenewed?: (image: ApiImage) => void
  onFilesDrop: (files: File[]) => void
  onGridDragOver?: React.DragEventHandler
  onGridDrop?: React.DragEventHandler

  /**
   * Coordinator-managed reordering (epic #975, issue #979). The grid applies
   * every accepted drag locally and reports the new order to the
   * coordinator; it never calls persistence APIs directly and never
   * discards a drop. `displayOrder` is the coordinator's newest order for
   * this scope (survives unmount/remount); `claimGeneration` guards against
   * a stale grid instance overwriting a remounted one.
   */
  tileOrdering: {
    displayOrder: TileOrderItemRef[] | null
    reportOrder: (
      order: TileOrderItemRef[],
      generation?: number,
      dragContext?: ReorderDragContext,
    ) => void
    claimGeneration: () => number
  }

  /** Called when a tile drag starts or ends so the app can pause refreshes. */
  onDragActiveChange?: (active: boolean) => void

  /**
   * Signed-in viewer — forwarded to collection tiles so the access cue
   * shows to students only on items they own (#1979).
   */
  currentUser?: User | null
}

export default function SortableTileGrid({
  allCategories,
  currentCategories,
  currentImages,
  uncategorizedImages,
  currentCollections = [],
  path,
  canEditContent,
  fileDragActive,
  programs,
  groups = NO_GROUPS,
  onCategoryClick,
  onMoveCategory,
  onSetCardImage,
  onEditCategoryName,
  onDropImageOnCategory,
  onDropCategoryOnCategory,
  onDropFilesOnCategory,
  onCollectionClick,
  onEditCollection,
  onPickCollectionCover,
  onMoveCollection,
  onDropCollectionOnCategory,
  onDropImageOnCollection,
  onImageClick,
  onEditImageDetails,
  onImageRenewed,
  onFilesDrop,
  onGridDragOver,
  onGridDrop,
  tileOrdering,
  onDragActiveChange,
  currentUser,
}: SortableTileGridProps) {
  const visibleImages = useMemo(
    () => (path.length === 0 ? [...uncategorizedImages, ...currentImages] : currentImages),
    [path.length, uncategorizedImages, currentImages],
  )

  // `path` entries are navigation-time snapshots — resolve the leaf's live
  // ancestry so tile hidden state and restriction narrowing follow
  // background refreshes, including reparents of the leaf or an ancestor.
  const livePath = useMemo(() => findLiveCategoryPath(allCategories, path), [allCategories, path])
  const pathHiddenState = useMemo(() => getCategoryHiddenStateFromPath(livePath), [livePath])
  const inheritedProgramIds = useMemo(() => narrowProgramIds(livePath), [livePath])
  const inheritedGroupIds = useMemo(() => narrowGroupIds(livePath), [livePath])

  const parentId = path.length > 0 ? path[path.length - 1].id : null

  const builtItems = useMemo(
    () => buildTileItems(currentCategories, visibleImages, currentCollections),
    [currentCategories, visibleImages, currentCollections],
  )
  const orderedItems = useMemo(
    () =>
      tileOrdering.displayOrder !== null
        ? orderTileItems(builtItems, tileOrdering.displayOrder)
        : builtItems,
    [builtItems, tileOrdering.displayOrder],
  )

  // Membership editing is ownership-gated, not curatorial (#1530): a
  // non-`canEditContent` viewer (e.g. a student owning a collection) still
  // gets image drag handles — but only toward `drop-col-*` zones on
  // collections they can edit; every sortable's droppable side stays off,
  // so no reorder target exists and tile order remains read-only for them.
  const hasEditableCollection = useMemo(
    () => builtItems.some((i) => i.type === 'collection' && i.data.permissions.canEdit),
    [builtItems],
  )
  const imageDragOnly = !canEditContent && hasEditableCollection

  const [items, setItems] = useState<TileItem[]>(() => orderedItems)
  const [activeItem, setActiveItem] = useState<TileItem | null>(null)
  const gridGenerationRef = useRef<number | null>(null)
  // Guards the unmount-cleanup signal so a normal drag-end does not fire
  // onDragActiveChange(false) twice (handleDragEnd already fires it).
  const dragEndedRef = useRef(false)
  // Keep the latest parent callback without re-running the unmount effect
  // whenever the prop identity changes mid-drag.
  const onDragActiveChangeRef = useRef(onDragActiveChange)
  useEffect(() => {
    onDragActiveChangeRef.current = onDragActiveChange
  })

  const claimGeneration = tileOrdering.claimGeneration
  // Claim a fresh grid-instance generation per scope so callbacks from an
  // unmounted grid (SPA navigation) cannot overwrite a remounted one.
  useLayoutEffect(() => {
    gridGenerationRef.current = claimGeneration()
  }, [claimGeneration, parentId])

  // If the grid unmounts during an active drag, reset the drag-active signal
  // so the parent does not keep background refresh and reorder refreshes
  // deferred indefinitely.  Only fire when handleDragEnd did not run.
  useEffect(() => {
    const wasActive = activeItem !== null
    return () => {
      if (wasActive && !dragEndedRef.current) {
        onDragActiveChangeRef.current?.(false)
      }
    }
  }, [activeItem])

  const syncedOrderedItemsRef = useRef(orderedItems)

  useLayoutEffect(() => {
    // Never rebuild the tile list while a drag is active. Rebuilding would
    // write new index props into useSortable and abort dnd-kit's optimistic
    // sorting reflow, which is the "tiles don't make room" freeze.
    if (activeItem !== null) return
    if (syncedOrderedItemsRef.current !== orderedItems) {
      syncedOrderedItemsRef.current = orderedItems
      setItems(orderedItems)
    }
  }, [activeItem, orderedItems])

  const allDescendantIds = useMemo(() => buildDescendantMap(allCategories), [allCategories])
  const blockedIdsMap = useMemo(() => {
    const map = new Map<number, Set<number>>()
    for (const cat of currentCategories) {
      const base = allDescendantIds.get(cat.id)
      const blocked = base ? new Set(base) : new Set<number>([cat.id])
      map.set(cat.id, blocked)
    }
    return map
  }, [allDescendantIds, currentCategories])

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const sourceId = String(event.operation.source?.id)
      logDrag('SortableTileGrid.handleDragStart', {
        sourceId,
        itemFound: items.some((i) => tileId(i) === sourceId),
      })
      const item = items.find((i) => tileId(i) === sourceId)
      if (item) {
        dragEndedRef.current = false
        setActiveItem(item)
        onDragActiveChangeRef.current?.(true)
      } else {
        setActiveItem(null)
      }
    },
    [items],
  )

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const { operation } = event
      logDrag('SortableTileGrid.handleDragEnd', {
        canceled: event.canceled,
        source: operation.source?.id,
        target: operation.target?.id,
      })
      try {
        if (operation.canceled) return

        const source = operation.source
        if (!source) {
          logDrag('SortableTileGrid.handleDragEnd no source', {})
          return
        }

        let target = operation.target
        let sourceIndex: number | undefined
        let sourceInitialIndex: number | undefined
        let usedSourceFallback = false
        if (!target) {
          // If `OptimisticSortingPlugin` reflowed the source but the far-half
          // detector can no longer report it (pointer on the near half of the
          // new position), fall back to the source itself so the previewed
          // order still commits.
          sourceIndex = (source as { index?: number }).index
          sourceInitialIndex = (source as { initialIndex?: number }).initialIndex
          if (
            typeof sourceIndex === 'number' &&
            typeof sourceInitialIndex === 'number' &&
            sourceIndex !== sourceInitialIndex
          ) {
            logDrag('SortableTileGrid.handleDragEnd target fallback to source', {
              sourceId: String(source.id),
              sourceIndex,
              sourceInitialIndex,
            })
            usedSourceFallback = true
            target = source as unknown as NonNullable<typeof target>
          } else {
            logDrag('SortableTileGrid.handleDragEnd no target', {})
            return
          }
        }

        const sourceId = String(source.id)
        const targetId = String(target.id)

        if (targetId.startsWith(DROP_PREFIX)) {
          const targetCatId = Number(targetId.slice(DROP_PREFIX.length))
          logDrag('SortableTileGrid.handleDragEnd move-zone', { sourceId, targetId, targetCatId })
          if (sourceId.startsWith('img-')) {
            onDropImageOnCategory?.(Number(sourceId.slice(4)), targetCatId)
          } else if (sourceId.startsWith('cat-')) {
            onDropCategoryOnCategory?.(Number(sourceId.slice(4)), targetCatId)
          } else if (sourceId.startsWith('col-')) {
            onDropCollectionOnCategory?.(Number(sourceId.slice(4)), targetCatId)
          }
          return
        }

        // Add-member zone on a collection tile (#1530). The zone's `accept`
        // only admits `img-` sources; the prefix check mirrors the category
        // move zone as a dispatch guard.
        if (targetId.startsWith(DROP_COL_PREFIX)) {
          const targetColId = Number(targetId.slice(DROP_COL_PREFIX.length))
          logDrag('SortableTileGrid.handleDragEnd add-to-collection-zone', {
            sourceId,
            targetId,
            targetColId,
          })
          if (sourceId.startsWith('img-')) {
            onDropImageOnCollection?.(Number(sourceId.slice(4)), targetColId)
          }
          return
        }

        // ── Reorder (optimistic sortable reflow) ──
        // The target is the sortable tile the pointer settled on. `move`
        // derives the new order from the source's reflowed sortable index,
        // so the committed order matches the on-screen preview exactly.
        const ids = items.map(tileId)
        let reorderedIds: string[]
        if (usedSourceFallback) {
          // When the far-half detector cleared the target because the pointer
          // landed on the near half of the reflowed source tile, we still know
          // the source's projected index. Reorder directly so we don't have to
          // mutate dnd-kit's dispatched event object or rely on a synthetic
          // event being accepted by a future library version.
          reorderedIds = arrayMove(ids, sourceInitialIndex as number, sourceIndex as number)
        } else {
          reorderedIds = move(ids, event)
        }
        if (reorderedIds.length === ids.length && reorderedIds.every((id, i) => id === ids[i])) {
          logDrag('SortableTileGrid.handleDragEnd no reorder change', { sourceId, reorderedIds })
          return
        }
        const itemById = new Map(items.map((item) => [tileId(item), item] as const))
        const reordered = reorderedIds
          .map((id) => itemById.get(id))
          .filter((item): item is TileItem => item !== undefined)
        if (reordered.length !== items.length) return

        // Coordinator mode (issue #979): apply locally and report the new
        // order. Queueing, coalescing, persistence, and save-state UX are
        // owned above the grid; nothing is discarded here.
        setItems(reordered)
        const fromIndex = ids.indexOf(sourceId)
        const toIndex = reorderedIds.indexOf(sourceId)
        logDrag('SortableTileGrid.handleDragEnd reportOrder', {
          sourceId,
          fromIndex,
          toIndex,
          itemCount: reordered.length,
          generation: gridGenerationRef.current,
        })
        tileOrdering.reportOrder(
          reordered.map((item) => ({ type: item.type, id: item.data.id })),
          gridGenerationRef.current ?? undefined,
          // Drag detail rides along so lifecycle telemetry keeps per-drag
          // context (which tile moved, from/to index) on this surface.
          {
            itemType: sourceId.startsWith('img-')
              ? 'image'
              : sourceId.startsWith('col-')
                ? 'collection'
                : 'category',
            itemId: Number(sourceId.slice(4)),
            fromIndex,
            toIndex,
          },
        )
      } finally {
        // Only emit the drag-end signal if we emitted a matching start signal.
        if (!dragEndedRef.current) {
          dragEndedRef.current = true
          setActiveItem(null)
          onDragActiveChangeRef.current?.(false)
        } else {
          setActiveItem(null)
        }
      }
    },
    [
      items,
      tileOrdering,
      onDropCategoryOnCategory,
      onDropImageOnCategory,
      onDropCollectionOnCategory,
      onDropImageOnCollection,
    ],
  )

  const renderCategoryTile = useCallback(
    (cat: Category, wrapDroppable = false) => {
      const tile = (
        <CategoryTile
          category={cat}
          onClick={onCategoryClick}
          onMove={canEditContent ? onMoveCategory : undefined}
          onSetCardImage={canEditContent ? onSetCardImage : undefined}
          onEditName={canEditContent ? onEditCategoryName : undefined}
          programs={programs}
          inheritedProgramIds={inheritedProgramIds}
          groups={groups}
          inheritedGroupIds={inheritedGroupIds}
          parentHidden={pathHiddenState.hidden}
          onDropFiles={canEditContent ? onDropFilesOnCategory : undefined}
          onImageRenewed={onImageRenewed}
        />
      )

      if (!wrapDroppable) return tile

      return (
        <DroppableCategoryZone
          categoryId={cat.id}
          disabled={!canEditContent}
          blockedIdsMap={blockedIdsMap}
        >
          {tile}
        </DroppableCategoryZone>
      )
    },
    [
      canEditContent,
      blockedIdsMap,
      programs,
      groups,
      inheritedProgramIds,
      inheritedGroupIds,
      pathHiddenState,
      onCategoryClick,
      onMoveCategory,
      onSetCardImage,
      onEditCategoryName,
      onDropFilesOnCategory,
      onImageRenewed,
    ],
  )

  const renderImageTile = useCallback(
    (img: ImageItem) => (
      <ImageTile
        image={img}
        onClick={onImageClick}
        onEditDetails={canEditContent ? onEditImageDetails : undefined}
        onImageRenewed={onImageRenewed}
        categoryHidden={pathHiddenState.hidden}
      />
    ),
    [canEditContent, pathHiddenState, onImageClick, onEditImageDetails, onImageRenewed],
  )

  // Collection tiles (#1529): the shared CollectionCard already matches the
  // C1 Browse tile params; the SortableTile wrapper provides the fixed 300px
  // width and drag affordance. Move is role-gated by canEditContent — filing
  // is curatorial, not ownership-bound (unlike the card's own permission-
  // gated delete/transfer buttons, which stay off in Browse). The title edit
  // pencil and cover-image picker are ownership/edit actions — the card
  // gates them on `permissions.canEdit` itself, like the drop zone below.
  // Editable collections also carry the "Add to collection" drop zone
  // (#1530): rendered only for `permissions.canEdit` — adding members is an
  // ownership/edit action, unlike the role-gated curatorial move.
  const renderCollectionTile = useCallback(
    (collection: CollectionSummary) => {
      const tile = (
        <CollectionCard
          collection={collection}
          onOpen={onCollectionClick ?? (() => {})}
          onEdit={onEditCollection}
          onMove={canEditContent ? onMoveCollection : undefined}
          onPickCoverImage={onPickCollectionCover}
          programs={programs}
          inheritedProgramIds={inheritedProgramIds}
          groups={groups}
          inheritedGroupIds={inheritedGroupIds}
          categoryHidden={pathHiddenState.hidden}
          currentUser={currentUser}
        />
      )
      if (!collection.permissions.canEdit) return tile
      return (
        // Enabled by ownership (`permissions.canEdit`) regardless of role —
        // membership editing is not curatorial, unlike `canEditContent`-gated
        // move/reorder (#1530).
        <DroppableCollectionZone
          collectionId={collection.id}
          disabled={!collection.permissions.canEdit}
        >
          {tile}
        </DroppableCollectionZone>
      )
    },
    [
      canEditContent,
      onCollectionClick,
      onEditCollection,
      onPickCollectionCover,
      onMoveCollection,
      programs,
      groups,
      inheritedProgramIds,
      inheritedGroupIds,
      pathHiddenState,
      currentUser,
    ],
  )

  const sensors = useMemo(
    () => [
      PointerSensor.configure({
        activationConstraints: (event: PointerEvent) => {
          if (event.pointerType === 'touch') {
            return [
              new PointerActivationConstraints.Delay({
                value: 250,
                tolerance: 5,
              }),
            ]
          }
          return [
            new PointerActivationConstraints.Distance({
              value: 8,
            }),
          ]
        },
        preventActivation: (event: PointerEvent) => {
          const target = event.target
          if (!(target instanceof Element)) return false
          return Boolean(target.closest('.MuiIconButton-root'))
        },
      }),
      KeyboardSensor,
    ],
    [],
  )

  return (
    <DragDropProvider sensors={sensors} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <>
        <DndMonitor />
        <Box
          role="region"
          aria-label="Sortable tile grid"
          sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}
          onDragOver={onGridDragOver}
          onDrop={onGridDrop}
        >
          {items.map((item, index) => (
            <GridTile
              key={tileId(item)}
              item={item}
              index={index}
              disabled={
                canEditContent
                  ? false
                  : item.type === 'image' && imageDragOnly
                    ? IMG_DRAG_ONLY
                    : true
              }
              renderCategoryTile={renderCategoryTile}
              renderImageTile={renderImageTile}
              renderCollectionTile={renderCollectionTile}
            />
          ))}
          {canEditContent && <FileDropZone isDragActive={fileDragActive} onDrop={onFilesDrop} />}
        </Box>

        <DragOverlay dropAnimation={null}>
          {activeItem ? (
            <Box
              sx={{
                opacity: 0.85,
                width: 300,
                pointerEvents: 'none',
                cursor: 'grabbing',
              }}
            >
              {activeItem.type === 'category'
                ? renderCategoryTile(activeItem.data)
                : activeItem.type === 'collection'
                  ? renderCollectionTile(activeItem.data)
                  : renderImageTile(activeItem.data)}
            </Box>
          ) : null}
        </DragOverlay>
      </>
    </DragDropProvider>
  )
}
