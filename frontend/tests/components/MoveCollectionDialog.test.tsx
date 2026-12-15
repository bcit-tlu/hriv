import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import MoveCollectionDialog from '../../src/components/MoveCollectionDialog'
import { makeCollectionSummary } from '../helpers/fixtures'

// Mock CategoryPickerSelect since it is a complex component tested separately.
// Speaks the discriminated-destination encoding (filing pickers only ever use
// category/root destinations).
vi.mock('../../src/components/CategoryPickerSelect', () => ({
  default: ({
    value,
    onChange,
    label,
    rootLabel = 'None (top-level) category',
    blankRootRow = false,
  }: {
    value: { kind: string; categoryId?: number } | null
    onChange: (v: { kind: string; categoryId?: number } | null) => void
    label: string
    rootLabel?: string
    blankRootRow?: boolean
  }) => {
    const encoded =
      value == null ? '' : value.kind === 'category' ? `cat:${value.categoryId}` : 'root'
    return (
      <select
        data-testid="category-picker"
        data-value={encoded}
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
        {/* blankRootRow (#2102): no selectable root destination. */}
        {!blankRootRow && <option value="root">{rootLabel}</option>}
        <option value="cat:10">Category 10</option>
      </select>
    )
  },
}))

const collection = makeCollectionSummary({ id: 7, name: 'Epithelia', categoryId: 1 })

describe('MoveCollectionDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders the title and collection name', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
      />,
    )
    expect(screen.getByText('Move Collection')).toBeInTheDocument()
    expect(
      screen.getByText(
        "File “Epithelia” into a Browse category. Collections that aren't filed don't appear on Browse.",
      ),
    ).toBeInTheDocument()
  })

  it('preselects the collection current category on open', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
      />,
    )
    expect(screen.getByTestId('category-picker')).toHaveAttribute('data-value', 'cat:1')
  })

  it('calls onMove with the selected destination', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={onMove}
        collection={collection}
        categories={[]}
      />,
    )

    await user.selectOptions(screen.getByTestId('category-picker'), 'cat:10')
    await user.click(screen.getByRole('button', { name: 'Move' }))

    expect(onMove).toHaveBeenCalledWith(10)
  })

  it('sends null when the unfiled destination is chosen', async () => {
    const user = userEvent.setup()
    const onMove = vi.fn()
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={onMove}
        collection={collection}
        categories={[]}
      />,
    )

    await user.selectOptions(screen.getByTestId('category-picker'), 'root')
    await user.click(screen.getByRole('button', { name: 'Move' }))

    expect(onMove).toHaveBeenCalledWith(null)
  })

  it('labels the null destination None. Access in Collections.', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
      />,
    )

    expect(screen.getByRole('option', { name: 'None. Access in Collections.' })).toBeInTheDocument()
  })

  it('offers no unfile destination with collection homes on — the blank root row is not selectable (#2102)', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
        collectionHomesEnabled
      />,
    )

    expect(screen.queryByRole('option', { name: 'No category' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('option', { name: 'None. Access in Collections.' }),
    ).not.toBeInTheDocument()
  })

  it('warns when filing a private collection and hides the warning when unfiled', async () => {
    const user = userEvent.setup()
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={{ ...collection, visibility: 'private' }}
        categories={[]}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This collection is Private — only its owners can see it, and it cannot be filed in a category. Remove the category or choose a different level.',
    )

    await user.selectOptions(screen.getByTestId('category-picker'), 'root')
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  // The unfiling holder warning from #2101 was removed in #2102: the root
  // row is no longer selectable here, so the dialog cannot unfile — that
  // conversion lives in the manage-structure dialog.

  // Epic #2091 decision 12 verbs (#2102): the dialog speaks of course
  // categories once collection homes are on; unfiling is neutral absence
  // language ("No category"), never personal-collection naming.
  it('uses the decision-12 title and body copy with collection homes on', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
        collectionHomesEnabled
      />,
    )

    expect(screen.getByText('Move to a different category')).toBeInTheDocument()
    expect(screen.queryByText('Move Collection')).not.toBeInTheDocument()
    expect(
      screen.getByText(/Choose a new category for “Epithelia”\. Collections without a/),
    ).toBeInTheDocument()
  })

  it('keeps the legacy title and body copy with collection homes off', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
      />,
    )

    expect(screen.getByText('Move Collection')).toBeInTheDocument()
    expect(
      screen.getByText(/File “Epithelia” into a Browse category\. Collections that/),
    ).toBeInTheDocument()
  })

  it('does not warn when filing a public collection', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={{ ...collection, visibility: 'public' }}
        categories={[]}
      />,
    )
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('cancel calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <MoveCollectionDialog
        open
        onClose={onClose}
        onMove={vi.fn()}
        collection={collection}
        categories={[]}
      />,
    )

    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('disables actions while a move is in flight', async () => {
    const user = userEvent.setup()
    let resolveMove: () => void = () => {}
    const onMove = vi.fn(() => new Promise<void>((r) => (resolveMove = r)))
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={onMove}
        collection={collection}
        categories={[]}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Move' }))
    expect(screen.getByRole('button', { name: 'Moving…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /cancel/i })).toBeDisabled()

    await act(async () => resolveMove())
    expect(screen.getByRole('button', { name: 'Move' })).toBeEnabled()
  })

  it('renders no name sentence when collection is null', () => {
    render(
      <MoveCollectionDialog
        open
        onClose={vi.fn()}
        onMove={vi.fn()}
        collection={null}
        categories={[]}
      />,
    )
    expect(screen.getByText('Move Collection')).toBeInTheDocument()
    expect(screen.queryByText(/File “/)).not.toBeInTheDocument()
  })
})
