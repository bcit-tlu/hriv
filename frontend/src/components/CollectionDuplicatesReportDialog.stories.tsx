import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { DuplicatesReportRow } from '../api'
import CollectionDuplicatesReportDialog from './CollectionDuplicatesReportDialog'

const rows: DuplicatesReportRow[] = [
  {
    collection: { id: 11, name: 'Epithelium slide set', category_id: 5 },
    category: { id: 21, label: 'Epithelium', parent_id: 5 },
    member_count: 2,
    category_image_count: 2,
    exact_copy: true,
    extra_in_category: 0,
    subcategory_count: 0,
    category_collection_count: 0,
  },
  {
    collection: { id: 12, name: 'Epithelium quiz', category_id: 5 },
    category: { id: 22, label: 'Epithelium (old)', parent_id: 5 },
    member_count: 3,
    category_image_count: 5,
    exact_copy: false,
    extra_in_category: 2,
    subcategory_count: 0,
    category_collection_count: 0,
  },
  {
    collection: { id: 13, name: 'Histology basics', category_id: 5 },
    category: { id: 23, label: 'Histology', parent_id: 5 },
    member_count: 4,
    category_image_count: 4,
    exact_copy: false,
    extra_in_category: 0,
    subcategory_count: 2,
    category_collection_count: 1,
  },
]

function mockFetch(report: DuplicatesReportRow[]) {
  const original = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('/duplicates-report')) {
      return new Response(JSON.stringify(report), { status: 200 })
    }
    if (url.includes('/absorb-category')) {
      return new Response('{}', { status: 200 })
    }
    return new Response('{}', { status: 200 })
  }
  return () => {
    globalThis.fetch = original
  }
}

const meta = {
  title: 'Components/CollectionDuplicatesReportDialog',
  component: CollectionDuplicatesReportDialog,
  args: {
    open: true,
    onClose: fn(),
    onConverted: fn(),
  },
  parameters: {
    layout: 'fullscreen',
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
} satisfies Meta<typeof CollectionDuplicatesReportDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Exact copies offer Convert; other pairs carry a difference description. */
export const Basic: Story = {
  beforeEach: () => mockFetch(rows),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Epithelium slide set')).toBeVisible())
    const exactItem = body.getByText('Epithelium slide set').closest('li')!
    await expect(within(exactItem).getByRole('button', { name: 'Convert' })).toBeVisible()
    const subsetItem = body.getByText('Epithelium quiz').closest('li')!
    await expect(
      within(subsetItem).getByText('category has 2 images not in the collection'),
    ).toBeVisible()
    await expect(
      within(subsetItem).queryByRole('button', { name: 'Convert' }),
    ).not.toBeInTheDocument()
  },
}

/** Convert opens a confirmation that states what the conversion does. */
export const ConvertConfirmation: Story = {
  beforeEach: () => mockFetch(rows),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByText('Epithelium slide set')).toBeVisible())
    const exactItem = body.getByText('Epithelium slide set').closest('li')!
    await userEvent.click(within(exactItem).getByRole('button', { name: 'Convert' }))
    const confirm = await body.findByRole('dialog', { name: 'Convert duplicate collection' })
    await waitFor(() =>
      expect(
        within(confirm).getByText(/Which students can open which images does not change/),
      ).toBeVisible(),
    )
  },
}

/** Nothing mirrors a single category. */
export const EmptyState: Story = {
  beforeEach: () => mockFetch([]),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() =>
      expect(body.getByText('No collections mirror a single category.')).toBeVisible(),
    )
  },
}
