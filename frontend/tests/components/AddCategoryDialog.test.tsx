/**
 * Unit tests for the AddCategoryDialog component.
 *
 * Covers:
 * 1. Renders dialog title with parent label or default
 * 2. Clicking "Create" calls onAdd and onClose with trimmed label
 * 3. Pressing Enter calls onAdd and onClose with trimmed label
 * 4. Pressing Enter does not propagate the keydown event
 * 5. Empty input prevents submission via Create button (disabled)
 * 6. Empty input prevents submission via Enter key
 * 7. Clicking "Cancel" calls onClose without calling onAdd
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthContext } from '../../src/authContextValue'
import type { AuthContextValue } from '../../src/authContextValue'
import AddCategoryDialog from '../../src/components/AddCategoryDialog'
import { ApiError } from '../../src/api'

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

// The "Visible to" ladder gates Restricted and Hidden behind curator roles
// (#1982), and category creation is curator-only upstream — run every render
// as an admin unless a test supplies its own auth.
const adminAuth = {
  currentUser: {
    id: 1,
    name: 'Admin',
    email: 'admin@example.com',
    role: 'admin',
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
  },
  users: [],
  loading: false,
  login: vi.fn(),
  logout: vi.fn(),
  addUser: vi.fn(),
  deleteUser: vi.fn(),
  refreshUsers: vi.fn(),
  canManageUsers: true,
  canEditContent: true,
  canViewPeople: true,
  oidcError: null,
  clearOidcError: vi.fn(),
} as unknown as AuthContextValue

function renderDialog(
  props: Partial<Parameters<typeof AddCategoryDialog>[0]> = {},
  authValue: AuthContextValue | null = adminAuth,
) {
  const onClose = props.onClose ?? vi.fn()
  const onAdd = props.onAdd ?? vi.fn()
  const dialog = (
    <AddCategoryDialog
      open={true}
      onClose={onClose}
      onAdd={onAdd}
      parentLabel={props.parentLabel}
      ancestorHidden={props.ancestorHidden}
      siblingNames={props.siblingNames}
      programs={props.programs}
      inheritedProgramIds={props.inheritedProgramIds}
      groups={props.groups}
      inheritedGroupIds={props.inheritedGroupIds}
    />
  )
  const result = render(
    authValue ? <AuthContext.Provider value={authValue}>{dialog}</AuthContext.Provider> : dialog,
  )
  return { ...result, onClose, onAdd }
}

const GROUPS = [
  {
    id: 10,
    name: 'Cohort A',
    description: null,
    createdByUserId: 1,
    memberIds: [],
    instructorIds: [1],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 11,
    name: 'Cohort B',
    description: null,
    createdByUserId: 1,
    memberIds: [],
    instructorIds: [1],
    createdAt: '',
    updatedAt: '',
  },
]

function getCategoryInput() {
  return screen.getByLabelText('Category name')
}

function getCreateButton() {
  return screen.getByRole('button', { name: 'Create' })
}

function getCancelButton() {
  return screen.getByRole('button', { name: 'Cancel' })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('AddCategoryDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  // --- Rendering ---

  it('renders the dialog title with parent label', () => {
    renderDialog({ parentLabel: 'Panoramas' })
    expect(screen.getByText('New Category in Panoramas')).toBeInTheDocument()
  })

  it('renders default title when no parent label', () => {
    renderDialog()
    expect(screen.getByText('New Category')).toBeInTheDocument()
  })

  // --- Create button ---

  it('calls onAdd and onClose when Create button is clicked', async () => {
    const user = userEvent.setup()
    const { onAdd, onClose } = renderDialog()

    await user.type(getCategoryInput(), '  Histology  ')
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Histology', [], [], undefined)
    expect(onClose).toHaveBeenCalled()
  })

  it('shows the backend detail on 409 duplicate-name conflict', async () => {
    const user = userEvent.setup()
    const onAdd = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, 'A category with this name already exists at this level'),
      )

    renderDialog({ onAdd })

    await user.type(getCategoryInput(), 'Duplicate')
    await user.click(getCreateButton())

    await waitFor(() => {
      expect(
        screen.getByText('A category with this name already exists at this level'),
      ).toBeInTheDocument()
    })
  })

  it('shows generic error for non-409 failures', async () => {
    const user = userEvent.setup()
    const onAdd = vi.fn().mockRejectedValue(new Error('Server error'))

    renderDialog({ onAdd })

    await user.type(getCategoryInput(), 'Histology')
    await user.click(getCreateButton())

    await waitFor(() => {
      expect(screen.getByText('Failed to add category.')).toBeInTheDocument()
    })
  })

  it('disables Create button when input is empty', () => {
    renderDialog()
    expect(getCreateButton()).toBeDisabled()
  })

  // --- Enter key ---

  it('calls onAdd and onClose when Enter is pressed', async () => {
    const user = userEvent.setup()
    const { onAdd, onClose } = renderDialog()

    await user.type(getCategoryInput(), 'Pathology')
    await user.keyboard('{Enter}')

    expect(onAdd).toHaveBeenCalledWith('Pathology', [], [], undefined)
    expect(onClose).toHaveBeenCalled()
  })

  it('does not call onAdd when Enter is pressed with empty input', async () => {
    const user = userEvent.setup()
    const { onAdd, onClose } = renderDialog()

    getCategoryInput().focus()
    await user.keyboard('{Enter}')

    expect(onAdd).not.toHaveBeenCalled()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('prevents Enter keydown event from propagating', async () => {
    const user = userEvent.setup()
    const outerKeyDown = vi.fn()
    const onAdd = vi.fn()
    const onClose = vi.fn()

    const { container } = render(
      <div onKeyDown={outerKeyDown}>
        <AddCategoryDialog open={true} onClose={onClose} onAdd={onAdd} parentLabel={undefined} />
      </div>,
    )

    const input = screen.getByLabelText('Category name')
    await user.type(input, 'Test')
    await user.keyboard('{Enter}')

    expect(onAdd).toHaveBeenCalledWith('Test', [], [], undefined)
    // The outer div should NOT receive the Enter keydown thanks to stopPropagation
    const enterEvents = outerKeyDown.mock.calls.filter(
      (call: [KeyboardEvent]) => call[0].key === 'Enter',
    )
    expect(enterEvents).toHaveLength(0)

    container.remove()
  })

  // --- Pre-populate parent program restrictions (#1982 "Visible to" ladder) ---

  it('defaults to Restricted with inherited programs pre-selected', async () => {
    const programs = [
      { id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Dental', oidc_group: null, created_at: '', updated_at: '' },
      { id: 3, name: 'Radiology', oidc_group: null, created_at: '', updated_at: '' },
    ]
    renderDialog({ programs, inheritedProgramIds: [1, 3] })

    expect(screen.getByRole('radio', { name: /restricted/i })).toBeChecked()
    // Inherited programs should be pre-selected (filled chips)
    const nursingChip = screen.getByText('Nursing')
    const radiologyChip = screen.getByText('Radiology')
    expect(nursingChip).toBeInTheDocument()
    expect(radiologyChip).toBeInTheDocument()
  })

  it('submits inherited program IDs when user creates without changing selection', async () => {
    const user = userEvent.setup()
    const programs = [
      { id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Dental', oidc_group: null, created_at: '', updated_at: '' },
    ]
    const { onAdd } = renderDialog({ programs, inheritedProgramIds: [1, 2] })

    await user.type(getCategoryInput(), 'Subcategory')
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Subcategory', expect.arrayContaining([1, 2]), [], undefined)
  })

  it('defaults to Public when no inherited programs', () => {
    const programs = [{ id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' }]
    renderDialog({ programs, inheritedProgramIds: [] })

    expect(screen.getByRole('radio', { name: /public/i })).toBeChecked()
  })

  it('disables non-member program chips and shows the membership caption', async () => {
    const user = userEvent.setup()
    const programs = [
      { id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Dental', oidc_group: null, created_at: '', updated_at: '' },
    ]
    const authValue = {
      currentUser: {
        id: 1,
        name: 'Instructor',
        email: 'inst@example.com',
        role: 'instructor',
        program_ids: [1],
        program_names: ['Nursing'],
        group_ids: [],
        group_names: [],
      },
      users: [],
      loading: false,
      login: vi.fn(),
      logout: vi.fn(),
      addUser: vi.fn(),
      deleteUser: vi.fn(),
      refreshUsers: vi.fn(),
      canManageUsers: false,
      canEditContent: true,
      canViewPeople: false,
      oidcError: null,
      clearOidcError: vi.fn(),
    } as unknown as AuthContextValue

    renderDialog({ programs }, authValue)
    await user.click(screen.getByRole('radio', { name: /restricted/i }))

    expect(screen.getByText('Nursing').closest('[data-testid="program-chip"]')).not.toHaveClass(
      'Mui-disabled',
    )
    expect(screen.getByText('Dental').closest('[data-testid="program-chip"]')).toHaveClass(
      'Mui-disabled',
    )
    expect(screen.getByText('You can only restrict to programs you belong to.')).toBeInTheDocument()
  })

  // --- Group picks under Restricted ---

  it('does not render the group picks when no groups are provided', async () => {
    const user = userEvent.setup()
    renderDialog()
    await user.click(screen.getByRole('radio', { name: /restricted/i }))
    expect(screen.queryByText('Groups')).not.toBeInTheDocument()
  })

  it('renders group chips under Restricted with none pre-selected', async () => {
    const user = userEvent.setup()
    renderDialog({ groups: GROUPS })
    await user.click(screen.getByRole('radio', { name: /restricted/i }))
    expect(screen.getByText('Groups')).toBeInTheDocument()
    expect(screen.getByText('Cohort A')).toBeInTheDocument()
    expect(screen.getByText('Cohort B')).toBeInTheDocument()
  })

  it('passes selected groupIds to onAdd', async () => {
    const user = userEvent.setup()
    const { onAdd } = renderDialog({ groups: GROUPS })

    await user.type(getCategoryInput(), 'Restricted')
    await user.click(screen.getByRole('radio', { name: /restricted/i }))
    await user.click(screen.getByText('Cohort A'))
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Restricted', [], [10], undefined)
  })

  it('pre-selects inherited groups and submits them', async () => {
    const user = userEvent.setup()
    const { onAdd } = renderDialog({ groups: GROUPS, inheritedGroupIds: [11] })

    expect(screen.getByRole('radio', { name: /restricted/i })).toBeChecked()
    await user.type(getCategoryInput(), 'Child')
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Child', [], expect.arrayContaining([11]), undefined)
  })

  it('shows the symmetric intersection warning when both program and group restricted', async () => {
    const user = userEvent.setup()
    const programs = [{ id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' }]
    renderDialog({ programs, groups: GROUPS })

    expect(screen.queryByText(/restricted by both program and group/i)).not.toBeInTheDocument()

    await user.click(screen.getByRole('radio', { name: /restricted/i }))
    await user.click(screen.getByText('Nursing'))
    await user.click(screen.getByText('Cohort A'))

    expect(screen.getByText(/restricted by both program and group/i)).toBeInTheDocument()
  })

  // --- Hidden state on the header button (#1982/#2028) ---

  it('can keep a new child hidden after its parent is shown', async () => {
    const user = userEvent.setup()
    const { onAdd } = renderDialog({ ancestorHidden: true })

    expect(screen.getByText(/Hidden by parent/)).toBeInTheDocument()
    await user.type(getCategoryInput(), 'Staff Only')
    await user.click(screen.getByRole('button', { name: 'Category visibility: Visible' }))
    await user.click(screen.getByRole('menuitem', { name: 'Hide category' }))
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Staff Only', [], [], 'hidden')
  })

  it('keeps the restricted picks editable under Hidden and submits them', async () => {
    const user = userEvent.setup()
    const programs = [{ id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' }]
    const { onAdd } = renderDialog({ programs, inheritedProgramIds: [1] })

    expect(screen.getByRole('radio', { name: /restricted/i })).toBeChecked()
    await user.type(getCategoryInput(), 'Hidden Child')
    await user.click(screen.getByRole('button', { name: 'Category visibility: Visible' }))
    await user.click(screen.getByRole('menuitem', { name: 'Hide category' }))
    // Hidden only suppresses from students — the stored scope stays editable.
    expect(screen.getByText('Nursing').closest('[data-testid="program-chip"]')).not.toHaveClass(
      'Mui-disabled',
    )
    await user.click(getCreateButton())

    expect(onAdd).toHaveBeenCalledWith('Hidden Child', [1], [], 'hidden')
  })

  // --- Cancel ---

  it('calls onClose without onAdd when Cancel is clicked', async () => {
    const user = userEvent.setup()
    const { onAdd, onClose } = renderDialog()

    await user.type(getCategoryInput(), 'Something')
    await user.click(getCancelButton())

    expect(onClose).toHaveBeenCalled()
    expect(onAdd).not.toHaveBeenCalled()
  })
})
