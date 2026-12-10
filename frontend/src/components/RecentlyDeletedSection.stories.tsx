import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within } from 'storybook/test'
import RecentlyDeletedSection from './RecentlyDeletedSection'
import type { RecycleBinImage } from '../api'

const rows: RecycleBinImage[] = [
  {
    id: 101,
    name: 'Kidney cortex, PAS',
    thumb: null,
    original_location: 'Histology / Kidney',
    deleted_by: 'instructor@example.invalid',
    deleted_at: '2026-01-15T10:30:00Z',
    file_size: 4823456,
  },
  {
    id: 102,
    name: 'Retina cross-section',
    thumb: null,
    original_location: 'Histology / Eye',
    deleted_by: 'admin@example.invalid',
    deleted_at: '2026-01-14T16:05:00Z',
    file_size: 1204224,
  },
  {
    id: 103,
    name: 'Unfiled scan',
    thumb: null,
    original_location: null,
    deleted_by: null,
    deleted_at: '2026-01-13T08:45:00Z',
    file_size: null,
  },
]

function mockBinFetch(items: RecycleBinImage[]) {
  const original = globalThis.fetch
  globalThis.fetch = async (input) => {
    const url = String(input)
    if (url.includes('/admin/recycle-bin/images')) {
      return new Response(JSON.stringify({ items, total: items.length }), { status: 200 })
    }
    if (url.includes('/categories/tree')) {
      return new Response(JSON.stringify([]), { status: 200 })
    }
    return new Response('not found', { status: 404 })
  }
  return () => {
    globalThis.fetch = original
  }
}

const meta = {
  title: 'Components/RecentlyDeletedSection',
  component: RecentlyDeletedSection,
  parameters: {
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
} satisfies Meta<typeof RecentlyDeletedSection>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  beforeEach: () => mockBinFetch(rows),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Kidney cortex, PAS')).toBeVisible()
    await expect(canvas.getByText('Histology / Kidney')).toBeVisible()
    // A null original location means the image was unfiled at the Browse root.
    await expect(canvas.getByText('Browse root')).toBeVisible()
    // Nothing selected: the bulk actions stay disabled.
    await expect(canvas.getByRole('button', { name: 'Restore selected' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Delete selected permanently' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Empty Recently deleted' })).toBeEnabled()
  },
}

export const Empty: Story = {
  beforeEach: () => mockBinFetch([]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText('Nothing has been deleted.')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Empty Recently deleted' })).toBeDisabled()
  },
}
