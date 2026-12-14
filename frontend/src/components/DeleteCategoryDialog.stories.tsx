import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { CategoryDeleteImpact } from '../api'
import DeleteCategoryDialog from './DeleteCategoryDialog'

const emptyImpact: CategoryDeleteImpact = {
  subcategory_count: 0,
  image_count: 0,
  collection_count: 0,
  collections: [],
  linked_elsewhere: [],
}

function mockFetch(impact: CategoryDeleteImpact) {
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
  title: 'Components/DeleteCategoryDialog',
  component: DeleteCategoryDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms deleting a category (#2088) — shared by the Manage structure row icon and the Browse header overflow menu (#2139). Preflights the delete-impact endpoint: subtree collections block the delete; images move to Recently deleted.',
      },
    },
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
  args: {
    category: { id: 7, label: 'Epithelium', childCount: 0 },
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof DeleteCategoryDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Deletable category: images move to Recently deleted; confirm waits on the impact fetch. */
export const Basic: Story = {
  beforeEach: () => mockFetch({ ...emptyImpact, image_count: 4 }),
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Category' })
    await waitFor(() => expect(within(dialog).getByText(/4 images/)).toBeVisible())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}

/** A category holding collections anywhere in its subtree cannot be deleted. */
export const BlockedByCollections: Story = {
  beforeEach: () =>
    mockFetch({
      ...emptyImpact,
      collection_count: 2,
      collections: [
        { id: 11, name: 'Quiz set' },
        { id: 12, name: 'Review slides' },
      ],
    }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Delete Category' })
    await waitFor(() => expect(within(dialog).getByText(/cannot be deleted/)).toBeVisible())
    await expect(within(dialog).getByText('Quiz set')).toBeVisible()
    await expect(within(dialog).queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()
  },
}
