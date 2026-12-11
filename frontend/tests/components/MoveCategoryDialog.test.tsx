import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MoveCategoryDialog from '../../src/components/MoveCategoryDialog'
import type { Category } from '../../src/types'

// Mock CategoryPickerSelect since it is a complex component tested separately.
// Speaks the discriminated-destination encoding (filing pickers only ever use
// category/root destinations).
vi.mock('../../src/components/CategoryPickerSelect', () => ({
  categoryDestination: (categoryId: number | null) =>
    categoryId == null ? { kind: 'root' } : { kind: 'category', categoryId },
  destinationToCategoryId: (d: { kind: string; categoryId?: number } | null) =>
    d != null && d.kind === 'category' ? (d.categoryId ?? null) : null,
  default: ({
    value,
    onChange,
    label,
  }: {
    value: { kind: string; categoryId?: number } | null
    onChange: (v: { kind: string; categoryId?: number } | null) => void
    label: string
  }) => {
    const encoded =
      value == null ? '' : value.kind === 'category' ? `cat:${value.categoryId}` : 'root'
    return (
      <select
        data-testid="category-picker"
        aria-label={label}
        value={encoded}
        onChange={(e) => {
          const v = e.target.value
          onChange(
            v === 'root'
              ? { kind: 'root' }
              : v.startsWith('cat:')
                ? { kind: 'category', categoryId: Number(v.slice(4)) }
                : null,
          )
        }}
      >
        <option value="root">Root</option>
        <option value="cat:10">Category 10</option>
      </select>
    )
  },
}))

const categories: Category[] = [
  {
    id: 1,
    label: 'Architecture',
    parentId: null,
    children: [],
    images: [],
    programIds: [],
    groupIds: [],
    sortOrder: 0,
    version: 1,
  },
  {
    id: 10,
    label: 'Italian',
    parentId: 1,
    children: [],
    images: [],
    programIds: [],
    groupIds: [],
    sortOrder: 0,
    version: 1,
  },
]

const category: Category = {
  id: 1,
  label: 'Architecture',
  parentId: null,
  children: [],
  images: [],
  programIds: [],
  groupIds: [],
  sortOrder: 0,
  version: 1,
}

describe('MoveCategoryDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders title and category name', () => {
    render(
      <MoveCategoryDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        category={category}
        categories={categories}
      />,
    )
    expect(screen.getByText('Move Category')).toBeInTheDocument()
    expect(screen.getByText(/Architecture/)).toBeInTheDocument()
  })

  it('calls onMove with selected parent when Move is clicked', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    render(
      <MoveCategoryDialog
        open
        onClose={vi.fn()}
        onMove={onMove}
        category={category}
        categories={categories}
      />,
    )

    const picker = screen.getByTestId('category-picker')
    await user.selectOptions(picker, 'cat:10')
    await user.click(screen.getByRole('button', { name: 'Move' }))

    expect(onMove).toHaveBeenCalledWith(1, 10)
  })

  it('cancel calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <MoveCategoryDialog
        open
        onClose={onClose}
        onMove={vi.fn()}
        category={category}
        categories={categories}
      />,
    )

    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('renders nothing for category name when category is null', () => {
    render(
      <MoveCategoryDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        category={null}
        categories={categories}
      />,
    )
    expect(screen.getByText('Move Category')).toBeInTheDocument()
    // No "Move ..." text
    expect(screen.queryByText(/Move \u201c/)).not.toBeInTheDocument()
  })
})
