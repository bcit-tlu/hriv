import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ProgramManagementModal from '../../src/components/ProgramManagementModal'
import type { Program } from '../../src/types'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchUsersPaged: vi.fn(),
  }
})

import { fetchUsersPaged, ApiError } from '../../src/api'
import type { ApiUser } from '../../src/api'

const programs: Program[] = [
  { id: 1, name: 'Medical Lab', oidc_group: 'mlab-group', created_at: '', updated_at: '' },
  { id: 2, name: 'Dental Hygiene', oidc_group: null, created_at: '', updated_at: '' },
]

const TRANSFER_INSTRUCTOR: ApiUser = {
  id: 5,
  name: 'Transfer Instructor',
  email: 'transfer@example.ca',
  role: 'instructor',
  active: true,
  program_ids: [],
  program_names: [],
  group_ids: [],
  group_names: [],
  last_access: null,
  metadata_extra: null,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

const REASSIGN_409 = new ApiError(409, 'These collections hold images', {
  code: 'reassign_required',
  message: 'These collections hold images',
  collections: [{ id: 7, name: 'Histology Set', type: 'sequence' }],
})

function renderModal(onDelete: (id: number, reassignToUserId?: number) => Promise<void> | void) {
  return render(
    <ProgramManagementModal
      open
      onClose={vi.fn()}
      programs={programs}
      onAdd={vi.fn()}
      onEdit={vi.fn()}
      onDelete={onDelete}
    />,
  )
}

describe('ProgramManagementModal', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders title and program list', () => {
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByText('Manage Programs')).toBeInTheDocument()
    expect(screen.getByText('Medical Lab')).toBeInTheDocument()
    expect(screen.getByText('Dental Hygiene')).toBeInTheDocument()
  })

  it('shows "No programs yet" when list is empty', () => {
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={[]}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByText('No programs yet.')).toBeInTheDocument()
  })

  it('calls onAdd when typing a name and clicking Add', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    const input = screen.getByLabelText(/new program name/i)
    await user.type(input, 'New Program')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(onAdd).toHaveBeenCalledWith('New Program', null)
  })

  it('calls onAdd when pressing Enter in the text field', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    const input = screen.getByLabelText(/new program name/i)
    await user.type(input, 'Enter Program{Enter}')

    expect(onAdd).toHaveBeenCalledWith('Enter Program', null)
  })

  it('Add button is disabled when input is empty', () => {
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByRole('button', { name: 'Add' })).toBeDisabled()
  })

  it('confirms before deleting and calls onDelete', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockResolvedValue(undefined)
    renderModal(onDelete)

    const deleteButtons = screen.getAllByLabelText('delete program')
    await user.click(deleteButtons[0])
    // No direct delete — a confirm step opens first (epic #2091 decision 21
    // needs a place for the ownership-transfer retry).
    expect(onDelete).not.toHaveBeenCalled()
    const dialog = await screen.findByRole('dialog', { name: 'Delete Program' })
    expect(within(dialog).getByText(/This action cannot be undone/)).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Delete Program' }))
    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith(1, undefined)
    })
  })

  it('cancelling the delete confirm never calls onDelete', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockResolvedValue(undefined)
    renderModal(onDelete)

    await user.click(screen.getAllByLabelText('delete program')[0])
    const dialog = await screen.findByRole('dialog', { name: 'Delete Program' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete Program' })).not.toBeInTheDocument()
    })
    expect(onDelete).not.toHaveBeenCalled()
  })

  it('reassign_required 409 keeps the dialog open with the transfer picker and retries with the target', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockRejectedValueOnce(REASSIGN_409).mockResolvedValue(undefined)
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    renderModal(onDelete)

    await user.click(screen.getAllByLabelText('delete program')[0])
    const dialog = await screen.findByRole('dialog', { name: 'Delete Program' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete Program' }))

    // Dialog stays open; the picker lists the stranded collection and the
    // confirm button requires a target.
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Delete Program' })).toBeDisabled()

    await user.click(await within(dialog).findByRole('combobox'))
    await user.click(await screen.findByRole('option', { name: /Transfer Instructor/ }))
    await user.click(within(dialog).getByRole('button', { name: 'Delete Program' }))

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledWith(1, TRANSFER_INSTRUCTOR.id)
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete Program' })).not.toBeInTheDocument()
    })
  })

  it('shows delete errors inline and keeps the dialog open', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockRejectedValue(new ApiError(500, 'boom'))
    renderModal(onDelete)

    await user.click(screen.getAllByLabelText('delete program')[0])
    const dialog = await screen.findByRole('dialog', { name: 'Delete Program' })
    await user.click(within(dialog).getByRole('button', { name: 'Delete Program' }))

    expect(await within(dialog).findByText('Failed to delete program.')).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Delete Program' })).toBeInTheDocument()
  })

  it('enters edit mode and saves edited program name', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={onEdit}
        onDelete={vi.fn()}
      />,
    )

    const editButtons = screen.getAllByLabelText('edit program')
    await user.click(editButtons[0])

    // Should show a text field with the current name
    const editInput = screen.getByDisplayValue('Medical Lab')
    await user.clear(editInput)
    await user.type(editInput, 'Updated Lab')

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onEdit).toHaveBeenCalledWith(1, 'Updated Lab', 'mlab-group')
  })

  it('cancels edit mode', async () => {
    const user = userEvent.setup()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    const editButtons = screen.getAllByLabelText('edit program')
    await user.click(editButtons[0])

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    // Should be back to non-edit mode
    expect(screen.getByText('Medical Lab')).toBeInTheDocument()
  })

  it('close button calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={onClose}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('displays OIDC group secondary text for programs that have one', () => {
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByText('OIDC group: mlab-group')).toBeInTheDocument()
    // Dental Hygiene has no oidc_group — no secondary text
    expect(screen.queryByText(/OIDC group: (?!mlab-group)/)).not.toBeInTheDocument()
  })

  it('renders OIDC group helper text on the add form', () => {
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )
    expect(screen.getByText('IdP group name for auto-assignment')).toBeInTheDocument()
  })

  it('calls onAdd with oidcGroup when both fields are filled', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    await user.type(screen.getByLabelText(/new program name/i), 'Radiology')
    await user.type(screen.getByLabelText(/oidc group \(optional\)/i), 'rad-group')
    await user.click(screen.getByRole('button', { name: 'Add' }))

    expect(onAdd).toHaveBeenCalledWith('Radiology', 'rad-group')
  })

  it('calls onAdd via Enter in the OIDC group field', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={onAdd}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
      />,
    )

    await user.type(screen.getByLabelText(/new program name/i), 'Nursing')
    await user.type(screen.getByLabelText(/oidc group \(optional\)/i), 'nurs-group{Enter}')

    expect(onAdd).toHaveBeenCalledWith('Nursing', 'nurs-group')
  })

  it('populates OIDC group field in edit mode and saves it', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={onEdit}
        onDelete={vi.fn()}
      />,
    )

    // Edit Medical Lab (has oidc_group='mlab-group')
    const editButtons = screen.getAllByLabelText('edit program')
    await user.click(editButtons[0])

    // OIDC group field should be populated with the existing value
    const oidcInput = screen.getByDisplayValue('mlab-group')
    expect(oidcInput).toBeInTheDocument()

    // Change the OIDC group
    await user.clear(oidcInput)
    await user.type(oidcInput, 'new-mlab-group')

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onEdit).toHaveBeenCalledWith(1, 'Medical Lab', 'new-mlab-group')
  })

  it('clears OIDC group to null when editing to empty', async () => {
    const user = userEvent.setup()
    const onEdit = vi.fn()
    render(
      <ProgramManagementModal
        open
        onClose={vi.fn()}
        programs={programs}
        onAdd={vi.fn()}
        onEdit={onEdit}
        onDelete={vi.fn()}
      />,
    )

    // Edit Medical Lab (has oidc_group='mlab-group')
    const editButtons = screen.getAllByLabelText('edit program')
    await user.click(editButtons[0])

    // Clear the OIDC group field
    const oidcInput = screen.getByDisplayValue('mlab-group')
    await user.clear(oidcInput)

    await user.click(screen.getByRole('button', { name: 'Save' }))
    expect(onEdit).toHaveBeenCalledWith(1, 'Medical Lab', null)
  })
})
