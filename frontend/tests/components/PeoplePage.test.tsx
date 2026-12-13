import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, within, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return {
    ...actual,
    fetchUsers: vi.fn(),
    fetchUsersPaged: vi.fn(),
    createUser: vi.fn(),
    mintPasswordSetupLink: vi.fn(),
    updateUser: vi.fn(),
    deleteUser: vi.fn(),
    bulkUpdateUserProgram: vi.fn(),
    bulkUpdateUserRole: vi.fn(),
    bulkUpdateUserActive: vi.fn(),
    bulkDeleteUsers: vi.fn(),
    addGroupMembersBulk: vi.fn(),
  }
})

import {
  fetchUsers,
  fetchUsersPaged,
  createUser,
  mintPasswordSetupLink,
  updateUser,
  deleteUser,
  bulkUpdateUserProgram,
  bulkUpdateUserRole,
  bulkUpdateUserActive,
  bulkDeleteUsers,
  addGroupMembersBulk,
  ApiError,
} from '../../src/api'
import type { ApiGroup, ApiUser } from '../../src/api'
import type { Program, Group } from '../../src/types'
import PeoplePage from '../../src/components/PeoplePage'

const programs: Program[] = [
  { id: 1, name: 'Medical Lab', oidc_group: null, created_at: '', updated_at: '' },
]

const groups: Group[] = [
  {
    id: 7,
    name: 'Lab A2',
    description: null,
    createdByUserId: null,
    memberIds: [],
    instructorIds: [],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 8,
    name: 'Lab B1',
    description: null,
    createdByUserId: null,
    memberIds: [],
    instructorIds: [],
    createdAt: '',
    updatedAt: '',
  },
]

const USERS = [
  {
    id: 1,
    name: 'Admin User',
    email: 'admin@example.ca',
    role: 'admin',
    active: true,
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
    last_access: '2026-02-15T10:00:00Z',
    metadata_extra: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
  {
    id: 2,
    name: 'Test Student',
    email: 'student@example.ca',
    role: 'student',
    active: true,
    program_ids: [1],
    program_names: ['Medical Lab'],
    group_ids: [7],
    group_names: ['Lab A2'],
    last_access: null,
    metadata_extra: null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  },
]

const USERS_A: ApiUser[] = [
  {
    ...USERS[0],
    name: 'A User',
  },
  USERS[1],
]

const USERS_B: ApiUser[] = [
  {
    ...USERS[0],
    name: 'B User',
  },
  USERS[1],
]

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

describe('PeoplePage', () => {
  it('hides admin credential controls when editing the signed-in person’s own row', async () => {
    const actor = userEvent.setup()
    vi.mocked(fetchUsers).mockResolvedValue([{ ...USERS[0], has_local_password: true }])
    render(<PeoplePage programs={programs} groups={groups} currentUserId={USERS[0].id} />)
    await actor.click(await screen.findByText(USERS[0].name))
    expect(
      screen.queryByRole('switch', { name: 'Force password change on next login' }),
    ).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: 'Reset password' })).not.toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy password-setup link' }),
    ).not.toBeInTheDocument()
  })
  it('puts auth badges in a hideable Sign-in column instead of Name, with no row mint action', async () => {
    const actor = userEvent.setup()
    vi.mocked(fetchUsers).mockResolvedValue([
      { ...USERS[0], has_local_password: true, must_change_password: true },
      { ...USERS[1], oidc_linked: true },
      { ...USERS[1], id: 3, name: 'Pending Guest', has_local_password: false },
      { ...USERS[1], id: 4, name: 'Inactive Guest', active: false },
    ])
    render(<PeoplePage programs={programs} groups={groups} />)
    const local = (await screen.findByText('Admin User')).closest('tr')!
    expect(within(local).getByText('Local')).toBeInTheDocument()
    expect(within(local).getByText('Must change password')).toBeInTheDocument()
    expect(within(local).getByRole('cell', { name: 'Admin User', exact: true })).toHaveTextContent(
      /^Admin User$/,
    )
    expect(
      within(local).getByRole('cell', { name: 'Local Must change password' }),
    ).toBeInTheDocument()
    const sso = screen.getByText('Test Student').closest('tr')!
    expect(within(sso).getByText('SSO')).toBeInTheDocument()
    const pending = screen.getByText('Pending Guest').closest('tr')!
    expect(within(pending).getByText('Invite pending')).toBeInTheDocument()
    const inactive = screen.getByText('Inactive Guest').closest('tr')!
    expect(within(inactive).getByText('Invite pending')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Copy password-setup link' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Sign-in' })).toBeInTheDocument()
    await actor.click(screen.getByRole('button', { name: 'Choose columns' }))
    const chooser = await screen.findByRole('dialog', { name: 'Choose people table columns' })
    await actor.click(within(chooser).getByRole('checkbox', { name: 'Sign-in' }))
    await actor.click(within(chooser).getByRole('button', { name: 'Done' }))
    await waitFor(() =>
      expect(screen.queryByRole('columnheader', { name: 'Sign-in' })).not.toBeInTheDocument(),
    )
    expect(screen.queryByText('Must change password')).not.toBeInTheDocument()
  })

  it('keeps an invite-created account after mint failure and retries from Edit Person without creating twice', async () => {
    const actor = userEvent.setup()
    const guest = { ...USERS[1], id: 9, name: 'Invited Guest', has_local_password: false }
    vi.mocked(createUser).mockResolvedValue(guest)
    vi.mocked(mintPasswordSetupLink)
      .mockRejectedValueOnce(new Error('Mint failed'))
      .mockResolvedValue({ setup_token: 'new-token', expires_at: '2030-01-02T12:00:00Z' })
    render(<PeoplePage programs={programs} groups={groups} />)
    await screen.findByText('Admin User')
    vi.mocked(fetchUsers).mockResolvedValue([...USERS, guest])
    await actor.click(screen.getByRole('button', { name: /Add Person/i }))
    await actor.click(screen.getByLabelText('Invite by link (user sets their own password)'))
    await actor.type(screen.getByLabelText('Full name'), guest.name)
    await actor.type(
      within(screen.getByRole('dialog', { name: 'Add Person' })).getByLabelText('Email'),
      guest.email,
    )
    await actor.click(screen.getByRole('button', { name: 'Add', exact: true }))
    expect(
      await screen.findByText('Could not create a setup link. Try again from Edit Person.'),
    ).toBeInTheDocument()
    expect(vi.mocked(createUser).mock.calls[0][0]).not.toHaveProperty('password')
    await actor.click(screen.getByRole('button', { name: 'Close', exact: true }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Password-setup link' })).not.toBeInTheDocument(),
    )
    await actor.click(await screen.findByText(guest.name))
    await actor.click(screen.getByRole('button', { name: 'Copy password-setup link' }))
    expect(await screen.findByLabelText('Setup URL')).toHaveValue(
      `${window.location.origin}/#password_setup=new-token`,
    )
    expect(createUser).toHaveBeenCalledOnce()
    expect(mintPasswordSetupLink).toHaveBeenCalledTimes(2)
  })

  it('changes a password by typing without automatic minting', async () => {
    const actor = userEvent.setup()
    const local = { ...USERS[1], has_local_password: true, must_change_password: true }
    vi.mocked(fetchUsers).mockResolvedValue([local])
    vi.mocked(updateUser).mockResolvedValue(local)
    render(<PeoplePage programs={programs} groups={groups} />)
    await actor.click(await screen.findByText(local.name))
    expect(screen.queryByRole('switch', { name: 'Reset password' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Clear password' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Copy password-setup link' })).toBeDisabled()
    await actor.type(screen.getByLabelText('Password (leave blank to keep)'), 'updated-password')
    expect(updateUser).not.toHaveBeenCalled()
    await actor.click(screen.getByRole('button', { name: 'Save', exact: true }))
    await waitFor(() => expect(updateUser).toHaveBeenCalledOnce())
    expect(updateUser).toHaveBeenCalledExactlyOnceWith(
      local.id,
      expect.objectContaining({ password: 'updated-password' }),
    )
    expect(mintPasswordSetupLink).not.toHaveBeenCalled()
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Edit Person' })).not.toBeInTheDocument(),
    )
    expect(screen.getByText('Local')).toBeInTheDocument()
  })

  beforeEach(() => {
    vi.resetAllMocks()
    localStorage.clear()
    localStorage.setItem('hriv_user', JSON.stringify({ id: 1 }))
    vi.mocked(fetchUsers).mockResolvedValue(USERS)
  })

  it('regenerates on save with null, automatically opens minting, and retries a mint failure from Edit Person', async () => {
    const actor = userEvent.setup()
    const local = {
      ...USERS[1],
      active: true,
      has_local_password: true,
      must_change_password: true,
    }
    const cleared = { ...local, has_local_password: false, must_change_password: false }
    vi.mocked(fetchUsers).mockResolvedValue([local])
    vi.mocked(updateUser).mockResolvedValue(cleared)
    vi.mocked(mintPasswordSetupLink)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue({ setup_token: 'replacement-token', expires_at: '2030-01-02T12:00:00Z' })
    render(<PeoplePage programs={programs} groups={groups} />)
    await actor.click(await screen.findByText(local.name))
    await actor.click(screen.getByRole('switch', { name: 'Regenerate password link' }))
    expect(updateUser).not.toHaveBeenCalled()
    expect(mintPasswordSetupLink).not.toHaveBeenCalled()
    vi.mocked(fetchUsers).mockResolvedValue([cleared])
    await actor.click(screen.getByRole('button', { name: 'Save', exact: true }))
    expect(
      await screen.findByText('Could not create a setup link. Try again from Edit Person.'),
    ).toBeInTheDocument()
    expect(updateUser).toHaveBeenCalledExactlyOnceWith(
      local.id,
      expect.objectContaining({ password: null }),
    )
    expect(vi.mocked(updateUser).mock.calls[0][1]).not.toHaveProperty('must_change_password')
    await actor.click(screen.getByRole('button', { name: 'Close', exact: true }))
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { name: 'Password-setup link' })).not.toBeInTheDocument(),
    )
    expect(screen.queryByText('Must change password')).not.toBeInTheDocument()
    expect(screen.getByText('Invite pending')).toBeInTheDocument()
    await actor.click(screen.getByText(local.name))
    const linkButton = screen.getByRole('button', { name: 'Copy password-setup link' })
    expect(linkButton).toBeEnabled()
    expect(
      screen.queryByRole('switch', { name: 'Regenerate password link' }),
    ).not.toBeInTheDocument()
    await actor.click(linkButton)
    expect(await screen.findByLabelText('Setup URL')).toHaveValue(
      `${window.location.origin}/#password_setup=replacement-token`,
    )
    expect(mintPasswordSetupLink).toHaveBeenCalledTimes(2)
  })

  afterEach(() => {
    localStorage.clear()
  })

  it('shows loading spinner then renders user table', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)
    expect(screen.getByRole('progressbar')).toBeInTheDocument()

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    expect(screen.getByText('admin@example.ca')).toBeInTheDocument()
    expect(screen.getByText('Test Student')).toBeInTheDocument()
    expect(fetchUsers).toHaveBeenCalledOnce()
  })

  it('shows "No people found" when list is empty', async () => {
    vi.mocked(fetchUsers).mockResolvedValue([])
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('No people found.')).toBeInTheDocument()
    })
  })

  it('renders Add Person button', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)
    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /add person/i })).toBeInTheDocument()
  })

  it('opens add modal when Add Person is clicked', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /add person/i }))
    expect(screen.getByRole('heading', { name: 'Add Person' })).toBeInTheDocument()
  })

  it('opens edit modal when a row is clicked', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByText('Admin User'))
    expect(screen.getByText('Edit Person')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Admin User')).toBeInTheDocument()
  })

  it('calls deleteUser after confirming in the confirmation dialog', async () => {
    const user = userEvent.setup()
    vi.mocked(deleteUser).mockResolvedValue()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Click table row Delete button — opens confirmation dialog
    const deleteButtons = screen.getAllByRole('button', { name: /delete/i })
    await user.click(deleteButtons[0])

    // Confirmation dialog appears
    expect(screen.getByText('Delete Person')).toBeInTheDocument()
    expect(screen.getByText(/This action cannot be undone/)).toBeInTheDocument()

    // Confirm deletion via dialog button
    const confirmBtn = screen.getByRole('button', { name: 'Delete' })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(deleteUser).toHaveBeenCalledWith(1, undefined)
    })
  })

  // Epic #2091 decision 21 — the ownership-transfer retry flow. The 409
  // keeps the dialog open with the affected collections and a required
  // picker; the retry carries reassign_to_user_id.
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

  async function pickTransferTarget(actor: ReturnType<typeof userEvent.setup>) {
    await actor.click(await screen.findByRole('combobox', { name: /transfer ownership to/i }))
    await actor.click(await screen.findByRole('option', { name: /Transfer Instructor/ }))
  }

  it('single delete blocked by reassign_required shows the picker and retries with the target', async () => {
    const actor = userEvent.setup()
    vi.mocked(deleteUser).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue()
    vi.mocked(fetchUsersPaged).mockResolvedValue({
      items: [TRANSFER_INSTRUCTOR, USERS[1]],
      total: 2,
    })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    await actor.click(screen.getAllByRole('button', { name: /delete/i })[0])
    const dialog = await screen.findByRole('dialog', { name: 'Delete Person' })

    // First confirm → 409: dialog stays open, picker renders the collection.
    await actor.click(within(dialog).getByRole('button', { name: 'Delete', exact: true }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    // The student is excluded — only active admins/instructors qualify.
    expect(within(dialog).getByRole('button', { name: 'Delete', exact: true })).toBeDisabled()

    await pickTransferTarget(actor)
    await actor.click(within(dialog).getByRole('button', { name: 'Delete', exact: true }))

    await waitFor(() => {
      expect(deleteUser).toHaveBeenCalledWith(1, TRANSFER_INSTRUCTOR.id)
    })
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete Person' })).not.toBeInTheDocument()
    })
  })

  it('bulk delete blocked by reassign_required retries with reassign_to_user_id', async () => {
    const actor = userEvent.setup()
    vi.mocked(bulkDeleteUsers).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue()
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    const checkboxes = screen.getAllByRole('checkbox')
    await actor.click(checkboxes[1])
    await actor.click(screen.getByText('Delete (1)'))
    const dialog = await screen.findByRole('dialog', { name: 'Delete Users' })

    await actor.click(within(dialog).getByRole('button', { name: /delete 1 user/i }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: /delete 1 user/i })).toBeDisabled()

    await pickTransferTarget(actor)
    await actor.click(within(dialog).getByRole('button', { name: /delete 1 user/i }))

    await waitFor(() => {
      expect(bulkDeleteUsers).toHaveBeenCalledWith({
        user_ids: [1],
        reassign_to_user_id: TRANSFER_INSTRUCTOR.id,
      })
    })
  })

  it('bulk role demotion blocked by reassign_required retries with reassign_to_user_id', async () => {
    const actor = userEvent.setup()
    vi.mocked(bulkUpdateUserRole).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue(USERS)
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    const checkboxes = screen.getAllByRole('checkbox')
    await actor.click(checkboxes[1])
    await actor.click(screen.getByText('Bulk Role (1)'))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Update Role' })

    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    // No snackbar error — the dialog itself carries the retry UX.
    expect(screen.queryByText('Failed to update roles. Please try again.')).not.toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()

    await pickTransferTarget(actor)
    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(bulkUpdateUserRole).toHaveBeenCalledWith(
        {
          user_ids: [1],
          role: 'student',
          reassign_to_user_id: TRANSFER_INSTRUCTOR.id,
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
    })
  })

  it('bulk deactivate blocked by reassign_required retries with reassign_to_user_id', async () => {
    const actor = userEvent.setup()
    vi.mocked(bulkUpdateUserActive).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue(USERS)
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    const checkboxes = screen.getAllByRole('checkbox')
    await actor.click(checkboxes[1])
    await actor.click(screen.getByText('Bulk Status (1)'))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Update Status' })

    // Flip to Inactive, then save.
    await actor.click(within(dialog).getByRole('combobox'))
    await actor.click(await screen.findByRole('option', { name: 'Inactive' }))
    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()

    await pickTransferTarget(actor)
    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(bulkUpdateUserActive).toHaveBeenCalledWith({
        user_ids: [1],
        active: false,
        reassign_to_user_id: TRANSFER_INSTRUCTOR.id,
      })
    })
  })

  // Reversing the lifecycle choice clears the conflict — the server
  // re-evaluates the revised request instead of demanding a target.
  it('switching bulk status back to Active clears the transfer requirement', async () => {
    const actor = userEvent.setup()
    vi.mocked(bulkUpdateUserActive).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue(USERS)
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    const checkboxes = screen.getAllByRole('checkbox')
    await actor.click(checkboxes[1])
    await actor.click(screen.getByText('Bulk Status (1)'))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Update Status' })

    await actor.click(within(dialog).getByRole('combobox'))
    await actor.click(await screen.findByRole('option', { name: 'Inactive' }))
    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()

    // Flip back to Active: picker clears, Save re-enables without a target.
    // The dialog now holds two comboboxes — the status Select is first.
    await actor.click(within(dialog).getAllByRole('combobox')[0])
    await actor.click(await screen.findByRole('option', { name: 'Active' }))
    await waitFor(() => {
      expect(within(dialog).queryByText('Histology Set')).not.toBeInTheDocument()
    })
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()

    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => {
      expect(bulkUpdateUserActive).toHaveBeenCalledWith({ user_ids: [1], active: true })
    })
  })

  it('switching the bulk role clears the transfer requirement', async () => {
    const actor = userEvent.setup()
    vi.mocked(bulkUpdateUserRole).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue(USERS)
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    const checkboxes = screen.getAllByRole('checkbox')
    await actor.click(checkboxes[1])
    await actor.click(screen.getByText('Bulk Role (1)'))
    const dialog = await screen.findByRole('dialog', { name: 'Bulk Update Role' })

    // Default target role is student (a demotion) → 409.
    await actor.click(within(dialog).getByRole('button', { name: 'Save' }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeDisabled()

    // Pick a non-demoting role: picker clears, Save re-enables.
    // The dialog now holds two comboboxes — the role Select is first.
    await actor.click(within(dialog).getAllByRole('combobox')[0])
    await actor.click(await screen.findByRole('option', { name: 'instructor' }))
    await waitFor(() => {
      expect(within(dialog).queryByText('Histology Set')).not.toBeInTheDocument()
    })
    expect(within(dialog).getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('cancelling a blocked delete clears the picker state', async () => {
    const actor = userEvent.setup()
    vi.mocked(deleteUser).mockRejectedValueOnce(REASSIGN_409).mockResolvedValue()
    vi.mocked(fetchUsersPaged).mockResolvedValue({ items: [TRANSFER_INSTRUCTOR], total: 1 })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    await actor.click(screen.getAllByRole('button', { name: /delete/i })[0])
    const dialog = await screen.findByRole('dialog', { name: 'Delete Person' })
    await actor.click(within(dialog).getByRole('button', { name: 'Delete', exact: true }))
    expect(await within(dialog).findByText('Histology Set')).toBeInTheDocument()

    await actor.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Delete Person' })).not.toBeInTheDocument()
    })
    expect(deleteUser).toHaveBeenCalledTimes(1)
  })

  it('shows bulk action buttons when users are selected', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    expect(screen.getByText('Bulk Programs (1)')).toBeInTheDocument()
    expect(screen.getByText('Bulk Role (1)')).toBeInTheDocument()
    expect(screen.getByText('Delete (1)')).toBeInTheDocument()
  })

  it('displays program names as chips', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getAllByText('Medical Lab').length).toBeGreaterThan(0)
    })

    // Program name rendered as a chip in the student's table row
    const studentRow = screen.getByText('Test Student').closest('tr')
    expect(studentRow).not.toBeNull()
    expect(
      within(studentRow as HTMLElement)
        .getByText('Medical Lab')
        .closest('[data-testid="program-chip"]'),
    ).toBeInTheDocument()
  })

  it('shows the configured default visible columns', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Role' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Status' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Program' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Groups' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Last Accessed' })).toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'ID' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Created' })).not.toBeInTheDocument()
  })

  it('displays last accessed date when available', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Admin user has last_access set
    expect(screen.getByText('2/15/2026')).toBeInTheDocument()
  })

  it('renders sortable column headers', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Email' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Role' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Program' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Last Accessed' })).toBeInTheDocument()
  })

  it('can hide the Groups column and persists that choice between renders', async () => {
    const user = userEvent.setup()
    const { unmount } = render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).getByRole('button', { name: 'Group' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Groups' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose people table columns' })
    await user.click(within(dialog).getByRole('checkbox', { name: 'Groups' }))
    await user.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => {
      expect(
        screen.queryByRole('dialog', { name: 'Choose people table columns' }),
      ).not.toBeInTheDocument()
    })

    expect(screen.queryByRole('columnheader', { name: 'Groups' })).not.toBeInTheDocument()
    expect(within(filterBar).queryByRole('button', { name: 'Group' })).not.toBeInTheDocument()

    unmount()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    expect(screen.queryByRole('columnheader', { name: 'Groups' })).not.toBeInTheDocument()
  })

  it('renders headers and row cells in the persisted column order', async () => {
    localStorage.setItem(
      'hrivpref:table-column-order:people:user:1',
      JSON.stringify([
        'email',
        'name',
        'role',
        'active',
        'program',
        'group',
        'last_access',
        'id',
        'created_at',
      ]),
    )
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const headerNames = screen.getAllByRole('columnheader').map((cell) => cell.textContent ?? '')
    expect(headerNames.indexOf('Email')).toBeLessThan(headerNames.indexOf('Name'))

    const row = screen.getByText('Admin User').closest('tr')!
    const cellTexts = within(row)
      .getAllByRole('cell')
      .map((cell) => cell.textContent ?? '')
    expect(cellTexts.indexOf('admin@example.ca')).toBeLessThan(
      cellTexts.findIndex((text) => text.startsWith('Admin User')),
    )
  })

  it('lists column chooser options in the persisted column order', async () => {
    const user = userEvent.setup()
    localStorage.setItem(
      'hrivpref:table-column-order:people:user:1',
      JSON.stringify([
        'group',
        'program',
        'id',
        'name',
        'email',
        'role',
        'active',
        'last_access',
        'created_at',
      ]),
    )
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Choose columns' }))
    const dialog = await screen.findByRole('dialog', { name: 'Choose people table columns' })
    const checkboxNames = within(dialog)
      .getAllByRole('checkbox')
      .map((checkbox) => checkbox.closest('label')?.textContent?.trim() ?? '')
    expect(checkboxNames.slice(0, 2)).toEqual(['Groups', 'Program'])
    expect(checkboxNames.indexOf('ID')).toBeLessThan(checkboxNames.indexOf('Name'))
  })

  it('opens bulk role dialog and calls API', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateUserRole).mockResolvedValue(USERS)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Select first user
    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    // Open bulk role dialog
    await user.click(screen.getByText('Bulk Role (1)'))
    expect(screen.getByText('Bulk Update Role')).toBeInTheDocument()

    // Submit with default role (student)
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(bulkUpdateUserRole).toHaveBeenCalledWith(
        {
          user_ids: [1],
          role: 'student',
        },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
      )
    })
  })

  it('opens bulk status dialog and calls API', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateUserActive).mockResolvedValue(USERS)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Status (1)'))
    expect(screen.getByText('Bulk Update Status')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(bulkUpdateUserActive).toHaveBeenCalledWith({
        user_ids: [1],
        active: true,
      })
    })
  })

  it('locks bulk status dialog while save is pending', async () => {
    const user = userEvent.setup()
    let resolveSave: ((value: typeof USERS) => void) | null = null
    vi.mocked(bulkUpdateUserActive).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        }),
    )
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])
    await user.click(screen.getByText('Bulk Status (1)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('button', { name: 'Saving...' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    expect(screen.getByRole('combobox')).toHaveAttribute('aria-disabled', 'true')

    await act(async () => {
      resolveSave?.(USERS)
    })

    await waitFor(() => {
      expect(screen.queryByText('Bulk Update Status')).not.toBeInTheDocument()
    })
  })

  it('re-enables bulk status dialog controls when save fails', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateUserActive).mockRejectedValueOnce(new ApiError(500, 'boom'))
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])
    await user.click(screen.getByText('Bulk Status (1)'))
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByText('Failed to update status. Please try again.')).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    expect(screen.getByRole('combobox')).not.toHaveAttribute('aria-disabled', 'true')
  })

  it('opens bulk delete confirmation and calls API', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkDeleteUsers).mockResolvedValue()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Select first user
    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    // Open bulk delete dialog
    await user.click(screen.getByText('Delete (1)'))
    expect(screen.getByText('Delete Users')).toBeInTheDocument()

    // Confirm delete
    await user.click(screen.getByRole('button', { name: /delete 1 user/i }))

    await waitFor(() => {
      expect(bulkDeleteUsers).toHaveBeenCalledWith({
        user_ids: [1],
      })
    })
  })

  it('renders pagination controls', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // MUI TablePagination renders rows per page text
    expect(screen.getByText('Rows per page:')).toBeInTheDocument()
  })

  it('opens edit modal automatically when initialEditUserId is provided', async () => {
    const handleEditHandled = vi.fn()
    render(
      <PeoplePage
        programs={programs}
        groups={groups}
        initialEditUserId={2}
        onEditUserHandled={handleEditHandled}
      />,
    )

    await waitFor(() => {
      expect(screen.getByText('Edit Person')).toBeInTheDocument()
    })
    expect(screen.getByDisplayValue('Test Student')).toBeInTheDocument()
    expect(handleEditHandled).toHaveBeenCalled()
  })

  it('does not open edit modal when initialEditUserId is null', async () => {
    render(<PeoplePage programs={programs} groups={groups} initialEditUserId={null} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    expect(screen.queryByText('Edit Person')).not.toBeInTheDocument()
  })

  it('renders a persistent filter bar with the recommended heading', async () => {
    render(<PeoplePage programs={programs} groups={groups} initialEditUserId={null} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    expect(within(filterBar).getByRole('button', { name: 'Name' })).toBeInTheDocument()
    expect(within(filterBar).getByRole('button', { name: 'Email' })).toBeInTheDocument()
  })

  it('sorts by name column when header is clicked', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Default sort is name asc: Admin User then Test Student
    const rows = screen.getAllByRole('row')
    const firstDataRow = rows[1] // skip header
    expect(within(firstDataRow).getByText('Admin User')).toBeInTheDocument()

    // Click Name header again to toggle to desc
    await user.click(within(screen.getByRole('columnheader', { name: 'Name' })).getByRole('button'))

    const rowsAfter = screen.getAllByRole('row')
    const firstDataRowAfter = rowsAfter[1]
    expect(within(firstDataRowAfter).getByText('Test Student')).toBeInTheDocument()
  })

  it('sorts by email column when header is clicked', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(
      within(screen.getByRole('columnheader', { name: 'Email' })).getByRole('button'),
    )

    const rows = screen.getAllByRole('row')
    const firstDataRow = rows[1]
    expect(within(firstDataRow).getByText('admin@example.ca')).toBeInTheDocument()
  })

  it('filters users by name when filter text is entered', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Search name'), 'Student')
    await user.click(nameFilterButton)

    // Only Test Student should be visible
    expect(screen.queryByRole('cell', { name: /^Admin User/ })).not.toBeInTheDocument()
    expect(screen.getByRole('cell', { name: /^Student Test Student/ })).toBeInTheDocument()
  })

  it('matches comma-separated name filters with AND semantics', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Search name'), 'Admin, User')
    await user.click(nameFilterButton)

    expect(screen.getByRole('cell', { name: /^Admin User/ })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: /^Student Test Student/ })).not.toBeInTheDocument()
    expect(within(filterBar).getByText('Name: Admin')).toBeInTheDocument()
    expect(within(filterBar).getByText('Name: User')).toBeInTheDocument()
    expect(within(filterBar).queryByText('Name: Admin, User')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 people')).toBeInTheDocument()
  })

  it('uses additive checkbox role filters and shows the filtered result total', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Role' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'student' }))

    expect(screen.getByRole('cell', { name: /^Student Test Student/ })).toBeInTheDocument()
    expect(screen.queryByRole('cell', { name: /^Admin User/ })).not.toBeInTheDocument()
    expect(screen.queryByText('0 of 2 people')).not.toBeInTheDocument()
    expect(screen.getByText('1 of 2 people')).toBeInTheDocument()
  })

  it('resets to the first page when the role filter changes', async () => {
    const user = userEvent.setup()
    vi.mocked(fetchUsers).mockResolvedValue([
      USERS[0],
      ...Array.from({ length: 5 }, (_, index) => ({
        id: index + 2,
        name: `Student ${index + 1}`,
        email: `student${index + 1}@example.ca`,
        role: 'student',
        program_ids: [1],
        program_names: ['Medical Lab'],
        group_ids: [7],
        group_names: ['Lab A2'],
        last_access: null,
        metadata_extra: null,
        created_at: '2026-01-01T00:00:00Z',
        updated_at: '2026-01-01T00:00:00Z',
      })),
    ])
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByLabelText('Rows per page:'))
    await user.click(screen.getByRole('option', { name: '5' }))
    await user.click(screen.getByLabelText('Go to next page'))

    await waitFor(() => {
      expect(screen.getByText('6–6 of 6')).toBeInTheDocument()
      expect(screen.getByText('Student 5')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    await user.click(within(filterBar).getByRole('button', { name: 'Role' }))
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'admin' }))

    await waitFor(() => {
      expect(screen.getByText('1–1 of 1')).toBeInTheDocument()
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
  })

  it('shows an in-table no-match message when filters exclude all people', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Search name'), 'Nobody')

    expect(screen.getByText('No people match the selected filters.')).toBeInTheDocument()
    expect(screen.getByText('0 of 2 people')).toBeInTheDocument()
  })

  it('clears filters when clear button is clicked', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const filterBar = screen.getByRole('region', { name: 'Filter by' })
    const nameFilterButton = within(filterBar).getByRole('button', { name: 'Name' })
    await user.click(nameFilterButton)
    await user.type(screen.getByPlaceholderText('Search name'), 'Student')
    await user.click(nameFilterButton)

    expect(screen.queryByText('Admin User')).not.toBeInTheDocument()

    await user.click(within(filterBar).getByRole('button', { name: 'Clear all' }))

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })
    expect(screen.getByText('Test Student')).toBeInTheDocument()
  })

  it('opens bulk programs dialog and calls API', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateUserProgram).mockResolvedValue(USERS)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Select first user
    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    // Open bulk programs dialog
    await user.click(screen.getByText('Bulk Programs (1)'))
    expect(screen.getByText('Bulk Edit Programs')).toBeInTheDocument()
  })

  it('select-all checkbox selects all page users', async () => {
    const user = userEvent.setup()
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Click select-all (first checkbox)
    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[0])

    // Bulk action buttons should show count for all users
    expect(screen.getByText('Delete (2)')).toBeInTheDocument()
  })

  it('creates a new user when Add Person is submitted', async () => {
    const user = userEvent.setup()
    vi.mocked(createUser).mockResolvedValue({
      ...USERS[0],
      id: 99,
      name: 'New Person',
      email: 'new@example.ca',
      role: 'student',
    })
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: /add person/i }))
    const dialog = screen.getByRole('dialog', { name: 'Add Person' })
    expect(dialog).toBeInTheDocument()

    // Fill in required fields
    const nameInput = within(dialog).getByLabelText('Full name')
    const emailInput = within(dialog).getByLabelText('Email')
    const passwordInput = within(dialog).getByLabelText('Password')

    await user.type(nameInput, 'New Person')
    await user.type(emailInput, 'new@example.ca')
    await user.type(passwordInput, 'secret123')

    await user.click(within(dialog).getByRole('button', { name: /^add$/i }))

    await waitFor(() => {
      expect(createUser).toHaveBeenCalledTimes(1)
    })
  })

  it('updates an existing user when Edit Person is submitted', async () => {
    const user = userEvent.setup()
    vi.mocked(updateUser).mockResolvedValue(USERS[0])
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Click row to open edit
    await user.click(screen.getByText('Admin User'))
    expect(screen.getByText('Edit Person')).toBeInTheDocument()

    // Modify name
    const nameInput = screen.getByDisplayValue('Admin User')
    await user.clear(nameInput)
    await user.type(nameInput, 'Updated Admin')

    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(updateUser).toHaveBeenCalledTimes(1)
    })
  })

  it('keeps the people table visible while refetching after an edit save', async () => {
    const user = userEvent.setup()
    const refreshedUsers = [
      {
        ...USERS[0],
        name: 'Updated Admin',
      },
      USERS[1],
    ]
    const refreshRequest = createDeferred<typeof refreshedUsers>()

    vi.mocked(fetchUsers)
      .mockResolvedValueOnce(USERS)
      .mockImplementationOnce(() => refreshRequest.promise)
    vi.mocked(updateUser).mockResolvedValue(refreshedUsers[0])

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    await user.click(screen.getByText('Admin User'))
    const nameInput = screen.getByDisplayValue('Admin User')
    await user.clear(nameInput)
    await user.type(nameInput, 'Updated Admin')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(updateUser).toHaveBeenCalledTimes(1)
    })

    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Edit Person' })).not.toBeInTheDocument()
    })
    expect(screen.getByText('Admin User')).toBeInTheDocument()
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()

    refreshRequest.resolve(refreshedUsers)

    await waitFor(() => {
      expect(screen.getByText('Updated Admin')).toBeInTheDocument()
    })
  })

  it('displays group names as chips', async () => {
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Test Student')).toBeInTheDocument()
    })

    const studentRow = screen.getByText('Test Student').closest('tr')
    expect(studentRow).not.toBeNull()
    expect(within(studentRow as HTMLElement).getByText('Lab A2')).toBeInTheDocument()
    expect(
      within(studentRow as HTMLElement)
        .getByText('Lab A2')
        .closest('[data-testid="group-chip"]'),
    ).toBeInTheDocument()
  })

  it('renders inactive status chips', async () => {
    vi.mocked(fetchUsers).mockResolvedValueOnce([
      USERS[0],
      {
        ...USERS[1],
        active: false,
      },
    ])
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Test Student')).toBeInTheDocument()
    })

    const studentRow = screen.getByText('Test Student').closest('tr')
    expect(studentRow).not.toBeNull()
    expect(within(studentRow as HTMLElement).getByText('Inactive')).toBeInTheDocument()
  })

  it('opens bulk groups dialog and calls addGroupMembersBulk', async () => {
    const user = userEvent.setup()
    const apiGroup: ApiGroup = {
      id: 7,
      name: 'Lab A2',
      description: null,
      created_by_user_id: null,
      member_ids: [1, 2],
      instructor_ids: [],
      created_at: '',
      updated_at: '',
    }
    vi.mocked(addGroupMembersBulk).mockResolvedValue(apiGroup)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    // Select first user
    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    // Open bulk groups dialog
    await user.click(screen.getByText('Bulk Groups (1)'))
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()

    // Select group and save
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Lab A2' }))
    // Close the dropdown
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Add to Groups' }))

    expect(addGroupMembersBulk).toHaveBeenCalledWith(7, [1])
  })

  it('keeps bulk groups dialog open and shows an error when the save fails', async () => {
    const user = userEvent.setup()
    vi.mocked(addGroupMembersBulk).mockRejectedValue(new ApiError(422, 'Group add failed'))
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Groups (1)'))
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()

    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Lab A2' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Add to Groups' }))

    await waitFor(() => {
      expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()
      expect(screen.getByText(/Failed to add 1 person to 1 of 1 group/i)).toBeInTheDocument()
      expect(screen.getByText(/Group add failed/i)).toBeInTheDocument()
    })
  })

  it('prunes succeeded groups and aggregates distinct failure reasons on partial failure', async () => {
    const user = userEvent.setup()
    const apiGroup: ApiGroup = {
      id: 7,
      name: 'Lab A2',
      description: null,
      created_by_user_id: null,
      member_ids: [1],
      instructor_ids: [],
      created_at: '',
      updated_at: '',
    }
    vi.mocked(addGroupMembersBulk).mockImplementation((groupId: number) =>
      groupId === 7
        ? Promise.resolve(apiGroup)
        : Promise.reject(new ApiError(422, 'Lab B1 add failed')),
    )
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Groups (1)'))
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()

    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Lab A2' }))
    await user.click(screen.getByRole('option', { name: 'Lab B1' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Add to Groups' }))

    await waitFor(() => {
      expect(
        screen.getByText(/Added to 1 group, but failed to add 1 person to 1 of 2 groups/i),
      ).toBeInTheDocument()
      expect(screen.getByText(/Lab B1 add failed/i)).toBeInTheDocument()
    })

    // Succeeded group is pruned from the selection; only the failed one remains
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Lab B1')).toBeInTheDocument()
    expect(within(dialog).queryByText('Lab A2')).not.toBeInTheDocument()
  })

  it('does not clobber page state from a stale bulk group save after the dialog is closed', async () => {
    const user = userEvent.setup()
    const { promise, resolve } = createDeferred<ApiGroup>()
    vi.mocked(addGroupMembersBulk).mockReturnValue(promise)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Groups (1)'))
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()

    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Lab A2' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Add to Groups' }))

    // Close the dialog while the request is still in flight.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByText('Bulk Add to Groups')).not.toBeInTheDocument()
    })

    // Resolve the abandoned request.
    const apiGroup: ApiGroup = {
      id: 7,
      name: 'Lab A2',
      description: null,
      created_by_user_id: null,
      member_ids: [1, 2],
      instructor_ids: [],
      created_at: '',
      updated_at: '',
    }
    await act(async () => {
      resolve(apiGroup)
    })

    // The stale success must not surface a snackbar or reopen the dialog.
    expect(screen.queryByText('Bulk Add to Groups')).not.toBeInTheDocument()
    expect(screen.queryByText('Added to group(s).')).not.toBeInTheDocument()
  })

  it('does not close a reopened bulk group dialog or clear a new selection when a stale save settles', async () => {
    const user = userEvent.setup()
    const { promise, resolve } = createDeferred<ApiGroup>()
    vi.mocked(addGroupMembersBulk).mockReturnValue(promise)
    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Groups (1)'))
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Lab A2' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: 'Add to Groups' }))

    // Dismiss the dialog while the request is still in flight.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByText('Bulk Add to Groups')).not.toBeInTheDocument()
    })

    // Make a new selection and reopen the dialog.
    await user.click(checkboxes[2])
    await user.click(screen.getByText('Bulk Groups (2)'))
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()

    // Settle the abandoned request.
    const apiGroup: ApiGroup = {
      id: 7,
      name: 'Lab A2',
      description: null,
      created_by_user_id: null,
      member_ids: [1, 2],
      instructor_ids: [],
      created_at: '',
      updated_at: '',
    }
    await act(async () => {
      resolve(apiGroup)
    })

    // The stale save must not close the reopened dialog, clear the new
    // selection, or surface a snackbar for the abandoned submission.
    expect(screen.getByText('Bulk Add to Groups')).toBeInTheDocument()
    expect(screen.queryByText('Added to group(s).')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Bulk Groups (2)')).toBeInTheDocument()
  })

  it('does not overwrite newer user data when overlapping loadData fetches resolve in reverse order', async () => {
    const user = userEvent.setup()
    const { promise: p1, resolve: resolveP1 } = createDeferred<ApiUser[]>()
    const { promise: p2, resolve: resolveP2 } = createDeferred<ApiUser[]>()

    vi.mocked(fetchUsers)
      .mockResolvedValueOnce(USERS)
      .mockImplementationOnce(() => p1)
      .mockImplementationOnce(() => p2)
    vi.mocked(bulkDeleteUsers).mockResolvedValue(undefined)
    vi.mocked(bulkUpdateUserProgram).mockResolvedValue(USERS)

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')

    // First action starts a loadData fetch that will resolve later.
    await user.click(checkboxes[1])
    await user.click(screen.getByText('Delete (1)'))
    await user.click(screen.getByRole('button', { name: /delete 1 user/i }))

    // While that fetch is in flight, select the user and trigger a second loadData.
    await user.click(checkboxes[1])
    await user.click(screen.getByText('Bulk Programs (1)'))
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Medical Lab' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /save/i }))

    // Resolve the newer fetch first, then the older one.
    await act(async () => {
      resolveP2(USERS_B)
    })
    await waitFor(() => {
      expect(screen.getByText('B User')).toBeInTheDocument()
    })
    expect(screen.queryByText('A User')).not.toBeInTheDocument()

    await act(async () => {
      resolveP1(USERS_A)
    })
    await act(async () => {})
    expect(screen.getByText('B User')).toBeInTheDocument()
    expect(screen.queryByText('A User')).not.toBeInTheDocument()
  })

  it('does not clobber state when the bulk program dialog is closed while saving', async () => {
    const user = userEvent.setup()
    const { promise, resolve } = createDeferred<ApiUser[]>()
    vi.mocked(bulkUpdateUserProgram).mockReturnValue(promise)

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Programs (1)'))
    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Medical Lab' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /save/i }))

    // Close the dialog while the request is still in flight.
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => {
      expect(screen.queryByText('Bulk Edit Programs')).not.toBeInTheDocument()
    })

    await act(async () => {
      resolve(USERS_A)
    })
    await act(async () => {})

    expect(screen.queryByText('Bulk Edit Programs')).not.toBeInTheDocument()
    expect(screen.queryByText('Programs updated.')).not.toBeInTheDocument()
    expect(screen.getByText('Bulk Programs (1)')).toBeInTheDocument()
    expect(fetchUsers).toHaveBeenCalledOnce()
  })

  it('does not clobber state when the bulk role dialog is closed while saving', async () => {
    const user = userEvent.setup()
    const { promise, resolve } = createDeferred<typeof USERS>()
    vi.mocked(bulkUpdateUserRole).mockReturnValue(promise)

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Role (1)'))
    await user.click(screen.getByRole('button', { name: /save/i }))

    // Close the dialog while the request is still in flight.
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    await waitFor(() => {
      expect(screen.queryByText('Bulk Update Role')).not.toBeInTheDocument()
    })

    await act(async () => {
      resolve(USERS_A as typeof USERS)
    })
    await act(async () => {})

    expect(screen.queryByText('Bulk Update Role')).not.toBeInTheDocument()
    expect(screen.queryByText('Roles updated.')).not.toBeInTheDocument()
    expect(screen.getByText('Bulk Role (1)')).toBeInTheDocument()
    expect(fetchUsers).toHaveBeenCalledOnce()
  })

  it('ignores a stale bulk role request superseded by a newer save', async () => {
    const user = userEvent.setup()
    const { promise: p1, resolve: resolveP1 } = createDeferred<typeof USERS>()
    const { promise: p2, resolve: resolveP2 } = createDeferred<typeof USERS>()

    vi.mocked(bulkUpdateUserRole).mockReturnValueOnce(p1).mockReturnValueOnce(p2)
    vi.mocked(fetchUsers)
      .mockResolvedValueOnce(USERS)
      .mockResolvedValueOnce(USERS_B as typeof USERS)

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Role (1)'))

    // Trigger two saves without waiting for the first to finish.
    await user.click(screen.getByRole('button', { name: /save/i }))
    await user.click(screen.getByRole('button', { name: /save/i }))

    // Resolve the newer request first.
    await act(async () => {
      resolveP2(USERS_B as typeof USERS)
    })
    await waitFor(() => {
      expect(screen.getByText('B User')).toBeInTheDocument()
    })
    expect(screen.queryByText('A User')).not.toBeInTheDocument()

    // Resolve the stale older request; it must not overwrite the newer result.
    await act(async () => {
      resolveP1(USERS_A as typeof USERS)
    })
    await act(async () => {})
    expect(screen.getByText('B User')).toBeInTheDocument()
    expect(screen.queryByText('A User')).not.toBeInTheDocument()
  })

  it('keeps the bulk program dialog open and shows an error when the refresh fails', async () => {
    const user = userEvent.setup()
    vi.mocked(bulkUpdateUserProgram).mockResolvedValue(USERS)
    vi.mocked(fetchUsers)
      .mockResolvedValueOnce(USERS)
      .mockRejectedValueOnce(new ApiError(500, 'Refresh failed'))

    render(<PeoplePage programs={programs} groups={groups} />)

    await waitFor(() => {
      expect(screen.getByText('Admin User')).toBeInTheDocument()
    })

    const checkboxes = screen.getAllByRole('checkbox')
    await user.click(checkboxes[1])

    await user.click(screen.getByText('Bulk Programs (1)'))
    expect(screen.getByText('Bulk Edit Programs')).toBeInTheDocument()

    await user.click(screen.getByRole('combobox'))
    await user.click(screen.getByRole('option', { name: 'Medical Lab' }))
    await user.keyboard('{Escape}')
    await user.click(screen.getByRole('button', { name: /save/i }))

    await waitFor(() => {
      expect(screen.getByText('Bulk Edit Programs')).toBeInTheDocument()
      expect(screen.getByText('Failed to update programs. Please try again.')).toBeInTheDocument()
    })
  })

  describe('"You" chip (#1651)', () => {
    it('marks only the signed-in user’s row', async () => {
      render(<PeoplePage programs={programs} groups={groups} currentUserId={2} />)

      await waitFor(() => {
        expect(screen.getByText('Test Student')).toBeInTheDocument()
      })
      const chips = screen.getAllByTestId('people-you-chip')
      expect(chips).toHaveLength(1)
      expect(screen.getByText('Test Student').closest('tr')).toContainElement(chips[0])
      expect(chips[0]).toHaveTextContent('You')
    })

    it('renders no chip without a current user', async () => {
      render(<PeoplePage programs={programs} groups={groups} />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })
      expect(screen.queryByTestId('people-you-chip')).not.toBeInTheDocument()
    })

    it('renders no chip when the current user is not in the list', async () => {
      render(<PeoplePage programs={programs} groups={groups} currentUserId={99} />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })
      expect(screen.queryByTestId('people-you-chip')).not.toBeInTheDocument()
    })

    it('shows the chip in readOnly mode too', async () => {
      render(<PeoplePage programs={programs} groups={groups} readOnly currentUserId={1} />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })
      const chip = screen.getByTestId('people-you-chip')
      expect(screen.getByText('Admin User').closest('tr')).toContainElement(chip)
    })
  })

  describe('readOnly mode (staff)', () => {
    it('renders the user table read-only for staff', async () => {
      render(<PeoplePage programs={programs} groups={groups} readOnly />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })
      expect(screen.getByText('Test Student')).toBeInTheDocument()
      expect(fetchUsers).toHaveBeenCalledOnce()
    })

    it('hides all mutation controls in readOnly mode', async () => {
      render(<PeoplePage programs={programs} groups={groups} readOnly />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })

      // No Add Person, no row Delete buttons, no selection checkboxes.
      expect(screen.queryByRole('button', { name: /add person/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument()
      expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
      // No Actions column header.
      expect(screen.queryByText('Actions')).not.toBeInTheDocument()
    })

    it('does not open the edit modal on row click in readOnly mode', async () => {
      const user = userEvent.setup()
      render(<PeoplePage programs={programs} groups={groups} readOnly />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })

      await user.click(screen.getByText('Admin User'))
      expect(screen.queryByText('Edit Person')).not.toBeInTheDocument()
    })

    it('ignores initialEditUserId in readOnly mode', async () => {
      render(<PeoplePage programs={programs} groups={groups} readOnly initialEditUserId={2} />)

      await waitFor(() => {
        expect(screen.getByText('Test Student')).toBeInTheDocument()
      })
      expect(screen.queryByText('Edit Person')).not.toBeInTheDocument()
    })

    it('still offers filtering in readOnly mode', async () => {
      render(<PeoplePage programs={programs} groups={groups} readOnly />)

      await waitFor(() => {
        expect(screen.getByText('Admin User')).toBeInTheDocument()
      })
      // Filter popovers remain available for read-only browsing.
      const filterBar = screen.getByLabelText('Filter by')
      expect(within(filterBar).getByRole('button', { name: 'Role' })).toBeInTheDocument()
    })
  })
})
