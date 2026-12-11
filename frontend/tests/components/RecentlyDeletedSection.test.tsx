import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import RecentlyDeletedSection from '../../src/components/RecentlyDeletedSection'
import * as api from '../../src/api'
import { makeApiCollectionSummary } from '../helpers/fixtures'

vi.mock('../../src/api', async () => {
  const actual = await vi.importActual<typeof api>('../../src/api')
  return {
    ...actual,
    fetchRecycleBinImages: vi.fn(),
    restoreRecycleBinImages: vi.fn(),
    purgeRecycleBinImages: vi.fn(),
    fetchCategoryTree: vi.fn(),
    fetchCollections: vi.fn(),
  }
})

const mockFetchBin = vi.mocked(api.fetchRecycleBinImages)
const mockRestore = vi.mocked(api.restoreRecycleBinImages)
const mockPurge = vi.mocked(api.purgeRecycleBinImages)
const mockFetchTree = vi.mocked(api.fetchCategoryTree)
const mockFetchCollections = vi.mocked(api.fetchCollections)

function binImage(id: number, overrides: Partial<api.RecycleBinImage> = {}): api.RecycleBinImage {
  return {
    id,
    name: `Slide ${id}`,
    thumb: null,
    original_location: 'Anatomy / Histology',
    deleted_by: 'instructor@example.com',
    deleted_at: new Date(Date.now() - 5 * 60000).toISOString(),
    file_size: 2048,
    ...overrides,
  }
}

function treeNode(id: number, label: string): api.ApiCategoryTree {
  return {
    id,
    label,
    parent_id: null,
    program_ids: [],
    group_ids: [],
    status: null,
    sort_order: 0,
    version: 1,
    metadata_extra: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    children: [],
    images: [],
    collections: [],
  }
}

describe('RecentlyDeletedSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchBin.mockResolvedValue({ items: [], total: 0 })
    mockRestore.mockResolvedValue({ restored: [], dropped_memberships: [] })
    mockPurge.mockResolvedValue(undefined)
    mockFetchTree.mockResolvedValue([treeNode(10, 'Anatomy')])
  })

  it('renders binned images with location, deleter, and size', async () => {
    mockFetchBin.mockResolvedValue({
      items: [binImage(1), binImage(2, { original_location: null, file_size: null })],
      total: 2,
    })
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const rows = within(table).getAllByRole('row')
    expect(rows).toHaveLength(3) // header + 2 rows
    expect(within(table).getByText('Slide 1')).toBeInTheDocument()
    expect(within(table).getByText('Anatomy / Histology')).toBeInTheDocument()
    expect(within(table).getAllByText('instructor@example.com')).toHaveLength(2)
    expect(within(table).getByText('2.0 KB')).toBeInTheDocument()
    // null location falls back to the Browse root; missing size is a dash
    expect(within(table).getByText('Browse root')).toBeInTheDocument()
    expect(mockFetchBin).toHaveBeenCalledWith(50, 0)
  })

  it('shows the empty state and disables Empty when nothing is binned', async () => {
    render(<RecentlyDeletedSection />)

    expect(await screen.findByText('Nothing has been deleted.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Empty Recently deleted' })).toBeDisabled()
  })

  it('shows an error alert when the list fails to load', async () => {
    mockFetchBin.mockRejectedValue(new Error('network down'))
    render(<RecentlyDeletedSection />)

    expect(await screen.findByText('Failed to load Recently deleted.')).toBeInTheDocument()
  })

  it('restores a single image from its row action and reports the result', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore.mockResolvedValue({ restored: [1], dropped_memberships: [] })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    await waitFor(() =>
      expect(mockRestore).toHaveBeenCalledWith([1], undefined, undefined, undefined),
    )
    expect(await screen.findByText('Restored 1 image.')).toBeInTheDocument()
  })

  it('mentions dropped memberships in the restore confirmation', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore.mockResolvedValue({
      restored: [1],
      dropped_memberships: [
        { image_id: 1, collection_id: 5, collection_name: 'Practicals', reason: 'collection_full' },
      ],
    })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    expect(
      await screen.findByText(
        /It no longer fits in Practicals \(full synchronized collection\), so that membership was dropped\./,
      ),
    ).toBeInTheDocument()
  })

  it('asks for a destination when the original category is gone, then retries with it', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore
      .mockRejectedValueOnce(new api.ApiError(422, 'original_category_missing'))
      .mockResolvedValueOnce({ restored: [1], dropped_memberships: [] })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    const dialog = await screen.findByRole('dialog', { name: 'Choose a destination' })
    expect(within(dialog).getByText(/The original category no longer exists\./)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /^Anatomy/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }))

    // The picked destination is a fallback: images whose original category
    // survives keep it; only orphaned images file there.
    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith([1], undefined, 10, undefined))
    expect(await screen.findByText('Restored 1 image.')).toBeInTheDocument()
  })

  it('renders a collection home path as the original location (#2101)', async () => {
    // The backend snapshots "filing path › collection name" into
    // deleted_from_label for homed images at delete time.
    mockFetchBin.mockResolvedValue({
      items: [binImage(1, { original_location: 'Anatomy › Epithelium' })],
      total: 1,
    })
    render(<RecentlyDeletedSection collectionHomesEnabled />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    expect(within(table).getByText('Anatomy › Epithelium')).toBeInTheDocument()
  })

  it('offers collection destinations in the picker when homes are on (#2101)', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore
      .mockRejectedValueOnce(new api.ApiError(422, 'original_category_missing'))
      .mockResolvedValueOnce({ restored: [1], dropped_memberships: [] })
    mockFetchCollections.mockResolvedValue([
      makeApiCollectionSummary({
        id: 30,
        name: 'Epithelium',
        type: 'sequence',
        visibility: 'public',
        homed_count: 2,
      }),
    ])
    const user = userEvent.setup()
    render(<RecentlyDeletedSection collectionHomesEnabled />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    const dialog = await screen.findByRole('dialog', { name: 'Choose a destination' })
    expect(
      within(dialog).getByText(
        /The original location no longer exists or can no longer hold images\./,
      ),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /^Epithelium/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Restore' }))

    // A collection pick is an explicit destination — every listed image is
    // homed there (no fallback semantics).
    await waitFor(() => expect(mockRestore).toHaveBeenCalledWith([1], undefined, undefined, 30))
    expect(await screen.findByText('Restored 1 image.')).toBeInTheDocument()
  })

  it('keeps the picker category-only when homes are off', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore.mockRejectedValueOnce(new api.ApiError(422, 'original_category_missing'))
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    const dialog = await screen.findByRole('dialog', { name: 'Choose a destination' })
    expect(within(dialog).getByText(/The original category no longer exists\./)).toBeInTheDocument()
    expect(mockFetchCollections).not.toHaveBeenCalled()

    await user.click(within(dialog).getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    expect(within(listbox).queryByRole('option', { name: /^Epithelium/ })).toBeNull()
  })

  it('can cancel the destination picker without restoring', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore.mockRejectedValueOnce(new api.ApiError(422, 'original_category_missing'))
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    const dialog = await screen.findByRole('dialog', { name: 'Choose a destination' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Choose a destination' })).toBeNull(),
    )
    expect(mockRestore).toHaveBeenCalledTimes(1)
  })

  it('surfaces other restore errors instead of opening the picker', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    mockRestore.mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Restore' }))

    expect(await screen.findByText('Failed to restore.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Choose a destination' })).toBeNull()
  })

  it('requires confirmation before permanently deleting a row', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Delete permanently' }))
    expect(mockPurge).not.toHaveBeenCalled()

    const dialog = await screen.findByRole('dialog', { name: 'Delete permanently' })
    expect(within(dialog).getByText(/Permanently delete Slide 1\?/)).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Delete permanently' }))

    await waitFor(() => expect(mockPurge).toHaveBeenCalledWith([1]))
    expect(await screen.findByText('Permanently deleted Slide 1.')).toBeInTheDocument()
  })

  it('can cancel the permanent-delete confirmation', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    const row = within(table).getByText('Slide 1').closest('tr')!
    await user.click(within(row).getByRole('button', { name: 'Delete permanently' }))

    const dialog = await screen.findByRole('dialog', { name: 'Delete permanently' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Delete permanently' })).toBeNull(),
    )
    expect(mockPurge).not.toHaveBeenCalled()
  })

  it('bulk-restores selected rows via the header action', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1), binImage(2)], total: 2 })
    mockRestore.mockResolvedValue({ restored: [1, 2], dropped_memberships: [] })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    const table = await screen.findByRole('table', { name: 'Recently deleted images' })
    await user.click(within(table).getByRole('checkbox', { name: 'Select all' }))
    await user.click(screen.getByRole('button', { name: 'Restore selected' }))

    await waitFor(() =>
      expect(mockRestore).toHaveBeenCalledWith([1, 2], undefined, undefined, undefined),
    )
    expect(await screen.findByText('Restored 2 images.')).toBeInTheDocument()
  })

  it('keeps bulk actions disabled until rows are selected', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    render(<RecentlyDeletedSection />)

    await screen.findByRole('table', { name: 'Recently deleted images' })
    expect(screen.getByRole('button', { name: 'Restore selected' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Delete selected permanently' })).toBeDisabled()
  })

  it('empties exactly the images confirmed at click time, never a stale count', async () => {
    // Initial load shows 2; by the time Empty is clicked the bin holds 3 —
    // the dialog and the purge bind to the fresh, exact id list.
    mockFetchBin.mockImplementation((_limit: number, offset: number) =>
      Promise.resolve(
        offset === 0 ? { items: [binImage(1), binImage(2)], total: 2 } : { items: [], total: 3 },
      ),
    )
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    await screen.findByRole('table', { name: 'Recently deleted images' })
    mockFetchBin.mockImplementation((_limit: number, offset: number) =>
      Promise.resolve(
        offset === 0
          ? { items: [binImage(1), binImage(2), binImage(3)], total: 3 }
          : { items: [], total: 3 },
      ),
    )
    await user.click(screen.getByRole('button', { name: 'Empty Recently deleted' }))

    const dialog = await screen.findByRole('dialog', {
      name: 'Empty Recently deleted',
    })
    expect(
      within(dialog).getByText(/Permanently delete all 3 images in Recently deleted\?/),
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Empty' }))

    await waitFor(() => expect(mockPurge).toHaveBeenCalledWith([1, 2, 3]))
    expect(await screen.findByText('Recently deleted emptied.')).toBeInTheDocument()
  })

  it('reports instead of opening the Empty dialog when the bin is already empty', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 1 })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    await screen.findByRole('table', { name: 'Recently deleted images' })
    mockFetchBin.mockResolvedValue({ items: [], total: 0 })
    await user.click(screen.getByRole('button', { name: 'Empty Recently deleted' }))

    expect(await screen.findByText('Recently deleted is already empty.')).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(mockPurge).not.toHaveBeenCalled()
  })

  it('refetches with the new offset when the page changes', async () => {
    mockFetchBin.mockResolvedValue({ items: [binImage(1)], total: 60 })
    const user = userEvent.setup()
    render(<RecentlyDeletedSection />)

    await screen.findByRole('table', { name: 'Recently deleted images' })
    mockFetchBin.mockClear()
    await user.click(screen.getByRole('button', { name: 'Go to next page' }))

    await waitFor(() => expect(mockFetchBin).toHaveBeenCalledWith(50, 50))
  })
})
