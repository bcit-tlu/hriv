import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { CollectionDeleteImpact } from '../api'
import type { CollectionSummary } from '../types'
import ConvertToPersonalCollectionDialog from './ConvertToPersonalCollectionDialog'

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

function mockFetch(impact: CollectionDeleteImpact) {
  const original = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('/delete-impact')) {
      return new Response(JSON.stringify(impact), { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }
  return () => {
    globalThis.fetch = original
  }
}

const meta = {
  title: 'Components/ConvertToPersonalCollectionDialog',
  component: ConvertToPersonalCollectionDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms converting a filed collection to a personal collection (#2101) — shared by the Manage structure row menu and the collection detail overflow menu (#2139). A collection holding images lands Hidden until refiled.',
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
} satisfies Meta<typeof ConvertToPersonalCollectionDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Holding images warns that the collection hides until refiled. */
export const Basic: Story = {
  beforeEach: () =>
    mockFetch({
      homed_count: 2,
      linked_count: 0,
      linked_elsewhere: [],
    }),
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Convert to personal collection' })
    await waitFor(() => expect(within(dialog).getByText(/Because it holds 2 images/)).toBeVisible())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Convert' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}
