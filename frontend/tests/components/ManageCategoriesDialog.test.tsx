/**
 * Unit tests for ManageCategoriesDialog.
 *
 * Covers:
 * 1. LockIcon renders for restricted categories
 * 2. LockIcon click opens edit dialog when onEditCategory is provided
 * 3. LockIcon is non-interactive (no IconButton) when onEditCategory is omitted
 * 4. Inherited restriction shows LockIcon with correct aria-label
 * 5. Dialog title, close button, empty state
 * 6. Add category flow (root + child)
 * 7. Delete confirmation dialog
 * 8. Visibility toggle
 * 9. Edit button opens edit dialog
 * 10. Image count display
 * 11. Category indentation via depth
 * 12. Edit-save flow for nested categories (inherited restrictions, hidden ancestor)
 * 13. Drag-and-drop reorder (root reorder, nesting, failure refresh, image interleave, subtree moves)
 * 14. Collection leaf rows (#2099): rendering, row menus, conversions, guarded
 *     deletes, refile drags and blocked drops
 */

import { StrictMode } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ManageCategoriesDialog from '../../src/components/ManageCategoriesDialog'
import type { ParentMove, ScopeOrder } from '../../src/components/manageCategoriesDialogUtils'
import type { CollectionSummary, Program } from '../../src/types'
import { resetCategoryTreeExpansionPreferencesForTests } from '../../src/useCategoryTreeExpansionPreferences'
import { tileOrderingCoordinator } from '../../src/tileOrdering'
import { makeCategory, makeCollectionSummary, makeImage } from '../helpers/fixtures'
import * as api from '../../src/api'

vi.mock('../../src/api', async () => {
  const actual = await vi.importActual<typeof api>('../../src/api')
  return {
    ...actual,
    fetchCategoryDeleteImpact: vi.fn(),
    fetchCollectionDeleteImpact: vi.fn(),
    fetchConvertToCategoryImpact: vi.fn(),
  }
})
const mockFetchDeleteImpact = vi.mocked(api.fetchCategoryDeleteImpact)
const mockFetchCollectionDeleteImpact = vi.mocked(api.fetchCollectionDeleteImpact)
const mockFetchConvertImpact = vi.mocked(api.fetchConvertToCategoryImpact)

beforeEach(() => {
  localStorage.clear()
  resetCategoryTreeExpansionPreferencesForTests()
  // The delete confirmation always fires the delete-impact preflight; a
  // bare automock returns undefined and crashes on `.then` in tests that
  // do not care about the count.
  mockFetchDeleteImpact.mockResolvedValue({
    subcategory_count: 0,
    image_count: 0,
    collection_count: 0,
    collections: [],
    linked_elsewhere: [],
  })
})

// The dialog reads per-scope display orders from the module-singleton
// coordinator during render; reset it so no test's leftover scope state
// can make another test's rendered sibling order order-dependent.
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  tileOrderingCoordinator.reset()
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const expectEffectiveOpacity = (element: Element | null, opacity: string) => {
  expect(element).toBeInTheDocument()
  expect(window.getComputedStyle(element as Element).opacity || '1').toBe(opacity)
}

const programs: Program[] = [
  { id: 10, name: 'Pathology', oidc_group: null, created_at: '', updated_at: '' },
]

function renderDialog(overrides: Partial<Parameters<typeof ManageCategoriesDialog>[0]> = {}) {
  const onClose = overrides.onClose ?? vi.fn()
  const onAddCategory = overrides.onAddCategory ?? vi.fn().mockResolvedValue(99)
  const onDeleteCategory = overrides.onDeleteCategory ?? vi.fn().mockResolvedValue(undefined)
  const onEditCategory = overrides.onEditCategory ?? vi.fn().mockResolvedValue(undefined)
  const onToggleVisibility = overrides.onToggleVisibility ?? undefined
  const onReorderTiles = overrides.onReorderTiles ?? undefined
  const onReorderComplete = overrides.onReorderComplete ?? undefined
  const onDragActiveChange = overrides.onDragActiveChange ?? undefined
  const onCategoryNavigate = overrides.onCategoryNavigate ?? undefined
  const onCollectionManage = overrides.onCollectionManage ?? undefined
  const onRequestMoveCollection = overrides.onRequestMoveCollection ?? undefined
  const onConvertCategoryToCollection = overrides.onConvertCategoryToCollection ?? undefined
  const onConvertCollectionToPersonal = overrides.onConvertCollectionToPersonal ?? undefined
  const onConvertCollectionToCategory = overrides.onConvertCollectionToCategory ?? undefined
  const onDeleteCollection = overrides.onDeleteCollection ?? undefined
  const onOpenDuplicatesReport = overrides.onOpenDuplicatesReport ?? undefined
  return {
    onClose,
    onAddCategory,
    onDeleteCategory,
    onEditCategory,
    onCategoryNavigate,
    onCollectionManage,
    onRequestMoveCollection,
    onConvertCategoryToCollection,
    onConvertCollectionToPersonal,
    onConvertCollectionToCategory,
    onDeleteCollection,
    onOpenDuplicatesReport,
    ...render(
      <ManageCategoriesDialog
        open={overrides.open ?? true}
        onClose={onClose}
        categories={overrides.categories ?? []}
        uncategorizedImages={overrides.uncategorizedImages}
        onCategoryNavigate={onCategoryNavigate}
        onAddCategory={onAddCategory}
        onDeleteCategory={onDeleteCategory}
        onMoveOriginals={overrides.onMoveOriginals}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        onReorderTiles={onReorderTiles}
        onReorderComplete={onReorderComplete}
        onDragActiveChange={onDragActiveChange}
        programs={overrides.programs ?? programs}
        groups={overrides.groups ?? []}
        collectionHomesEnabled={overrides.collectionHomesEnabled}
        onCollectionNavigate={overrides.onCollectionNavigate}
        onCollectionManage={onCollectionManage}
        onRequestMoveCollection={onRequestMoveCollection}
        onConvertCategoryToCollection={onConvertCategoryToCollection}
        onConvertCollectionToPersonal={onConvertCollectionToPersonal}
        onConvertCollectionToCategory={onConvertCollectionToCategory}
        onDeleteCollection={onDeleteCollection}
        onOpenDuplicatesReport={onOpenDuplicatesReport}
      />,
    ),
  }
}

// ---------------------------------------------------------------------------
// Tests — Dialog basics
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — basics', () => {
  it('renders dialog title and close button', () => {
    renderDialog()
    expect(screen.getByRole('dialog', { name: 'Manage Categories' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
  })

  it('opens the one-category duplicates report from the actions row (#2103)', async () => {
    const onOpenDuplicatesReport = vi.fn()
    renderDialog({ collectionHomesEnabled: true, onOpenDuplicatesReport })
    await userEvent.click(screen.getByRole('button', { name: 'One-category duplicates…' }))
    expect(onOpenDuplicatesReport).toHaveBeenCalledTimes(1)
  })

  it('hides the duplicates report entry without the handler or the homes flag', () => {
    renderDialog({ collectionHomesEnabled: true })
    expect(screen.queryByRole('button', { name: 'One-category duplicates…' })).toBeNull()
    renderDialog({ onOpenDuplicatesReport: vi.fn() })
    expect(screen.queryByRole('button', { name: 'One-category duplicates…' })).toBeNull()
  })

  it('uses the medium full-width dialog so long category labels have more room before wrapping', () => {
    renderDialog({
      categories: [
        makeCategory({
          label: 'A category title long enough to benefit from the wider management dialog',
        }),
      ],
    })

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('MuiDialog-paperWidthMd')
    expect(dialog).toHaveClass('MuiDialog-paperFullWidth')
  })

  it('calls onClose when Close button is clicked', async () => {
    const user = userEvent.setup()
    const { onClose } = renderDialog()
    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('shows "No categories yet." when categories is empty', () => {
    renderDialog({ categories: [] })
    expect(screen.getByText('No categories yet.')).toBeInTheDocument()
  })

  it('shows Top level label', () => {
    renderDialog()
    expect(screen.getByText('Top level')).toBeInTheDocument()
  })

  it('renders category labels with image counts', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Histology',
        images: [makeImage({ id: 1 }), makeImage({ id: 2 })],
      }),
    ]
    renderDialog({ categories })
    expect(screen.getByText('Histology')).toBeInTheDocument()
    expect(screen.getByText('(2 images)')).toBeInTheDocument()
  })

  it('renders child prefix for nested categories', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    renderDialog({ categories })
    expect(screen.getByText('Parent')).toBeInTheDocument()
    expect(screen.getByText('Child')).toBeInTheDocument()
    // Child has └ prefix
    expect(screen.getByText('└')).toBeInTheDocument()
  })

  it('renders expand/collapse controls for categories with children', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    renderDialog({ categories })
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
    renderDialog({ categories })

    await user.hover(screen.getByRole('button', { name: 'Collapse Parent' }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000)
    })

    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
  })

  it('collapses child categories when the collapse control is clicked', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    renderDialog({ categories })

    await user.click(screen.getByRole('button', { name: 'Collapse Parent' }))

    expect(screen.queryByText('Child')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Parent' })).toBeInTheDocument()
  })

  it('calls onCategoryNavigate when a category link is clicked', async () => {
    const user = userEvent.setup()
    const onCategoryNavigate = vi.fn()
    const categories = [makeCategory({ id: 1, label: 'Histology' })]
    renderDialog({ categories, onCategoryNavigate })

    await user.click(screen.getByRole('button', { name: 'Histology' }))

    expect(onCategoryNavigate).toHaveBeenCalledWith(1)
  })

  it('auto-expands categories that become parents after rerender in StrictMode', () => {
    const leaf = makeCategory({ id: 1, label: 'Leaf' })
    const child = makeCategory({ id: 2, label: 'Child', parentId: 1 })
    const onAddCategory = vi.fn().mockResolvedValue(99)
    const onDeleteCategory = vi.fn().mockResolvedValue(undefined)

    const { rerender } = render(
      <StrictMode>
        <ManageCategoriesDialog
          open
          onClose={vi.fn()}
          categories={[leaf]}
          onAddCategory={onAddCategory}
          onDeleteCategory={onDeleteCategory}
          programs={programs}
        />
      </StrictMode>,
    )

    rerender(
      <StrictMode>
        <ManageCategoriesDialog
          open
          onClose={vi.fn()}
          categories={[makeCategory({ ...leaf, children: [child] })]}
          onAddCategory={onAddCategory}
          onDeleteCategory={onDeleteCategory}
          programs={programs}
        />
      </StrictMode>,
    )

    expect(screen.getByRole('button', { name: 'Collapse Leaf' })).toBeInTheDocument()
    expect(screen.getByText('Child')).toBeInTheDocument()
  })
  it('does not render dialog content when open is false', () => {
    renderDialog({ open: false })
    expect(screen.queryByText('Manage Categories')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Add category
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — add category', () => {
  it('opens AddCategoryDialog when root "+" button is clicked', async () => {
    const user = userEvent.setup()
    renderDialog()
    // The root-level add button has the tooltip "Add top-level category"
    const addButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="AddIcon"]'))
    // First add button is top level
    await user.click(addButtons[0])
    // AddCategoryDialog should open with a label input
    expect(screen.getByLabelText('Category name')).toBeInTheDocument()
  })

  it('opens AddCategoryDialog for child when "+" on a category is clicked', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Organs' })]
    renderDialog({ categories })

    // The "Add child category" button is on the category row
    const addButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="AddIcon"]'))
    // Second add button is child of first category
    await user.click(addButtons[addButtons.length - 1])
    expect(screen.getByLabelText('Category name')).toBeInTheDocument()
  })

  it('calls onAddCategory when a new category is added', async () => {
    const user = userEvent.setup()
    const { onAddCategory } = renderDialog()

    // Open add dialog via root "+"
    const addButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="AddIcon"]'))
    await user.click(addButtons[0])

    // Type a name and submit
    await user.type(screen.getByLabelText('Category name'), 'New Category')
    await user.click(screen.getByRole('button', { name: /^create$/i }))

    await waitFor(() => {
      expect(onAddCategory).toHaveBeenCalledTimes(1)
    })
    expect(onAddCategory).toHaveBeenCalledWith('New Category', null, [], [], undefined)
  })
})

// ---------------------------------------------------------------------------
// Tests — Delete category
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — delete category', () => {
  it('opens confirmation dialog when delete button is clicked', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Tissues' })]
    renderDialog({ categories })

    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    expect(screen.getByText('Delete Category')).toBeInTheDocument()
    expect(screen.getByText(/Are you sure you want to delete/)).toBeInTheDocument()
    // "Tissues" appears in both the list and the confirm dialog (<strong>)
    expect(screen.getAllByText('Tissues').length).toBeGreaterThanOrEqual(2)
  })

  it('calls onDeleteCategory when confirmed', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 42, label: 'Tissues' })]
    const { onDeleteCategory } = renderDialog({ categories })

    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    // Confirm
    await user.click(screen.getByRole('button', { name: 'Delete' }))

    await waitFor(() => {
      expect(onDeleteCategory).toHaveBeenCalledWith(42)
    })
  })

  it('closes confirmation dialog when Cancel is clicked', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Tissues' })]
    renderDialog({ categories })

    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    expect(screen.getByText('Delete Category')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByText('Delete Category')).not.toBeInTheDocument()
    })
  })

  it('shows sub-category warning when deleting a parent', async () => {
    const user = userEvent.setup()
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        children: [
          makeCategory({ id: 2, label: 'Child A', parentId: 1 }),
          makeCategory({ id: 3, label: 'Child B', parentId: 1 }),
        ],
      }),
    ]
    renderDialog({ categories })

    // Delete the parent
    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    expect(
      screen.getByText(/sub-categories that will also be permanently deleted/),
    ).toBeInTheDocument()
  })

  it('reports the binned-image count from the delete-impact preflight (#2089)', async () => {
    mockFetchDeleteImpact.mockResolvedValue({
      subcategory_count: 0,
      image_count: 7,
      collection_count: 1,
      collections: [],
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Tissues' })]
    renderDialog({ categories })

    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    expect(mockFetchDeleteImpact).toHaveBeenCalledWith(1)
    expect(
      await screen.findByText(
        /The images in this category and its sub-categories \(7 images\) will be moved to Recently deleted\./,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/become uncategorized/)).not.toBeInTheDocument()
  })

  it('degrades to count-free wording when the delete-impact preflight fails', async () => {
    mockFetchDeleteImpact.mockRejectedValue(new Error('nope'))
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Tissues' })]
    renderDialog({ categories })

    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])

    expect(
      await screen.findByText(
        /The images in this category and its sub-categories will be moved to Recently deleted\./,
      ),
    ).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Edit category
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — edit category', () => {
  it('opens edit dialog when edit button is clicked', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Anatomy' })]
    renderDialog({ categories })

    const editButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="EditIcon"]'))
    await user.click(editButtons[0])

    expect(screen.getByDisplayValue('Anatomy')).toBeInTheDocument()
  })

  it('does not render edit buttons when onEditCategory is omitted', () => {
    const categories = [makeCategory({ id: 1, label: 'Anatomy' })]
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={categories}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        programs={programs}
      />,
    )
    const editButtons = screen
      .queryAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="EditIcon"]'))
    expect(editButtons).toHaveLength(0)
  })
})

// ---------------------------------------------------------------------------
// Tests — Visibility toggle
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — visibility toggle', () => {
  it('renders visibility buttons when onToggleVisibility is provided', () => {
    const categories = [makeCategory({ id: 1, label: 'Active Cat' })]
    renderDialog({ categories, onToggleVisibility: vi.fn() })
    expect(screen.getByLabelText('Visibility: Hide category')).toBeInTheDocument()
  })

  it('calls onToggleVisibility when visibility button is clicked', async () => {
    const user = userEvent.setup()
    const onToggleVisibility = vi.fn().mockResolvedValue(undefined)
    const categories = [makeCategory({ id: 7, label: 'Cat' })]
    renderDialog({ categories, onToggleVisibility })

    await user.click(screen.getByLabelText('Visibility: Hide category'))
    expect(onToggleVisibility).toHaveBeenCalledWith(7)
  })

  it('renders "Show category" for hidden categories', () => {
    const categories = [makeCategory({ id: 1, label: 'Hidden', status: 'hidden' })]
    renderDialog({ categories, onToggleVisibility: vi.fn() })
    expect(screen.getByLabelText('Visibility: Show category')).toBeInTheDocument()
  })

  it('keeps inherited-hidden child rows fully opaque and shows the inherited hidden icon', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        status: 'hidden',
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    renderDialog({ categories, onToggleVisibility: vi.fn() })

    const childRow = screen.getByText('Child').closest('li')
    const inheritedButton = screen.getByLabelText('Visibility: Hidden by parent category')

    expectEffectiveOpacity(childRow, '1')
    expect(inheritedButton.querySelector('[data-testid="VisibilityOffIcon"]')).toBeInTheDocument()
  })

  it('does not render visibility buttons when onToggleVisibility is omitted', () => {
    const categories = [makeCategory({ id: 1, label: 'Cat' })]
    renderDialog({ categories })
    expect(screen.queryByLabelText('Visibility: Hide category')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Drag handle
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — drag handle', () => {
  it('renders drag handles when onReorderTiles is provided', () => {
    const categories = [makeCategory({ id: 1, label: 'Cat' })]
    renderDialog({ categories, onReorderTiles: vi.fn() })
    expect(document.querySelector('svg[data-testid="DragIndicatorIcon"]')).toBeInTheDocument()
  })

  it('does not render drag handles when onReorderTiles is omitted', () => {
    const categories = [makeCategory({ id: 1, label: 'Cat' })]
    renderDialog({ categories })
    expect(document.querySelector('svg[data-testid="DragIndicatorIcon"]')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Drop → onReorderTiles decomposition
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — drop → onReorderTiles', () => {
  // jsdom reports zero-size rects for every list item, so a dragover at
  // clientY > 0 always resolves to "insert after the last visible item";
  // clientX controls the indent depth (24px per level).
  const dataTransfer = () => ({
    effectAllowed: '',
    dropEffect: '',
    setData: vi.fn(),
    getData: vi.fn(),
  })

  // jsdom has no DragEvent constructor, so fireEvent.dragOver would drop the
  // clientX/clientY init options; build MouseEvents (which carry coordinates)
  // and attach a dataTransfer stub as an own property instead.
  function fireDrag(target: Element, type: string, clientX: number, clientY: number) {
    const evt = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY })
    Object.assign(evt, { dataTransfer: dataTransfer() })
    fireEvent(target, evt)
  }

  function dragToEnd(id: number, clientX: number) {
    const item = document.querySelector(`[data-category-id="${id}"]`)!
    const list = item.closest('ul')!
    fireDrag(item, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', clientX, 100)
    fireDrag(list, 'drop', clientX, 100)
  }

  function renderedCategoryIds() {
    return Array.from(document.querySelectorAll<HTMLElement>('[data-category-id]')).map((el) =>
      Number(el.dataset.categoryId),
    )
  }

  const categories = () => [
    makeCategory({ id: 1, label: 'Alpha' }),
    makeCategory({ id: 2, label: 'Beta' }),
  ]

  it('pure same-parent reorder reports scopes with no moves and skips onReorderComplete', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: categories(), onReorderTiles, onReorderComplete })

    dragToEnd(1, 0)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    expect(onReorderTiles).toHaveBeenCalledWith(
      [],
      [
        {
          scope: null,
          order: [
            { type: 'category', id: 2 },
            { type: 'category', id: 1 },
          ],
          dragContext: { itemType: 'category', itemId: 1, fromIndex: 0, toIndex: 1 },
        },
      ],
      [],
    )
    // Pure reorders are persisted by the coordinator, which triggers the
    // authoritative refresh itself on commit — no dialog-level refresh.
    expect(onReorderComplete).not.toHaveBeenCalled()
  })

  it('cross-parent drop reports the parent move and refreshes on success', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: categories(), onReorderTiles, onReorderComplete })

    // clientX ≈ one indent level → depth 1, nesting Alpha under Beta.
    dragToEnd(1, 30)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves] = onReorderTiles.mock.calls[0]
    expect(moves).toEqual([{ categoryId: 1, newParentId: 2 }])
    await waitFor(() => expect(onReorderComplete).toHaveBeenCalledTimes(1))
  })

  it('refreshes authoritative state when onReorderTiles rejects', async () => {
    const onReorderTiles = vi.fn().mockRejectedValue(new Error('patch failed'))
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: categories(), onReorderTiles, onReorderComplete })

    dragToEnd(1, 0)

    await waitFor(() => expect(onReorderComplete).toHaveBeenCalledTimes(1))
  })

  it('shows the dropped tree order optimistically while confirmation is pending', async () => {
    let resolveReorder: (() => void) | undefined
    const reorderPromise = new Promise<void>((resolve) => {
      resolveReorder = resolve
    })
    const onReorderTiles = vi.fn().mockReturnValue(reorderPromise)
    renderDialog({ categories: categories(), onReorderTiles })

    expect(renderedCategoryIds()).toEqual([1, 2])
    dragToEnd(1, 30)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(renderedCategoryIds()).toEqual([2, 1]))

    await act(async () => {
      resolveReorder?.()
      await reorderPromise
    })
  })

  it('reverts the optimistic tree order when confirmation is cancelled', async () => {
    let rejectReorder: ((reason?: unknown) => void) | undefined
    const reorderPromise = new Promise<void>((_, reject) => {
      rejectReorder = reject
    })
    const onReorderTiles = vi.fn().mockReturnValue(reorderPromise)
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: categories(), onReorderTiles, onReorderComplete })

    dragToEnd(1, 30)
    await waitFor(() => expect(renderedCategoryIds()).toEqual([2, 1]))

    await act(async () => {
      rejectReorder?.(new Error('cancelled'))
      await Promise.resolve()
    })

    await waitFor(() => expect(renderedCategoryIds()).toEqual([1, 2]))
    expect(onReorderComplete).toHaveBeenCalledTimes(1)
  })

  it('reverts the optimistic tree order when the persistence API fails', async () => {
    const onReorderTiles = vi.fn().mockRejectedValue(new Error('patch failed'))
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: categories(), onReorderTiles, onReorderComplete })

    dragToEnd(1, 30)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(renderedCategoryIds()).toEqual([1, 2]))
    expect(onReorderComplete).toHaveBeenCalledTimes(1)
  })

  it('reports drag-active through the drop lifecycle and signals false after onReorderTiles completes', async () => {
    let resolveReorder: (() => void) | undefined
    const reorderPromise = new Promise<void>((resolve) => {
      resolveReorder = resolve
    })
    const onReorderTiles = vi.fn().mockReturnValue(reorderPromise)
    const onDragActiveChange = vi.fn()
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: categories(),
      onReorderTiles,
      onReorderComplete,
      onDragActiveChange,
    })

    dragToEnd(1, 0)

    await waitFor(() => expect(onDragActiveChange).toHaveBeenCalledWith(true))
    expect(onDragActiveChange).not.toHaveBeenCalledWith(false)

    await act(async () => {
      resolveReorder?.()
    })

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onDragActiveChange).toHaveBeenLastCalledWith(false))
  })

  it('does not emit drag-active=false for an old drop that resolves during a newer drag', async () => {
    let resolveFirst: (() => void) | undefined
    let resolveSecond: (() => void) | undefined
    const firstPromise = new Promise<void>((resolve) => {
      resolveFirst = resolve
    })
    const secondPromise = new Promise<void>((resolve) => {
      resolveSecond = resolve
    })
    const onReorderTiles = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise)
    const onDragActiveChange = vi.fn()
    renderDialog({
      categories: [
        makeCategory({ id: 1, label: 'Alpha' }),
        makeCategory({ id: 2, label: 'Beta' }),
        makeCategory({ id: 3, label: 'Gamma' }),
      ],
      onReorderTiles,
      onDragActiveChange,
    })

    const item1 = document.querySelector('[data-category-id="1"]')!
    const list = item1.closest('ul')!

    // First drag starts and drops (promise stays pending).
    fireDrag(item1, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 0, 100)
    fireDrag(list, 'drop', 0, 100)
    await waitFor(() => expect(onDragActiveChange).toHaveBeenCalledWith(true))
    // dragend fires synchronously after drop; no false should be emitted yet.
    fireDrag(item1, 'dragend', 0, 0)
    expect(onDragActiveChange).toHaveBeenCalledTimes(1)

    // Second drag starts before the first drop resolves. The first unresolved
    // drop is drawn optimistically, so drop item 2 after item 1 to make the
    // second move a real reorder rather than a no-op against that preview.
    const item2 = document.querySelector('[data-category-id="2"]')!
    fireDrag(item2, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 0, 100)
    fireDrag(list, 'drop', 0, 100)
    await waitFor(() => expect(onDragActiveChange).toHaveBeenCalledTimes(2))

    // Resolve the first (now stale) drop: it must not emit false.
    await act(async () => {
      resolveFirst?.()
    })
    expect(onDragActiveChange).not.toHaveBeenCalledWith(false)
    await waitFor(() => expect(renderedCategoryIds()).toEqual([3, 1, 2]))

    fireDrag(item2, 'dragend', 0, 0)

    // Resolve the second drop: this is the only lifecycle that should signal false.
    await act(async () => {
      resolveSecond?.()
    })
    await waitFor(() => expect(onDragActiveChange).toHaveBeenLastCalledWith(false))
    expect(onDragActiveChange.mock.calls.filter(([v]) => v === false).length).toBe(1)
  })

  it('does not roll back a newer preview when an old drop rejects', async () => {
    let rejectFirst: ((reason?: unknown) => void) | undefined
    let resolveSecond: (() => void) | undefined
    const firstPromise = new Promise<void>((_, reject) => {
      rejectFirst = reject
    })
    const secondPromise = new Promise<void>((resolve) => {
      resolveSecond = resolve
    })
    const onReorderTiles = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise)
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: [
        makeCategory({ id: 1, label: 'Alpha' }),
        makeCategory({ id: 2, label: 'Beta' }),
        makeCategory({ id: 3, label: 'Gamma' }),
      ],
      onReorderTiles,
      onReorderComplete,
    })

    const item1 = document.querySelector('[data-category-id="1"]')!
    const list = item1.closest('ul')!

    fireDrag(item1, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 0, 100)
    fireDrag(list, 'drop', 0, 100)
    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    fireDrag(item1, 'dragend', 0, 0)

    const item2 = document.querySelector('[data-category-id="2"]')!
    fireDrag(item2, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 0, 100)
    fireDrag(list, 'drop', 0, 100)
    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(renderedCategoryIds()).toEqual([3, 1, 2]))

    await act(async () => {
      rejectFirst?.(new Error('first drop failed'))
      await Promise.resolve()
    })

    await waitFor(() => expect(renderedCategoryIds()).toEqual([3, 1, 2]))
    expect(onReorderComplete).not.toHaveBeenCalled()

    await act(async () => {
      resolveSecond?.()
      await secondPromise
    })
  })

  it('refreshes after an old parent move commits without clearing a newer preview', async () => {
    let resolveFirst: (() => void) | undefined
    let resolveSecond: (() => void) | undefined
    const firstPromise = new Promise<void>((resolve) => {
      resolveFirst = resolve
    })
    const secondPromise = new Promise<void>((resolve) => {
      resolveSecond = resolve
    })
    const onReorderTiles = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockReturnValueOnce(secondPromise)
    const onReorderComplete = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: [
        makeCategory({ id: 1, label: 'Alpha' }),
        makeCategory({ id: 2, label: 'Beta' }),
        makeCategory({ id: 3, label: 'Gamma' }),
      ],
      onReorderTiles,
      onReorderComplete,
    })

    const item1 = document.querySelector('[data-category-id="1"]')!
    const list = item1.closest('ul')!

    // The first drop changes the category parent and remains in flight.
    fireDrag(item1, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 30, 100)
    fireDrag(list, 'drop', 30, 100)
    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    fireDrag(item1, 'dragend', 0, 0)

    // Start a newer move using the first drop's optimistic tree.
    const item2 = document.querySelector('[data-category-id="2"]')!
    fireDrag(item2, 'dragstart', 0, 0)
    fireDrag(list, 'dragover', 0, 100)
    fireDrag(list, 'drop', 0, 100)
    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(renderedCategoryIds()).toEqual([3, 1, 2]))

    await act(async () => {
      resolveFirst?.()
      await firstPromise
    })

    expect(onReorderComplete).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(renderedCategoryIds()).toEqual([3, 1, 2]))

    await act(async () => {
      resolveSecond?.()
      await secondPromise
    })
  })
})

// ---------------------------------------------------------------------------
// Tests — LockIcon
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — LockIcon', () => {
  it('renders LockIcon for a category with programIds', () => {
    const categories = [makeCategory({ id: 1, label: 'Restricted', programIds: [10] })]
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={categories}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        onEditCategory={vi.fn()}
        programs={programs}
      />,
    )
    expect(screen.getByText('Restricted')).toBeInTheDocument()
    expect(screen.getByLabelText('Restricted to specific programs')).toBeInTheDocument()
  })

  it('clicking LockIcon opens edit dialog when onEditCategory is provided', async () => {
    const user = userEvent.setup()
    const categories = [makeCategory({ id: 1, label: 'Restricted', programIds: [10] })]
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={categories}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        onEditCategory={vi.fn()}
        programs={programs}
      />,
    )
    const lockButton = screen.getByLabelText('Restricted to specific programs')
    expect(lockButton.tagName).toBe('BUTTON')
    await user.click(lockButton)
    // EditCategoryDialog should now be open with the category label pre-filled
    expect(screen.getByDisplayValue('Restricted')).toBeInTheDocument()
  })

  it('LockIcon is not wrapped in a button when onEditCategory is omitted', () => {
    const categories = [makeCategory({ id: 1, label: 'Restricted', programIds: [10] })]
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={categories}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        programs={programs}
      />,
    )
    const lockSpan = screen.getByLabelText('Restricted to specific programs')
    expect(lockSpan.tagName).toBe('SPAN')
    expect(lockSpan.closest('button')).toBeNull()
    expect(lockSpan).toHaveAttribute('role', 'img')
  })

  it('renders inherited restriction LockIcon for child categories', () => {
    const parent = makeCategory({
      id: 1,
      label: 'Parent',
      programIds: [10],
      children: [makeCategory({ id: 2, label: 'Child', parentId: 1, programIds: [] })],
    })
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={[parent]}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        onEditCategory={vi.fn()}
        programs={programs}
      />,
    )
    expect(screen.getByLabelText('Restricted to specific programs')).toBeInTheDocument()
    expect(screen.getByLabelText('Program restriction inherited from parent')).toBeInTheDocument()
  })

  it('renders LockIcon for a category with groupIds', () => {
    const categories = [makeCategory({ id: 1, label: 'Group Restricted', groupIds: [20] })]
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={categories}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        onEditCategory={vi.fn()}
        programs={programs}
      />,
    )
    expect(screen.getByText('Group Restricted')).toBeInTheDocument()
    expect(screen.getByLabelText('Restricted to specific groups')).toBeInTheDocument()
  })

  it('renders inherited group restriction LockIcon for child categories', () => {
    const parent = makeCategory({
      id: 1,
      label: 'Parent',
      groupIds: [20],
      children: [makeCategory({ id: 2, label: 'Child', parentId: 1, groupIds: [] })],
    })
    render(
      <ManageCategoriesDialog
        open
        onClose={vi.fn()}
        categories={[parent]}
        onAddCategory={vi.fn()}
        onDeleteCategory={vi.fn()}
        onEditCategory={vi.fn()}
        programs={programs}
      />,
    )
    expect(screen.getByLabelText('Restricted to specific groups')).toBeInTheDocument()
    expect(screen.getByLabelText('Group restriction inherited from parent')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Edit save flow
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — edit save', () => {
  it('saves an edited nested category with inherited restrictions and hidden ancestor', async () => {
    const user = userEvent.setup()
    const onEditCategory = vi.fn().mockResolvedValue(undefined)
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        status: 'hidden',
        programIds: [10],
        groupIds: [20],
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
      }),
    ]
    renderDialog({ categories, onEditCategory })

    const childRow = screen.getByText('Child').closest('li') as HTMLElement
    await user.click(
      childRow.querySelector('svg[data-testid="EditIcon"]')?.closest('button') as HTMLElement,
    )

    const nameField = screen.getByDisplayValue('Child')
    await user.clear(nameField)
    await user.type(nameField, 'Renamed Child')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(onEditCategory).toHaveBeenCalledTimes(1))
    // Child has no restrictions of its own — empty sets on both dimensions.
    // Groups are present in the context (inherited + configured), so the
    // empty group list is sent explicitly; status is unchanged → undefined.
    expect(onEditCategory).toHaveBeenCalledWith(2, 'Renamed Child', [], [], undefined)
  })
})

// ---------------------------------------------------------------------------
// Tests — Drag-and-drop reorder
// ---------------------------------------------------------------------------

/**
 * Give the list and its rows deterministic geometry (jsdom rects are all 0).
 *
 * Rects are assigned by index over ALL rows, including the row that is later
 * dragged. computeDropTarget filters the dragged row out of the visible set
 * but keeps the remaining rows' original rects, so the visible rows have a
 * y-gap at the dragged row's slot — drop coordinates near that slot resolve
 * against the gapped midpoints, not a re-packed list.
 */
function mockListGeometry() {
  // Scope to the list that actually contains the category rows
  const list = document
    .querySelector<HTMLElement>('[data-category-id]')!
    .closest('ul') as HTMLElement
  const listRect = { top: 0, bottom: 400, left: 0, right: 400, width: 400, height: 400, x: 0, y: 0 }
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue({
    ...listRect,
    toJSON: () => listRect,
  } as DOMRect)
  const rows = Array.from(list.querySelectorAll<HTMLElement>('[data-category-id]'))
  rows.forEach((el, i) => {
    const rect = {
      top: i * 40,
      bottom: i * 40 + 40,
      left: 0,
      right: 400,
      width: 400,
      height: 40,
      x: 0,
      y: i * 40,
    }
    vi.spyOn(el, 'getBoundingClientRect').mockReturnValue({
      ...rect,
      toJSON: () => rect,
    } as DOMRect)
  })
  return { list, rows }
}

function makeDataTransfer() {
  return { effectAllowed: '', dropEffect: '', setData: vi.fn() }
}

/** jsdom lacks DragEvent, so drag events lose clientX/clientY; use a MouseEvent. */
function fireDragOverAt(target: HTMLElement, clientX: number, clientY: number) {
  const event = new MouseEvent('dragover', { bubbles: true, cancelable: true, clientX, clientY })
  Object.defineProperty(event, 'dataTransfer', { value: makeDataTransfer() })
  fireEvent(target, event)
}

/** The drop handler recomputes the target from the drop event's own
 *  coordinates (#2123 feel-test), so drops must carry coordinates. */
function fireDropAt(target: HTMLElement, clientX: number, clientY: number) {
  const event = new MouseEvent('drop', { bubbles: true, cancelable: true, clientX, clientY })
  Object.defineProperty(event, 'dataTransfer', { value: makeDataTransfer() })
  fireEvent(target, event)
}

describe('ManageCategoriesDialog — drag-and-drop reorder', () => {
  const rootCategories = () => [
    makeCategory({ id: 1, label: 'Alpha' }),
    makeCategory({ id: 2, label: 'Beta' }),
    makeCategory({ id: 3, label: 'Gamma' }),
  ]

  function dragRow(label: string) {
    const row = screen.getByText(label).closest('li') as HTMLElement
    fireEvent.dragStart(row, { dataTransfer: makeDataTransfer() })
    return row
  }

  it('reorders a root category to the end via drag-and-drop', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const onReorderComplete = vi.fn()
    renderDialog({ categories: rootCategories(), onReorderTiles, onReorderComplete })
    const { list } = mockListGeometry()

    dragRow('Beta')
    // Drop below Gamma (row midpoints: 20=Alpha, 60=Beta, 100=Gamma)
    fireDragOverAt(list, 5, 300)
    fireDropAt(list, 5, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([])
    expect(scopes).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 1 },
          { type: 'category', id: 3 },
          { type: 'category', id: 2 },
        ],
        dragContext: { itemType: 'category', itemId: 2, fromIndex: 1, toIndex: 2 },
      },
    ])
    // Pure reorders persist through the coordinator, which owns the
    // authoritative refresh — no dialog-level refresh.
    expect(onReorderComplete).not.toHaveBeenCalled()
  })

  it('nests a category under a new parent when dropped indented', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: rootCategories(), onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Gamma')
    // Drop below Beta, indented one level (24px per depth step)
    fireDragOverAt(list, 30, 300)
    fireDropAt(list, 30, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([{ categoryId: 3, newParentId: 2 }])
  })

  it('inserts a dragged category between two rows on a mid-list drop', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: rootCategories(), onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Gamma')
    // Between Alpha (mid 20) and Beta (mid 60): insert after Alpha
    fireDragOverAt(list, 5, 40)
    fireDropAt(list, 5, 40)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([])
    const rootScope = scopes.find((s) => s.scope === null)
    expect(rootScope?.order).toEqual([
      { type: 'category', id: 1 },
      { type: 'category', id: 3 },
      { type: 'category', id: 2 },
    ])
    expect(rootScope?.dragContext).toEqual({
      itemType: 'category',
      itemId: 3,
      fromIndex: 2,
      toIndex: 1,
    })
  })

  it('refreshes via onReorderComplete when the reorder fails', async () => {
    const onReorderTiles = vi.fn().mockRejectedValue(new Error('conflict'))
    const onReorderComplete = vi.fn()
    renderDialog({
      categories: rootCategories(),
      uncategorizedImages: [makeImage({ id: 100, sortOrder: 0 })],
      onReorderTiles,
      onReorderComplete,
    })
    const { list } = mockListGeometry()

    dragRow('Beta')
    fireDragOverAt(list, 5, 300)
    fireDropAt(list, 5, 300)

    await waitFor(() => expect(onReorderComplete).toHaveBeenCalledTimes(1))
  })

  it('reorders interleaved images alongside categories on a successful drop', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    // Real sort_order positions: the image leads at 0, categories follow —
    // the canonical tie-break puts a tied category ahead of an image, so
    // distinct positions are what keep an image first (issue #1528).
    const cats = [
      makeCategory({ id: 1, label: 'Alpha', sortOrder: 1 }),
      makeCategory({ id: 2, label: 'Beta', sortOrder: 2 }),
      makeCategory({ id: 3, label: 'Gamma', sortOrder: 3 }),
    ]
    renderDialog({
      categories: cats,
      uncategorizedImages: [makeImage({ id: 100, sortOrder: 0 })],
      onReorderTiles,
    })
    const { list } = mockListGeometry()

    dragRow('Beta')
    fireDragOverAt(list, 5, 300)
    fireDropAt(list, 5, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [, scopes] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    // The image keeps interleave slot 0; the categories fill the rest
    expect(scopes.find((s) => s.scope === null)?.order).toEqual([
      { type: 'image', id: 100 },
      { type: 'category', id: 1 },
      { type: 'category', id: 3 },
      { type: 'category', id: 2 },
    ])
  })

  it('does nothing when dropped without a computed drop target', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: rootCategories(), onReorderTiles })
    const { list } = mockListGeometry()

    const row = dragRow('Beta')
    // Drop without a preceding dragOver: no drop target computed
    fireEvent.drop(list, { dataTransfer: makeDataTransfer() })
    fireEvent.dragEnd(row, { dataTransfer: makeDataTransfer() })

    expect(onReorderTiles).not.toHaveBeenCalled()
  })

  it('excludes the dragged subtree when dropping a parent after its sibling', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const categories = [
      makeCategory({
        id: 1,
        label: 'Alpha',
        children: [makeCategory({ id: 4, label: 'AlphaChild', parentId: 1 })],
      }),
      makeCategory({ id: 2, label: 'Beta' }),
    ]
    renderDialog({ categories, onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Alpha')
    fireDragOverAt(list, 5, 300)
    fireDropAt(list, 5, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    // Alpha moved after Beta at root; AlphaChild stays under Alpha (no move)
    expect(moves).toEqual([])
    expect(scopes.find((s) => s.scope === null)?.order).toEqual([
      { type: 'category', id: 2 },
      { type: 'category', id: 1 },
    ])
    expect(scopes.some((s) => s.scope === 1)).toBe(false)
  })

  it('outdents a child dropped below its parent at the row surface (#2123 feel-test)', async () => {
    // Rows render at pl = 16px + depth * 24px. Dragging a child fully left
    // lands the cursor at the depth-0 surface start (clientX ≈ 18) — the
    // depth mapping must measure from that base offset, or the drop reads
    // depth 1 and the child snaps back to its parent.
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const categories = [
      makeCategory({
        id: 1,
        label: 'Alpha',
        children: [makeCategory({ id: 2, label: 'Beta', parentId: 1 })],
      }),
    ]
    renderDialog({ categories, onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Beta')
    // Below Alpha's midpoint (20) but above Beta's (60): insert after Alpha.
    fireDragOverAt(list, 18, 40)
    fireDropAt(list, 18, 40)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([{ categoryId: 2, newParentId: null }])
  })

  it('outdents a child dropped below its parent at the shallowest clamped x (#2123 feel-test)', async () => {
    // Same gesture ending between the rows at x just past the half-step —
    // depth resolves 0 up to relX 28 (16px base + half a 24px step).
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const categories = [
      makeCategory({
        id: 1,
        label: 'Alpha',
        children: [makeCategory({ id: 2, label: 'Beta', parentId: 1 })],
      }),
    ]
    renderDialog({ categories, onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Beta')
    fireDragOverAt(list, 27, 40)
    fireDropAt(list, 27, 40)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([{ categoryId: 2, newParentId: null }])
  })

  it('honours the drop event coordinates over the last dragover position (#2123 feel-test)', async () => {
    // Browsers fire dragover on a timer cadence, so the pointer can cross a
    // boundary between the final dragover tick and mouseup. The drop must
    // follow its own coordinates, not the stale dragover state that the
    // indicator line was drawn from.
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: rootCategories(), onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Beta')
    // Line drawn for a no-op slot (after Alpha — Beta's current position)…
    fireDragOverAt(list, 5, 40)
    // …but the pointer is released below Gamma: the drop must land there.
    fireDropAt(list, 5, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([])
    expect(scopes).toEqual([
      {
        scope: null,
        order: [
          { type: 'category', id: 1 },
          { type: 'category', id: 3 },
          { type: 'category', id: 2 },
        ],
        dragContext: { itemType: 'category', itemId: 2, fromIndex: 1, toIndex: 2 },
      },
    ])
  })
})

// ---------------------------------------------------------------------------
// Tests — Collection leaf rows (#2099)
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — collection leaf rows', () => {
  const leafCollection = (overrides: Partial<CollectionSummary> = {}) =>
    makeCollectionSummary({
      id: 30,
      categoryId: 1,
      sortOrder: 0,
      name: 'Practical set',
      imageCount: 14,
      type: 'sequence',
      ...overrides,
    })
  const treeWithLeaf = (overrides: Partial<CollectionSummary> = {}) => [
    makeCategory({ id: 1, label: 'Histology', collections: [leafCollection(overrides)] }),
  ]

  it('renders a filed collection as a leaf row with icon, image count and access cue', () => {
    renderDialog({ categories: treeWithLeaf(), collectionHomesEnabled: true })

    const leafRow = screen.getByText('Practical set').closest('li')!
    expect(leafRow.querySelector('svg[data-testid="CollectionsIcon"]')).not.toBeNull()
    expect(within(leafRow).getByText('(14 images)')).toBeInTheDocument()
    // The fixture collection is private → the shared grey-lock cue.
    expect(within(leafRow).getByLabelText('Private')).toBeInTheDocument()
    // The filing category's count line gains the collection segment.
    expect(screen.getByText('(1 collection)')).toBeInTheDocument()
  })

  it('interleaves leaf rows among child categories in tile order', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Histology',
        sortOrder: 0,
        collections: [leafCollection({ sortOrder: 1 })],
        children: [makeCategory({ id: 2, label: 'Child', parentId: 1, sortOrder: 2 })],
      }),
    ]
    renderDialog({ categories, collectionHomesEnabled: true })

    const ids = Array.from(document.querySelectorAll<HTMLElement>('[data-category-id]')).map((el) =>
      Number(el.dataset.categoryId),
    )
    expect(ids).toEqual([1, -30, 2])
  })

  it('reads category counts as sub-categories, collections, images', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Histology',
        images: [makeImage({ id: 11 })],
        collections: [leafCollection()],
        children: [
          makeCategory({ id: 2, label: 'Child A', parentId: 1 }),
          makeCategory({ id: 3, label: 'Child B', parentId: 1 }),
        ],
      }),
    ]
    renderDialog({ categories, collectionHomesEnabled: true })

    expect(screen.getByText('(2 sub-categories · 1 collection · 1 image)')).toBeInTheDocument()
  })

  it('renders an expand toggle for a category whose only children are leaves', async () => {
    const user = userEvent.setup()
    renderDialog({ categories: treeWithLeaf(), collectionHomesEnabled: true })

    expect(screen.getByRole('button', { name: 'Collapse Histology' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Collapse Histology' }))
    expect(screen.queryByText('Practical set')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Expand Histology' })).toBeInTheDocument()
  })

  it('carries the inherited-restriction cue onto leaf rows', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Histology',
        programIds: [10],
        collections: [leafCollection()],
      }),
    ]
    renderDialog({ categories, collectionHomesEnabled: true, programs })

    const leafRow = screen.getByText('Practical set').closest('li')!
    expect(leafRow.querySelector('svg[data-testid="LockIcon"]')).not.toBeNull()
  })

  it('opens only the detail when the collection name is clicked', async () => {
    const user = userEvent.setup()
    const onCollectionManage = vi.fn()
    const onCollectionNavigate = vi.fn()
    renderDialog({
      categories: treeWithLeaf(),
      collectionHomesEnabled: true,
      onCollectionNavigate,
      onCollectionManage,
    })

    await user.click(screen.getByRole('button', { name: 'Practical set' }))
    expect(onCollectionNavigate).toHaveBeenCalledWith(30)
    expect(onCollectionManage).not.toHaveBeenCalled()
  })

  it('renders no collection rows when the flag is off', () => {
    renderDialog({ categories: treeWithLeaf() })

    expect(screen.queryByText('Practical set')).not.toBeInTheDocument()
    expect(document.querySelector('svg[data-testid="CollectionsIcon"]')).toBeNull()
    // Legacy count line — no collection segment.
    expect(screen.getByText('(Empty)')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Collection row menu and conversions (#2099)
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — collection row menu', () => {
  const sequenceLeaf = (overrides: Partial<CollectionSummary> = {}) =>
    makeCollectionSummary({
      id: 30,
      categoryId: 1,
      sortOrder: 0,
      name: 'Practical set',
      type: 'sequence',
      ...overrides,
    })
  const tree = (overrides: Partial<CollectionSummary> = {}) => [
    makeCategory({ id: 1, label: 'Histology', collections: [sequenceLeaf(overrides)] }),
  ]
  const allCallbacks = () => ({
    onCollectionManage: vi.fn(),
    onRequestMoveCollection: vi.fn(),
    onConvertCollectionToPersonal: vi.fn(),
    onConvertCollectionToCategory: vi.fn(),
    onDeleteCollection: vi.fn(),
  })

  async function openLeafMenu(user: ReturnType<typeof userEvent.setup>) {
    await user.click(screen.getByRole('button', { name: 'More actions for Practical set' }))
  }

  it('offers the full action set for an editable sequence collection', async () => {
    const user = userEvent.setup()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...allCallbacks() })

    await openLeafMenu(user)
    for (const name of [
      'Manage Images',
      'Move',
      'Convert to personal collection',
      'Convert to category',
      'Delete',
    ]) {
      expect(screen.getByRole('menuitem', { name })).toBeInTheDocument()
    }
  })

  it('hides Convert to category for synchronized collections', async () => {
    const user = userEvent.setup()
    renderDialog({
      categories: tree({ type: 'synchronized' }),
      collectionHomesEnabled: true,
      ...allCallbacks(),
    })

    await openLeafMenu(user)
    expect(screen.queryByRole('menuitem', { name: 'Convert to category' })).not.toBeInTheDocument()
    expect(
      screen.getByRole('menuitem', { name: 'Convert to personal collection' }),
    ).toBeInTheDocument()
  })

  it('renders no menu when permissions and callbacks provide no actions', () => {
    renderDialog({
      categories: tree({
        permissions: {
          canEdit: false,
          canDelete: false,
          canChangeScope: false,
          canTransfer: false,
          canHide: false,
        },
      }),
      collectionHomesEnabled: true,
    })

    expect(
      screen.queryByRole('button', { name: 'More actions for Practical set' }),
    ).not.toBeInTheDocument()
  })

  it('opens the member manager from the Manage Images item', async () => {
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Manage Images' }))
    expect(callbacks.onCollectionManage).toHaveBeenCalledWith(30)
  })

  it('requests a Move dialog from the Move item', async () => {
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Move' }))
    expect(callbacks.onRequestMoveCollection).toHaveBeenCalledWith(
      expect.objectContaining({ id: 30 }),
    )
  })

  it('confirms conversion to a personal collection before acting (#2101)', async () => {
    mockFetchCollectionDeleteImpact.mockResolvedValue({
      homed_count: 0,
      linked_count: 0,
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Convert to personal collection' }))

    // The menu item opens a confirmation — nothing fires yet.
    expect(
      await screen.findByRole('dialog', { name: 'Convert to personal collection' }),
    ).toBeInTheDocument()
    expect(mockFetchCollectionDeleteImpact).toHaveBeenCalledWith(30)
    expect(callbacks.onConvertCollectionToPersonal).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() =>
      expect(callbacks.onConvertCollectionToPersonal).toHaveBeenCalledWith(
        expect.objectContaining({ id: 30 }),
      ),
    )
  })

  it('warns that converting a holder hides it until refiled', async () => {
    mockFetchCollectionDeleteImpact.mockResolvedValue({
      homed_count: 2,
      linked_count: 0,
      linked_elsewhere: [
        {
          image_id: 7,
          image_name: 'Knee x-ray',
          collections: [{ id: 40, name: 'Reference set' }],
          hidden_count: 0,
        },
      ],
    })
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Convert to personal collection' }))

    expect(
      await screen.findByText(/Because it holds 2 images, it becomes hidden/),
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        /also linked in other collections \(Reference set\) — those links are unaffected/,
      ),
    ).toBeInTheDocument()
  })

  it('confirms conversion to a category, listing dropped links and lost views/labels', async () => {
    mockFetchConvertImpact.mockResolvedValue({
      linked_members: [
        { image_id: 1, image_name: 'Skull x-ray' },
        { image_id: 2, image_name: 'Hand x-ray' },
      ],
      saved_view_count: 2,
      label_count: 3,
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Convert to category' }))

    expect(mockFetchConvertImpact).toHaveBeenCalledWith(30)
    expect(await screen.findByText(/Skull x-ray, Hand x-ray/)).toBeInTheDocument()
    expect(screen.getByText('2 saved views and 3 labels are lost.')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() =>
      expect(callbacks.onConvertCollectionToCategory).toHaveBeenCalledWith(
        expect.objectContaining({ id: 30 }),
      ),
    )
  })

  it('confirms collection deletion with homed/linked impact copy', async () => {
    mockFetchCollectionDeleteImpact.mockResolvedValue({
      homed_count: 3,
      linked_count: 2,
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const callbacks = allCallbacks()
    renderDialog({ categories: tree(), collectionHomesEnabled: true, ...callbacks })

    await openLeafMenu(user)
    await user.click(screen.getByRole('menuitem', { name: 'Delete' }))

    expect(mockFetchCollectionDeleteImpact).toHaveBeenCalledWith(30)
    expect(
      await screen.findByText(/3 images live in this collection — they move to Recently deleted/),
    ).toBeInTheDocument()
    expect(screen.getByText(/2 linked members are removed/)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() =>
      expect(callbacks.onDeleteCollection).toHaveBeenCalledWith(
        expect.objectContaining({ id: 30 }),
      ),
    )
  })
})

// ---------------------------------------------------------------------------
// Tests — Convert category to collection (#2099)
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — convert category to collection', () => {
  const nestedTree = () => [
    makeCategory({
      id: 1,
      label: 'Parent',
      children: [makeCategory({ id: 2, label: 'Child', parentId: 1 })],
    }),
  ]

  it('offers the action on a leaf child category and confirms what will happen', async () => {
    const user = userEvent.setup()
    const onConvertCategoryToCollection = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: nestedTree(),
      collectionHomesEnabled: true,
      onConvertCategoryToCollection,
    })

    // The parent has a sub-category — ineligible, no menu at all.
    expect(
      screen.queryByRole('button', { name: 'More actions for Parent' }),
    ).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'More actions for Child' }))
    await user.click(screen.getByRole('menuitem', { name: 'Convert to collection' }))

    expect(screen.getByText('Convert to collection')).toBeInTheDocument()
    expect(
      screen.getByText(/Its images become members of a new sequence collection/),
    ).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Convert' }))
    await waitFor(() => expect(onConvertCategoryToCollection).toHaveBeenCalledWith(2))
  })

  it('is never offered for a root-level category', () => {
    renderDialog({
      categories: [makeCategory({ id: 1, label: 'Tissues' })],
      collectionHomesEnabled: true,
      onConvertCategoryToCollection: vi.fn(),
    })

    expect(
      screen.queryByRole('button', { name: 'More actions for Tissues' }),
    ).not.toBeInTheDocument()
  })

  it('is never offered when collections are filed directly under the category', () => {
    const categories = [
      makeCategory({
        id: 1,
        label: 'Parent',
        collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0 })],
        children: [
          makeCategory({
            id: 2,
            label: 'Child',
            parentId: 1,
            collections: [makeCollectionSummary({ id: 31, categoryId: 2, sortOrder: 0 })],
          }),
        ],
      }),
    ]
    renderDialog({
      categories,
      collectionHomesEnabled: true,
      onConvertCategoryToCollection: vi.fn(),
    })

    // Child holds a filed collection — ineligible even though it has no
    // sub-categories.
    expect(screen.queryByRole('button', { name: 'More actions for Child' })).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — Delete-category collections guard (#2099, epic decision 24)
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — delete-category collections guard', () => {
  const clickRowDelete = async (user: ReturnType<typeof userEvent.setup>) => {
    const deleteButtons = screen
      .getAllByRole('button')
      .filter((btn) => btn.querySelector('svg[data-testid="DeleteIcon"]'))
    await user.click(deleteButtons[0])
  }

  it('blocks the delete and lists the collections when the subtree holds any', async () => {
    mockFetchDeleteImpact.mockResolvedValue({
      subcategory_count: 0,
      image_count: 4,
      collection_count: 1,
      collections: [{ id: 30, name: 'Practical set' }],
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const { onDeleteCategory } = renderDialog({
      categories: [makeCategory({ id: 1, label: 'Tissues' })],
      collectionHomesEnabled: true,
    })

    await clickRowDelete(user)

    expect(
      await screen.findByText(/cannot be deleted while it or any of its sub-categories/),
    ).toBeInTheDocument()
    expect(screen.getByText('Practical set')).toBeInTheDocument()
    // No delete is offered — only Close.
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close' }))
    await waitFor(() =>
      expect(screen.queryByText(/cannot be deleted while/)).not.toBeInTheDocument(),
    )
    expect(onDeleteCategory).not.toHaveBeenCalled()
  })

  it('still deletes normally when the subtree holds no collections', async () => {
    mockFetchDeleteImpact.mockResolvedValue({
      subcategory_count: 0,
      image_count: 0,
      collection_count: 0,
      collections: [],
      linked_elsewhere: [],
    })
    const user = userEvent.setup()
    const { onDeleteCategory } = renderDialog({
      categories: [makeCategory({ id: 42, label: 'Tissues' })],
      collectionHomesEnabled: true,
    })

    await clickRowDelete(user)
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(onDeleteCategory).toHaveBeenCalledWith(42))
  })

  it('warns about images linked from collections elsewhere', async () => {
    mockFetchDeleteImpact.mockResolvedValue({
      subcategory_count: 0,
      image_count: 2,
      collection_count: 0,
      collections: [],
      linked_elsewhere: [
        {
          image_id: 1,
          image_name: 'Skull x-ray',
          collections: [{ id: 9, name: 'Other collection' }],
          hidden_count: 0,
        },
      ],
    })
    const user = userEvent.setup()
    renderDialog({
      categories: [makeCategory({ id: 1, label: 'Tissues' })],
      collectionHomesEnabled: true,
    })

    await clickRowDelete(user)

    expect(
      await screen.findByText(/also linked in other collections \(Other collection\)/),
    ).toBeInTheDocument()
    expect(screen.getByText(/images will disappear from those collections/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete anyway' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: /Move linked images/ })).toBeNull()
  })

  it('suggests only valid homes, lets the user resolve ambiguous links, and never deletes after moving', async () => {
    const user = userEvent.setup()
    const onMoveOriginals = vi.fn().mockResolvedValue(undefined)
    const a = makeCollectionSummary({
      id: 10,
      categoryId: 3,
      name: 'Lab A',
      type: 'sequence',
      visibility: 'public',
    })
    const b = { ...a, id: 11, name: 'Lab B', version: 4, hidden: true }
    const sync = { ...a, id: 12, name: 'Sync', type: 'synchronized' as const }
    const other = { ...a, id: 13, name: 'Other', permissions: { ...a.permissions, canEdit: false } }
    const inactive = { ...a, id: 14, name: 'Inactive owner', homeEligible: false }
    mockFetchDeleteImpact.mockResolvedValue({
      subcategory_count: 1,
      image_count: 4,
      collection_count: 0,
      collections: [],
      linked_elsewhere: [
        { image_id: 20, image_name: 'Heart', collections: [a, sync, other], hidden_count: 1 },
        { image_id: 21, image_name: 'Brain', collections: [a, b], hidden_count: 0 },
        { image_id: 22, image_name: 'Eye', collections: [inactive], hidden_count: 1 },
      ],
    })
    const { onDeleteCategory } = renderDialog({
      collectionHomesEnabled: true,
      onMoveOriginals,
      categories: [
        makeCategory({
          id: 1,
          label: 'Archive',
          images: [makeImage({ id: 20 })],
          children: [
            makeCategory({
              id: 2,
              label: 'Old',
              parentId: 1,
              images: [21, 22, 23].map((id) => makeImage({ id })),
            }),
          ],
        }),
        makeCategory({ id: 3, label: 'Course', collections: [a, b, sync, other, inactive] }),
      ],
    })
    await clickRowDelete(user)
    await user.click(await screen.findByRole('button', { name: /Move linked images/ }))
    const heart = await screen.findByRole('combobox', { name: 'Destination for Heart' })
    expect(heart).toHaveValue('10')
    expect(within(heart).getAllByRole('option')).toHaveLength(2)
    const brain = screen.getByRole('combobox', { name: 'Destination for Brain' })
    expect(brain).toHaveValue('0')
    expect(screen.getByText(/No eligible linked collection/)).toBeInTheDocument()
    await user.selectOptions(brain, '11')
    const destination = screen.getAllByRole('group', { name: 'Destination' })[1]
    expect(screen.getAllByRole('group', { name: 'Source' })[1]).toHaveTextContent('Archive / Old')
    expect(destination).toHaveTextContent('Course / Lab B')
    expect(destination).toHaveTextContent('Hidden')
    expect(screen.getByText(/2 staying.*1 not linked/)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Move 2 originals' }))
    expect(onMoveOriginals).toHaveBeenCalledWith(
      [
        {
          image_id: 20,
          source_category_id: 1,
          source_collection_id: null,
          destination_id: 10,
          destination_version: 1,
        },
        {
          image_id: 21,
          source_category_id: 2,
          source_collection_id: null,
          destination_id: 11,
          destination_version: 4,
        },
      ],
      2,
    )
    expect(onDeleteCategory).not.toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Delete anyway' })).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// Tests — Drag-and-drop with collection rows (#2099)
// ---------------------------------------------------------------------------

describe('ManageCategoriesDialog — collection drag-and-drop', () => {
  const filedTree = () => [
    makeCategory({
      id: 1,
      label: 'Alpha',
      sortOrder: 0,
      collections: [makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0, name: 'Set A' })],
    }),
    makeCategory({ id: 2, label: 'Beta', sortOrder: 1 }),
  ]

  function dragLeafRow(name: string) {
    const row = screen.getByText(name).closest('li') as HTMLElement
    fireEvent.dragStart(row, { dataTransfer: makeDataTransfer() })
    return row
  }

  function dragRow(label: string) {
    const row = screen.getByText(label).closest('li') as HTMLElement
    fireEvent.dragStart(row, { dataTransfer: makeDataTransfer() })
    return row
  }

  it('refiles a collection leaf under another category', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: filedTree(), collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragLeafRow('Set A')
    // Below Beta (rows: Alpha mid 20, Set A mid 60, Beta mid 100), one indent.
    fireDragOverAt(list, 30, 300)
    fireDropAt(list, 30, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes, collectionMoves] = onReorderTiles.mock.calls[0] as [
      ParentMove[],
      ScopeOrder[],
      unknown[],
    ]
    expect(moves).toEqual([])
    expect(collectionMoves).toEqual([{ collectionId: 30, newParentId: 2 }])
    expect(scopes).toEqual([
      {
        scope: 2,
        order: [{ type: 'collection', id: 30 }],
        dragContext: { itemType: 'collection', itemId: 30, fromIndex: -1, toIndex: 0 },
      },
    ])
  })

  it('reorders collection leaves within their scope', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    const categories = [
      makeCategory({
        id: 1,
        label: 'Alpha',
        sortOrder: 0,
        collections: [
          makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0, name: 'Set A' }),
          makeCollectionSummary({ id: 31, categoryId: 1, sortOrder: 1, name: 'Set B' }),
        ],
      }),
    ]
    renderDialog({ categories, collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragLeafRow('Set A')
    // Below Set B (rows: Alpha mid 20, Set A mid 60, Set B mid 100).
    fireDragOverAt(list, 30, 300)
    fireDropAt(list, 30, 300)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes, collectionMoves] = onReorderTiles.mock.calls[0] as [
      ParentMove[],
      ScopeOrder[],
      unknown[],
    ]
    expect(moves).toEqual([])
    expect(collectionMoves).toEqual([])
    expect(scopes).toEqual([
      {
        scope: 1,
        order: [
          { type: 'collection', id: 31 },
          { type: 'collection', id: 30 },
        ],
        dragContext: { itemType: 'collection', itemId: 30, fromIndex: 0, toIndex: 1 },
      },
    ])
  })

  it('never nests a dragged row under a collection leaf', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: filedTree(), collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragRow('Beta')
    // Deep indent below the leaf: depth must clamp to the leaf's own depth,
    // filing under Alpha — a collection can never be a parent.
    fireDragOverAt(list, 60, 90)
    fireDropAt(list, 60, 90)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves] = onReorderTiles.mock.calls[0] as [ParentMove[], ScopeOrder[]]
    expect(moves).toEqual([{ categoryId: 2, newParentId: 1 }])
  })

  it('offers no drop target for a collection at the root', async () => {
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: filedTree(), collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragLeafRow('Set A')
    // Above the first row at zero indent — unfiled = personal is a Move
    // action, not a drag target.
    fireDragOverAt(list, 0, 5)
    fireDropAt(list, 0, 5)

    await act(async () => {
      await Promise.resolve()
    })
    expect(onReorderTiles).not.toHaveBeenCalled()
  })

  it('reorders a collection at the deepest level instead of refiling it (#2123 review)', async () => {
    // Six nested categories reach the category ceiling (depth MAX_DEPTH - 1);
    // their collections live one level deeper. Dragging a leaf below its
    // sibling must stay a same-scope reorder — the leaf clamp used to cap at
    // the category ceiling, silently refiling to the parent.
    const deepTree = () => [
      makeCategory({
        id: 1,
        label: 'L1',
        sortOrder: 0,
        children: [
          makeCategory({
            id: 2,
            label: 'L2',
            parentId: 1,
            sortOrder: 0,
            children: [
              makeCategory({
                id: 3,
                label: 'L3',
                parentId: 2,
                sortOrder: 0,
                children: [
                  makeCategory({
                    id: 4,
                    label: 'L4',
                    parentId: 3,
                    sortOrder: 0,
                    children: [
                      makeCategory({
                        id: 5,
                        label: 'L5',
                        parentId: 4,
                        sortOrder: 0,
                        children: [
                          makeCategory({
                            id: 6,
                            label: 'L6',
                            parentId: 5,
                            sortOrder: 0,
                            collections: [
                              makeCollectionSummary({
                                id: 30,
                                categoryId: 6,
                                sortOrder: 0,
                                name: 'Set A',
                              }),
                              makeCollectionSummary({
                                id: 31,
                                categoryId: 6,
                                sortOrder: 1,
                                name: 'Set B',
                              }),
                            ],
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ]
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: deepTree(), collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragLeafRow('Set A')
    // Below Set B (last row), indented to leaf depth: 6 × 24px = 144.
    fireDragOverAt(list, 150, 320)
    fireDropAt(list, 150, 320)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [moves, scopes, collectionMoves] = onReorderTiles.mock.calls[0] as [
      ParentMove[],
      ScopeOrder[],
      unknown[],
    ]
    expect(moves).toEqual([])
    expect(collectionMoves).toEqual([])
    expect(scopes).toEqual([
      {
        scope: 6,
        order: [
          { type: 'collection', id: 31 },
          { type: 'collection', id: 30 },
        ],
        dragContext: { itemType: 'collection', itemId: 30, fromIndex: 0, toIndex: 1 },
      },
    ])
  })

  it('refiles a collection into a category at maximum depth (#2123 review)', async () => {
    // Set A filed under Alpha; L6 chain nests to the ceiling. Dropping the
    // leaf indented below L6 must file it under L6, not L5.
    const tree = () => [
      makeCategory({
        id: 1,
        label: 'Alpha',
        sortOrder: 1,
        collections: [
          makeCollectionSummary({ id: 30, categoryId: 1, sortOrder: 0, name: 'Set A' }),
        ],
      }),
      makeCategory({
        id: 10,
        label: 'C1',
        sortOrder: 0,
        children: [
          makeCategory({
            id: 11,
            label: 'C2',
            parentId: 10,
            sortOrder: 0,
            children: [
              makeCategory({
                id: 12,
                label: 'C3',
                parentId: 11,
                sortOrder: 0,
                children: [
                  makeCategory({
                    id: 13,
                    label: 'C4',
                    parentId: 12,
                    sortOrder: 0,
                    children: [
                      makeCategory({
                        id: 14,
                        label: 'C5',
                        parentId: 13,
                        sortOrder: 0,
                        children: [
                          makeCategory({ id: 15, label: 'C6', parentId: 14, sortOrder: 0 }),
                        ],
                      }),
                    ],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
    ]
    const onReorderTiles = vi.fn().mockResolvedValue(undefined)
    renderDialog({ categories: tree(), collectionHomesEnabled: true, onReorderTiles })
    const { list } = mockListGeometry()

    dragLeafRow('Set A')
    // Rows: C1(20) C2(60) C3(100) C4(140) C5(180) C6(220) Alpha(260)
    // Set A(300). Drop below C6 (mid 220), indented to leaf depth 6.
    fireDragOverAt(list, 150, 240)
    fireDropAt(list, 150, 240)

    await waitFor(() => expect(onReorderTiles).toHaveBeenCalledTimes(1))
    const [, , collectionMoves] = onReorderTiles.mock.calls[0] as [
      ParentMove[],
      ScopeOrder[],
      { collectionId: number; newParentId: number | null }[],
    ]
    expect(collectionMoves).toEqual([{ collectionId: 30, newParentId: 15 }])
  })
})

describe('ManageCategoriesDialog — destructive confirmation preflights (#2123 review)', () => {
  const sequenceTree = () => [
    makeCategory({
      id: 1,
      label: 'Alpha',
      sortOrder: 0,
      collections: [
        makeCollectionSummary({
          id: 30,
          categoryId: 1,
          sortOrder: 0,
          name: 'Set A',
          type: 'sequence',
        }),
      ],
    }),
  ]

  async function openCollectionMenuItem(itemName: string) {
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'More actions for Set A' }))
    await user.click(screen.getByRole('menuitem', { name: itemName }))
  }

  it('keeps Convert disabled while the convert impact is in flight, then enables it', async () => {
    let resolveImpact!: (value: unknown) => void
    mockFetchConvertImpact.mockReturnValue(
      new Promise((resolve) => {
        resolveImpact = resolve
      }) as ReturnType<typeof api.fetchConvertToCategoryImpact>,
    )
    renderDialog({
      categories: sequenceTree(),
      collectionHomesEnabled: true,
      onConvertCollectionToCategory: vi.fn(),
    })

    await openCollectionMenuItem('Convert to category')
    const convertButton = screen.getByRole('button', { name: 'Convert' })
    expect(convertButton).toBeDisabled()

    await act(async () => {
      resolveImpact({
        linked_members: [],
        saved_view_count: 0,
        label_count: 0,
        linked_elsewhere: [],
      })
    })
    await waitFor(() => expect(convertButton).toBeEnabled())
  })

  it('shows count-free warnings when the convert impact fetch fails, still allowing confirmation', async () => {
    mockFetchConvertImpact.mockRejectedValue(new Error('offline'))
    const onConvertCollectionToCategory = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: sequenceTree(),
      collectionHomesEnabled: true,
      onConvertCollectionToCategory,
    })

    await openCollectionMenuItem('Convert to category')
    await waitFor(() =>
      expect(screen.getByText(/Any linked images are dropped from it/)).toBeInTheDocument(),
    )
    const convertButton = screen.getByRole('button', { name: 'Convert' })
    expect(convertButton).toBeEnabled()
    await userEvent.setup().click(convertButton)
    await waitFor(() => expect(onConvertCollectionToCategory).toHaveBeenCalledTimes(1))
  })

  it('keeps Delete disabled while the collection delete impact is in flight, then enables it', async () => {
    let resolveImpact!: (value: unknown) => void
    mockFetchCollectionDeleteImpact.mockReturnValue(
      new Promise((resolve) => {
        resolveImpact = resolve
      }) as ReturnType<typeof api.fetchCollectionDeleteImpact>,
    )
    renderDialog({
      categories: sequenceTree(),
      collectionHomesEnabled: true,
      onDeleteCollection: vi.fn(),
    })

    await openCollectionMenuItem('Delete')
    const deleteButton = screen.getByRole('button', { name: 'Delete' })
    expect(deleteButton).toBeDisabled()

    await act(async () => {
      resolveImpact({ homed_count: 2, linked_count: 1, linked_elsewhere: [] })
    })
    await waitFor(() => expect(deleteButton).toBeEnabled())
    expect(screen.getByText(/2 images live in this collection/)).toBeInTheDocument()
  })

  it('shows count-free wording when the collection delete impact fetch fails', async () => {
    mockFetchCollectionDeleteImpact.mockRejectedValue(new Error('offline'))
    const onDeleteCollection = vi.fn().mockResolvedValue(undefined)
    renderDialog({
      categories: sequenceTree(),
      collectionHomesEnabled: true,
      onDeleteCollection,
    })

    await openCollectionMenuItem('Delete')
    await waitFor(() =>
      expect(
        screen.getByText(/Images that live in this collection move to Recently deleted/),
      ).toBeInTheDocument(),
    )
    const deleteButton = screen.getByRole('button', { name: 'Delete' })
    expect(deleteButton).toBeEnabled()
    await userEvent.setup().click(deleteButton)
    await waitFor(() => expect(onDeleteCollection).toHaveBeenCalledTimes(1))
  })

  it.each([true, false])(
    'keeps category Delete disabled during preflight (homes: %s)',
    async (homes) => {
      let resolveImpact!: (value: unknown) => void
      mockFetchDeleteImpact.mockReturnValue(
        new Promise((resolve) => {
          resolveImpact = resolve
        }) as ReturnType<typeof api.fetchCategoryDeleteImpact>,
      )
      renderDialog({
        categories: [makeCategory({ id: 1, label: 'Alpha' })],
        collectionHomesEnabled: homes,
      })

      const row = screen.getByText('Alpha').closest('li')!
      await userEvent.click(row.querySelector('svg[data-testid="DeleteIcon"]')!.closest('button')!)
      const deleteButton = screen.getByRole('button', { name: 'Delete' })
      expect(deleteButton).toBeDisabled()

      await act(async () => {
        resolveImpact({
          subcategory_count: 0,
          image_count: 0,
          collection_count: 0,
          collections: [],
          linked_elsewhere: [],
        })
      })
      await waitFor(() => expect(deleteButton).toBeEnabled())
    },
  )
})
