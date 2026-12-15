import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { ApiImage } from '../api'
import DeleteImageDialog from './DeleteImageDialog'

const homedImage: ApiImage = {
  id: 9,
  name: 'Duomo di Milano, nave',
  thumb: '',
  tile_sources: '',
  category_id: null,
  home_collection_id: 42,
  location: {
    category_path: null,
    home_collection_id: 42,
    home_collection_name: 'Epithelium slide set',
  },
  copyright: null,
  description: null,
  active: true,
  sort_order: 0,
  metadata_extra: null,
  version: 1,
  width: 4000,
  height: 3000,
  file_size: 1_200_000,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function mockFetch() {
  const original = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('/linked-elsewhere')) {
      return new Response(
        JSON.stringify({
          images: [
            {
              image_id: 9,
              image_name: homedImage.name,
              collections: [{ id: 51, name: 'Revision set' }],
              hidden_count: 1,
            },
          ],
        }),
        { status: 200 },
      )
    }
    return new Response('{}', { status: 200 })
  }
  return () => {
    globalThis.fetch = original
  }
}

const meta = {
  title: 'Components/DeleteImageDialog',
  component: DeleteImageDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms deleting an image — shared by the Manage images row menu and the image-view overflow menu (#2139). Homed images preflight linked-elsewhere so the warning names every collection the link disappears from.',
      },
    },
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
  args: {
    image: homedImage,
    collectionHomesEnabled: true,
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof DeleteImageDialog>

export default meta

type Story = StoryObj<typeof meta>

/** A homed image names its home collection and any linked-elsewhere homes. */
export const Basic: Story = {
  beforeEach: () => mockFetch(),
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Image' })
    await waitFor(() => expect(within(dialog).getByText(/lives in/)).toBeVisible())
    await expect(within(dialog).getByText(/Revision set, and 1 more/)).toBeVisible()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete Image' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}

/** The Manage-only bulk hint points at the multi-select alternative. */
export const WithBulkHint: Story = {
  beforeEach: () => mockFetch(),
  args: {
    showBulkHint: true,
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Image' })
    await waitFor(() => expect(within(dialog).getByText(/Bulk Edit/)).toBeVisible())
  },
}
