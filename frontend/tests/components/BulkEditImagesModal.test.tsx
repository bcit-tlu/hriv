import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import BulkEditImagesModal from '../../src/components/BulkEditImagesModal'
import { makeCategory, makeCollectionSummary } from '../helpers/fixtures'

function renderModal(overrides: Partial<Parameters<typeof BulkEditImagesModal>[0]> = {}) {
  const onClose = overrides.onClose ?? vi.fn()
  const onSave = overrides.onSave ?? vi.fn()
  const onDelete = overrides.onDelete ?? vi.fn()
  const result = render(
    <BulkEditImagesModal
      open={overrides.open ?? true}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
      categories={overrides.categories ?? []}
      programs={overrides.programs ?? []}
      selectedCount={overrides.selectedCount ?? 3}
      recycleBinEnabled={overrides.recycleBinEnabled}
      collectionHomesEnabled={overrides.collectionHomesEnabled}
      homedSelectedCount={overrides.homedSelectedCount}
    />,
  )
  return { ...result, onClose, onSave, onDelete }
}

describe('BulkEditImagesModal – delete error toast', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows an error toast when bulk delete fails', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockRejectedValue(new Error('Server error'))
    renderModal({ onDelete })

    const deleteBtn = screen.getByRole('button', { name: /delete 3 selected/i })
    await user.click(deleteBtn)

    const confirmBtn = screen.getByRole('button', { name: /confirm delete/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(screen.getByText('Failed to delete images. Please try again.')).toBeInTheDocument()
    })
  })

  it('warns the delete is permanent when the recycle bin is off', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /delete 3 selected/i }))

    expect(
      screen.getByText('This action cannot be undone. Click again to confirm.'),
    ).toBeInTheDocument()
  })

  it('points at Recently deleted when the recycle bin is on (#2089)', async () => {
    const user = userEvent.setup()
    renderModal({ recycleBinEnabled: true })

    await user.click(screen.getByRole('button', { name: /delete 3 selected/i }))

    expect(
      screen.getByText(
        'This moves the images to Recently deleted. An admin can restore them. Click again to confirm.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/cannot be undone/)).not.toBeInTheDocument()
  })

  it('notes how many selected images live in collections on delete confirm (#2101)', async () => {
    const user = userEvent.setup()
    renderModal({ collectionHomesEnabled: true, homedSelectedCount: 2 })

    await user.click(screen.getByRole('button', { name: /delete 3 selected/i }))

    expect(
      screen.getByText(
        /2 of these live in a collection — deleting removes them there and from every collection that links them/,
      ),
    ).toBeInTheDocument()
  })

  it('omits the homed count when the flag is off or nothing selected is homed', async () => {
    const user = userEvent.setup()
    renderModal({ collectionHomesEnabled: false, homedSelectedCount: 2 })

    await user.click(screen.getByRole('button', { name: /delete 3 selected/i }))

    expect(screen.queryByText(/live in a collection/)).not.toBeInTheDocument()
  })

  it('shows an error toast when bulk save fails', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new Error('Server error'))
    renderModal({ onSave })

    const saveBtn = screen.getByRole('button', { name: /save changes/i })
    await user.click(saveBtn)

    await waitFor(() => {
      expect(screen.getByText('Failed to save changes. Please try again.')).toBeInTheDocument()
    })
  })

  it('drops a pending visibility toggle when the chosen category is hidden', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({
      onSave,
      categories: [
        makeCategory({ id: 10, label: 'Anatomy', status: 'hidden' }),
        makeCategory({ id: 11, label: 'Histology' }),
      ],
    })

    await user.click(screen.getByRole('switch', { name: /visible to students/i }))
    await user.click(screen.getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /^Anatomy/ }))
    expect(screen.getByRole('switch', { name: /hidden by category/i })).toBeDisabled()

    await user.click(screen.getByRole('button', { name: /save changes/i }))
    // The locked switch's earlier toggle must not leak — only the refile.
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ category_id: 10 }))
  })

  it('omits blank description and instructor note so bulk edits preserve existing values', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    await user.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith({})
    })
  })

  it('sends trimmed description and instructor note to every selected image', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    await user.type(screen.getByRole('textbox', { name: 'Description' }), '  Shared text  ')
    await user.type(screen.getByRole('textbox', { name: 'Instructor note' }), '  Staff text  ')
    await user.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({
        description: 'Shared text',
        instructor_note: 'Staff text',
      }),
    )
  })

  it('does not show an error toast when bulk delete succeeds', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockResolvedValue(undefined)
    renderModal({ onDelete })

    const deleteBtn = screen.getByRole('button', { name: /delete 3 selected/i })
    await user.click(deleteBtn)

    const confirmBtn = screen.getByRole('button', { name: /confirm delete/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByText('Failed to delete images. Please try again.')).not.toBeInTheDocument()
  })
})

describe('BulkEditImagesModal – move destinations (epic #2091/#2098)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const homeCollection = makeCollectionSummary({
    id: 21,
    name: 'Epithelium atlas',
    type: 'sequence',
    visibility: 'public',
    homedCount: 2,
    owners: [{ kind: 'user', userId: 7, name: 'Ada Lovelace', role: 'instructor' }],
  })
  const categoriesWithHome = [
    makeCategory({ id: 1, label: 'Histology', collections: [homeCollection] }),
  ]

  it('bulk-homes the selection in a collection (no category key)', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave, categories: categoriesWithHome, collectionHomesEnabled: true })

    await user.click(screen.getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /Epithelium atlas/ }))
    await user.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() => expect(onSave).toHaveBeenCalledWith({ home_collection_id: 21 }))
  })

  it('sends explicit nulls for the Browse root so homed images unhome', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave, categories: categoriesWithHome, collectionHomesEnabled: true })

    await user.click(screen.getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    await user.click(within(listbox).getByRole('option', { name: /None \(top-level\) category/ }))
    await user.click(screen.getByRole('button', { name: /save changes/i }))

    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith({ category_id: null, home_collection_id: null }),
    )
  })

  it('omits both keys when the picker is left at "(no change)"', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave, categories: categoriesWithHome, collectionHomesEnabled: true })

    await user.click(screen.getByRole('button', { name: /save changes/i }))
    await waitFor(() => expect(onSave).toHaveBeenCalledWith({}))
  })

  it('keeps the picker category-only when the flag is off', async () => {
    const user = userEvent.setup()
    renderModal({ categories: categoriesWithHome })

    await user.click(screen.getByRole('combobox'))
    const listbox = await screen.findByRole('listbox')
    expect(
      within(listbox).queryByRole('option', { name: /Epithelium atlas/ }),
    ).not.toBeInTheDocument()
    expect(document.querySelector('label')).toHaveTextContent('Move to Category')
  })
})
