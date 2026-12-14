import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { CollectionDeleteImpact } from '../api'
import type { CollectionSummary } from '../types'
import DeleteCollectionDialog from './DeleteCollectionDialog'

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
  title: 'Components/DeleteCollectionDialog',
  component: DeleteCollectionDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms deleting a collection (#2099) — shared by the Manage structure row menu and the collection detail overflow menu (#2139). Preflights the delete-impact endpoint: homed images go to Recently deleted, linked members die with the collection.',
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
} satisfies Meta<typeof DeleteCollectionDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Homed + linked members spell out what the delete does to each. */
export const Basic: Story = {
  beforeEach: () =>
    mockFetch({
      homed_count: 2,
      linked_count: 3,
      linked_elsewhere: [
        {
          image_id: 9,
          image_name: 'Slide 9',
          collections: [{ id: 51, name: 'Revision set' }],
          hidden_count: 0,
        },
      ],
    }),
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Collection' })
    await waitFor(() =>
      expect(within(dialog).getByText(/2 images live in this collection/)).toBeVisible(),
    )
    await expect(within(dialog).getByText(/3 linked members are removed/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}

/** A failed impact preflight degrades to count-free wording. */
export const ImpactFetchFailed: Story = {
  beforeEach: () => {
    const original = globalThis.fetch
    globalThis.fetch = async () => new Response('{}', { status: 500 })
    return () => {
      globalThis.fetch = original
    }
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Collection' })
    await waitFor(() =>
      expect(
        within(dialog).getByText(/Images that live in this collection move to Recently deleted/),
      ).toBeVisible(),
    )
  },
}
