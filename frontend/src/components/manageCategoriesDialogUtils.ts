import type { Category, CollectionSummary, ImageItem } from '../types'
import type { TileOrderItemRef } from '../api'
import {
  countDescendantImages,
  countDescendantSubcategories,
  type FlatCategoryOption,
} from './categoryOptionUtils'
import type { ReorderDragContext } from '../tileOrdering'

export type FlatOption = FlatCategoryOption

/** A category whose parent changed in a Manage structure drop. */
export interface ParentMove {
  categoryId: number
  newParentId: number | null
}

/** A collection refiled to another category in a Manage structure drop (#2099). */
export interface CollectionMove {
  collectionId: number
  newParentId: number | null
}

/**
 * One row in the Manage structure dialog (#2099): a category node, or a
 * collection leaf filed under it. Like the destination picker (#2098),
 * collection rows carry the negative of their collection id as `id` so they
 * never collide with category ids in the expansion-preference store or the
 * drag bookkeeping. Leaves sit at `parentCategory.depth + 1`, interleaved
 * with sibling categories in tile order (canonical tie-break category before
 * collection, then id — mirroring `interleavedTileOrders`).
 */
export interface StructureRow extends FlatCategoryOption {
  kind: 'category' | 'collection'
  /** Set when `kind === 'collection'`. */
  collection?: CollectionSummary
  /** Filed collections anywhere in the subtree (categories only). */
  descendantCollectionCount: number
  /** Direct sub-category count — the convert-to-collection guard. */
  directChildCount: number
  /** Directly filed collection count — the convert-to-collection guard. */
  directCollectionCount: number
}

/** The full interleaved tile order for one ordering scope (parent category). */
export interface ScopeOrder {
  scope: number | null
  order: TileOrderItemRef[]
  /**
   * Detail of the drag that produced this scope's order, for lifecycle
   * telemetry (docs/reorder-telemetry.md). Present on scopes the dragged
   * category belongs to; an index of -1 marks the side of a cross-parent
   * move where the category is absent (left the scope / not yet a member).
   */
  dragContext?: ReorderDragContext
}

/** Categories whose parent differs between the old and the dropped list. */
export function diffParentMoves(newCatList: FlatOption[], oldCatList: FlatOption[]): ParentMove[] {
  const oldParentById = new Map(oldCatList.map((o) => [o.id, o.parentId]))
  return newCatList
    .filter((o) => oldParentById.has(o.id) && oldParentById.get(o.id) !== o.parentId)
    .map((o) => ({ categoryId: o.id, newParentId: o.parentId }))
}

/** Collection leaves refiled to another category between the old and the
 *  dropped list (#2099). Rows carry `-collection.id`; the move reports the
 *  real collection id. */
export function diffCollectionMoves(
  newList: StructureRow[],
  oldList: StructureRow[],
): CollectionMove[] {
  const oldParentById = new Map(
    oldList.filter((o) => o.kind === 'collection').map((o) => [o.id, o.parentId]),
  )
  return newList
    .filter(
      (o) =>
        o.kind === 'collection' &&
        oldParentById.has(o.id) &&
        oldParentById.get(o.id) !== o.parentId,
    )
    .map((o) => ({ collectionId: -o.id, newParentId: o.parentId }))
}

/** Filed collections anywhere in a category subtree — the count line's
 *  "N collections" (epic #2091 decision 3). */
function countDescendantCollections(node: Category): number {
  let count = node.collections.length
  for (const child of node.children) {
    count += countDescendantCollections(child)
  }
  return count
}

/**
 * Flatten the category tree for the Manage structure dialog (#2099),
 * interleaving each category's filed collections as leaf rows among its
 * sub-categories in tile order (canonical tie-break category before
 * collection, then id — mirroring `interleavedTileOrders`). Personal
 * (unfiled) collections are not listed. A collection leaf inherits the
 * restriction cascade of the category chain it is filed in, exactly the way
 * a sub-category row does.
 */
export function flattenStructureOptions(nodes: Category[]): StructureRow[] {
  const result: StructureRow[] = []

  const emitScope = (
    childNodes: Category[],
    collections: CollectionSummary[],
    depth: number,
    parentId: number | null,
    ancestorProgramRestricted: boolean,
    ancestorGroupRestricted: boolean,
  ) => {
    type Member =
      | { kind: 'category'; node: Category; sortOrder: number }
      | { kind: 'collection'; collection: CollectionSummary; sortOrder: number }
    const memberId = (m: Member) => (m.kind === 'category' ? m.node.id : m.collection.id)
    const members: Member[] = [
      ...childNodes.map((node): Member => ({ kind: 'category', node, sortOrder: node.sortOrder })),
      ...collections.map((collection): Member => ({
        kind: 'collection',
        collection,
        sortOrder: collection.sortOrder,
      })),
    ].sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        (a.kind === 'category' ? 0 : 1) - (b.kind === 'category' ? 0 : 1) ||
        memberId(a) - memberId(b),
    )

    for (const member of members) {
      if (member.kind === 'collection') {
        const c = member.collection
        const ownProgram = c.programIds.length > 0
        const ownGroup = c.groupIds.length > 0
        result.push({
          id: -c.id,
          label: c.name,
          depth,
          status: 'active',
          parentId,
          imageCount: c.imageCount,
          childCount: 0,
          programIds: c.programIds,
          groupIds: c.groupIds,
          inheritedProgramRestriction: !ownProgram && ancestorProgramRestricted,
          inheritedGroupRestriction: !ownGroup && ancestorGroupRestricted,
          kind: 'collection',
          collection: c,
          descendantCollectionCount: 0,
          directChildCount: 0,
          directCollectionCount: 0,
        })
        continue
      }
      const node = member.node
      const hasOwnProgramRestriction = node.programIds.length > 0
      const hasOwnGroupRestriction = node.groupIds.length > 0
      result.push({
        id: node.id,
        label: node.label,
        depth,
        status: node.status ?? 'active',
        parentId,
        imageCount: countDescendantImages(node),
        childCount: countDescendantSubcategories(node),
        programIds: node.programIds,
        groupIds: node.groupIds,
        inheritedProgramRestriction: !hasOwnProgramRestriction && ancestorProgramRestricted,
        inheritedGroupRestriction: !hasOwnGroupRestriction && ancestorGroupRestricted,
        kind: 'category',
        descendantCollectionCount: countDescendantCollections(node),
        directChildCount: node.children.length,
        directCollectionCount: node.collections.length,
      })
      emitScope(
        node.children,
        node.collections,
        depth + 1,
        node.id,
        ancestorProgramRestricted || hasOwnProgramRestriction,
        ancestorGroupRestricted || hasOwnGroupRestriction,
      )
    }
  }
  emitScope(nodes, [], 0, null, false, false)
  return result
}

/**
 * Re-derive the flat option list's sibling ordering from the coordinator's
 * per-scope display orders, so the dialog reflects optimistic/pending order
 * instead of snapping back to the last-loaded `sort_order` while a save is
 * in flight. Categories not present in a scope's display order (e.g. a
 * category whose parent move is still refreshing) keep their original slot
 * so they do not visibly jump while the reload is in flight.
 *
 * INVARIANT: this placement rule (unknown members keep their slot, known
 * members re-ranked as one mixed sequence within the positions of known
 * members) must stay in sync with the partial-coverage branch of
 * `interleavedTileOrders` below — the drop handler diffs against what this
 * function draws, so a divergence makes untouched scopes falsely diff as
 * changed.
 */
export function reorderFlatOptions<T extends FlatOption>(
  options: T[],
  displayOrderFor: (parentId: number | null) => TileOrderItemRef[] | null,
): T[] {
  const byParent = new Map<string, T[]>()
  for (const opt of options) {
    const key = String(opt.parentId)
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key)!.push(opt)
  }

  const result: T[] = []
  const emit = (parentId: number | null) => {
    const siblings = byParent.get(String(parentId)) ?? []
    if (siblings.length === 0) return
    const displayOrder = displayOrderFor(parentId)
    let ordered = siblings
    if (displayOrder) {
      // Re-rank known members as ONE mixed sequence (the INVARIANT above):
      // categories keyed by id, collection leaves (#2099) by -collectionId —
      // the same id space the rows use. Per-type ranking cannot express a
      // cross-type reorder, so a collection dragged past only categories
      // would snap back to its old visual slot.
      const rank = new Map<number, number>()
      displayOrder.forEach((ref, i) => {
        if (ref.type === 'category') rank.set(ref.id, i)
        else if (ref.type === 'collection') rank.set(-ref.id, i)
      })
      const ranked = siblings
        .filter((s) => rank.has(s.id))
        .sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
      let idx = 0
      ordered = siblings.map((s) => (rank.has(s.id) ? ranked[idx++] : s))
    }
    for (const opt of ordered) {
      result.push(opt)
      emit(opt.id)
    }
  }
  emit(null)
  return result
}

/** Collect images per parent from the category tree. */
export function collectImagesByParent(
  cats: Category[],
  uncategorized: ImageItem[],
): Map<string, ImageItem[]> {
  const map = new Map<string, ImageItem[]>()
  if (uncategorized.length > 0) {
    map.set(
      'null',
      [...uncategorized].sort((a, b) => a.sortOrder - b.sortOrder),
    )
  }
  function walk(nodes: Category[]) {
    for (const node of nodes) {
      if (node.images.length > 0) {
        map.set(
          String(node.id),
          [...node.images].sort((a, b) => a.sortOrder - b.sortOrder),
        )
      }
      walk(node.children)
    }
  }
  walk(cats)
  return map
}

/**
 * Category ID → tile-order `sort_order`, walked from the Category tree.
 * `FlatCategoryOption` drops sortOrder; the template reconstruction in
 * `interleavedTileOrders` needs real category positions to resolve member
 * ties with the backend's canonical ordering (#1538 review).
 */
export function collectCategorySortOrders(cats: Category[]): Map<number, number> {
  const map = new Map<number, number>()
  function walk(nodes: Category[]) {
    for (const node of nodes) {
      map.set(node.id, node.sortOrder)
      walk(node.children)
    }
  }
  walk(cats)
  return map
}

/** Collect collections per category ordering scope from the category tree. */
export function collectCollectionsByParent(cats: Category[]): Map<string, CollectionSummary[]> {
  const map = new Map<string, CollectionSummary[]>()
  function walk(nodes: Category[]) {
    for (const node of nodes) {
      if (node.collections.length > 0) {
        map.set(
          String(node.id),
          [...node.collections].sort((a, b) => a.sortOrder - b.sortOrder),
        )
      }
      walk(node.children)
    }
  }
  walk(cats)
  return map
}

function sameRefs(a: TileOrderItemRef[], b: TileOrderItemRef[]): boolean {
  return a.length === b.length && a.every((ref, i) => ref.type === b[i].type && ref.id === b[i].id)
}

/**
 * Build the full interleaved tile order per ordering scope for the atomic
 * `PUT /api/tile-order` contract (docs/tile-ordering.md). For each parent,
 * the old interleaved order (categories + images sorted by sortOrder) is
 * used as a template: category slots are replaced with the new category
 * order while image slots stay in place. If the number of categories at a
 * parent changed (cross-parent move), extra categories are appended and
 * removed slots are collapsed. Only scopes whose resulting order differs
 * from the old order are returned; scopes left with no members are skipped.
 *
 * When `displayOrderFor` returns an order for a scope (the coordinator's
 * newest local/pending order), it re-ranks the members it knows so a
 * category-only reorder never reverts a pending image reorder for the same
 * scope. Members it does not know keep their original slot — the same
 * placement rule as `reorderFlatOptions`, so an untouched scope never
 * diffs as changed merely because the coordinator's order is missing a
 * member (e.g. during a cross-parent move's refresh window).
 */
export function interleavedTileOrders(
  newCatList: FlatOption[],
  oldCatList: FlatOption[],
  imagesByParent: Map<string, ImageItem[]>,
  collectionsByParent: Map<string, CollectionSummary[]>,
  categorySortOrders: Map<number, number>,
  displayOrderFor?: (parentId: number | null) => TileOrderItemRef[] | null,
  draggedItem?: { type: 'category' | 'collection'; id: number },
  /**
   * Mixed category + collection refs per scope in the dropped list's row
   * order (#2099). When provided, structure slots (category or collection)
   * in the template refill from this sequence in order — cross-type
   * reorders persist, a refiled collection leaves its old scope, and
   * members moved in beyond the slot count append (mirroring cross-parent
   * categories). Omitted (flag off / legacy callers): category slots
   * refill from `newCatList` and collections pass through at their
   * template positions unchanged.
   */
  newStructureRefsByParent?: Map<string, TileOrderItemRef[]>,
): ScopeOrder[] {
  // Group categories by parent (preserving list order)
  const groupByParent = (list: FlatOption[]) => {
    const m = new Map<string, FlatOption[]>()
    for (const item of list) {
      const key = String(item.parentId)
      if (!m.has(key)) m.set(key, [])
      m.get(key)!.push(item)
    }
    return m
  }
  const newByParent = groupByParent(newCatList)
  const oldByParent = groupByParent(oldCatList)

  // Collect all parent keys that appear in old or new categories OR have
  // images/collections (a scope all categories left still needs its
  // remaining order). A collection refiled into an otherwise memberless
  // category is only visible in the new structure map (#2099).
  const allParentKeys = new Set([
    ...newByParent.keys(),
    ...oldByParent.keys(),
    ...imagesByParent.keys(),
    ...collectionsByParent.keys(),
    ...(newStructureRefsByParent?.keys() ?? []),
  ])

  const scopes: ScopeOrder[] = []
  for (const parentKey of allParentKeys) {
    const newCats = newByParent.get(parentKey) ?? []
    const oldCats = oldByParent.get(parentKey) ?? []
    const images = imagesByParent.get(parentKey) ?? []
    const collections = collectionsByParent.get(parentKey) ?? []
    const parentId = parentKey === 'null' ? null : Number(parentKey)

    // Build the old interleaved template from old categories + collections
    // + images. Images and collections carry their real tile-order
    // positions; categories take theirs from `categorySortOrders` (FlatOption
    // drops sortOrder) — a category missing from the map falls back to
    // gap-filling the positions non-categories occupy.
    type Slot = { ref: TileOrderItemRef; sortOrder: number }
    const oldSlots: Slot[] = [
      ...oldCats.map((cat): Slot => ({
        ref: { type: 'category', id: cat.id },
        sortOrder: categorySortOrders.get(cat.id) ?? -1,
      })),
      ...collections.map((col): Slot => ({
        ref: { type: 'collection', id: col.id },
        sortOrder: col.sortOrder,
      })),
      ...images.map((img): Slot => ({
        ref: { type: 'image', id: img.id },
        sortOrder: img.sortOrder,
      })),
    ]
    let catPos = 0
    const occupiedSortOrders = new Set([
      ...images.map((i) => i.sortOrder),
      ...collections.map((c) => c.sortOrder),
    ])
    for (const slot of oldSlots) {
      if (slot.ref.type === 'category' && slot.sortOrder < 0) {
        while (occupiedSortOrders.has(catPos)) catPos++
        slot.sortOrder = catPos
        catPos++
      }
    }
    // Canonical tie-break — category < collection < image, then id — so a
    // member tied with a category at one position (e.g. a freshly created
    // collection at sort_order 0) keeps the server's order instead of
    // displacing it when only categories were dragged (#1538 review).
    const slotPriority: Record<TileOrderItemRef['type'], number> = {
      category: 0,
      collection: 1,
      image: 2,
    }
    oldSlots.sort(
      (a, b) =>
        a.sortOrder - b.sortOrder ||
        slotPriority[a.ref.type] - slotPriority[b.ref.type] ||
        a.ref.id - b.ref.id,
    )

    const oldOrder: TileOrderItemRef[] = oldSlots.map((slot) => slot.ref)

    // Re-rank members the coordinator's newest order knows about; members
    // it does not know keep their original slot (mirrors reorderFlatOptions).
    let template = oldOrder
    const display = displayOrderFor?.(parentId)
    if (display && display.length > 0) {
      const rank = new Map<string, number>()
      display.forEach((ref, i) => rank.set(`${ref.type}:${ref.id}`, i))
      const known = oldOrder.filter((ref) => rank.has(`${ref.type}:${ref.id}`))
      if (known.length === oldOrder.length) {
        // Full coverage: the coordinator's order is authoritative for the
        // whole scope, including cross-type interleaving changes.
        template = [...oldOrder].sort(
          (a, b) => rank.get(`${a.type}:${a.id}`)! - rank.get(`${b.type}:${b.id}`)!,
        )
      } else if (known.length > 0) {
        // Partial coverage (e.g. a cross-parent move's refresh window):
        // re-rank structure members (categories + collections) as one mixed
        // sequence within structure slots so cross-type order survives, and
        // images within image slots — a ranked structure member can never
        // land in an image slot. This keeps the structure subsequence
        // identical to what reorderFlatOptions draws (see the INVARIANT on
        // its doc comment), so an untouched scope never diffs as changed
        // merely because the coordinator's order is missing a member.
        const rankedStructure = known
          .filter((ref) => ref.type !== 'image')
          .sort((a, b) => rank.get(`${a.type}:${a.id}`)! - rank.get(`${b.type}:${b.id}`)!)
        const rankedImages = known
          .filter((ref) => ref.type === 'image')
          .sort((a, b) => rank.get(`${a.type}:${a.id}`)! - rank.get(`${b.type}:${b.id}`)!)
        let structureIdx = 0
        let imageIdx = 0
        template = oldOrder.map((ref) => {
          if (!rank.has(`${ref.type}:${ref.id}`)) return ref
          return ref.type === 'image' ? rankedImages[imageIdx++] : rankedStructure[structureIdx++]
        })
      }
    }

    // Replace structure slots with the dropped order; collapse/append if
    // the count changed (cross-parent move). With `newStructureRefsByParent`
    // (#2099) category and collection slots form one sequence refilled from
    // the mixed row order — a cross-type reorder changes the output even
    // when each per-type subsequence is unchanged. Otherwise (legacy)
    // category slots refill from the new category list and collections pass
    // through at their template positions. Images always pass through.
    // A scope missing from the map drained all structure members — treat it
    // as an empty sequence, not as legacy.
    const newStructureRefs = newStructureRefsByParent
      ? (newStructureRefsByParent.get(parentKey) ?? [])
      : undefined
    const newOrder: TileOrderItemRef[] = []
    let newCatIdx = 0
    let newStructureIdx = 0
    for (const ref of template) {
      if (ref.type === 'image') {
        newOrder.push(ref)
      } else if (newStructureRefs) {
        if (newStructureIdx < newStructureRefs.length) {
          newOrder.push(newStructureRefs[newStructureIdx++])
        }
        // else: member was moved away — slot collapses
      } else if (ref.type === 'category') {
        if (newCatIdx < newCats.length) {
          newOrder.push({ type: 'category', id: newCats[newCatIdx++].id })
        }
        // else: category was moved away — slot collapses
      } else {
        newOrder.push(ref)
      }
    }
    if (newStructureRefs) {
      while (newStructureIdx < newStructureRefs.length) {
        // Moved-in members beyond the slot count append, mirroring
        // cross-parent categories.
        newOrder.push(newStructureRefs[newStructureIdx++])
      }
    } else {
      while (newCatIdx < newCats.length) {
        newOrder.push({ type: 'category', id: newCats[newCatIdx++].id })
      }
    }

    if (newOrder.length === 0 || sameRefs(template, newOrder)) continue
    const scopeOrder: ScopeOrder = { scope: parentId, order: newOrder }
    if (draggedItem !== undefined) {
      const isDragged = (ref: TileOrderItemRef) =>
        ref.type === draggedItem.type && ref.id === draggedItem.id
      const fromIndex = template.findIndex(isDragged)
      const toIndex = newOrder.findIndex(isDragged)
      if (fromIndex !== -1 || toIndex !== -1) {
        scopeOrder.dragContext = {
          itemType: draggedItem.type,
          itemId: draggedItem.id,
          fromIndex,
          toIndex,
        }
      }
    }
    scopes.push(scopeOrder)
  }

  return scopes
}
