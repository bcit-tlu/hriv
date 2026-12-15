/**
 * Unit tests for CategoryPickerSelect LockIcon behavior.
 *
 * Covers:
 * 1. LockIcon renders for restricted categories
 * 2. LockIcon is wrapped in a semantic span with aria-label
 * 3. Inherited restriction shows correct aria-label
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CollectionDomainsContext } from '../../src/useFeatures'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return { ...actual, fetchCollections: vi.fn().mockResolvedValue([]) }
})

import CategoryPickerSelect from '../../src/components/CategoryPickerSelect'
import MoveImageDialog from '../../src/components/MoveImageDialog'
import ManageCategoriesDialog from '../../src/components/ManageCategoriesDialog'
import { fetchCollections } from '../../src/api'
import { resetCategoryTreeExpansionPreferencesForTests } from '../../src/useCategoryTreeExpansionPreferences'
import {
  makeApiCollectionSummary,
  makeCategory,
  makeCollectionSummary,
  makeImage,
} from '../helpers/fixtures'

beforeEach(() => {
  localStorage.clear()
  resetCategoryTreeExpansionPreferencesForTests()
})

afterEach(() => {
  vi.useRealTimers()
})

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('CategoryPickerSelect — LockIcon', () => {
  it('renders LockIcon for a category with programIds', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Restricted', programIds: [10] })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    // Open the select dropdown
    await user.click(screen.getAllByRole('combobox', { hidden: true })[0])
    expect(screen.getByLabelText('Restricted to specific programs')).toBeInTheDocument()
  })

  it('wraps LockIcon in a semantic span with aria-label for screen readers', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Restricted', programIds: [10] })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getAllByRole('combobox', { hidden: true })[0])
    const lockElement = screen.getByLabelText('Restricted to specific programs')
    expect(lockElement).toHaveAttribute('role', 'img')
  })

  it('displays "None (top-level) category" when root is selected (value=null)', () => {
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    expect(screen.getByText('None (top-level) category')).toBeInTheDocument()
  })

  // blankRootRow (#2102): the root row is a blank, greyed-out, disabled row
  // anchoring the top-level add affordance — NOT a filing destination — while
  // the collapsed select names the unfiled state in muted text.
  it('renders the root row blank and disabled when blankRootRow is set — not selectable', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={{ kind: 'category', id: 1 }}
        onChange={onChange}
        rootLabel="No category"
        blankRootRow
      />,
    )
    await user.click(screen.getAllByRole('combobox', { hidden: true })[0])
    // No selectable unfile destination; the only root row is inert.
    expect(screen.queryByRole('option', { name: 'No category' })).not.toBeInTheDocument()
    const blank = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-disabled') === 'true')
    expect(blank).toBeDefined()
    expect(blank!).not.toHaveTextContent(/\S/)
    // Inertness is enforced by the browser, not the handler: Mui-disabled
    // carries pointer-events:none (real agents never deliver the click) and
    // tabindex -1 keeps arrow/Tab focus off the row.
    expect(blank!).toHaveClass('Mui-disabled')
    expect(blank!).toHaveAttribute('tabindex', '-1')
  })

  it('shows the root label muted in the collapsed select when blankRootRow is set', () => {
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        rootLabel="No category"
        blankRootRow
      />,
    )
    const combo = screen.getAllByRole('combobox', { hidden: true })[0]
    expect(combo).toHaveTextContent('No category')
    expect(combo.querySelector('em')).toBeNull()
  })

  it('keeps the root add-child affordance clickable on the disabled blank row', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        rootLabel="No category"
        blankRootRow
        onAddCategory={vi.fn().mockResolvedValue(2)}
      />,
    )
    await user.click(screen.getAllByRole('combobox', { hidden: true })[0])
    const blank = within(screen.getByRole('listbox'))
      .getAllByRole('option')
      .find((o) => o.getAttribute('aria-disabled') === 'true')
    expect(blank).toBeDefined()
    const addButton = within(blank as HTMLElement).getByRole('button', {
      name: 'Add child category',
    })
    await user.click(addButton)
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
  })

  it('displays placeholder text when provided and value is null', () => {
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        placeholder="(no change)"
      />,
    )
    expect(screen.getByText('(no change)')).toBeInTheDocument()
    expect(screen.queryByText('None (top-level) category')).not.toBeInTheDocument()
  })

  it('displays "None (top-level) category" after selecting root when placeholder was shown', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    const onChange = vi.fn()
    const { rerender } = render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={onChange}
        placeholder="(no change)"
      />,
    )
    // Initially shows placeholder
    expect(screen.getByText('(no change)')).toBeInTheDocument()

    // Open dropdown and select root option
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByText('None (top-level) category'))

    // Simulate parent state update: value stays null but placeholder removed
    rerender(<CategoryPickerSelect categories={categories} value={null} onChange={onChange} />)
    expect(screen.getByText('None (top-level) category')).toBeInTheDocument()
    expect(screen.queryByText('(no change)')).not.toBeInTheDocument()
  })

  it('shrinks the input label when root option is displayed', () => {
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    const label = document.querySelector('label')
    expect(label).toHaveAttribute('data-shrink', 'true')
  })

  it('shrinks the input label when placeholder is displayed', () => {
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        placeholder="(no change)"
      />,
    )
    const label = document.querySelector('label')
    expect(label).toHaveAttribute('data-shrink', 'true')
  })

  it('displays selected category label in the collapsed select', () => {
    const categories = [makeCategory({ id: 5, label: 'Histology' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={{ kind: 'category', categoryId: 5 }}
        onChange={vi.fn()}
      />,
    )
    expect(screen.getByText('Histology')).toBeInTheDocument()
  })

  it('shows non-excluded categories in dropdown when excludeCategoryId is set', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Skills 1',
        children: [makeCategory({ id: 2, label: 'Sub A', parentId: 1 })],
      }),
      makeCategory({ id: 3, label: 'Skills 2' }),
    ]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        excludeCategoryId={1}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    // Skills 1 and Sub A excluded; Skills 2 still visible
    expect(screen.queryByText('Skills 1')).not.toBeInTheDocument()
    expect(screen.queryByText(/Sub A/)).not.toBeInTheDocument()
    expect(screen.getByText('Skills 2')).toBeInTheDocument()
  })

  it('renders inherited restriction tooltip for child categories', async () => {
    const user = userEvent.setup()
    const parent = makeCategory({
      id: 1,
      label: 'Parent',
      programIds: [10],
      children: [makeCategory({ id: 2, label: 'Child', parentId: 1, programIds: [] })],
    })
    render(<CategoryPickerSelect categories={[parent]} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByLabelText('Restricted to specific programs')).toBeInTheDocument()
    expect(screen.getByLabelText('Program restriction inherited from parent')).toBeInTheDocument()
  })

  it('uses effective hidden state for inherited child restriction locks', async () => {
    const user = userEvent.setup()
    const parent = makeCategory({
      id: 1,
      label: 'Architecture',
      status: 'hidden',
      programIds: [10],
      children: [makeCategory({ id: 2, label: 'American', parentId: 1, programIds: [] })],
    })

    render(
      <CategoryPickerSelect
        categories={[parent]}
        value={{ kind: 'category', categoryId: 2 }}
        onChange={vi.fn()}
        onToggleVisibility={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('combobox'))

    const parentLock = screen.getByLabelText('Restricted to specific programs').querySelector('svg')
    const childLock = screen
      .getByLabelText('Program restriction inherited from parent')
      .querySelector('svg')

    expect(screen.getByLabelText('Hidden by parent category')).toBeInTheDocument()
    expect(parentLock).not.toBeNull()
    expect(childLock).not.toBeNull()
    expect(getComputedStyle(childLock as SVGElement).opacity).toBe('0.6')
    expect(getComputedStyle(childLock as SVGElement).color).toBe(
      getComputedStyle(parentLock as SVGElement).color,
    )
  })

  it('renders a secondary lock icon for direct group restrictions', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Grouped', groupIds: [20] })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByLabelText('Restricted to specific groups')).toBeInTheDocument()
  })

  it('renders inherited group restriction tooltip for child categories', async () => {
    const user = userEvent.setup()
    const parent = makeCategory({
      id: 1,
      label: 'Parent',
      groupIds: [20],
      children: [makeCategory({ id: 2, label: 'Child', parentId: 1, groupIds: [] })],
    })
    render(<CategoryPickerSelect categories={[parent]} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByLabelText('Restricted to specific groups')).toBeInTheDocument()
    expect(screen.getByLabelText('Group restriction inherited from parent')).toBeInTheDocument()
  })

  it('renders expand/collapse controls for categories with children', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))

    expect(screen.getByRole('button', { name: 'Collapse Parent' })).toBeInTheDocument()
  })

  it('does not show a tooltip when hovering the expand/collapse control', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))

    await user.hover(screen.getByRole('button', { name: 'Collapse Parent' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('collapses child categories from the picker tree', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))

    expect(screen.queryByText('Child')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Parent' })).toBeInTheDocument()
  })

  it('shares collapse state with ManageCategoriesDialog while both are mounted', async () => {
    const user = userEvent.setup()
    localStorage.setItem('hriv_user', JSON.stringify({ id: 1 }))
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]

    render(
      <>
        <ManageCategoriesDialog
          open
          onClose={vi.fn()}
          categories={categories}
          onAddCategory={vi.fn().mockResolvedValue(99)}
          onDeleteCategory={vi.fn().mockResolvedValue(undefined)}
          onEditCategory={vi.fn().mockResolvedValue(undefined)}
          programs={[]}
          groups={[]}
        />
        <CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />
      </>,
    )

    await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))
    await user.click(screen.getAllByRole('combobox', { hidden: true })[0])

    expect(screen.queryByText('Child')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Parent' })).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — onChange behavior
// ---------------------------------------------------------------------------

describe('CategoryPickerSelect — onChange', () => {
  it('fires onChange with category id when a category is selected', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const categories = [makeCategory({ id: 5, label: 'Histology' })]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={onChange} />)
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByText('Histology'))
    expect(onChange).toHaveBeenCalledWith({ kind: 'category', categoryId: 5 })
  })

  it('fires onChange with the root destination when root option is selected', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    const categories = [makeCategory({ id: 5, label: 'Histology' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={{ kind: 'category', categoryId: 5 }}
        onChange={onChange}
        includeRoot
      />,
    )
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByText('None (top-level) category'))
    expect(onChange).toHaveBeenCalledWith({ kind: 'root' })
  })
})

// ---------------------------------------------------------------------------
// Tests — includeRoot=false
// ---------------------------------------------------------------------------

describe('CategoryPickerSelect — includeRoot=false', () => {
  it('does not show "None (top-level) category" option when includeRoot is false', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Test' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        includeRoot={false}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.queryByText('None (top-level) category')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Empty categories
// ---------------------------------------------------------------------------

describe('CategoryPickerSelect — empty state', () => {
  it('shows "No other categories available" when excludeCategoryId filters everything', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Only' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        excludeCategoryId={1}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText('No other categories available')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — action buttons (add, edit, delete, toggle visibility)
// ---------------------------------------------------------------------------

describe('CategoryPickerSelect — action buttons', () => {
  it('renders add button on category items when onAddCategory is provided', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Cat1' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onAddCategory={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    const addButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="AddIcon"]'))
    expect(addButtons.length).toBeGreaterThanOrEqual(1)
  })

  it('renders edit button on category items when onEditCategory is provided', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Cat1' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onEditCategory={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(
      screen.getAllByRole('button').some((btn) => btn.querySelector('svg[data-testid="EditIcon"]')),
    ).toBe(true)
  })

  it('renders delete button on category items when onDeleteCategory is provided', async () => {
    const user = userEvent.setup()
    const onDeleteCategory = vi.fn().mockResolvedValue(undefined)
    const categories = [makeCategory({ id: 42, label: 'Cat1' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onDeleteCategory={onDeleteCategory}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    const deleteBtn = screen
      .getAllByRole('button')
      .find((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    expect(deleteBtn).toBeDefined()
    await user.click(deleteBtn!)
    expect(onDeleteCategory).toHaveBeenCalledWith(42)
  })

  it('renders visibility toggle when onToggleVisibility is provided', async () => {
    const user = userEvent.setup()
    const onToggleVisibility = vi.fn().mockResolvedValue(undefined)
    const categories = [makeCategory({ id: 7, label: 'Cat1' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onToggleVisibility={onToggleVisibility}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    const visBtn = screen.getByLabelText('Visibility: Hide category')
    await user.click(visBtn)
    expect(onToggleVisibility).toHaveBeenCalledWith(7)
  })

  it('shows "Show category" label for hidden categories', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Hidden', status: 'hidden' })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onToggleVisibility={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByLabelText('Visibility: Show category')).toBeInTheDocument()
  })

  it('shows an inherited-hidden indicator instead of a toggle for children of hidden parents', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Hidden parent',
        status: 'hidden',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        onToggleVisibility={vi.fn()}
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByLabelText('Hidden by parent category')).toBeInTheDocument()
    // The parent itself still gets a real toggle
    expect(screen.getByLabelText('Visibility: Show category')).toBeInTheDocument()
  })

  it('renders item count next to category name', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Cat1',
        images: [makeImage({ id: 1 }), makeImage({ id: 2 }), makeImage({ id: 3 })],
      }),
    ]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText('(3 images)')).toBeInTheDocument()
  })

  it('renders total descendant image count for nested categories', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        images: [makeImage({ id: 1 })],
        children: [
          makeCategory({
            id: 2,
            label: 'Child',
            parentId: 1,
            images: [makeImage({ id: 2 }), makeImage({ id: 3 })],
          }),
        ],
      }),
    ]
    render(<CategoryPickerSelect categories={categories} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText('(1 sub-category · 3 images)')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — collection destinations (epic #2091/#2098)
// ---------------------------------------------------------------------------

const instructorOwnedHome = makeCollectionSummary({
  id: 21,
  name: 'Epithelium atlas',
  type: 'sequence',
  visibility: 'public',
  homedCount: 2,
  owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' }],
})

describe('CategoryPickerSelect — collection leaves', () => {
  const tree = [
    makeCategory({
      id: 1,
      label: 'Histology',
      collections: [instructorOwnedHome],
    }),
  ]

  it('lists an eligible filed collection as a leaf under its category', async () => {
    const user = userEvent.setup()
    render(
      <CategoryPickerSelect categories={tree} value={null} onChange={vi.fn()} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText(/Epithelium atlas/)).toBeInTheDocument()
  })

  it('fires onChange with the collection destination when a leaf is selected', async () => {
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <CategoryPickerSelect
        categories={tree}
        value={null}
        onChange={onChange}
        includeCollections
      />,
    )
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByText(/Epithelium atlas/))
    expect(onChange).toHaveBeenCalledWith({ kind: 'collection', collectionId: 21 })
  })

  it('renders the collection name in the collapsed select', () => {
    render(
      <CategoryPickerSelect
        categories={tree}
        value={{ kind: 'collection', collectionId: 21 }}
        onChange={vi.fn()}
        includeCollections
      />,
    )
    expect(screen.getByText('Epithelium atlas')).toBeInTheDocument()
  })

  it('keeps the expand toggle on a category whose only children are collection leaves (#2122)', async () => {
    // Histology has no subcategories — if collapse state ever hides its
    // leaves, this toggle is the only way back in.
    const user = userEvent.setup()
    render(
      <CategoryPickerSelect categories={tree} value={null} onChange={vi.fn()} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByRole('button', { name: 'Collapse Histology' })).toBeInTheDocument()
  })

  it('gives collection leaves no expand/collapse toggle', async () => {
    const user = userEvent.setup()
    render(
      <CategoryPickerSelect categories={tree} value={null} onChange={vi.fn()} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.queryByRole('button', { name: /Epithelium atlas/ })).not.toBeInTheDocument()
  })

  it('omits ineligible collections (private, non-sequence, student-owned, read-only)', async () => {
    const user = userEvent.setup()
    const ineligible = [
      makeCollectionSummary({
        id: 22,
        name: 'Private seq',
        type: 'sequence',
        visibility: 'private',
        owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
      }),
      makeCollectionSummary({
        id: 23,
        name: 'Synced board',
        type: 'synchronized',
        visibility: 'public',
        owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
      }),
      makeCollectionSummary({
        id: 24,
        name: 'Student owned',
        type: 'sequence',
        visibility: 'public',
        owners: [{ kind: 'user', userId: 8, name: 'Sam', role: 'student' }],
      }),
      makeCollectionSummary({
        id: 25,
        name: 'Read only',
        type: 'sequence',
        visibility: 'public',
        owners: [{ kind: 'user', userId: 7, name: 'Ada', role: 'instructor' }],
        permissions: {
          canEdit: false,
          canDelete: false,
          canChangeScope: false,
          canTransfer: false,
          canHide: false,
        },
      }),
    ]
    const categories = [makeCategory({ id: 1, label: 'Histology', collections: ineligible })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        includeCollections
      />,
    )
    await user.click(screen.getByRole('combobox'))
    for (const name of ['Private seq', 'Synced board', 'Student owned', 'Read only']) {
      expect(screen.queryByText(name)).not.toBeInTheDocument()
    }
  })

  it('admits program-owned sequence collections', async () => {
    const user = userEvent.setup()
    const programOwned = makeCollectionSummary({
      id: 26,
      name: 'Program library',
      type: 'sequence',
      visibility: 'restricted',
      owners: [{ kind: 'program', programId: 3, name: 'Medical Lab' }],
    })
    const categories = [makeCategory({ id: 1, label: 'Histology', collections: [programOwned] })]
    render(
      <CategoryPickerSelect
        categories={categories}
        value={null}
        onChange={vi.fn()}
        includeCollections
      />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(screen.getByText(/Program library/)).toBeInTheDocument()
  })

  it('never lists collections when includeCollections is off (flag off)', async () => {
    const user = userEvent.setup()
    render(<CategoryPickerSelect categories={tree} value={null} onChange={vi.fn()} />)
    await user.click(screen.getByRole('combobox'))
    expect(screen.queryByText(/Epithelium atlas/)).not.toBeInTheDocument()
    expect(screen.getByText('Histology')).toBeInTheDocument()
  })
})

describe('CategoryPickerSelect — Personal group', () => {
  const myHome = makeApiCollectionSummary({
    id: 31,
    name: 'My teaching set',
    type: 'sequence',
    visibility: 'public',
    category_id: null,
    homed_count: 1,
    owners: [{ user_id: 1, name: 'Casey Curator', role: 'instructor' }],
  })

  it('requires an explicit new home and never lists a legacy Personal holder', async () => {
    vi.mocked(fetchCollections).mockClear().mockResolvedValue([myHome])
    const onMove = vi.fn()
    const user = userEvent.setup()
    render(
      <CollectionDomainsContext.Provider value>
        <MoveImageDialog
          open
          onClose={vi.fn()}
          onMove={onMove}
          collectionHomesEnabled
          categories={[makeCategory({ id: 7, label: 'Course slides' })]}
          image={{
            name: 'Original',
            home_collection_id: 31,
            location: {
              category_path: null,
              home_collection_id: 31,
              home_collection_name: 'My teaching set',
            },
          }}
        />
      </CollectionDomainsContext.Provider>,
    )
    expect(screen.getByText(/Current home: My teaching set/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Move' })).toBeDisabled()
    expect(screen.getByRole('combobox')).toHaveTextContent('Choose a destination')
    await user.click(screen.getByRole('combobox'))
    expect(fetchCollections).not.toHaveBeenCalled()
    expect(screen.queryByRole('option', { name: /My teaching set/ })).toBeNull()
    await user.click(screen.getByRole('option', { name: /Course slides/ }))
    await user.click(await screen.findByRole('button', { name: 'Move' }))
    expect(onMove).toHaveBeenCalledWith({ kind: 'category', categoryId: 7 }, false)
  })

  it('lists the caller’s own unfiled home collections under a Personal group', async () => {
    vi.mocked(fetchCollections).mockResolvedValue([myHome])
    const user = userEvent.setup()
    render(
      <CategoryPickerSelect categories={[]} value={null} onChange={vi.fn()} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    expect(await screen.findByText('Personal')).toBeInTheDocument()
    expect(screen.getByText('My teaching set')).toBeInTheDocument()
    expect(fetchCollections).toHaveBeenCalledWith({ mine: true, uncategorized: true })
  })

  it('fires onChange with the collection destination from the Personal group', async () => {
    vi.mocked(fetchCollections).mockResolvedValue([myHome])
    const user = userEvent.setup()
    const onChange = vi.fn()
    render(
      <CategoryPickerSelect categories={[]} value={null} onChange={onChange} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    await user.click(await screen.findByText('My teaching set'))
    expect(onChange).toHaveBeenCalledWith({ kind: 'collection', collectionId: 31 })
  })

  it('omits personal collections that hold no images', async () => {
    vi.mocked(fetchCollections).mockResolvedValue([{ ...myHome, homed_count: 0 }])
    const user = userEvent.setup()
    render(
      <CategoryPickerSelect categories={[]} value={null} onChange={vi.fn()} includeCollections />,
    )
    await user.click(screen.getByRole('combobox'))
    await waitFor(() => expect(fetchCollections).toHaveBeenCalled())
    expect(screen.queryByText('Personal')).not.toBeInTheDocument()
    expect(screen.queryByText('My teaching set')).not.toBeInTheDocument()
  })

  it('does not fetch personal collections when includeCollections is off', async () => {
    vi.mocked(fetchCollections).mockClear()
    render(<CategoryPickerSelect categories={[]} value={null} onChange={vi.fn()} />)
    expect(fetchCollections).not.toHaveBeenCalled()
  })
})
