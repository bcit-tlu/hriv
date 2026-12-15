import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MoveImageDialog from '../../src/components/MoveImageDialog'
import { CollectionDomainsContext } from '../../src/useFeatures'
import type { PickerDestination } from '../../src/components/categoryOptionUtils'
import type { ApiImage } from '../../src/api'
import type { Category } from '../../src/types'

// Mock CategoryPickerSelect — a native select speaking the discriminated
// destination encoding.
vi.mock('../../src/components/CategoryPickerSelect', () => ({
  default: ({
    value,
    onChange,
    label,
  }: {
    value: PickerDestination | null
    onChange: (v: PickerDestination | null) => void
    label: string
  }) => {
    const encoded =
      value == null
        ? ''
        : value.kind === 'root'
          ? 'root'
          : value.kind === 'category'
            ? `cat:${value.categoryId}`
            : `col:${value.collectionId}`
    return (
      <select
        data-testid="category-picker"
        aria-label={label}
        value={encoded}
        onChange={(e) => {
          const v = e.target.value
          onChange(
            v === ''
              ? null
              : v === 'root'
                ? { kind: 'root' }
                : v.startsWith('cat:')
                  ? { kind: 'category', categoryId: Number(v.slice(4)) }
                  : { kind: 'collection', collectionId: Number(v.slice(4)) },
          )
        }}
      >
        <option value="">Root</option>
        <option value="root">Browse root</option>
        <option value="cat:5">Category 5</option>
        <option value="cat:7">Category 7</option>
        <option value="col:12">Home collection 12</option>
        <option value="col:99">Other collection 99</option>
      </select>
    )
  },
}))

const image: ApiImage = {
  id: 1,
  name: 'test.jpg',
  thumb: '/t/1',
  tile_sources: '/tiles/1',
  category_id: 5,
  copyright: null,
  description: null,
  active: true,
  sort_order: 0,
  metadata_extra: null,
  version: 1,
  width: 100,
  height: 100,
  file_size: 1024,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const homedImage: ApiImage = {
  ...image,
  category_id: null,
  home_collection_id: 12,
  location: {
    category_path: 'Histology',
    home_collection_id: 12,
    home_collection_name: 'Epithelium',
  },
}

const categories: Category[] = [
  {
    id: 5,
    label: 'Architecture',
    parentId: null,
    children: [],
    images: [],
    programIds: [],
    groupIds: [],
    sortOrder: 0,
    version: 1,
  },
]

function renderDialog(overrides: Partial<Parameters<typeof MoveImageDialog>[0]> = {}) {
  const onMove = vi.fn().mockResolvedValue(undefined)
  render(
    <MoveImageDialog
      open
      onClose={vi.fn()}
      onMove={onMove}
      image={image}
      categories={categories}
      {...overrides}
    />,
  )
  return { onMove }
}

describe('MoveImageDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders title and image name', () => {
    renderDialog()
    expect(screen.getByText('Move Image')).toBeInTheDocument()
    expect(screen.getByText(/test\.jpg/)).toBeInTheDocument()
  })

  it('seeds the current category and calls onMove with it unchanged', async () => {
    const user = userEvent.setup()
    const { onMove } = renderDialog()

    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(onMove).toHaveBeenCalledWith({ kind: 'category', categoryId: 5 }, false)
    })
  })

  it('calls onMove with the root destination', async () => {
    const user = userEvent.setup()
    const { onMove } = renderDialog()

    await user.selectOptions(screen.getByTestId('category-picker'), 'root')
    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(onMove).toHaveBeenCalledWith({ kind: 'root' }, false)
    })
  })

  it('calls onMove with a collection destination', async () => {
    const user = userEvent.setup()
    const { onMove } = renderDialog({ collectionHomesEnabled: true })

    await user.selectOptions(screen.getByTestId('category-picker'), 'col:99')
    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(onMove).toHaveBeenCalledWith({ kind: 'collection', collectionId: 99 }, false)
    })
  })

  it('mentions collections in the copy only when the homes flag is on', () => {
    renderDialog({ collectionHomesEnabled: true })
    expect(screen.getByText(/to a different category or collection/)).toBeInTheDocument()
  })

  it('shows "Moving..." text while saving', async () => {
    let resolveFn: () => void
    const onMove = vi.fn().mockReturnValue(
      new Promise<void>((resolve) => {
        resolveFn = resolve
      }),
    )
    const user = userEvent.setup()
    renderDialog({ onMove })

    await user.click(screen.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(screen.getByText('Moving…')).toBeInTheDocument()
    })
    // Cancel button should be disabled while saving
    expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled()

    // Resolve the promise
    resolveFn!()
  })

  it('cancel calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderDialog({ onClose })

    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('renders gracefully when image is null', () => {
    renderDialog({ image: null })
    expect(screen.getByText('Move Image')).toBeInTheDocument()
  })

  describe('moving out of a home collection (epic #2091 decision 8)', () => {
    it('requires an explicit destination when the original has an unfiled legacy home', async () => {
      const user = userEvent.setup()
      const onMove = vi.fn()
      render(
        <CollectionDomainsContext.Provider value>
          <MoveImageDialog
            open
            onClose={vi.fn()}
            image={homedImage}
            categories={categories}
            collectionHomesEnabled
            onMove={onMove}
          />
        </CollectionDomainsContext.Provider>,
      )
      const move = screen.getByRole('button', { name: 'Move' })
      expect(move).toBeDisabled()
      expect(screen.getByRole('combobox')).toHaveValue('')
      expect(screen.queryByRole('checkbox')).toBeNull()
      await user.selectOptions(screen.getByRole('combobox'), 'cat:7')
      await user.click(screen.getByRole('checkbox'))
      await user.click(move)
      expect(onMove).toHaveBeenCalledWith({ kind: 'category', categoryId: 7 }, true)
    })

    it('seeds the home collection as the destination and hides keep-link while unchanged', () => {
      renderDialog({ image: homedImage, collectionHomesEnabled: true })
      expect(screen.getByTestId('category-picker')).toHaveValue('col:12')
      expect(screen.queryByRole('checkbox', { name: /Keep a link/ })).not.toBeInTheDocument()
    })

    it('offers "Keep a link" (default off) once the destination leaves the home', async () => {
      const user = userEvent.setup()
      const { onMove } = renderDialog({ image: homedImage, collectionHomesEnabled: true })

      await user.selectOptions(screen.getByTestId('category-picker'), 'cat:7')
      const checkbox = screen.getByRole('checkbox', { name: /Keep a link/ })
      expect(checkbox).not.toBeChecked()
      expect(screen.getByText(/Epithelium/)).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Move' }))
      await waitFor(() => {
        expect(onMove).toHaveBeenCalledWith({ kind: 'category', categoryId: 7 }, false)
      })
    })

    it('sends keep_link=true when the box is checked', async () => {
      const user = userEvent.setup()
      const { onMove } = renderDialog({ image: homedImage, collectionHomesEnabled: true })

      await user.selectOptions(screen.getByTestId('category-picker'), 'cat:7')
      await user.click(screen.getByRole('checkbox', { name: /Keep a link/ }))
      await user.click(screen.getByRole('button', { name: 'Move' }))

      await waitFor(() => {
        expect(onMove).toHaveBeenCalledWith({ kind: 'category', categoryId: 7 }, true)
      })
    })

    it('never sends keep-link for an unhomed image', async () => {
      const user = userEvent.setup()
      const { onMove } = renderDialog({ collectionHomesEnabled: true })

      await user.selectOptions(screen.getByTestId('category-picker'), 'col:99')
      expect(screen.queryByRole('checkbox', { name: /Keep a link/ })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Move' }))
      await waitFor(() => {
        expect(onMove).toHaveBeenCalledWith({ kind: 'collection', collectionId: 99 }, false)
      })
    })
  })
})
