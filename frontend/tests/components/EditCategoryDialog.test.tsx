import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AuthContext } from '../../src/authContextValue'
import type { AuthContextValue } from '../../src/authContextValue'
import EditCategoryDialog from '../../src/components/EditCategoryDialog'
import { ApiError } from '../../src/api'

// The "Visible to" ladder gates Restricted and Hidden behind curator roles
// (#1982), and category editing is curator-only upstream — run every render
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
  props: Partial<Parameters<typeof EditCategoryDialog>[0]> = {},
  authValue: AuthContextValue | null = adminAuth,
) {
  const dialog = (
    <EditCategoryDialog
      open
      onClose={props.onClose ?? vi.fn()}
      onSave={props.onSave ?? vi.fn()}
      currentLabel={props.currentLabel ?? 'Architecture'}
      siblingNames={props.siblingNames}
      programs={props.programs}
      currentProgramIds={props.currentProgramIds}
      inheritedProgramIds={props.inheritedProgramIds}
      groups={props.groups}
      currentGroupIds={props.currentGroupIds}
      inheritedGroupIds={props.inheritedGroupIds}
      categoryStatus={props.categoryStatus}
      ancestorHidden={props.ancestorHidden}
      childCategories={props.childCategories}
    />
  )
  return render(
    authValue ? <AuthContext.Provider value={authValue}>{dialog}</AuthContext.Provider> : dialog,
  )
}

/** Render the dialog inside the default admin auth — shorthand for the many
 *  tests that used to mount the component bare. */
function renderAsAdmin(props: Parameters<typeof EditCategoryDialog>[0]) {
  return render(
    <AuthContext.Provider value={adminAuth}>
      <EditCategoryDialog {...props} />
    </AuthContext.Provider>,
  )
}

describe('EditCategoryDialog', () => {
  beforeEach(() => vi.clearAllMocks())

  it('renders title and pre-filled label', () => {
    renderDialog()
    expect(screen.getByText('Edit Category')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Architecture')).toBeInTheDocument()
  })

  it('offers the audience radio plus a header Hide button for categories (#1982/#2028)', () => {
    renderDialog({
      programs: [{ id: 1, name: 'Admin', oidc_group: null, created_at: '', updated_at: '' }],
    })

    expect(screen.getByText('Visible to')).toBeInTheDocument()
    // Categories have no Private level — Restricted / Public only; Hidden
    // rides the header button, not the radio.
    expect(screen.getByRole('radio', { name: /restricted/i })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /public/i })).toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /private/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('radio', { name: /hidden/i })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Category visibility: Visible' })).toBeEnabled()
  })

  it('Save button is disabled when label is unchanged', () => {
    renderDialog()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('Save button is disabled when label is empty', async () => {
    const user = userEvent.setup()
    renderDialog()
    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('calls onSave and onClose on successful save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()

    renderDialog({ onClose, onSave })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith('New Name', undefined, undefined, undefined)
    })
    expect(onClose).toHaveBeenCalled()
  })

  it('passes programIds when programs prop is provided', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockResolvedValue(undefined)

    renderDialog({
      onSave,
      programs: [
        { id: 1, name: 'Admin', oidc_group: null, created_at: '', updated_at: '' },
        { id: 2, name: 'Design', oidc_group: null, created_at: '', updated_at: '' },
      ],
      currentProgramIds: [2],
    })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'New Name')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith('New Name', [2], undefined, undefined)
    })
  })

  it('shows the backend detail on 409 duplicate-name conflict', async () => {
    const user = userEvent.setup()
    const onSave = vi
      .fn()
      .mockRejectedValue(
        new ApiError(409, 'A category with this name already exists at this level'),
      )

    renderDialog({ onSave })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'Duplicate')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(
        screen.getByText('A category with this name already exists at this level'),
      ).toBeInTheDocument()
    })
  })

  it('shows the generic conflict message for 409s without usable detail', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new ApiError(409, ''))

    renderDialog({ onSave })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'Duplicate')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(
        screen.getByText('This item was modified by another user. Please refresh and try again.'),
      ).toBeInTheDocument()
    })
  })

  it('shows generic error for non-409 failures', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn().mockRejectedValue(new Error('Server error'))

    renderDialog({ onSave })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'Test')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.getByText('Failed to rename category.')).toBeInTheDocument()
    })
  })

  it('shows helper text when an exact sibling match is typed', async () => {
    const user = userEvent.setup()
    renderDialog({ siblingNames: ['Architecture', 'Panoramas', 'Histology'] })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'Panoramas')

    await waitFor(() => {
      expect(screen.getByText('This name already exists at this level')).toBeInTheDocument()
    })
  })

  it('does not show helper text when typing own name', async () => {
    const user = userEvent.setup()
    renderDialog({ siblingNames: ['Architecture', 'Panoramas'] })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    await user.type(input, 'Architecture')

    expect(screen.queryByText('This name already exists at this level')).not.toBeInTheDocument()
  })

  it('Save button disabled when label cleared but programs changed', async () => {
    const user = userEvent.setup()
    renderDialog({
      programs: [
        { id: 1, name: 'Admin', oidc_group: null, created_at: '', updated_at: '' },
        { id: 2, name: 'Design', oidc_group: null, created_at: '', updated_at: '' },
      ],
      currentProgramIds: [2],
    })

    const input = screen.getByDisplayValue('Architecture')
    await user.clear(input)
    // Toggle a program to make programsChanged true
    await user.click(screen.getByText('Admin'))
    // Save should still be disabled because label is empty
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('Save button disabled when specific programs selected but none chosen', async () => {
    const user = userEvent.setup()
    renderDialog({
      programs: [
        { id: 1, name: 'Admin', oidc_group: null, created_at: '', updated_at: '' },
        { id: 2, name: 'Design', oidc_group: null, created_at: '', updated_at: '' },
      ],
      currentProgramIds: [2],
    })

    // Deselect "Design" so no programs are selected under "Specific programs"
    await user.click(screen.getByText('Design'))
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  // ─── Inherited program restriction logic ──────────────────────────

  describe('child program picker restriction', () => {
    const allPrograms = [
      { id: 1, name: 'Program A', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Program B', oidc_group: null, created_at: '', updated_at: '' },
      { id: 3, name: 'Program C', oidc_group: null, created_at: '', updated_at: '' },
    ]

    it('disables programs not in the inherited set', () => {
      renderDialog({
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [],
        inheritedProgramIds: [1, 2],
      })
      // "Specific programs" is auto-selected when inheritedProgramIds exist

      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      const chipC = screen.getByText('Program C').closest('[data-testid="program-chip"]')!

      expect(chipA).not.toHaveClass('Mui-disabled')
      expect(chipB).not.toHaveClass('Mui-disabled')
      expect(chipC).toHaveClass('Mui-disabled')
    })

    it('filters out invalid selections on dialog open', () => {
      renderDialog({
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [1, 3],
        inheritedProgramIds: [1, 2],
      })
      // "Specific programs" should be pre-selected since currentProgramIds is non-empty
      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      const chipC = screen.getByText('Program C').closest('[data-testid="program-chip"]')!

      // Program A (id=1) is valid and should be selected (filled)
      expect(chipA).toHaveClass('MuiChip-filled')

      // Program C (id=3) is NOT in inherited set — should not be selected
      expect(chipC).not.toHaveClass('MuiChip-filled')
    })

    it('allows toggling programs within the inherited set', async () => {
      const user = userEvent.setup()
      renderDialog({
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [1],
        inheritedProgramIds: [1, 2],
      })

      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      await user.click(chipB)

      // After clicking, Program B should now be selected (filled)
      expect(chipB).toHaveClass('MuiChip-filled')
    })

    it('does not allow toggling disabled programs', () => {
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [],
        inheritedProgramIds: [1, 2],
      })
      // Restricted is auto-selected when inheritedProgramIds exist

      // Program C should be disabled (pointer-events: none prevents clicks)
      const chipC = screen.getByText('Program C').closest('[data-testid="program-chip"]')!
      expect(chipC).toHaveClass('Mui-disabled')
      expect(chipC).not.toHaveClass('MuiChip-filled')
    })

    it('saves only valid inherited programs', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)

      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave,
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [1, 3],
        inheritedProgramIds: [1, 2],
      })

      // Change label to enable Save (since invalid programs were filtered,
      // programsChanged is true but let's also change label for clarity)
      const input = screen.getByDisplayValue('Child')
      await user.clear(input)
      await user.type(input, 'Updated Child')
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => {
        // Should save [1] only — Program C (id=3) was filtered out on open
        expect(onSave).toHaveBeenCalledWith('Updated Child', [1], undefined, undefined)
      })
    })

    it('disables only non-member programs and keeps current programs removable', () => {
      const authValue = {
        currentUser: {
          id: 7,
          name: 'Instructor',
          email: 'inst@example.com',
          role: 'instructor',
          program_ids: [1],
          program_names: ['Program A'],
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

      renderDialog(
        {
          currentLabel: 'Child',
          programs: allPrograms,
          // Instructor is a member of Program A only, but Program B is already
          // attached (current) — it must stay enabled so it can be removed.
          currentProgramIds: [2],
        },
        authValue,
      )

      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      const chipC = screen.getByText('Program C').closest('[data-testid="program-chip"]')!

      expect(chipA).not.toHaveClass('Mui-disabled')
      expect(chipB).not.toHaveClass('Mui-disabled')
      expect(chipC).toHaveClass('Mui-disabled')
      expect(
        screen.getByText('You can only restrict to programs you belong to.'),
      ).toBeInTheDocument()
    })

    it('shows all programs as enabled when no inherited restrictions exist', async () => {
      const user = userEvent.setup()
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'TopLevel',
        programs: allPrograms,
        currentProgramIds: [],
        inheritedProgramIds: [],
      })
      await user.click(screen.getByRole('radio', { name: /restricted/i }))

      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      const chipC = screen.getByText('Program C').closest('[data-testid="program-chip"]')!

      expect(chipA).not.toHaveClass('Mui-disabled')
      expect(chipB).not.toHaveClass('Mui-disabled')
      expect(chipC).not.toHaveClass('Mui-disabled')
    })

    it('defaults to Restricted when inherited restrictions exist', () => {
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [],
        inheritedProgramIds: [1, 2],
      })
      // Should auto-select the Restricted level when inheritedProgramIds exist
      expect(screen.getByRole('radio', { name: /restricted/i })).toBeChecked()

      // Inherited programs should render with reduced opacity (not selected as own)
      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      expect(chipA).toHaveStyle({ opacity: '0.6' })
      expect(chipB).toHaveStyle({ opacity: '0.6' })
      // Both should be filled primary
      expect(chipA).toHaveClass('MuiChip-filled')
      expect(chipB).toHaveClass('MuiChip-filled')
    })

    it('allows saving label change with inherited-only programs (no own selection)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave,
        currentLabel: 'Child',
        programs: allPrograms,
        currentProgramIds: [],
        inheritedProgramIds: [1, 2],
      })
      // Change label — Save should be enabled even with 0 own selections
      const input = screen.getByDisplayValue('Child')
      await user.clear(input)
      await user.type(input, 'Renamed Child')
      const saveBtn = screen.getByRole('button', { name: 'Save' })
      expect(saveBtn).not.toBeDisabled()
      await user.click(saveBtn)
      await waitFor(() => {
        expect(onSave).toHaveBeenCalledWith('Renamed Child', [], undefined, undefined)
      })
    })
  })

  it('cancel button calls onClose', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderAsAdmin({
      open: true,
      onClose,
      onSave: vi.fn(),
      currentLabel: 'Architecture',
    })
    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledOnce()
  })

  describe('incompatible child program restriction warning', () => {
    const programs = [
      { id: 1, name: 'Clinical Genetics', oidc_group: null, created_at: '', updated_at: '' },
      { id: 2, name: 'Medical Radiography', oidc_group: null, created_at: '', updated_at: '' },
    ]

    const makeChild = (label: string, programIds: number[]) => ({
      id: 99,
      label,
      parentId: 1,
      programIds,
      groupIds: [],
      children: [],
      images: [],
      sortOrder: 0,
      version: 1,
    })

    it('shows a warning when a child has programs disjoint from the selected parent programs', async () => {
      const user = userEvent.setup()
      renderDialog({
        programs,
        currentProgramIds: [],
        childCategories: [makeChild('Slide 2 Skills Assessment', [3, 4])],
      })

      await user.click(screen.getByRole('radio', { name: /restricted/i }))
      await user.click(screen.getByText('Clinical Genetics'))

      await waitFor(() => {
        expect(screen.getByText(/Slide 2 Skills Assessment/)).toBeInTheDocument()
      })
      expect(screen.getByText(/will become hidden from all students/i)).toBeInTheDocument()
    })

    it('does not show a warning when child programs overlap with selected parent programs', async () => {
      const user = userEvent.setup()
      renderDialog({
        programs,
        currentProgramIds: [],
        childCategories: [makeChild('Compatible Child', [1, 3])],
      })

      await user.click(screen.getByRole('radio', { name: /restricted/i }))
      await user.click(screen.getByText('Clinical Genetics'))

      await waitFor(() => {
        expect(screen.queryByText(/will become hidden from all students/i)).not.toBeInTheDocument()
      })
    })

    it('does not show a warning when the child has no own program restrictions', async () => {
      const user = userEvent.setup()
      renderDialog({
        programs,
        currentProgramIds: [],
        childCategories: [makeChild('Unrestricted Child', [])],
      })

      await user.click(screen.getByRole('radio', { name: /restricted/i }))
      await user.click(screen.getByText('Clinical Genetics'))

      expect(screen.queryByText(/will become hidden from all students/i)).not.toBeInTheDocument()
    })

    it('does not show a warning when the level is Public', () => {
      renderDialog({
        programs,
        currentProgramIds: [],
        childCategories: [makeChild('Incompatible Child', [3])],
      })

      expect(screen.queryByText(/will become hidden from all students/i)).not.toBeInTheDocument()
    })
  })

  describe('group restriction', () => {
    const groups = [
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

    it('does not render group picks when no groups provided', async () => {
      const user = userEvent.setup()
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
      })
      await user.click(screen.getByRole('radio', { name: /restricted/i }))
      expect(screen.queryByText('Groups')).not.toBeInTheDocument()
    })

    it('renders group picks and pre-selects current groups under Restricted', () => {
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
        groups,
        currentGroupIds: [10],
      })
      expect(screen.getByRole('radio', { name: /restricted/i })).toBeChecked()
      expect(screen.getByText('Groups')).toBeInTheDocument()
      // Cohort A is a current pick → filled
      expect(screen.getByText('Cohort A').closest('[data-testid="group-chip"]')).toHaveClass(
        'MuiChip-filled',
      )
    })

    it('renders inherited groups with reduced opacity', () => {
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
        groups,
        inheritedGroupIds: [10],
      })

      expect(screen.getByText('Cohort A').closest('[data-testid="group-chip"]')).toHaveStyle({
        opacity: '0.6',
      })
    })

    it('shows a warning when a child has groups disjoint from the selected parent groups', async () => {
      const user = userEvent.setup()
      renderDialog({
        groups,
        currentGroupIds: [],
        childCategories: [
          {
            id: 99,
            label: 'Hidden Child',
            parentId: 1,
            programIds: [],
            groupIds: [20, 30],
            children: [],
            images: [],
            sortOrder: 0,
            version: 1,
          },
        ],
      })

      await user.click(screen.getByRole('radio', { name: /restricted/i }))
      await user.click(screen.getByText('Cohort A'))

      await waitFor(() => {
        expect(screen.getByText(/Hidden Child/)).toBeInTheDocument()
      })
      expect(screen.getByText(/group restrictions that are incompatible/i)).toBeInTheDocument()
    })

    it('saves updated groupIds when a group is toggled', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave,
        currentLabel: 'Child',
        groups,
        currentGroupIds: [10],
      })
      // Add Cohort B to the selection
      await user.click(screen.getByText('Cohort B'))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith(
          'Child',
          undefined,
          expect.arrayContaining([10, 11]),
          undefined,
        ),
      )
    })

    it('shows symmetric intersection warning when restricted by both program and group', () => {
      renderAsAdmin({
        open: true,
        onClose: vi.fn(),
        onSave: vi.fn(),
        currentLabel: 'Child',
        programs: [{ id: 1, name: 'Nursing', oidc_group: null, created_at: '', updated_at: '' }],
        currentProgramIds: [1],
        groups,
        currentGroupIds: [10],
      })
      expect(screen.getByText(/restricted by both program and group/i)).toBeInTheDocument()
    })
  })

  // ─── Hidden state via `status` on the header button (#1982/#2028) ───

  describe('hidden state', () => {
    it('sends status "hidden" when the header Hide button is clicked', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({ onSave, categoryStatus: 'active' })

      await user.click(screen.getByRole('button', { name: 'Category visibility: Visible' }))
      await user.click(screen.getByRole('menuitem', { name: 'Hide category' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith('Architecture', undefined, undefined, 'hidden'),
      )
    })

    it('sends status "active" when a hidden category is shown', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({ onSave, categoryStatus: 'hidden' })

      // A hidden category's header button offers Show.
      await user.click(screen.getByRole('button', { name: 'Category visibility: Hidden' }))
      await user.click(screen.getByRole('menuitem', { name: 'Show category' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() =>
        expect(onSave).toHaveBeenCalledWith('Architecture', undefined, undefined, 'active'),
      )
    })

    it('reports the inherited state disabled when an ancestor is already hidden', () => {
      renderDialog({ ancestorHidden: true })

      // The EditImageModal convention: a disabled, reason-labelled button.
      expect(screen.getByRole('button', { name: /hidden by parent/i })).toBeDisabled()
    })
  })
})
