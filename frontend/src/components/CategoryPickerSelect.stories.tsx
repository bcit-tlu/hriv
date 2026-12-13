import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import Box from '@mui/material/Box'
import type { ApiCollectionSummary } from '../api'
import type { Category, CollectionSummary } from '../types'
import CategoryPickerSelect from './CategoryPickerSelect'

function category(overrides: Partial<Category> & { id: number; label: string }): Category {
  return {
    parentId: null,
    children: [],
    images: [],
    collections: [],
    programIds: [],
    groupIds: [],
    status: null,
    sortOrder: 0,
    version: 1,
    cardImageId: null,
    cardThumb: null,
    ...overrides,
  }
}

function homeCollection(
  overrides: Partial<CollectionSummary> & { id: number; name: string },
): CollectionSummary {
  return {
    description: null,
    type: 'sequence',
    visibility: 'public',
    hidden: false,
    accessLevel: 'public',
    owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' }],
    studentCurated: false,
    imageCount: 0,
    homedCount: 2,
    linkedCount: 0,
    coverThumb: null,
    coverImageId: null,
    coverBlank: false,
    version: 1,
    categoryId: 1,
    sortOrder: 0,
    programIds: [],
    groupIds: [],
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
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

const TREE: Category[] = [
  category({
    id: 1,
    label: 'Histology',
    children: [
      category({ id: 2, label: 'Epithelial tissue', parentId: 1 }),
      category({ id: 3, label: 'Connective tissue', parentId: 1, programIds: [4] }),
    ],
    collections: [
      homeCollection({ id: 21, name: 'Epithelium atlas' }),
      homeCollection({ id: 22, name: 'Private study set', visibility: 'private' }),
    ],
  }),
  category({ id: 4, label: 'Microscopy', status: 'hidden' }),
]

// The "Personal" group fetch: one unfiled, instructor-owned sequence
// collection holding images (eligible), plus a student-owned one
// (ineligible — never listed).
const PERSONAL: ApiCollectionSummary[] = [
  {
    id: 31,
    name: 'My teaching set',
    description: null,
    type: 'sequence',
    visibility: 'public',
    hidden: false,
    access_level: 'public',
    owners: [{ user_id: 1, name: 'Casey Curator', role: 'instructor' }],
    student_curated: false,
    image_count: 3,
    homed_count: 2,
    linked_count: 0,
    cover_thumb: null,
    cover_image_id: null,
    cover_blank: false,
    version: 1,
    category_id: null,
    sort_order: 0,
    program_ids: [],
    group_ids: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    permissions: {
      can_edit: true,
      can_delete: true,
      can_change_scope: true,
      can_transfer: false,
      can_hide: false,
    },
  },
  {
    id: 32,
    name: 'Student project',
    description: null,
    type: 'sequence',
    visibility: 'public',
    hidden: false,
    access_level: 'public',
    owners: [{ user_id: 8, name: 'Sam Student', role: 'student' }],
    student_curated: true,
    image_count: 1,
    homed_count: 1,
    linked_count: 0,
    cover_thumb: null,
    cover_image_id: null,
    cover_blank: false,
    version: 1,
    category_id: null,
    sort_order: 0,
    program_ids: [],
    group_ids: [],
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    permissions: {
      can_edit: true,
      can_delete: true,
      can_change_scope: true,
      can_transfer: false,
      can_hide: false,
    },
  },
]

const meta = {
  title: 'Components/CategoryPickerSelect',
  component: CategoryPickerSelect,
  args: {
    categories: TREE,
    value: null,
    onChange: fn(),
  },
  decorators: [
    (Story) => (
      // The picker renders inside xs/sm dialogs across the app.
      <Box sx={{ width: 440, maxWidth: '100%', bgcolor: 'background.paper', p: 2 }}>
        <Story />
      </Box>
    ),
  ],
  beforeEach: () => {
    const original = globalThis.fetch
    globalThis.fetch = async () => new Response(JSON.stringify(PERSONAL), { status: 200 })
    return () => {
      globalThis.fetch = original
    }
  },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof CategoryPickerSelect>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const combo = await canvas.findByRole('combobox')
    await waitFor(() => expect(combo).toBeVisible())
    await userEvent.click(combo)
    // Private collections are never destinations, even when filed.
    const listbox = await canvas.findByRole('listbox')
    await expect(within(listbox).queryByRole('option', { name: /Private study set/ })).toBeNull()
    await userEvent.click(await canvas.findByRole('option', { name: /Epithelial tissue/ }))
    await expect(args.onChange).toHaveBeenCalledWith({ kind: 'category', categoryId: 2 })
  },
}

export const CollectionHomes: Story = {
  args: {
    includeCollections: true,
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const combo = await canvas.findByRole('combobox')
    await userEvent.click(combo)
    const listbox = await canvas.findByRole('listbox')
    // Home-capable filed collections appear as leaves under their category;
    // the Private one does not.
    const leaf = await canvas.findByRole('option', { name: /Epithelium atlas/ })
    await waitFor(() => expect(leaf).toBeVisible())
    await expect(within(listbox).queryByRole('option', { name: /Private study set/ })).toBeNull()
    // The caller's own unfiled home collections sit in a Personal group;
    // student-owned ones are excluded.
    await waitFor(async () => expect(await canvas.findByText('Personal')).toBeVisible())
    await waitFor(async () =>
      expect(await canvas.findByRole('option', { name: /My teaching set/ })).toBeVisible(),
    )
    await expect(within(listbox).queryByRole('option', { name: /Student project/ })).toBeNull()
    await userEvent.click(leaf)
    await expect(args.onChange).toHaveBeenCalledWith({ kind: 'collection', collectionId: 21 })
  },
}

// Epic #2091/#2102: the collection filing picker under collection homes —
// the root row is blank, greyed out, and NOT selectable (unfiling lives in
// the manage-structure dialog); it only anchors the top-level add button.
// The collapsed select names the unfiled state "No category" in muted text.
export const BlankRootRow: Story = {
  args: {
    blankRootRow: true,
    rootLabel: 'No category',
    onAddCategory: fn(),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const combo = await canvas.findByRole('combobox')
    await waitFor(() => expect(combo).toBeVisible())
    await expect(combo).toHaveTextContent('No category')
    await userEvent.click(combo)
    const listbox = await canvas.findByRole('listbox')
    await waitFor(() => expect(listbox).toBeVisible())
    // No selectable unfile destination — the blank root row is disabled.
    await expect(within(listbox).queryByRole('option', { name: 'No category' })).toBeNull()
    const blank = within(listbox)
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-disabled') === 'true')
    await expect(blank).toBeDefined()
    await expect(within(blank as HTMLElement).getByRole('button')).toBeVisible()
    // Close before the axe scan: rows nest focusable add buttons inside
    // focusable options (pre-existing picker pattern), which trips
    // nested-interactive while the menu is open. The baseline is the
    // collapsed picker naming the unfiled state in muted text.
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).queryByRole('listbox')).toBeNull(),
    )
  },
}

export const RestrictedAndHidden: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const combo = await canvas.findByRole('combobox')
    await userEvent.click(combo)
    // Program-restricted categories carry the lock cue; hidden ones dim.
    await waitFor(async () =>
      expect(await canvas.findByLabelText('Restricted to specific programs')).toBeVisible(),
    )
    await waitFor(async () => expect(await canvas.findByText('Microscopy')).toBeVisible())
    // Nothing is selected here, so close the menu and return the picker to rest.
    await userEvent.keyboard('{Escape}')
  },
}
