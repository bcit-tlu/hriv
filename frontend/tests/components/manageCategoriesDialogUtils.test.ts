/**
 * Unit tests for ManageCategoriesDialog utility functions:
 * - collectImagesByParent
 * - interleavedTileOrders (shared tile-order contract, epic #975 issue #982)
 * - diffParentMoves
 * - reorderFlatOptions
 *
 * These cover the sort_order namespace fix from issue #539 (image slots
 * keep their interleaved positions) via the tile-order representation.
 */

import { describe, it, expect } from 'vitest'
import {
  collectCategorySortOrders,
  collectCollectionsByParent,
  collectImagesByParent,
  diffCollectionMoves,
  diffParentMoves,
  flattenStructureOptions,
  interleavedTileOrders,
  reorderFlatOptions,
  type FlatOption,
  type StructureRow,
} from '../../src/components/manageCategoriesDialogUtils'
import { makeCategory, makeCollectionSummary, makeImage } from '../helpers/fixtures'
import type { TileOrderItemRef } from '../../src/api'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFlatOption(overrides: Partial<FlatOption> = {}): FlatOption {
  return {
    id: 1,
    label: 'Cat',
    depth: 0,
    imageCount: 0,
    childCount: 0,
    status: null,
    parentId: null,
    programIds: [],
    groupIds: [],
    inheritedProgramRestriction: false,
    inheritedGroupRestriction: false,
    ...overrides,
  }
}

// ---------------------------------------------------------------------------
// collectImagesByParent
// ---------------------------------------------------------------------------

describe('collectImagesByParent', () => {
  it('returns empty map when no images exist', () => {
    const cats = [makeCategory({ id: 1, images: [] })]
    const result = collectImagesByParent(cats, [])
    expect(result.size).toBe(0)
  })

  it('collects uncategorized images under key "null"', () => {
    const uncategorized = [makeImage({ id: 10, sortOrder: 2 }), makeImage({ id: 11, sortOrder: 0 })]
    const result = collectImagesByParent([], uncategorized)
    expect(result.size).toBe(1)
    const rootImages = result.get('null')!
    expect(rootImages).toHaveLength(2)
    // Should be sorted by sortOrder
    expect(rootImages[0].id).toBe(11)
    expect(rootImages[1].id).toBe(10)
  })

  it('collects images from nested categories', () => {
    const cats = [
      makeCategory({
        id: 1,
        images: [makeImage({ id: 10, sortOrder: 1 })],
        children: [
          makeCategory({
            id: 2,
            parentId: 1,
            images: [makeImage({ id: 20, sortOrder: 2 }), makeImage({ id: 21, sortOrder: 0 })],
          }),
        ],
      }),
    ]
    const result = collectImagesByParent(cats, [])
    expect(result.size).toBe(2)
    expect(result.get('1')!.map((i) => i.id)).toEqual([10])
    // Nested images sorted by sortOrder
    expect(result.get('2')!.map((i) => i.id)).toEqual([21, 20])
  })
})

// ---------------------------------------------------------------------------
// collectCollectionsByParent
// ---------------------------------------------------------------------------

describe('collectCollectionsByParent', () => {
  it('collects only filed collections from the category tree', () => {
    const cats = [
      makeCategory({
        id: 1,
        collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 1 })],
        children: [
          makeCategory({
            id: 2,
            parentId: 1,
            collections: [
              makeCollectionSummary({ id: 31, categoryId: 2, sortOrder: 4 }),
              makeCollectionSummary({ id: 32, categoryId: 2, sortOrder: 0 }),
            ],
          }),
        ],
      }),
    ]
    const result = collectCollectionsByParent(cats)
    expect(result.has('null')).toBe(false)
    expect(result.get('1')!.map((c) => c.id)).toEqual([30])
    expect(result.get('2')!.map((c) => c.id)).toEqual([32, 31])
  })
})

// ---------------------------------------------------------------------------
// collectCategorySortOrders
// ---------------------------------------------------------------------------

describe('collectCategorySortOrders', () => {
  it('maps every category id to its sortOrder across a nested tree', () => {
    const cats = [
      makeCategory({
        id: 1,
        sortOrder: 0,
        children: [
          makeCategory({
            id: 3,
            parentId: 1,
            sortOrder: 7,
            children: [makeCategory({ id: 4, parentId: 3, sortOrder: 2 })],
          }),
        ],
      }),
      makeCategory({ id: 2, sortOrder: 5 }),
    ]
    const result = collectCategorySortOrders(cats)
    expect(result.get(1)).toBe(0)
    expect(result.get(2)).toBe(5)
    expect(result.get(3)).toBe(7)
    expect(result.get(4)).toBe(2)
    expect(result.size).toBe(4)
  })

  it('returns an empty map for an empty tree', () => {
    expect(collectCategorySortOrders([]).size).toBe(0)
  })
})

// ---------------------------------------------------------------------------
// interleavedTileOrders
// ---------------------------------------------------------------------------

describe('interleavedTileOrders', () => {
  it('returns no scopes when nothing changed', () => {
    const cats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    expect(interleavedTileOrders(cats, cats, new Map(), new Map(), new Map())).toEqual([])
  })

  it('returns the full category order for a same-parent swap', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    expect(interleavedTileOrders(newCats, oldCats, new Map(), new Map(), new Map())).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'category', id: 1 },
        ],
      },
    ])
  })

  it('interleaves categories and images preserving image positions', () => {
    // Old order: cat_A(0), img_1(1), cat_B(2), img_2(3)
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    // Swap categories: cat_B first, then cat_A
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 1 }), makeImage({ id: 11, sortOrder: 3 })]],
    ])
    expect(interleavedTileOrders(newCats, oldCats, imagesByParent, new Map(), new Map())).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'image', id: 10 },
          { type: 'category', id: 1 },
          { type: 'image', id: 11 },
        ],
      },
    ])
  })

  it('keeps collections in their slots when categories reorder', () => {
    // Old order: cat_A(0), col_30(1), cat_B(2), img_10(3) — collection slots
    // sit in the same sort_order namespace as images (issue #1528).
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([['null', [makeImage({ id: 10, sortOrder: 3 })]]])
    const collectionsByParent = new Map([
      ['null', [makeCollectionSummary({ id: 30, sortOrder: 1 })]],
    ])
    expect(
      interleavedTileOrders(newCats, oldCats, imagesByParent, collectionsByParent, new Map()),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'collection', id: 30 },
          { type: 'category', id: 1 },
          { type: 'image', id: 10 },
        ],
      },
    ])
  })

  it('resolves tied positions with the canonical category-first rule', () => {
    // #1538 review: a collection created at sort_order 0 ties a category
    // already at 0. Server canonical order is cat_A(0), col_30(0), cat_B(1)
    // — a category swap must keep col_30 in the middle, not displace it
    // ahead of both categories as gap-fill reconstruction did.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const collectionsByParent = new Map([
      ['null', [makeCollectionSummary({ id: 30, sortOrder: 0 })]],
    ])
    const categorySortOrders = new Map([
      [1, 0],
      [2, 1],
    ])
    expect(
      interleavedTileOrders(newCats, oldCats, new Map(), collectionsByParent, categorySortOrders),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'collection', id: 30 },
          { type: 'category', id: 1 },
        ],
      },
    ])
  })

  it('emits a scope whose only members are collections', () => {
    // A scope with collections but no categories still needs its order
    // submitted when a sibling scope's categories changed nothing — here
    // the collection-only scope is the destination of a category move.
    const oldCats = [makeFlatOption({ id: 1, parentId: null })]
    const newCats = [makeFlatOption({ id: 1, parentId: 5 })]
    const collectionsByParent = new Map([
      ['5', [makeCollectionSummary({ id: 30, categoryId: 5, sortOrder: 0 })]],
    ])
    const scopes = interleavedTileOrders(
      newCats,
      oldCats,
      new Map(),
      collectionsByParent,
      new Map(),
    )
    const dest = scopes.find((s) => s.scope === 5)!
    expect(dest.order).toEqual([
      { type: 'collection', id: 30 },
      { type: 'category', id: 1 },
    ])
  })

  it('re-ranks collections with the coordinator display order', () => {
    // The coordinator's order puts collection 30 first; a category swap
    // must keep that authoritative position for the collection.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([['null', [makeImage({ id: 10, sortOrder: 3 })]]])
    const collectionsByParent = new Map([
      ['null', [makeCollectionSummary({ id: 30, sortOrder: 1 })]],
    ])
    const displayOrder = [
      { type: 'collection' as const, id: 30 },
      { type: 'category' as const, id: 1 },
      { type: 'category' as const, id: 2 },
      { type: 'image' as const, id: 10 },
    ]
    expect(
      interleavedTileOrders(
        newCats,
        oldCats,
        imagesByParent,
        collectionsByParent,
        new Map(),
        () => displayOrder,
      ),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'collection', id: 30 },
          { type: 'category', id: 2 },
          { type: 'category', id: 1 },
          { type: 'image', id: 10 },
        ],
      },
    ])
  })

  it('handles category moved to a different parent (cross-parent move)', () => {
    // Parent null: cat_A(0), img_root(1), cat_B(2)
    // Parent 1 (cat_A): img_child(0)
    // Move cat_B under cat_A: both scopes change.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }), // moved under cat_A
    ]
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 1 })]],
      ['1', [makeImage({ id: 20, sortOrder: 0 })]],
    ])
    const scopes = interleavedTileOrders(newCats, oldCats, imagesByParent, new Map(), new Map())

    const root = scopes.find((s) => s.scope === null)!
    // Root: cat_A, img_root — cat_B slot collapsed
    expect(root.order).toEqual([
      { type: 'category', id: 1 },
      { type: 'image', id: 10 },
    ])

    const child = scopes.find((s) => s.scope === 1)!
    // Under cat_A: img_child, cat_B appended after images
    expect(child.order).toEqual([
      { type: 'image', id: 20 },
      { type: 'category', id: 2 },
    ])
  })

  it('annotates the dragged category with a drag context for telemetry', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const scopes = interleavedTileOrders(
      newCats,
      oldCats,
      new Map(),
      new Map(),
      new Map(),
      undefined,
      { type: 'category', id: 2 },
    )
    expect(scopes[0].dragContext).toEqual({
      itemType: 'category',
      itemId: 2,
      fromIndex: 1,
      toIndex: 0,
    })
  })

  it('marks the absent side of a cross-parent move with index -1', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const imagesByParent = new Map([['null', [makeImage({ id: 10, sortOrder: 1 })]]])
    const scopes = interleavedTileOrders(
      newCats,
      oldCats,
      imagesByParent,
      new Map(),
      new Map(),
      undefined,
      { type: 'category', id: 2 },
    )

    const root = scopes.find((s) => s.scope === null)!
    expect(root.dragContext).toEqual({
      itemType: 'category',
      itemId: 2,
      fromIndex: 2,
      toIndex: -1,
    })

    const dest = scopes.find((s) => s.scope === 1)!
    expect(dest.dragContext).toEqual({
      itemType: 'category',
      itemId: 2,
      fromIndex: -1,
      toIndex: 0,
    })
  })

  it('omits unchanged sibling scopes', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 3, parentId: 1 }),
      makeFlatOption({ id: 4, parentId: 1 }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 3, parentId: 1 }),
      makeFlatOption({ id: 4, parentId: 1 }),
    ]
    const scopes = interleavedTileOrders(newCats, oldCats, new Map(), new Map(), new Map())
    expect(scopes).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'category', id: 1 },
        ],
      },
    ])
  })

  it('includes the source scope when all categories leave it', () => {
    const oldCats = [makeFlatOption({ id: 1, parentId: null })]
    const newCats = [makeFlatOption({ id: 1, parentId: 5 })] // moved under parent 5
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 0 }), makeImage({ id: 11, sortOrder: 2 })]],
    ])
    const scopes = interleavedTileOrders(newCats, oldCats, imagesByParent, new Map(), new Map())

    const root = scopes.find((s) => s.scope === null)!
    expect(root.order).toEqual([
      { type: 'image', id: 10 },
      { type: 'image', id: 11 },
    ])

    const dest = scopes.find((s) => s.scope === 5)!
    expect(dest.order).toEqual([{ type: 'category', id: 1 }])
  })

  it('skips scopes left with no members after a move', () => {
    const oldCats = [makeFlatOption({ id: 1, parentId: null })]
    const newCats = [makeFlatOption({ id: 1, parentId: 5 })]
    const scopes = interleavedTileOrders(newCats, oldCats, new Map(), new Map(), new Map())
    // Root lost its only member — no empty order is reported for it.
    expect(scopes.find((s) => s.scope === null)).toBeUndefined()
    expect(scopes.find((s) => s.scope === 5)!.order).toEqual([{ type: 'category', id: 1 }])
  })

  it('uses the coordinator display order as the template when provided', () => {
    // Server sortOrder says img 10 then img 11, but a pending (unsaved)
    // reorder in the coordinator has them swapped. A category-only reorder
    // must preserve the pending image order, not revert it.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 1 }), makeImage({ id: 11, sortOrder: 3 })]],
    ])
    const displayOrder = [
      { type: 'category' as const, id: 1 },
      { type: 'image' as const, id: 11 },
      { type: 'category' as const, id: 2 },
      { type: 'image' as const, id: 10 },
    ]
    expect(
      interleavedTileOrders(newCats, oldCats, imagesByParent, new Map(), new Map(), (parentId) =>
        parentId === null ? displayOrder : null,
      ),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'image', id: 11 },
          { type: 'category', id: 1 },
          { type: 'image', id: 10 },
        ],
      },
    ])
  })

  it('drops stale refs and keeps unknown members in their slot with a display-order template', () => {
    const oldCats = [makeFlatOption({ id: 1, parentId: null })]
    const newCats = [makeFlatOption({ id: 1, parentId: null })]
    const imagesByParent = new Map([['null', [makeImage({ id: 10, sortOrder: 0 })]]])
    // Display order references a category that no longer exists (99) and
    // does not know about image 10 yet.
    const displayOrder = [
      { type: 'category' as const, id: 99 },
      { type: 'category' as const, id: 1 },
    ]
    expect(
      interleavedTileOrders(
        newCats,
        oldCats,
        imagesByParent,
        new Map(),
        new Map(),
        () => displayOrder,
      ),
    ).toEqual([])
  })

  it('does not emit a scope order for an untouched scope missing from the display order', () => {
    // The coordinator's display order does not know category 1 (e.g. its
    // cross-parent move is still refreshing). The on-screen order keeps it
    // in its original slot (reorderFlatOptions), so this untouched scope
    // must not diff as changed and must not be re-saved.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 3, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 3, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const displayOrder = [
      { type: 'category' as const, id: 3 },
      { type: 'category' as const, id: 2 },
    ]
    expect(
      interleavedTileOrders(newCats, oldCats, new Map(), new Map(), new Map(), () => displayOrder),
    ).toEqual([])
  })

  it('does not emit an untouched mixed scope when the display order is missing a member', () => {
    // Scope members: C1(sort 0), C2(sort 1), image 10(sort 2). The
    // coordinator's order does not know C2 yet but has image 10 ranked
    // before C1. A ranked category must never be re-placed into an image
    // slot: the category subsequence must match reorderFlatOptions, so
    // this untouched scope must not diff as changed.
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const imagesByParent = new Map([['null', [makeImage({ id: 10, sortOrder: 2 })]]])
    const displayOrder = [
      { type: 'image' as const, id: 10 },
      { type: 'category' as const, id: 1 },
    ]
    expect(
      interleavedTileOrders(
        newCats,
        oldCats,
        imagesByParent,
        new Map(),
        new Map(),
        () => displayOrder,
      ),
    ).toEqual([])
  })

  it('falls back to the sortOrder template when the display order is entirely stale', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 1 }), makeImage({ id: 11, sortOrder: 3 })]],
    ])
    // Coordinator order references only members that no longer exist.
    const staleDisplay = [
      { type: 'category' as const, id: 98 },
      { type: 'image' as const, id: 99 },
    ]
    expect(
      interleavedTileOrders(
        newCats,
        oldCats,
        imagesByParent,
        new Map(),
        new Map(),
        () => staleDisplay,
      ),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'image', id: 10 },
          { type: 'category', id: 1 },
          { type: 'image', id: 11 },
        ],
      },
    ])
  })

  it('preserves image positions with three categories and two images', () => {
    // Old order: cat_A(0), img_1(1), cat_B(2), cat_C(3), img_2(4)
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 3, parentId: null }),
    ]
    // Reverse categories: C, B, A
    const newCats = [
      makeFlatOption({ id: 3, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const imagesByParent = new Map([
      ['null', [makeImage({ id: 10, sortOrder: 1 }), makeImage({ id: 11, sortOrder: 4 })]],
    ])
    expect(interleavedTileOrders(newCats, oldCats, imagesByParent, new Map(), new Map())).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 3 },
          { type: 'image', id: 10 },
          { type: 'category', id: 2 },
          { type: 'category', id: 1 },
          { type: 'image', id: 11 },
        ],
      },
    ])
  })
})

// ---------------------------------------------------------------------------
// diffParentMoves
// ---------------------------------------------------------------------------

describe('diffParentMoves', () => {
  it('returns no moves when parents are unchanged', () => {
    const cats = [makeFlatOption({ id: 1, parentId: null }), makeFlatOption({ id: 2, parentId: 1 })]
    expect(diffParentMoves(cats, cats)).toEqual([])
  })

  it('detects a category moved to a new parent', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    expect(diffParentMoves(newCats, oldCats)).toEqual([{ categoryId: 2, newParentId: 1 }])
  })

  it('detects a move to root', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const newCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    expect(diffParentMoves(newCats, oldCats)).toEqual([{ categoryId: 2, newParentId: null }])
  })
})

// ---------------------------------------------------------------------------
// reorderFlatOptions
// ---------------------------------------------------------------------------

describe('reorderFlatOptions', () => {
  const options = [
    makeFlatOption({ id: 1, parentId: null, depth: 0 }),
    makeFlatOption({ id: 3, parentId: 1, depth: 1 }),
    makeFlatOption({ id: 4, parentId: 1, depth: 1 }),
    makeFlatOption({ id: 2, parentId: null, depth: 0 }),
  ]

  it('keeps the original order when no display orders exist', () => {
    expect(reorderFlatOptions(options, () => null).map((o) => o.id)).toEqual([1, 3, 4, 2])
  })

  it('reorders siblings per the scope display order', () => {
    const displayOrders = new Map<number | null, { type: 'category' | 'image'; id: number }[]>([
      [
        null,
        [
          { type: 'category', id: 2 },
          { type: 'category', id: 1 },
        ],
      ],
      [
        1,
        [
          { type: 'image', id: 99 },
          { type: 'category', id: 4 },
          { type: 'category', id: 3 },
        ],
      ],
    ])
    const result = reorderFlatOptions(options, (parentId) => displayOrders.get(parentId) ?? null)
    expect(result.map((o) => o.id)).toEqual([2, 1, 4, 3])
  })

  it('keeps categories missing from the display order in their original slot', () => {
    const result = reorderFlatOptions(options, (parentId) =>
      parentId === null ? [{ type: 'category', id: 2 }] : null,
    )
    expect(result.map((o) => o.id)).toEqual([1, 3, 4, 2])
  })

  it('does not push a just-moved-away category to the end of its old parent', () => {
    const opts = [
      makeFlatOption({ id: 1, parentId: null, depth: 0 }),
      makeFlatOption({ id: 2, parentId: null, depth: 0 }),
      makeFlatOption({ id: 5, parentId: null, depth: 0 }),
    ]
    // Category 1 moved to another parent: the coordinator's display order for
    // the old scope omits it (and reorders the remaining two), but the stale
    // category tree still lists it first. It must keep its slot, not sink.
    const result = reorderFlatOptions(opts, (parentId) =>
      parentId === null
        ? [
            { type: 'category', id: 5 },
            { type: 'category', id: 2 },
          ]
        : null,
    )
    expect(result.map((o) => o.id)).toEqual([1, 5, 2])
  })

  it('re-ranks collection leaves within their own slots (#2099)', () => {
    const leaf = (id: number, parentId: number | null, depth: number): StructureRow => ({
      ...makeFlatOption({ id, parentId, depth }),
      kind: 'collection',
      collection: makeCollectionSummary({ id: -id, categoryId: parentId }),
      descendantCollectionCount: 0,
      directChildCount: 0,
      directCollectionCount: 0,
    })
    const cat = (id: number, parentId: number | null, depth: number): StructureRow => ({
      ...makeFlatOption({ id, parentId, depth }),
      kind: 'category',
      descendantCollectionCount: 0,
      directChildCount: 0,
      directCollectionCount: 0,
    })
    // Row order: cat 1, leaf -30, cat 2 — the coordinator ranks leaf -30
    // after cat 2; the leaf must move within leaf slots without displacing
    // the category rows' relative placement rule.
    const rows = [cat(1, null, 0), leaf(-30, null, 0), cat(2, null, 0)]
    const displayOrders = new Map<number | null, { type: 'category' | 'collection'; id: number }[]>(
      [
        [
          null,
          [
            { type: 'category', id: 2 },
            { type: 'collection', id: 30 },
            { type: 'category', id: 1 },
          ],
        ],
      ],
    )
    const result = reorderFlatOptions(rows, (parentId) => displayOrders.get(parentId) ?? null)
    expect(result.map((o) => o.id)).toEqual([2, -30, 1])
  })
})

// ---------------------------------------------------------------------------
// flattenStructureOptions (#2099)
// ---------------------------------------------------------------------------

describe('flattenStructureOptions', () => {
  it('interleaves collection leaves among child categories in tile order', () => {
    const cats = [
      makeCategory({
        id: 1,
        sortOrder: 0,
        collections: [
          makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 1, name: 'Middle' }),
          makeCollectionSummary({ id: 31, categoryId: 1, sortOrder: 3, name: 'Last' }),
        ],
        children: [
          makeCategory({ id: 2, parentId: 1, sortOrder: 0, label: 'First child' }),
          makeCategory({ id: 3, parentId: 1, sortOrder: 2, label: 'Second child' }),
        ],
      }),
    ]
    const rows = flattenStructureOptions(cats)
    expect(rows.map((r) => [r.kind, r.id, r.depth])).toEqual([
      ['category', 1, 0],
      ['category', 2, 1],
      ['collection', -30, 1],
      ['category', 3, 1],
      ['collection', -31, 1],
    ])
    const leaf = rows.find((r) => r.id === -30)!
    expect(leaf.label).toBe('Middle')
    expect(leaf.parentId).toBe(1)
    expect(leaf.collection?.id).toBe(30)
  })

  it('breaks sort-order ties category-first, then by id (canonical rule)', () => {
    const cats = [
      makeCategory({
        id: 1,
        sortOrder: 0,
        collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })],
        children: [makeCategory({ id: 2, parentId: 1, sortOrder: 0 })],
      }),
    ]
    const rows = flattenStructureOptions(cats)
    // Both at sortOrder 0: category 2 before collection 30.
    expect(rows.map((r) => r.id)).toEqual([1, 2, -30])
  })

  it('carries leaf image counts and collection identity fields', () => {
    const cats = [
      makeCategory({
        id: 1,
        collections: [
          makeCollectionSummary({
            id: 30,
            categoryId: 1,
            sortOrder: 0,
            imageCount: 14,
            programIds: [5],
          }),
        ],
      }),
    ]
    const leaf = flattenStructureOptions(cats).find((r) => r.kind === 'collection')!
    expect(leaf.imageCount).toBe(14)
    expect(leaf.programIds).toEqual([5])
    expect(leaf.inheritedProgramRestriction).toBe(false)
    expect(leaf.childCount).toBe(0)
  })

  it('cascades inherited restrictions into leaves filed under restricted categories', () => {
    const cats = [
      makeCategory({
        id: 1,
        programIds: [5],
        groupIds: [8],
        collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })],
        children: [
          makeCategory({
            id: 2,
            parentId: 1,
            sortOrder: 0,
            collections: [makeCollectionSummary({ id: 31, categoryId: 2, sortOrder: 0 })],
          }),
        ],
      }),
    ]
    const rows = flattenStructureOptions(cats)
    const direct = rows.find((r) => r.id === -30)!
    const nested = rows.find((r) => r.id === -31)!
    expect(direct.inheritedProgramRestriction).toBe(true)
    expect(direct.inheritedGroupRestriction).toBe(true)
    expect(nested.inheritedProgramRestriction).toBe(true)
    expect(nested.inheritedGroupRestriction).toBe(true)
  })

  it('reports convert-guard counts and descendant collections on category rows', () => {
    const cats = [
      makeCategory({
        id: 1,
        collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })],
        children: [
          makeCategory({
            id: 2,
            parentId: 1,
            sortOrder: 0,
            collections: [makeCollectionSummary({ id: 31, categoryId: 2, sortOrder: 0 })],
          }),
        ],
      }),
    ]
    const rows = flattenStructureOptions(cats)
    const parent = rows.find((r) => r.id === 1)!
    expect(parent.directChildCount).toBe(1)
    expect(parent.directCollectionCount).toBe(1)
    expect(parent.descendantCollectionCount).toBe(2)
    const child = rows.find((r) => r.id === 2)!
    expect(child.directCollectionCount).toBe(1)
    expect(child.descendantCollectionCount).toBe(1)
  })

  it('omits personal (unfiled) collections — they never appear in the tree', () => {
    const rows = flattenStructureOptions([makeCategory({ id: 1 })])
    expect(rows).toHaveLength(1)
    expect(rows[0].kind).toBe('category')
  })
})

// ---------------------------------------------------------------------------
// diffCollectionMoves (#2099)
// ---------------------------------------------------------------------------

describe('diffCollectionMoves', () => {
  const leaf = (collectionId: number, parentId: number | null): StructureRow => ({
    ...makeFlatOption({ id: -collectionId, parentId, depth: parentId == null ? 0 : 1 }),
    kind: 'collection',
    collection: makeCollectionSummary({ id: collectionId, categoryId: parentId }),
    descendantCollectionCount: 0,
    directChildCount: 0,
    directCollectionCount: 0,
  })

  it('returns no moves when collection parents are unchanged', () => {
    const rows = [leaf(30, 1), leaf(31, 2)]
    expect(diffCollectionMoves(rows, rows)).toEqual([])
  })

  it('detects a collection refiled to another category and reports the real id', () => {
    const oldRows = [leaf(30, 1)]
    const newRows = [leaf(30, 2)]
    expect(diffCollectionMoves(newRows, oldRows)).toEqual([{ collectionId: 30, newParentId: 2 }])
  })

  it('detects a conversion to personal (parent null)', () => {
    const oldRows = [leaf(30, 1)]
    const newRows = [leaf(30, null)]
    expect(diffCollectionMoves(newRows, oldRows)).toEqual([{ collectionId: 30, newParentId: null }])
  })

  it('ignores category rows entirely', () => {
    const cat = (id: number, parentId: number | null): StructureRow => ({
      ...makeFlatOption({ id, parentId, depth: 0 }),
      kind: 'category',
      descendantCollectionCount: 0,
      directChildCount: 0,
      directCollectionCount: 0,
    })
    expect(diffCollectionMoves([cat(2, 1)], [cat(2, null)])).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// interleavedTileOrders — collection row moves (#2099)
// ---------------------------------------------------------------------------

describe('interleavedTileOrders with collection row moves', () => {
  it('collapses the source slot and appends in the destination on a cross-scope refile', () => {
    // cat 1 holds col 30 (sort 0); the drop refiles col 30 under cat 2.
    const catRows = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })]],
    ])
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      [
        'null',
        [
          { type: 'category', id: 1 },
          { type: 'category', id: 2 },
        ],
      ],
      ['1', []],
      ['2', [{ type: 'collection', id: 30 }]],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      new Map(),
      collectionsByParent,
      new Map(),
      undefined,
      undefined,
      newStructureRefsByParent,
    )
    // Source scope is left empty — skipped.
    expect(scopes.find((s) => s.scope === 1)).toBeUndefined()
    const dest = scopes.find((s) => s.scope === 2)!
    expect(dest.order).toEqual([{ type: 'collection', id: 30 }])
  })

  it('replaces collection slots in row order for a same-scope reorder', () => {
    const catRows = [makeFlatOption({ id: 1, parentId: null })]
    const collectionsByParent = new Map([
      [
        '1',
        [
          makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 }),
          makeCollectionSummary({ id: 31, categoryId: 1, sortOrder: 1 }),
        ],
      ],
    ])
    // Dropped row order swapped the two leaves (cat 1 lives at the root
    // scope, not inside category 1).
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      [
        '1',
        [
          { type: 'collection', id: 31 },
          { type: 'collection', id: 30 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      new Map(),
      collectionsByParent,
      new Map(),
      undefined,
      undefined,
      newStructureRefsByParent,
    )
    expect(scopes).toEqual([
      {
        scope: 1,
        order: [
          { type: 'collection', id: 31 },
          { type: 'collection', id: 30 },
        ],
      },
    ])
  })

  it('annotates a dragged collection with a drag context', () => {
    const catRows = [makeFlatOption({ id: 1, parentId: null })]
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })]],
    ])
    // Refiled from category 1 to the Browse root.
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['1', []],
      [
        'null',
        [
          { type: 'category', id: 1 },
          { type: 'collection', id: 30 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      new Map(),
      collectionsByParent,
      new Map(),
      undefined,
      { type: 'collection', id: 30 },
      newStructureRefsByParent,
    )
    // The destination scope (root) gained the collection — context marks it.
    const root = scopes.find((s) => s.scope === null)!
    expect(root.order).toEqual([
      { type: 'category', id: 1 },
      { type: 'collection', id: 30 },
    ])
    expect(root.dragContext).toEqual({
      itemType: 'collection',
      itemId: 30,
      fromIndex: -1,
      toIndex: 1,
    })
  })

  it('keeps collections at template positions when the rows map is omitted (flag off)', () => {
    const oldCats = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: null }),
    ]
    const newCats = [
      makeFlatOption({ id: 2, parentId: null }),
      makeFlatOption({ id: 1, parentId: null }),
    ]
    const collectionsByParent = new Map([
      ['null', [makeCollectionSummary({ id: 30, sortOrder: 1 })]],
    ])
    expect(
      interleavedTileOrders(newCats, oldCats, new Map(), collectionsByParent, new Map()),
    ).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 2 },
          { type: 'collection', id: 30 },
          { type: 'category', id: 1 },
        ],
      },
    ])
  })

  it('persists a collection dragged above a category — per-type orders unchanged (#2123 review)', () => {
    // cat 2 then col 30 inside cat 1; the drop puts col 30 first. Both
    // per-type subsequences are unchanged, so only a mixed refill emits the
    // write.
    const catRows = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 1 })]],
    ])
    const categorySortOrders = new Map([
      [1, 0],
      [2, 0],
    ])
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      [
        '1',
        [
          { type: 'collection', id: 30 },
          { type: 'category', id: 2 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      new Map(),
      collectionsByParent,
      categorySortOrders,
      undefined,
      undefined,
      newStructureRefsByParent,
    )
    expect(scopes.find((s) => s.scope === 1)?.order).toEqual([
      { type: 'collection', id: 30 },
      { type: 'category', id: 2 },
    ])
  })

  it('persists a category dragged below a collection — the reverse direction (#2123 review)', () => {
    // Same template as the forward case (cat 2 above col 30); here the
    // dragged member is the category, landing below the collection.
    const catRows = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 1 })]],
    ])
    const categorySortOrders = new Map([
      [1, 0],
      [2, 0],
    ])
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      [
        '1',
        [
          { type: 'collection', id: 30 },
          { type: 'category', id: 2 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      new Map(),
      collectionsByParent,
      categorySortOrders,
      undefined,
      { type: 'category', id: 2 },
      newStructureRefsByParent,
    )
    const scope = scopes.find((s) => s.scope === 1)
    expect(scope?.order).toEqual([
      { type: 'collection', id: 30 },
      { type: 'category', id: 2 },
    ])
    expect(scope?.dragContext).toEqual({
      itemType: 'category',
      itemId: 2,
      fromIndex: 0,
      toIndex: 1,
    })
  })

  it('keeps image slots anchored while structure members refill around them', () => {
    // cat 2, img 5, col 30 inside cat 1; the drop moves col 30 above cat 2.
    // Images never move: the collection takes cat 2's slot, cat 2 refills
    // the collection's old slot.
    const catRows = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const imagesByParent = new Map([['1', [makeImage({ id: 5, sortOrder: 1 })]]])
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 2 })]],
    ])
    const categorySortOrders = new Map([
      [1, 0],
      [2, 0],
    ])
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      [
        '1',
        [
          { type: 'collection', id: 30 },
          { type: 'category', id: 2 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      imagesByParent,
      collectionsByParent,
      categorySortOrders,
      undefined,
      undefined,
      newStructureRefsByParent,
    )
    expect(scopes.find((s) => s.scope === 1)?.order).toEqual([
      { type: 'collection', id: 30 },
      { type: 'image', id: 5 },
      { type: 'category', id: 2 },
    ])
  })

  it('treats a scope missing from the map as drained — slots collapse even with images present', () => {
    // col 30 refiled out of cat 1, which also holds img 5. '1' absent from
    // the map means no structure members remain; the image must survive.
    const catRows = [makeFlatOption({ id: 1, parentId: null })]
    const imagesByParent = new Map([['1', [makeImage({ id: 5, sortOrder: 1 })]]])
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })]],
    ])
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      ['2', [{ type: 'collection', id: 30 }]],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      imagesByParent,
      collectionsByParent,
      new Map(),
      undefined,
      undefined,
      newStructureRefsByParent,
    )
    expect(scopes.find((s) => s.scope === 1)?.order).toEqual([{ type: 'image', id: 5 }])
    expect(scopes.find((s) => s.scope === 2)?.order).toEqual([{ type: 'collection', id: 30 }])
  })

  it("emits no write when the drop matches the coordinator's partial order (INVARIANT)", () => {
    // Scope: cat 2, img 5, col 30. The coordinator knows the structure
    // members reordered (col 30 first) but not the image (refresh window).
    // reorderFlatOptions draws rows [col 30, cat 2]; a drop landing exactly
    // there must not falsely diff against the per-type-ranked template.
    const catRows = [
      makeFlatOption({ id: 1, parentId: null }),
      makeFlatOption({ id: 2, parentId: 1 }),
    ]
    const imagesByParent = new Map([['1', [makeImage({ id: 5, sortOrder: 1 })]]])
    const collectionsByParent = new Map([
      ['1', [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 2 })]],
    ])
    const categorySortOrders = new Map([
      [1, 0],
      [2, 0],
    ])
    const displayOrderFor = (parentId: number | null) =>
      parentId === 1
        ? [
            { type: 'collection' as const, id: 30 },
            { type: 'category' as const, id: 2 },
          ]
        : null
    const newStructureRefsByParent = new Map<string, TileOrderItemRef[]>([
      ['null', [{ type: 'category', id: 1 }]],
      [
        '1',
        [
          { type: 'collection', id: 30 },
          { type: 'category', id: 2 },
        ],
      ],
    ])
    const scopes = interleavedTileOrders(
      catRows,
      catRows,
      imagesByParent,
      collectionsByParent,
      categorySortOrders,
      displayOrderFor,
      undefined,
      newStructureRefsByParent,
    )
    expect(scopes.find((s) => s.scope === 1)).toBeUndefined()
  })
})

describe('reorderFlatOptions with mixed structure rows (#2123 review)', () => {
  const catRow = (id: number, parentId: number | null): StructureRow => ({
    ...makeFlatOption({ id, parentId, depth: parentId == null ? 0 : 1 }),
    kind: 'category',
    descendantCollectionCount: 0,
    directChildCount: 0,
    directCollectionCount: 0,
  })
  const leafRow = (id: number, parentId: number | null): StructureRow => ({
    ...makeFlatOption({ id: -id, parentId, depth: 1 }),
    kind: 'collection',
    descendantCollectionCount: 0,
    directChildCount: 0,
    directCollectionCount: 0,
  })

  it('ranks categories and collections as one mixed sequence', () => {
    const rows = [catRow(1, null), catRow(2, 1), leafRow(30, 1)]
    const displayOrderFor = (parentId: number | null) =>
      parentId === 1
        ? [
            { type: 'collection' as const, id: 30 },
            { type: 'category' as const, id: 2 },
          ]
        : null
    const out = reorderFlatOptions(rows, displayOrderFor)
    expect(out.map((r) => r.id)).toEqual([1, -30, 2])
  })

  it('keeps unknown members in their slot while known members re-rank around them', () => {
    const rows = [catRow(1, null), catRow(2, 1), leafRow(30, 1), catRow(3, 1)]
    // The coordinator's partial order knows only the categories (refresh
    // window): cat 3 before cat 2. The unranked collection keeps its slot.
    const displayOrderFor = (parentId: number | null) =>
      parentId === 1
        ? [
            { type: 'category' as const, id: 3 },
            { type: 'category' as const, id: 2 },
          ]
        : null
    const out = reorderFlatOptions(rows, displayOrderFor)
    expect(out.map((r) => r.id)).toEqual([1, 3, -30, 2])
  })
})
