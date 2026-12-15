import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { ConvertToCategoryImpact } from '../api'
import type { CollectionSummary } from '../types'
import ConvertToCategoryDialog from './ConvertToCategoryDialog'

const collection: CollectionSummary = {
  id: 42,
  name: 'Epithelium slide set',
  description: null,
  type: 'sequence',
  visibility: 'public',
  hidden: false,
  owners: [],
  studentCurated: false,
  imageCount: 3,
  coverThumb: null,
  coverImageId: null,
  coverBlank: false,
  version: 1,
  categoryId: 5,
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
    canHide: true,
  },
}

function mockFetch(impact: ConvertToCategoryImpact) {
  const original = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('/convert-to-category-impact')) {
      return new Response(JSON.stringify(impact), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }
  return () => {
    globalThis.fetch = original
  }
}

const meta = {
  title: 'Components/ConvertToCategoryDialog',
  component: ConvertToCategoryDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms converting a sequence collection into a Browse category (#2099) — shared by the Manage structure row menu and the collection detail overflow menu (#2139). Linked members are dropped; saved views and labels are lost.',
      },
    },
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
  args: {
    collection,
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof ConvertToCategoryDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Linked members, saved views and labels spell out what conversion costs. */
export const Basic: Story = {
  beforeEach: () =>
    mockFetch({
      linked_members: [
        { image_id: 9, image_name: 'Slide 9' },
        { image_id: 10, image_name: 'Slide 10' },
      ],
      saved_view_count: 1,
      label_count: 2,
      linked_elsewhere: [],
    }),
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: /Convert .+ to a category\?/ })
    await waitFor(() => expect(within(dialog).getByText(/Slide 9, Slide 10/)).toBeVisible())
    await expect(within(dialog).getByText(/1 saved view and 2 labels are lost/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Convert' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}
