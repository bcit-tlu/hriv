/**
 * Unit tests for CollectionDuplicatesReportDialog (#2103, epic #2091
 * decision 15): report loading/empty/error states, exact-copy Convert
 * rows, difference descriptions, the confirmation flow, and conversion
 * failure handling.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import CollectionDuplicatesReportDialog from '../../src/components/CollectionDuplicatesReportDialog'
import type { DuplicatesReportRow } from '../../src/api'
import * as api from '../../src/api'

vi.mock('../../src/api', async () => {
  const actual = await vi.importActual<typeof api>('../../src/api')
  return {
    ...actual,
    fetchCollectionDuplicatesReport: vi.fn(),
    absorbCategoryIntoCollection: vi.fn(),
  }
})
const mockFetchReport = vi.mocked(api.fetchCollectionDuplicatesReport)
const mockAbsorb = vi.mocked(api.absorbCategoryIntoCollection)

const exactRow: DuplicatesReportRow = {
  collection: { id: 11, name: 'Epithelium slide set', category_id: 5 },
  category: { id: 21, label: 'Epithelium', parent_id: 5 },
  member_count: 2,
  category_image_count: 2,
  exact_copy: true,
  extra_in_category: 0,
  subcategory_count: 0,
  category_collection_count: 0,
}

const subsetRow: DuplicatesReportRow = {
  collection: { id: 12, name: 'Epithelium quiz', category_id: 5 },
  category: { id: 22, label: 'Epithelium (old)', parent_id: 5 },
  member_count: 3,
  category_image_count: 5,
  exact_copy: false,
  extra_in_category: 2,
  subcategory_count: 0,
  category_collection_count: 0,
}

const branchingRow: DuplicatesReportRow = {
  collection: { id: 13, name: 'Histology basics', category_id: 5 },
  category: { id: 23, label: 'Histology', parent_id: 5 },
  member_count: 4,
  category_image_count: 4,
  exact_copy: false,
  extra_in_category: 0,
  subcategory_count: 2,
  category_collection_count: 1,
}

const topLevelRow: DuplicatesReportRow = {
  collection: { id: 14, name: 'Orientation set', category_id: 5 },
  category: { id: 24, label: 'Orientation', parent_id: null },
  member_count: 1,
  category_image_count: 1,
  exact_copy: false,
  extra_in_category: 0,
  subcategory_count: 0,
  category_collection_count: 0,
}

function renderDialog(onConverted?: (info: unknown) => void) {
  return render(
    <CollectionDuplicatesReportDialog open onClose={() => {}} onConverted={onConverted} />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mockFetchReport.mockResolvedValue([exactRow, subsetRow, branchingRow, topLevelRow])
  mockAbsorb.mockResolvedValue({} as never)
})

describe('CollectionDuplicatesReportDialog', () => {
  it('lists rows with Convert only on exact copies and describes the rest', async () => {
    renderDialog()
    await waitFor(() => expect(screen.getByText('Epithelium slide set')).toBeInTheDocument())

    const exactItem = screen.getByText('Epithelium slide set').closest('li')!
    expect(within(exactItem).getByRole('button', { name: 'Convert' })).toBeInTheDocument()
    expect(
      within(exactItem).getByText('Exact copy — the collection can absorb the category'),
    ).toBeInTheDocument()

    const subsetItem = screen.getByText('Epithelium quiz').closest('li')!
    expect(within(subsetItem).queryByRole('button', { name: 'Convert' })).not.toBeInTheDocument()
    expect(
      within(subsetItem).getByText('category has 2 images not in the collection'),
    ).toBeInTheDocument()

    const branchingItem = screen.getByText('Histology basics').closest('li')!
    expect(
      within(branchingItem).getByText('category has 2 sub-categories; category holds 1 collection'),
    ).toBeInTheDocument()

    const topItem = screen.getByText('Orientation set').closest('li')!
    expect(within(topItem).getByText('the category is at the top level')).toBeInTheDocument()
  })

  it('shows the empty state when nothing mirrors a category', async () => {
    mockFetchReport.mockResolvedValue([])
    renderDialog()
    await waitFor(() =>
      expect(screen.getByText('No collections mirror a single category.')).toBeInTheDocument(),
    )
  })

  it('shows the load error with a retry that refetches', async () => {
    mockFetchReport.mockRejectedValueOnce(new Error('boom'))
    renderDialog()
    await waitFor(() => expect(screen.getByText('Failed to load the report.')).toBeInTheDocument())
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByText('Epithelium slide set')).toBeInTheDocument())
    expect(mockFetchReport).toHaveBeenCalledTimes(2)
  })

  it('confirms with the result stated, converts, drops the row and notifies', async () => {
    const onConverted = vi.fn()
    renderDialog(onConverted)
    await waitFor(() => expect(screen.getByText('Epithelium slide set')).toBeInTheDocument())

    await userEvent.click(
      within(screen.getByText('Epithelium slide set').closest('li')!).getByRole('button', {
        name: 'Convert',
      }),
    )
    const confirm = await screen.findByRole('dialog', { name: 'Convert duplicate collection' })
    expect(
      within(confirm).getByText(/the order, saved views and labels are kept/),
    ).toBeInTheDocument()
    expect(
      within(confirm).getByText(/Which students can open which images does not change/),
    ).toBeInTheDocument()

    await userEvent.click(within(confirm).getByRole('button', { name: 'Convert' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Convert duplicate collection' })).toBeNull(),
    )
    expect(mockAbsorb).toHaveBeenCalledWith(11, 21)
    expect(screen.queryByText('Epithelium slide set')).toBeNull()
    expect(screen.getByText('Epithelium quiz')).toBeInTheDocument()
    expect(onConverted).toHaveBeenCalledWith({
      collectionId: 11,
      categoryId: 21,
      categoryParentId: 5,
      previousFilingId: 5,
    })
  })

  it('keeps the confirmation open with the server message when conversion fails', async () => {
    mockAbsorb.mockRejectedValue(new Error('nope'))
    renderDialog()
    await waitFor(() => expect(screen.getByText('Epithelium slide set')).toBeInTheDocument())
    await userEvent.click(
      within(screen.getByText('Epithelium slide set').closest('li')!).getByRole('button', {
        name: 'Convert',
      }),
    )
    const confirm = await screen.findByRole('dialog', { name: 'Convert duplicate collection' })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Convert' }))
    await waitFor(() => expect(within(confirm).getByText('Failed to convert.')).toBeInTheDocument())
    // Cancel still works after the error, and the row is still listed.
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Convert duplicate collection' })).toBeNull(),
    )
    expect(screen.getByText('Epithelium slide set')).toBeInTheDocument()
  })
})
