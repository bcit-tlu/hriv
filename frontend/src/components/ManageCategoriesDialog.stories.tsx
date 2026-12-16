import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Category, CollectionSummary } from '../types'
import ManageCategoriesDialog from './ManageCategoriesDialog'

const FIXED_AT = '2026-09-01T09:00:00Z'

function makeCategory(
  id: number,
  label: string,
  parentId: number | null = null,
  children: Category[] = [],
  collections: CollectionSummary[] = [],
  sortOrder = 0,
): Category {
  return {
    id,
    label,
    parentId,
    children,
    images: [],
    collections,
    programIds: [],
    groupIds: [],
    status: null,
    sortOrder,
    version: 1,
    cardImageId: null,
  }
}

function makeCollection(
  id: number,
  name: string,
  categoryId: number,
  sortOrder: number,
  overrides: Partial<CollectionSummary> = {},
): CollectionSummary {
  return {
    id,
    name,
    description: null,
    type: 'sequence',
    visibility: 'public',
    hidden: false,
    owners: [{ kind: 'program', programId: 1, name: 'Radiography' }],
    studentCurated: false,
    imageCount: 0,
    coverThumb: null,
    coverImageId: null,
    coverBlank: false,
    categoryId,
    sortOrder,
    programIds: [],
    groupIds: [],
    version: 1,
    createdAt: FIXED_AT,
    updatedAt: FIXED_AT,
    permissions: {
      canEdit: true,
      canDelete: true,
      canChangeScope: true,
      canTransfer: false,
      canHide: false,
    },
    ...overrides,
  }
}

// Tile order inside Histology: Epithelium (0), the practical set (1),
// Connective tissue (2) — the leaf sits between its sibling categories.
const categories: Category[] = [
  makeCategory(
    1,
    'Histology',
    null,
    [
      makeCategory(2, 'Epithelium', 1, [], [], 0),
      makeCategory(3, 'Connective tissue', 1, [], [], 2),
    ],
    [makeCollection(30, 'Lab 2 practical set', 1, 1, { imageCount: 14 })],
  ),
  makeCategory(
    4,
    'Radiography',
    null,
    [],
    [
      makeCollection(31, 'Positioning critiques', 4, 0, {
        imageCount: 6,
        visibility: 'private',
      }),
    ],
  ),
]

const meta = {
  title: 'Components/ManageCategoriesDialog',
  component: ManageCategoriesDialog,
  args: {
    open: true,
    onClose: fn(),
    categories,
    onCategoryNavigate: fn(),
    onAddCategory: fn(async () => 99),
    onDeleteCategory: fn(async () => undefined),
    onEditCategory: fn(async () => undefined),
    onToggleVisibility: fn(async () => undefined),
    onReorderTiles: fn(async () => undefined),
    onReorderComplete: fn(async () => undefined),
    programs: [],
    groups: [],
    collectionHomesEnabled: true,
    onCollectionNavigate: fn(),
    onCollectionManage: fn(),
    onRequestMoveCollection: fn(),
    onConvertCategoryToCollection: fn(async () => undefined),
    onConvertCollectionToPersonal: fn(async () => undefined),
    onConvertCollectionToCategory: fn(async () => undefined),
    onDeleteCollection: fn(async () => undefined),
  },
  beforeEach: () => {
    const original = globalThis.fetch
    globalThis.fetch = async (input) => {
      const url = String(input)
      if (url.includes('/convert-to-category-impact')) {
        return new Response(
          JSON.stringify({
            linked_members: [
              { image_id: 41, image_name: 'Skull x-ray' },
              { image_id: 42, image_name: 'Hand x-ray' },
            ],
            saved_view_count: 2,
            label_count: 3,
            linked_elsewhere: [],
          }),
          { status: 200 },
        )
      }
      if (url.includes('/delete-impact')) {
        const isCategory = url.includes('/categories/')
        return new Response(
          JSON.stringify(
            isCategory
              ? {
                  subcategory_count: 0,
                  image_count: 4,
                  collection_count: 1,
                  collections: [{ id: 30, name: 'Lab 2 practical set' }],
                  linked_elsewhere: [],
                }
              : { homed_count: 3, linked_count: 2, linked_elsewhere: [] },
          ),
          { status: 200 },
        )
      }
      return new Response('{}', { status: 200 })
    }
    return () => {
      globalThis.fetch = original
    }
  },
  parameters: {
    layout: 'fullscreen',
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof ManageCategoriesDialog>

export default meta

type Story = StoryObj<typeof meta>

/**
 * The mixed structure (#2099): collection leaves sit in tile order among
 * their sibling categories, with the collection icon, the shared access
 * cue and an image count. "Positioning critiques" is Private — grey lock.
 */
export const Basic: Story = {
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    await userEvent.click(body.getByRole('button', { name: 'Lab 2 practical set' }))
    await expect(args.onCollectionNavigate).toHaveBeenCalledWith(30)
    await expect(args.onCollectionManage).not.toHaveBeenCalled()
    await expect(body.getByText('(2 sub-categories · 1 collection)')).toBeInTheDocument()
    // The private leaf carries the shared lock cue.
    const leaf = body.getByText('Positioning critiques').closest('li')!
    await expect(within(leaf).getByLabelText('Private')).toBeInTheDocument()
  },
}

/** Leaf overflow menu: Manage, Move, the two conversions and Delete. */
export const CollectionRowMenu: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    await userEvent.click(
      body.getByRole('button', { name: 'More actions for Lab 2 practical set' }),
    )
    await waitFor(() => expect(body.getByRole('menu')).toBeVisible())
    for (const name of [
      'Manage Images',
      'Move',
      'Convert to personal collection',
      'Convert to category',
      'Delete',
    ]) {
      await expect(body.getByRole('menuitem', { name })).toBeInTheDocument()
    }
  },
}

/**
 * Convert to collection (#2099): only leaf categories with no filed
 * collections offer it; the confirmation states what will happen.
 */
export const ConvertToCollectionConfirmation: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    await userEvent.click(body.getByRole('button', { name: 'More actions for Epithelium' }))
    await waitFor(() => expect(body.getByRole('menu')).toBeVisible())
    await userEvent.click(body.getByRole('menuitem', { name: 'Convert to collection' }))
    await waitFor(() =>
      expect(body.getByRole('dialog', { name: 'Convert to collection' })).toBeVisible(),
    )
    await expect(
      body.getByText(/Its images become members of a new sequence collection/),
    ).toBeInTheDocument()
  },
}

/**
 * Convert to category (sequence only): the confirmation lists the linked
 * images that will be dropped and states that saved views and labels are
 * lost (epic #2091 decision 23).
 */
export const ConvertToCategoryConfirmation: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    await userEvent.click(
      body.getByRole('button', { name: 'More actions for Lab 2 practical set' }),
    )
    await waitFor(() => expect(body.getByRole('menu')).toBeVisible())
    await userEvent.click(body.getByRole('menuitem', { name: 'Convert to category' }))
    await waitFor(() =>
      expect(body.getByRole('dialog', { name: 'Convert to category' })).toBeVisible(),
    )
    await expect(body.getByText(/Skull x-ray, Hand x-ray/)).toBeInTheDocument()
    await expect(body.getByText('2 saved views and 3 labels are lost.')).toBeInTheDocument()
  },
}

/**
 * Delete category guard (epic #2091 decision 24): while the subtree holds
 * collections the dialog lists them and offers no delete.
 */
export const DeleteCategoryBlocked: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    const histologyRow = body.getByText('Histology').closest('li')!
    // The row delete affordance is an unnamed icon button — find it by glyph.
    const deleteButton = within(histologyRow)
      .getAllByRole('button')
      .find((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))!
    await userEvent.click(deleteButton)
    await waitFor(() => expect(body.getByRole('dialog', { name: 'Delete Category' })).toBeVisible())
    await expect(
      body.getByText(/cannot be deleted while it or any of its sub-categories/),
    ).toBeInTheDocument()
    const dialog = body.getByRole('dialog', { name: 'Delete Category' })
    await expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: 'Close' })).toBeInTheDocument()
  },
}

/** Flag off: exactly the legacy Manage Categories dialog — no leaves. */
export const CollectionHomesOff: Story = {
  args: {
    collectionHomesEnabled: false,
    onCollectionManage: undefined,
    onRequestMoveCollection: undefined,
    onConvertCategoryToCollection: undefined,
    onConvertCollectionToPersonal: undefined,
    onConvertCollectionToCategory: undefined,
    onDeleteCollection: undefined,
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Manage Categories')).toBeVisible())
    await expect(body.queryByText('Lab 2 practical set')).not.toBeInTheDocument()
    await expect(body.getByText('(2 sub-categories)')).toBeInTheDocument()
  },
}
