import { describe, expect, it } from 'vitest'
import {
  flattenCategoryOptions,
  flattenDestinationOptions,
  formatCategoryItemCounts,
  formatCategoryItemCountsForCategory,
} from '../../src/components/categoryOptionUtils'
import { makeCategory, makeCollectionSummary, makeImage } from '../helpers/fixtures'

describe('formatCategoryItemCounts', () => {
  it('returns Empty when there are no sub-categories or images', () => {
    expect(formatCategoryItemCounts(0, 0)).toBe('Empty')
  })

  it('formats image counts only', () => {
    expect(formatCategoryItemCounts(0, 1)).toBe('1 image')
    expect(formatCategoryItemCounts(0, 3)).toBe('3 images')
  })

  it('formats sub-category counts only', () => {
    expect(formatCategoryItemCounts(1, 0)).toBe('1 sub-category')
    expect(formatCategoryItemCounts(3, 0)).toBe('3 sub-categories')
  })

  it('formats sub-categories and images separated by a middle dot', () => {
    expect(formatCategoryItemCounts(2, 5)).toBe('2 sub-categories · 5 images')
  })
})

describe('formatCategoryItemCountsForCategory', () => {
  it('counts descendant sub-categories and images recursively', () => {
    const category = makeCategory({
      id: 1,
      label: 'Parent',
      children: [
        makeCategory({
          id: 2,
          label: 'Child',
          parentId: 1,
          images: [makeImage({ id: 10 }), makeImage({ id: 11 })],
          children: [
            makeCategory({
              id: 3,
              label: 'Grandchild',
              parentId: 2,
              images: [makeImage({ id: 12 })],
            }),
          ],
        }),
      ],
      images: [makeImage({ id: 13 })],
    })

    expect(formatCategoryItemCountsForCategory(category)).toBe('2 sub-categories · 4 images')
  })

  it('returns Empty for an empty leaf category', () => {
    const category = makeCategory({ id: 1, label: 'Empty' })
    expect(formatCategoryItemCountsForCategory(category)).toBe('Empty')
  })
})

describe('flattenCategoryOptions', () => {
  it('computes total descendant image and child counts', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Root',
        children: [
          makeCategory({
            id: 2,
            label: 'Child',
            parentId: 1,
            images: [makeImage({ id: 10 })],
          }),
        ],
        images: [makeImage({ id: 11 }), makeImage({ id: 12 })],
      }),
    ]

    const options = flattenCategoryOptions(categories)
    const root = options.find((o) => o.id === 1)!
    const child = options.find((o) => o.id === 2)!

    expect(root.childCount).toBe(1)
    expect(root.imageCount).toBe(3)
    expect(child.childCount).toBe(0)
    expect(child.imageCount).toBe(1)
  })
})

describe('flattenDestinationOptions', () => {
  const eligible = makeCollectionSummary({
    id: 21,
    name: 'Zebra home',
    type: 'sequence',
    visibility: 'public',
    owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
  })

  it('interleaves eligible collections as leaves after the subtree', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Root',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
        collections: [eligible],
      }),
    ]
    const options = flattenDestinationOptions(categories)
    expect(options.map((o) => [o.kind, o.id, o.depth])).toEqual([
      ['category', 1, 0],
      ['category', 2, 1],
      ['collection', -21, 1],
    ])
  })

  it('counts eligible leaves on the category row so leaf-only parents stay expandable (#2122)', () => {
    const categories = [
      makeCategory({ id: 1, label: 'Leaf-only parent', collections: [eligible] }),
      makeCategory({ id: 2, label: 'Plain leaf category' }),
    ]
    const options = flattenDestinationOptions(categories)
    expect(options.find((o) => o.id === 1)!.leafCount).toBe(1)
    expect(options.find((o) => o.id === 1)!.childCount).toBe(0)
    expect(options.find((o) => o.id === 2)!.leafCount).toBe(0)
    expect(options.find((o) => o.kind === 'collection')!.leafCount).toBe(0)
  })

  it('never lets collection leaf ids collide with category ids', () => {
    const categories = [makeCategory({ id: 21, label: 'Twenty-one', collections: [eligible] })]
    const options = flattenDestinationOptions(categories)
    const ids = options.map((o) => o.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(options.find((o) => o.kind === 'collection')!.id).toBe(-21)
  })

  it('drops ineligible and read-only collections', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Root',
        collections: [
          eligible,
          makeCollectionSummary({
            id: 22,
            name: 'Private seq',
            type: 'sequence',
            visibility: 'private',
            owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
          }),
          makeCollectionSummary({
            id: 23,
            name: 'Synced',
            type: 'synchronized',
            visibility: 'public',
            owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
          }),
          makeCollectionSummary({
            id: 24,
            name: 'Read only',
            type: 'sequence',
            visibility: 'public',
            owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
            permissions: {
              canEdit: false,
              canDelete: false,
              canChangeScope: false,
              canTransfer: false,
              canHide: false,
            },
          }),
        ],
      }),
    ]
    const leaves = flattenDestinationOptions(categories).filter((o) => o.kind === 'collection')
    expect(leaves.map((l) => l.collection!.id)).toEqual([21])
  })

  it('sorts leaves case-insensitively by name', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Root',
        collections: [
          { ...eligible, id: 25, name: 'zebra' },
          { ...eligible, id: 26, name: 'Apple' },
          { ...eligible, id: 27, name: 'banana' },
        ],
      }),
    ]
    const leaves = flattenDestinationOptions(categories).filter((o) => o.kind === 'collection')
    expect(leaves.map((l) => l.label)).toEqual(['Apple', 'banana', 'zebra'])
  })

  it('honours excludeIds exactly like flattenCategoryOptions', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Root',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
        collections: [eligible],
      }),
    ]
    const options = flattenDestinationOptions(categories, new Set([1]))
    expect(options).toEqual([])
  })
})
