import { type Category, type CollectionSummary } from '../types'
import { canCollectionBeHome } from '../collectionUtils'

/**
 * Discriminated picker destination (epic #2091 decision 4, #2098): a
 * category, a home-capable collection, or the root (Browse root for images,
 * unfiled for collections). `null` means "no selection" — only reachable
 * with `placeholder` or `includeRoot={false}`.
 */
export type PickerDestination =
  | { kind: 'root' }
  | { kind: 'category'; categoryId: number }
  | { kind: 'collection'; collectionId: number }

/** Convenience for category/root seeding: null maps to the root choice. */
export function categoryDestination(categoryId: number | null): PickerDestination {
  return categoryId == null ? { kind: 'root' } : { kind: 'category', categoryId }
}

/** Extract a category id for category-only callers; root and collection
 *  selections (impossible without `includeCollections`) map to null. */
export function destinationToCategoryId(destination: PickerDestination | null): number | null {
  return destination != null && destination.kind === 'category' ? destination.categoryId : null
}

export interface FlatCategoryOption {
  id: number
  label: string
  depth: number
  status: string | null
  parentId: number | null
  imageCount: number
  childCount: number
  programIds: number[]
  groupIds: number[]
  inheritedProgramRestriction: boolean
  inheritedGroupRestriction: boolean
}

// Returns category IDs whose parent (or any higher ancestor) is hidden in the
// pre-order flattened output from flattenCategoryOptions().
// Includes IDs even if the category itself is also directly hidden.
export function getAncestorHiddenIds(options: FlatCategoryOption[]): Set<number> {
  const ids = new Set<number>()
  const hiddenAtDepth: boolean[] = []

  for (const opt of options) {
    hiddenAtDepth.length = opt.depth
    const parentHidden = opt.depth > 0 ? (hiddenAtDepth[opt.depth - 1] ?? false) : false
    if (parentHidden) ids.add(opt.id)
    hiddenAtDepth[opt.depth] = parentHidden || opt.status === 'hidden'
  }

  return ids
}

export function countDescendantSubcategories(node: Category): number {
  let count = node.children.length
  for (const child of node.children) {
    count += countDescendantSubcategories(child)
  }
  return count
}

export function countDescendantImages(node: Category): number {
  let count = node.images.length
  for (const child of node.children) {
    count += countDescendantImages(child)
  }
  return count
}

export function formatCategoryItemCounts(
  childCount: number,
  imageCount: number,
  collectionCount: number = 0,
): string {
  const parts: string[] = []
  if (childCount > 0) {
    parts.push(`${childCount} sub-${childCount === 1 ? 'category' : 'categories'}`)
  }
  if (collectionCount > 0) {
    parts.push(`${collectionCount} ${collectionCount === 1 ? 'collection' : 'collections'}`)
  }
  if (imageCount > 0) {
    parts.push(`${imageCount} ${imageCount === 1 ? 'image' : 'images'}`)
  }
  return parts.length > 0 ? parts.join(' \u00b7 ') : 'Empty'
}

export function formatCategoryItemCountsForCategory(node: Category): string {
  return formatCategoryItemCounts(countDescendantSubcategories(node), countDescendantImages(node))
}

export function flattenCategoryOptions(
  nodes: Category[],
  depth: number = 0,
  excludeIds?: Set<number>,
  parentId: number | null = null,
  ancestorProgramRestricted: boolean = false,
  ancestorGroupRestricted: boolean = false,
): FlatCategoryOption[] {
  const result: FlatCategoryOption[] = []
  for (const node of nodes) {
    if (excludeIds?.has(node.id)) continue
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
    })
    result.push(
      ...flattenCategoryOptions(
        node.children,
        depth + 1,
        excludeIds,
        node.id,
        ancestorProgramRestricted || hasOwnProgramRestriction,
        ancestorGroupRestricted || hasOwnGroupRestriction,
      ),
    )
  }
  return result
}

/**
 * One row in the shared destination picker (#2098): a category node, or a
 * home-capable collection leaf filed under it. Collection rows carry the
 * negative of their collection id as `id` so they never collide with
 * category ids in the expansion-preference store (they render no expand
 * toggle, so they are never collapsed themselves — a collapsed ancestor
 * still hides them through the depth cascade).
 */
export interface DestinationOption extends FlatCategoryOption {
  kind: 'category' | 'collection'
  /** Set when `kind === 'collection'`. */
  collection?: CollectionSummary
  /** Eligible collection leaves directly under a category row. The picker
   *  keys its expand toggle off childCount + leafCount: a collapsed
   *  category whose last subcategory moved away must still offer the
   *  toggle while it hides collection leaves (devin-review on #2122). */
  leafCount: number
}

/**
 * Flatten the category tree for the destination picker, interleaving each
 * category's home-capable collections (epic #2091 rule 8, mirrored by
 * `canCollectionBeHome`) as leaves at depth+1 after its sub-category
 * subtree. Only collections the caller may edit are listed — homing writes
 * the member list, so edit authority is the bar the server enforces (403).
 * Leaves sort case-insensitively by name. `excludeIds` drops a category
 * subtree exactly as in flattenCategoryOptions.
 */
export function flattenDestinationOptions(
  nodes: Category[],
  excludeIds?: Set<number>,
): DestinationOption[] {
  const result: DestinationOption[] = []
  const walk = (
    cats: Category[],
    depth: number,
    parentId: number | null,
    ancestorProgramRestricted: boolean,
    ancestorGroupRestricted: boolean,
  ) => {
    for (const node of cats) {
      if (excludeIds?.has(node.id)) continue
      const hasOwnProgramRestriction = node.programIds.length > 0
      const hasOwnGroupRestriction = node.groupIds.length > 0
      const homes = (node.collections ?? [])
        .filter((c) => canCollectionBeHome(c) && c.permissions.canEdit)
        .sort((a, b) => a.name.localeCompare(b.name))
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
        leafCount: homes.length,
      })
      walk(
        node.children,
        depth + 1,
        node.id,
        ancestorProgramRestricted || hasOwnProgramRestriction,
        ancestorGroupRestricted || hasOwnGroupRestriction,
      )
      for (const collection of homes) {
        result.push({
          id: -collection.id,
          label: collection.name,
          depth: depth + 1,
          status: 'active',
          parentId: node.id,
          imageCount: 0,
          childCount: 0,
          programIds: [],
          groupIds: [],
          inheritedProgramRestriction: false,
          inheritedGroupRestriction: false,
          kind: 'collection',
          collection,
          leafCount: 0,
        })
      }
    }
  }
  walk(nodes, 0, null, false, false)
  return result
}
