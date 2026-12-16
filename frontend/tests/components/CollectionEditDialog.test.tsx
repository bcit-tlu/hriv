import { describe, it, expect, vi, beforeEach } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

vi.mock('../../src/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../src/api')>()
  return { ...actual, fetchCollectionDeleteImpact: vi.fn() }
})

import { AuthContext } from '../../src/authContextValue'
import type { AuthContextValue } from '../../src/authContextValue'
import CollectionEditDialog from '../../src/components/CollectionEditDialog'
import type { CollectionEditDialogProps } from '../../src/components/CollectionEditDialog'
import { ApiError, fetchCollectionDeleteImpact } from '../../src/api'
import type { Category, Group, Program, Role } from '../../src/types'
import { makeApiCollection, makeCategory, makeCollection } from '../helpers/fixtures'

const mockFetchDeleteImpact = vi.mocked(fetchCollectionDeleteImpact)

function makeAuth(role: Role, overrides: { id?: number; program_ids?: number[] } = {}) {
  return {
    currentUser: {
      id: overrides.id ?? 7,
      name: 'Test User',
      email: 'user@example.com',
      role,
      active: true,
      program_ids: overrides.program_ids ?? [],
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
    canManageUsers: role === 'admin',
    canEditContent: role === 'admin' || role === 'instructor',
    canViewPeople: role !== 'student',
    oidcError: null,
    clearOidcError: vi.fn(),
  } as unknown as AuthContextValue
}

const PROGRAMS: Program[] = [
  { id: 1, name: 'Program A', oidc_group: null, created_at: '', updated_at: '' },
  { id: 2, name: 'Program B', oidc_group: null, created_at: '', updated_at: '' },
]

const GROUPS: Group[] = [
  {
    id: 10,
    name: 'Cohort 1',
    description: null,
    createdByUserId: 7,
    memberIds: [],
    instructorIds: [7],
    createdAt: '',
    updatedAt: '',
  },
  {
    id: 11,
    name: 'Cohort 2',
    description: null,
    createdByUserId: 8,
    memberIds: [],
    instructorIds: [8],
    createdAt: '',
    updatedAt: '',
  },
]

function renderDialog(
  props: Partial<CollectionEditDialogProps> = {},
  authValue: AuthContextValue = makeAuth('admin'),
) {
  const onSave = props.onSave ?? vi.fn().mockResolvedValue(undefined)
  const onClose = props.onClose ?? vi.fn()
  const utils = render(
    <AuthContext.Provider value={authValue}>
      <CollectionEditDialog
        context={props.context}
        defaultCategoryId={props.defaultCategoryId}
        open={props.open ?? true}
        onClose={onClose}
        onSave={onSave}
        collection={props.collection}
        defaultType={props.defaultType}
        typesAtLimit={props.typesAtLimit}
        accessLevelsEnabled={props.accessLevelsEnabled}
        collectionHomesEnabled={props.collectionHomesEnabled}
        programs={props.programs ?? PROGRAMS}
        groups={props.groups ?? GROUPS}
        onDelete={props.onDelete}
        categories={props.categories}
        onAddCategory={props.onAddCategory}
        onEditCategory={props.onEditCategory}
        onToggleVisibility={props.onToggleVisibility}
        onViewCollection={props.onViewCollection}
      />
    </AuthContext.Provider>,
  )
  return { ...utils, onSave, onClose }
}

async function waitForDialogEntryFocus() {
  await new Promise((resolve) => setTimeout(resolve, 250))
  await waitFor(() => expect(screen.getByLabelText('Collection name')).toHaveFocus())
}

describe('CollectionEditDialog', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('collection domains', () => {
    const histology = makeCategory({ id: 10, label: 'Histology' })
    const course: Partial<CollectionEditDialogProps> = {
      context: 'course',
      accessLevelsEnabled: true,
      collectionHomesEnabled: true,
      categories: [histology],
    }

    it('requires a real destination from Home and starts Public and Visible', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog(course)
      await user.type(screen.getByLabelText('Collection name'), 'Lab')
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeChecked()
      expect(screen.queryByRole('radio', { name: /Private/ })).not.toBeInTheDocument()
      const create = screen.getByRole('button', { name: 'Create & Show' })
      expect(create).toBeDisabled()
      expect(create).toHaveAccessibleDescription('Visible to students with access to the category.')
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      expect(screen.queryByRole('option', { name: /None|No category/ })).not.toBeInTheDocument()
      await user.click(screen.getByRole('option', { name: /Histology/ }))
      await user.click(create)
      expect(onSave.mock.calls[0][0]).toMatchObject({
        categoryId: 10,
        visibility: 'public',
        hidden: false,
      })
    })

    it('keeps category limits independent of Restricted targets and explicit hiding', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog({
        ...course,
        defaultCategoryId: 10,
        categories: [{ ...histology, programIds: [1] }],
      })
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Histology')
      expect(screen.getByRole('radiogroup', { name: 'Audience' })).toBeInTheDocument()
      await user.type(screen.getByLabelText('Collection name'), 'Lab')
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))
      expect(screen.getByRole('button', { name: 'Create & Show' })).toBeDisabled()
      expect(screen.getByRole('status')).toHaveTextContent('both the category and audience')
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Visible' }))
      await user.click(screen.getByRole('menuitem', { name: 'Hide collection' }))
      const create = screen.getByRole('button', { name: 'Create Hidden' })
      expect(create).toBeDisabled()
      expect(create).toHaveAccessibleDescription(/Hidden from students/)
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      await user.click(create)
      expect(onSave.mock.calls[0][0]).toMatchObject({
        categoryId: 10,
        hidden: true,
        visibility: 'public',
      })
    })

    it('does not promise Show or set a separate hold under a hidden ancestor', async () => {
      const { onSave } = renderDialog({
        ...course,
        defaultCategoryId: 10,
        categories: [
          makeCategory({ id: 9, status: 'hidden', children: [{ ...histology, parentId: 9 }] }),
        ],
      })
      expect(screen.getByRole('button', { name: /Hidden by Category/ })).toBeDisabled()
      const create = screen.getByRole('button', { name: 'Create' })
      expect(create).toHaveAccessibleDescription(/while the category is hidden/)
      fireEvent.change(screen.getByLabelText('Collection name'), { target: { value: 'Lab' } })
      fireEvent.click(create)
      expect(onSave.mock.calls[0][0]).toMatchObject({ categoryId: 10, hidden: false })
    })

    it('does not offer Private-as-unfile even when a Course record opens from Personal', () => {
      renderDialog({
        ...course,
        context: 'personal',
        collection: makeCollection({ categoryId: 10, visibility: 'public' }),
      })
      expect(screen.getByRole('heading', { name: 'Edit Course Collection' })).toBeInTheDocument()
      expect(screen.queryByRole('radio', { name: /^Private/ })).not.toBeInTheDocument()
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Histology')
    })

    it('keeps moderation distinct from filing and owner edits on a Public Personal record', async () => {
      const collection = makeCollection({ categoryId: null, visibility: 'public' })
      collection.permissions = {
        ...collection.permissions,
        canHide: true,
        canEdit: false,
        canChangeScope: false,
      }
      const { onSave } = renderDialog({ ...course, collection })
      expect(screen.getByLabelText('Collection name')).toBeDisabled()
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeDisabled()
      expect(screen.queryByRole('combobox')).not.toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Collection visibility: Visible' }))
      fireEvent.click(screen.getByRole('menuitem', { name: 'Hide collection' }))
      fireEvent.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
      expect(onSave.mock.calls[0][0]).toMatchObject({
        categoryId: null,
        visibility: 'public',
        hidden: true,
      })
    })
  })

  describe('create mode', () => {
    it('renders the New Collection title with type radios and defaults', () => {
      renderDialog()
      expect(screen.getByText('New Collection')).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /Sequence/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: /Synchronized/ })).not.toBeChecked()
      // A curator's flag-off create still defaults to hidden (#1982) —
      // reported by the header Show button now that hidden rides the
      // Hide/Show control, not the audience radio (#2028). Private is the
      // flag-gated choice, not offered at all to a curator while
      // accessLevels is off.
      expect(screen.getByRole('button', { name: 'Collection visibility: Hidden' })).toBeEnabled()
      expect(screen.queryByRole('radio', { name: /^Hidden/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('radio', { name: /^Private/ })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    })

    it('defaults a student create to Private, always offered', () => {
      renderDialog({}, makeAuth('student'))
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeEnabled()
    })

    it('defaults a flagged curator create to Private — public is a deliberate pick', () => {
      renderDialog({ accessLevelsEnabled: true })
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeEnabled()
      expect(screen.queryByRole('button', { name: /^Collection visibility:/ })).toBeNull()
    })

    it('keeps a Private create unfiled — the picker never renders, null categoryId (#1981)', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog({
        accessLevelsEnabled: true,
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })
      // Picking a category first, then switching to Private, must not let a
      // filing slip through — the API would reject private_collection_filed.
      // The flagged create defaults to Private, so widen the audience to
      // reveal the picker, then flip back: the picker leaves the dialog
      // entirely rather than disabling (#2102 follow-up).
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      await user.click(screen.getByRole('option', { name: /^Histology/ }))
      await user.click(screen.getByRole('radio', { name: /^Private/ }))
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
      await user.type(screen.getByLabelText('Collection name'), 'Mine only')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave.mock.calls[0][0]).toMatchObject({ visibility: 'private', categoryId: null })
    })

    it('renders Visible to beneath the description and above the category picker (#2102 follow-up)', () => {
      renderDialog(
        {
          categories: [makeCategory({ id: 10, label: 'Histology' })],
        },
        makeAuth('instructor'),
      )
      // The instructor flag-off create defaults to Public+hidden, so the
      // picker is on screen; the order is Description → Visible to → picker.
      const description = screen.getByLabelText('Description')
      const visibleTo = screen.getByText('Visible to')
      const picker = screen.getByRole('combobox', { name: 'Category' })
      expect(
        description.compareDocumentPosition(visibleTo) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
      expect(
        visibleTo.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('seeds the type radio from defaultType (#1554 type pages)', () => {
      renderDialog({ defaultType: 'synchronized' })
      expect(screen.getByRole('radio', { name: /Synchronized/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: /Sequence/ })).not.toBeChecked()
    })

    it('switches to the other type and disables a capped type', () => {
      renderDialog(
        { defaultType: 'sequence', typesAtLimit: new Set(['sequence']) },
        makeAuth('student'),
      )
      expect(screen.getByRole('radio', { name: /Synchronized/ })).toBeChecked()
      expect(screen.getByRole('radio', { name: /Sequence/ })).toBeDisabled()
      expect(
        screen.getByText("You've reached the limit of 10 sequence collections."),
      ).toBeInTheDocument()
    })

    it('switches to the other type when the selected type becomes capped after opening', async () => {
      const view = renderDialog({ defaultType: 'sequence' }, makeAuth('student'))
      expect(screen.getByRole('radio', { name: /Sequence/ })).toBeChecked()

      view.rerender(
        <AuthContext.Provider value={makeAuth('student')}>
          <CollectionEditDialog
            open
            onClose={view.onClose}
            onSave={view.onSave}
            defaultType="sequence"
            typesAtLimit={new Set(['sequence'])}
          />
        </AuthContext.Provider>,
      )

      await waitFor(() => {
        expect(screen.getByRole('radio', { name: /Sequence/ })).toBeDisabled()
        expect(screen.getByRole('radio', { name: /Synchronized/ })).toBeChecked()
      })
    })

    it('disables create when both collection types are at their limit', async () => {
      const user = userEvent.setup()
      renderDialog(
        {
          typesAtLimit: new Set(['sequence', 'synchronized']),
        },
        makeAuth('student'),
      )
      await user.type(screen.getByLabelText('Collection name'), 'No capacity')
      expect(screen.getByRole('radio', { name: /Sequence/ })).toBeDisabled()
      expect(screen.getByRole('radio', { name: /Synchronized/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    })

    it('keeps create disabled after cancelling a top-level category add', async () => {
      const user = userEvent.setup()
      renderDialog({ categories: [], onAddCategory: vi.fn() }, makeAuth('instructor'))
      const createButton = screen.getByRole('button', { name: 'Create' })
      expect(createButton).toBeDisabled()

      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      await user.click(screen.getByRole('option', { name: 'New top-level category' }))
      await user.click(screen.getAllByRole('button', { name: 'Cancel' }).at(-1)!)
      await waitFor(() =>
        expect(screen.queryByRole('dialog', { name: 'New Category' })).not.toBeInTheDocument(),
      )

      expect(createButton).toBeDisabled()
    })

    it('renders the Type section first — above the name field (#1567)', () => {
      renderDialog()
      const typeLabel = screen.getByText('Type')
      const nameField = screen.getByLabelText('Collection name')
      expect(
        typeLabel.compareDocumentPosition(nameField) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('lists Sequence above Synchronized (#1567)', () => {
      renderDialog()
      const sequence = screen.getByRole('radio', { name: /Sequence/ })
      const synchronized = screen.getByRole('radio', { name: /Synchronized/ })
      expect(
        sequence.compareDocumentPosition(synchronized) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy()
    })

    it('submits trimmed values with an empty scope when not restricted', async () => {
      const user = userEvent.setup()
      const { onSave, onClose } = renderDialog({}, makeAuth('student'))
      await waitForDialogEntryFocus()
      await user.type(screen.getByLabelText('Collection name'), '  Skulls  ')
      await user.type(screen.getByLabelText('Description'), 'Frontal vs lateral')
      await user.click(screen.getByRole('radio', { name: /Synchronized/ }))
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave).toHaveBeenCalledWith(
        {
          name: 'Skulls',
          description: 'Frontal vs lateral',
          type: 'synchronized',
          visibility: 'public',
          programIds: [],
          groupIds: [],
          categoryId: null,
          hidden: false,
        },
        null,
        null,
      )
      await waitFor(() => expect(onClose).toHaveBeenCalled())
    })

    it('sends a null description when the field is blank', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog({}, makeAuth('student'))
      await user.type(screen.getByLabelText('Collection name'), 'Skulls')
      await user.keyboard('{Enter}')
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0].description).toBeNull()
    })
  })

  it('does not change an existing collection type when that type becomes capped', async () => {
    const collection = makeCollection({ type: 'sequence' })
    const view = renderDialog({ collection }, makeAuth('student'))
    expect(screen.getByTestId('collection-type-chip')).toHaveTextContent('Sequence')

    view.rerender(
      <AuthContext.Provider value={makeAuth('student')}>
        <CollectionEditDialog
          open
          collection={collection}
          onClose={view.onClose}
          onSave={view.onSave}
          typesAtLimit={new Set(['sequence'])}
        />
      </AuthContext.Provider>,
    )

    await waitFor(() => {
      expect(screen.getByTestId('collection-type-chip')).toHaveTextContent('Sequence')
      expect(screen.queryByRole('radio', { name: /Synchronized/ })).not.toBeInTheDocument()
    })
  })

  describe('edit mode', () => {
    it('shows View Collection only in edit mode and navigates directly when clean', async () => {
      const user = userEvent.setup()
      const onViewCollection = vi.fn()
      renderDialog({ onViewCollection, collection: makeCollection() })
      await user.click(screen.getByRole('button', { name: 'View Collection' }))
      expect(onViewCollection).toHaveBeenCalledOnce()

      renderDialog({ onViewCollection })
      expect(screen.queryByRole('button', { name: 'View Collection' })).not.toBeInTheDocument()
    })

    it('confirms discarding dirty changes before viewing the collection', async () => {
      const user = userEvent.setup()
      const onViewCollection = vi.fn()
      renderDialog({ onViewCollection, collection: makeCollection({ name: 'Original' }) })
      await user.clear(screen.getByLabelText('Collection name'))
      await user.type(screen.getByLabelText('Collection name'), 'Changed')
      await user.click(screen.getByRole('button', { name: 'View Collection' }))
      expect(screen.getByTestId('unsaved-changes-bar')).toHaveTextContent(
        'You have unsaved changes. Discard and view collection?',
      )
      expect(onViewCollection).not.toHaveBeenCalled()
      await user.click(screen.getByRole('button', { name: 'Discard & View' }))
      expect(onViewCollection).toHaveBeenCalledOnce()
    })

    it('blocks save on an over-255 name with inline feedback', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn()
      renderDialog({ onSave, collection: makeCollection({ name: 'Original' }) })
      const nameField = screen.getByLabelText('Collection name')
      await user.click(nameField)
      await user.paste('x'.repeat(256))
      expect(nameField).toHaveAttribute('aria-invalid', 'true')
      expect(screen.getByText('Name must be 255 characters or fewer')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
      expect(onSave).not.toHaveBeenCalled()
    })

    it('accepts a 255-code-point name containing a supplementary character', async () => {
      const user = userEvent.setup()
      renderDialog({ collection: makeCollection({ name: 'Original' }) })
      const nameField = screen.getByLabelText('Collection name')
      await user.clear(nameField)
      // 254 ASCII + one emoji = 255 code points (256 UTF-16 units).
      await user.paste('x'.repeat(254) + '📚')
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    })

    it('disables View Collection actions while a save is pending', async () => {
      const user = userEvent.setup()
      let resolveSave: (() => void) | undefined
      const onSave = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            resolveSave = resolve
          }),
      )
      renderDialog({
        onSave,
        onViewCollection: vi.fn(),
        collection: makeCollection({ name: 'Original' }),
      })
      await user.clear(screen.getByLabelText('Collection name'))
      await user.type(screen.getByLabelText('Collection name'), 'Changed')
      await user.click(screen.getByRole('button', { name: 'View Collection' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))

      await waitFor(() => expect(onSave).toHaveBeenCalledOnce())
      expect(screen.getByRole('button', { name: 'View Collection' })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Discard & View' })).toBeDisabled()
      resolveSave?.()
    })

    it('pre-fills the form, locks the type, and passes the version on save', async () => {
      const user = userEvent.setup()
      const collection = makeCollection({
        name: 'Skull comparison',
        description: 'Frontal vs lateral',
        type: 'synchronized',
        visibility: 'public',
        version: 4,
      })
      const { onSave } = renderDialog({ collection })
      expect(screen.getByText('Edit Collection')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Skull comparison')).toBeInTheDocument()
      expect(screen.getByTestId('collection-type-chip')).toHaveTextContent('Synchronized')
      expect(screen.queryByRole('radio', { name: /Synchronized/ })).not.toBeInTheDocument()
      expect(screen.getByText('The type cannot be changed after creation.')).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeChecked()

      await user.clear(screen.getByLabelText('Collection name'))
      await user.type(screen.getByLabelText('Collection name'), 'Renamed')
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({ name: 'Renamed', type: 'synchronized' })
      expect(onSave.mock.calls[0][1]).toBe(4)
      expect(onSave.mock.calls[0][2]).toMatchObject({ id: collection.id, version: 4 })
    })

    it('seeds the restricted scope from the collection', () => {
      renderDialog({
        collection: makeCollection({ visibility: 'restricted', programIds: [2], groupIds: [11] }),
      })
      expect(screen.getByRole('radio', { name: /^Restricted/ })).toBeChecked()
      const chipB = screen.getByText('Program B').closest('[data-testid="program-chip"]')!
      const chipA = screen.getByText('Program A').closest('[data-testid="program-chip"]')!
      expect(chipB).toHaveClass('MuiChip-filled')
      expect(chipA).toHaveClass('MuiChip-outlined')
      const cohort2 = screen.getByText('Cohort 2').closest('[data-testid="group-chip"]')!
      expect(cohort2).toHaveClass('MuiChip-filled')
    })

    it('offers the category picker to curatorial roles and saves the filing (#1566)', async () => {
      const user = userEvent.setup()
      const categories: Category[] = [
        makeCategory({ id: 10, label: 'Histology' }),
        makeCategory({ id: 20, label: 'Epithelium', parentId: 10 }),
      ]
      const { onSave } = renderDialog({
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'public' }),
        categories,
      })
      const picker = screen.getByRole('combobox', { name: 'Category' })
      expect(picker).toHaveTextContent('Histology')

      // Pick the child category — saved as `categoryId`; the caller turns
      // the change into a move call.
      await user.click(picker)
      await user.click(await screen.findByRole('option', { name: /Epithelium/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({ categoryId: 20 })
    })

    it('disables Private on a filed collection and frees it when unfiled (#1982)', async () => {
      const user = userEvent.setup()
      // Private is only offered to a curator while the flag is on (#1981) —
      // off, the option isn't rendered for a filed Public collection at all.
      renderDialog({
        accessLevelsEnabled: true,
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })

      // A filed collection cannot be Private — the option stays visible but
      // disabled, with the reason as its caption (epic #1975 §5).
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
      expect(
        screen.getByText(
          'This collection is categorized — remove it from the category to make it Private.',
        ),
      ).toBeInTheDocument()

      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      const unfiledOption = await screen.findByRole('option', {
        name: /None. Access in Collections./,
      })
      await user.click(unfiledOption)
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeEnabled()
    })

    it('does not render the category picker while the level is Private (#2102 follow-up)', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'private' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })

      // A filed Private is a legacy state: no picker renders until the
      // audience moves off Private — pick Public and it appears.
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      expect(screen.getByRole('combobox', { name: 'Category' })).toBeInTheDocument()
    })

    it('offers Private on a filed collection as the staged unfile verb under collection homes (#2102 follow-up)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        onSave,
        accessLevelsEnabled: true,
        collectionHomesEnabled: true,
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })

      // The option is enabled, drops the "only you" descriptor, and carries
      // the consequence caption in place of the legacy disabled reason.
      const privateRadio = screen.getByRole('radio', { name: /^Private/ })
      expect(privateRadio).toBeEnabled()
      expect(
        screen.getByText('Collection will move from this category to the My Collections page'),
      ).toBeInTheDocument()
      expect(screen.queryByText(/only you/)).not.toBeInTheDocument()
      expect(
        screen.queryByText(/remove it from the category to make it Private/),
      ).not.toBeInTheDocument()

      // Picking it hides the picker and stages the unfile — committed on
      // Save (the caller's chain unfiles before the visibility PATCH).
      await user.click(privateRadio)
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave.mock.calls[0][0]).toMatchObject({ visibility: 'private', categoryId: null })
    })

    it('restores the original filing when the audience re-widens before Save', async () => {
      const user = userEvent.setup()
      renderDialog({
        accessLevelsEnabled: true,
        collectionHomesEnabled: true,
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })
      await user.click(screen.getByRole('radio', { name: /^Private/ }))
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('Histology')
    })

    it('keeps Private disabled on a filed holder under collection homes (decision 11)', () => {
      renderDialog({
        accessLevelsEnabled: true,
        collectionHomesEnabled: true,
        collection: makeCollection({
          name: 'Lab 2',
          categoryId: 10,
          visibility: 'public',
          homedCount: 2,
        }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
      expect(screen.getByText(/move its images out first to make it Private/)).toBeInTheDocument()
    })

    it('keeps Private disabled on a filed program-only collection under collection homes (#2126 review)', () => {
      // A program-owned-only collection can never be Private — the combined
      // unfile action would hide + unfile it before the final PATCH rejects.
      renderDialog({
        accessLevelsEnabled: true,
        collectionHomesEnabled: true,
        collection: makeCollection({
          name: 'Lab 2',
          categoryId: 10,
          visibility: 'public',
          owners: [{ kind: 'program', programId: 1, name: 'Program A' }],
        }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
      expect(screen.getByText(/remove it from the category to make it Private/)).toBeInTheDocument()
      expect(screen.queryByText(/My Collections page/)).not.toBeInTheDocument()
    })

    it('keeps the legacy filed lockout for a student owner under collection homes (#2126 review)', () => {
      // Students get no move handler — a staged unfile could never run, so
      // the combined action stays locked out.
      renderDialog(
        {
          accessLevelsEnabled: true,
          collectionHomesEnabled: true,
          collection: makeCollection({
            name: 'Lab 2',
            categoryId: 10,
            visibility: 'public',
            owners: [{ kind: 'user', userId: 7, name: 'Test User', role: 'student' }],
          }),
          categories: [makeCategory({ id: 10, label: 'Histology' })],
        },
        makeAuth('student'),
      )
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
      expect(screen.getByText(/remove it from the category to make it Private/)).toBeInTheDocument()
    })

    it('keeps an explicit unfile when the audience flips between non-Private levels (homes off, #2126 review)', async () => {
      const user = userEvent.setup()
      renderDialog({
        accessLevelsEnabled: true,
        collection: makeCollection({ name: 'Lab 2', categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })

      const picker = screen.getByRole('combobox', { name: 'Category' })
      await user.click(picker)
      await user.click(await screen.findByRole('option', { name: /None. Access in Collections./ }))
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent(/None/)

      // Flipping Public → Restricted must not silently refile — the None
      // pick was deliberate, not a staged Private unfile.
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent(/None/)
    })

    it('does not warn when a public collection is filed', () => {
      renderDialog({
        collection: makeCollection({ categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })

      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('requires a category for instructor creation and saves its id', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog(
        { categories: [makeCategory({ id: 10, label: 'Histology' })] },
        makeAuth('instructor'),
      )
      await user.type(screen.getByLabelText('Collection name'), 'Lab collection')
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent(
        'Select a category',
      )
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Histology/ }))
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({ categoryId: 10 })
    })

    it('omits the category picker for students and staff', () => {
      renderDialog(
        { categories: [makeCategory({ id: 10, label: 'Histology' })] },
        makeAuth('student'),
      )
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
      renderDialog(
        {
          collection: makeCollection({ name: 'Mine' }),
          categories: [makeCategory({ id: 10, label: 'Histology' })],
        },
        makeAuth('staff'),
      )
      expect(screen.queryByRole('combobox', { name: 'Category' })).not.toBeInTheDocument()
    })

    it('hides via the header button — committed on Save (#1982/#2028)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        onSave,
        collection: makeCollection({
          name: 'Mine',
          visibility: 'public',
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: true },
        }),
      })
      // Hidden rides the dialog-header Hide control, not the audience radio.
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Visible' }))
      await user.click(screen.getByRole('menuitem', { name: 'Hide collection' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({ hidden: true, visibility: 'public' })
    })

    it('gates Save on the audience confirm when unhiding (#2051)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        onSave,
        collection: makeCollection({
          name: 'Mine',
          visibility: 'public',
          hidden: true,
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: true },
        }),
      })
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Hidden' }))
      await user.click(screen.getByRole('menuitem', { name: 'Show collection' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      // The save holds while the confirm names the restored audience.
      expect(onSave).not.toHaveBeenCalled()
      const confirm = screen.getByRole('dialog', { name: 'Show collection?' })
      expect(confirm).toHaveTextContent(/will see this/i)
      await user.click(within(confirm).getByRole('button', { name: 'Show' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave.mock.calls[0][0]).toMatchObject({ hidden: false, visibility: 'public' })
    })

    it('cancelling the unhide confirm returns the staged flag to hidden', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        onSave,
        collection: makeCollection({
          name: 'Mine',
          visibility: 'public',
          hidden: true,
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: true },
        }),
      })
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Hidden' }))
      await user.click(screen.getByRole('menuitem', { name: 'Show collection' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await user.click(
        within(screen.getByRole('dialog', { name: 'Show collection?' })).getByRole('button', {
          name: 'Cancel',
        }),
      )
      // The draft returns to hidden — the header reads Show again and a
      // plain Save commits nothing. (The main dialog stays aria-hidden
      // until the confirm's fade-out finishes — wait for it.)
      const showAgain = await screen.findByRole('button', {
        name: 'Collection visibility: Hidden',
      })
      expect(showAgain).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave.mock.calls[0][0]).toMatchObject({ hidden: true })
    })

    it('saves a Private unhide directly — no student audience to confirm (#2051)', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        onSave,
        accessLevelsEnabled: true,
        collection: makeCollection({
          name: 'Mine',
          visibility: 'public',
          hidden: true,
          categoryId: null,
          permissions: {
            canEdit: true,
            canDelete: false,
            canTransfer: false,
            canHide: true,
            canChangeScope: true,
          },
        }),
      })
      // Show first (unstages hidden so Private unlocks), then Private, then
      // Save — no audience is restored to students, so no confirmation.
      await user.click(screen.getByRole('button', { name: 'Collection visibility: Hidden' }))
      await user.click(screen.getByRole('menuitem', { name: 'Show collection' }))
      await user.click(screen.getByRole('radio', { name: /^Private/ }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
      expect(onSave.mock.calls[0][0]).toMatchObject({ hidden: false, visibility: 'private' })
      expect(screen.queryByRole('dialog', { name: 'Show collection?' })).not.toBeInTheDocument()
    })

    it('never presents Private as Visible or offers Hide', () => {
      renderDialog({
        collection: makeCollection({
          name: 'Mine',
          visibility: 'private',
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: true },
        }),
      })
      expect(screen.queryByRole('button', { name: /^Collection visibility:/ })).toBeNull()
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeChecked()
    })

    it('reports inherited hiding when the filing category is hidden (#1566/#2028)', () => {
      renderDialog({
        collection: makeCollection({
          name: 'Mine',
          visibility: 'public',
          categoryId: 10,
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: true },
        }),
        categories: [makeCategory({ id: 10, label: 'Hidden cat', status: 'hidden' })],
      })
      // The EditImageModal convention: a disabled, reason-labelled button.
      expect(screen.getByRole('button', { name: /hidden by category/i })).toBeDisabled()
    })

    it('offers no Hide button for a student or without canHide', () => {
      // A student's create has no hide authority — the control isn't offered.
      renderDialog({}, makeAuth('student'))
      expect(
        screen.queryByRole('button', { name: /^Collection visibility:/ }),
      ).not.toBeInTheDocument()
      // On edit, without canHide the control only renders when the collection
      // is already hidden — this one isn't, so the header stays bare.
      renderDialog({
        collection: makeCollection({
          permissions: { canEdit: true, canDelete: false, canTransfer: false, canHide: false },
        }),
      })
      expect(
        screen.queryByRole('button', { name: /^Collection visibility:/ }),
      ).not.toBeInTheDocument()
    })

    it('opens in filing mode for curators who cannot edit metadata (#1567)', () => {
      // canEdit is owner-scoped but filing is curatorial: an instructor on a
      // colleague's collection gets the picker + the Hide button, not the
      // fields. The fixture is public so the picker stays enabled (#1982).
      renderDialog(
        {
          collection: makeCollection({
            name: 'Colleague set',
            categoryId: 10,
            visibility: 'public',
            permissions: {
              canEdit: false,
              canDelete: false,
              canTransfer: false,
              canHide: true,
            },
          }),
          categories: [makeCategory({ id: 10, label: 'Histology' })],
        },
        makeAuth('instructor'),
      )
      expect(screen.getByText('File Collection')).toBeInTheDocument()
      expect(screen.getByTestId('filing-only-note')).toBeInTheDocument()
      expect(screen.getByLabelText('Collection name')).toBeDisabled()
      expect(screen.getByLabelText('Description')).toBeDisabled()
      expect(screen.getByRole('combobox', { name: 'Category' })).toBeEnabled()
      // Hide is curatorial too — the header Hide button stays clickable even
      // though the audience options are disabled without scope authority
      // (#1982/#2028).
      expect(screen.getByRole('button', { name: 'Collection visibility: Visible' })).toBeEnabled()
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    })

    // Epic #2091 decision 12 verbs (#2102) — filing mode becomes "move to a
    // course category" once collection homes replace filing vocabulary.
    it('titles filing mode with the decision-12 verb under collection homes (#2102)', () => {
      renderDialog(
        {
          collection: makeCollection({
            name: 'Colleague set',
            categoryId: 10,
            visibility: 'public',
            permissions: {
              canEdit: false,
              canDelete: false,
              canTransfer: false,
              canHide: true,
            },
          }),
          categories: [makeCategory({ id: 10, label: 'Histology' })],
          collectionHomesEnabled: true,
        },
        makeAuth('instructor'),
      )
      expect(screen.getByText('Move to a course category')).toBeInTheDocument()
      expect(screen.queryByText('File Collection')).not.toBeInTheDocument()
    })

    it('offers no unfile entry under collection homes — the blank root row is not selectable (#2102)', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ categoryId: 10, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
        collectionHomesEnabled: true,
      })
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      // Unfiling lives in the manage-structure dialog: no destination entry
      // here, only the blank disabled row anchoring the add button.
      expect(screen.queryByRole('option', { name: 'No category' })).not.toBeInTheDocument()
      expect(
        screen.queryByRole('option', { name: /None\. Access in Collections/ }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('listbox').querySelector('li[role="option"][aria-disabled="true"]'),
      ).not.toBeNull()
    })

    it('names the unfiled state "No category" in the collapsed picker under collection homes (#2102)', () => {
      renderDialog({
        collection: makeCollection({ categoryId: null, visibility: 'public' }),
        categories: [makeCategory({ id: 10, label: 'Histology' })],
        collectionHomesEnabled: true,
      })
      expect(screen.getByRole('combobox', { name: 'Category' })).toHaveTextContent('No category')
    })

    it('create mode under collection homes renders the standard selectable root row (#2102)', async () => {
      const user = userEvent.setup()
      renderDialog(
        {
          accessLevelsEnabled: true,
          collectionHomesEnabled: true,
          categories: [makeCategory({ id: 10, label: 'Histology' })],
          onAddCategory: vi.fn(),
        },
        makeAuth('instructor'),
      )
      // A curator create defaults to Private — the picker renders only
      // after the audience widens.
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      const combo = screen.getByRole('combobox', { name: 'Category' })
      // No placeholder under homes: the collapsed select names the unfiled
      // default with the shared picker label.
      expect(combo).toHaveTextContent('None (top-level) category')
      await user.click(combo)
      // The standard root row — selectable, first, its add-child button on
      // the right; the legacy '+ New top-level category' row is gone.
      const rootRow = screen.getByRole('option', { name: /None \(top-level\) category/ })
      expect(rootRow).not.toHaveAttribute('aria-disabled', 'true')
      expect(within(rootRow).getByRole('button', { name: 'Add child category' })).toBeVisible()
      expect(
        screen.queryByRole('option', { name: 'New top-level category' }),
      ).not.toBeInTheDocument()
    })

    it('re-picking None in create returns to the unfiled default and re-blocks a public create (#2102)', async () => {
      const user = userEvent.setup()
      renderDialog(
        {
          accessLevelsEnabled: true,
          collectionHomesEnabled: true,
          categories: [makeCategory({ id: 10, label: 'Histology' })],
        },
        makeAuth('instructor'),
      )
      await user.click(screen.getByRole('radio', { name: /^Public/ }))
      await user.type(screen.getByLabelText('Collection name'), 'Lab collection')
      const combo = screen.getByRole('combobox', { name: 'Category' })
      // Public filing is required — the unfiled default keeps Create disabled.
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
      await user.click(combo)
      await user.click(await screen.findByRole('option', { name: /Histology/ }))
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      await user.click(combo)
      await user.click(await screen.findByRole('option', { name: /None \(top-level\) category/ }))
      expect(combo).toHaveTextContent('None (top-level) category')
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()
    })
  })

  describe('role gating', () => {
    it.each<Role>(['student', 'staff'])('hides the Restricted option for %s', (role) => {
      renderDialog({}, makeAuth(role))
      expect(screen.getByRole('radio', { name: /^Private/ })).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeInTheDocument()
      expect(screen.queryByRole('radio', { name: /^Restricted/ })).not.toBeInTheDocument()
    })

    it.each<Role>(['admin', 'instructor'])('shows the Restricted option for %s', (role) => {
      renderDialog({}, makeAuth(role))
      expect(screen.getByRole('radio', { name: /^Restricted/ })).toBeInTheDocument()
    })

    it('shows program and group pickers only when Restricted is selected', async () => {
      const user = userEvent.setup()
      renderDialog()
      expect(screen.queryByTestId('program-chip')).not.toBeInTheDocument()
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))
      expect(screen.getAllByTestId('program-chip')).toHaveLength(2)
      expect(screen.getAllByTestId('group-chip')).toHaveLength(2)
    })

    it('requires at least one program or group when Restricted', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog({
        categories: [makeCategory({ id: 10, label: 'Histology' })],
      })
      await user.type(screen.getByLabelText('Collection name'), 'Scoped')
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Histology/ }))
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))
      expect(
        screen.getByText('Select at least one program or group, or choose Public instead.'),
      ).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Create' })).toBeDisabled()

      await user.click(screen.getByText('Program A'))
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
      await user.click(screen.getByText('Cohort 1'))
      expect(screen.getByText(/must be in a listed program/)).toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({
        visibility: 'restricted',
        programIds: [1],
        groupIds: [10],
      })
    })

    it('lets an admin attach any program or group', async () => {
      const user = userEvent.setup()
      renderDialog()
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))
      for (const label of ['Program A', 'Program B', 'Cohort 1', 'Cohort 2']) {
        expect(screen.getByText(label).closest('.MuiChip-root')).not.toHaveAttribute(
          'aria-disabled',
          'true',
        )
      }
      expect(screen.queryByText(/programs you belong to/)).not.toBeInTheDocument()
      expect(screen.queryByText(/groups you manage/)).not.toBeInTheDocument()
    })

    it('limits an instructor to programs they belong to and groups they manage', async () => {
      const user = userEvent.setup()
      const { onSave } = renderDialog(
        { categories: [makeCategory({ id: 10, label: 'Histology' })] },
        makeAuth('instructor', { id: 7, program_ids: [1] }),
      )
      await user.type(screen.getByLabelText('Collection name'), 'Scoped')
      await user.click(screen.getByRole('combobox', { name: 'Category' }))
      await user.click(await screen.findByRole('option', { name: /Histology/ }))
      await user.click(screen.getByRole('radio', { name: /^Restricted/ }))

      const chipA = screen.getByText('Program A').closest('.MuiChip-root')!
      const chipB = screen.getByText('Program B').closest('.MuiChip-root')!
      const cohort1 = screen.getByText('Cohort 1').closest('.MuiChip-root')!
      const cohort2 = screen.getByText('Cohort 2').closest('.MuiChip-root')!
      expect(chipA).not.toHaveClass('Mui-disabled')
      expect(chipB).toHaveClass('Mui-disabled')
      expect(cohort1).not.toHaveClass('Mui-disabled')
      expect(cohort2).toHaveClass('Mui-disabled')
      expect(
        screen.getByText('You can only restrict to programs you belong to.'),
      ).toBeInTheDocument()
      expect(screen.getByText('You can only restrict to groups you manage.')).toBeInTheDocument()

      // Disabled chips have pointer-events: none; a synthetic click must be a no-op.
      fireEvent.click(chipB)
      fireEvent.click(cohort2)
      await user.click(chipA)
      await user.click(screen.getByRole('button', { name: 'Create' }))
      await waitFor(() => expect(onSave).toHaveBeenCalled())
      expect(onSave.mock.calls[0][0]).toMatchObject({ programIds: [1], groupIds: [] })
    })

    it('keeps an already-attached foreign program removable for an instructor', async () => {
      renderDialog(
        {
          collection: makeCollection({ visibility: 'restricted', programIds: [2], groupIds: [11] }),
        },
        makeAuth('instructor', { id: 7, program_ids: [1] }),
      )
      expect(screen.getByText('Program B').closest('.MuiChip-root')).not.toHaveClass('Mui-disabled')
      expect(screen.getByText('Cohort 2').closest('.MuiChip-root')).not.toHaveClass('Mui-disabled')
    })
  })

  describe('errors', () => {
    it('shows the API message when saving fails and keeps the dialog open', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockRejectedValue(new ApiError(403, 'Not allowed'))
      const { onClose } = renderDialog({ onSave }, makeAuth('student'))
      await user.type(screen.getByLabelText('Collection name'), 'Skulls')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      expect(await screen.findByText('Not allowed')).toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
    })

    it('falls back to a generic message for unexpected errors', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockRejectedValue(new Error('boom'))
      renderDialog({ onSave }, makeAuth('student'))
      await user.type(screen.getByLabelText('Collection name'), 'Skulls')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      expect(
        await screen.findByText("Couldn't create the collection. Please try again."),
      ).toBeInTheDocument()
    })

    it('shows backend server detail when creating a collection fails', async () => {
      const user = userEvent.setup()
      const onSave = vi
        .fn()
        .mockRejectedValue(new ApiError(500, 'Unable to store collection slots'))
      const { onClose } = renderDialog({ onSave }, makeAuth('student'))
      await user.type(screen.getByLabelText('Collection name'), 'Skulls')
      await user.click(screen.getByRole('button', { name: 'Create' }))
      expect(await screen.findByText('Unable to store collection slots')).toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()
    })

    it('offers to reload the current values after a stale-version 409', async () => {
      const user = userEvent.setup()
      const current = makeApiCollection({
        name: 'Renamed elsewhere',
        description: 'Fresh description',
        visibility: 'public',
        version: 9,
      })
      const onSave = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, '', current))
        .mockResolvedValue(undefined)
      const { onClose } = renderDialog({
        onSave,
        collection: makeCollection({ name: 'Mine', visibility: 'private', version: 1 }),
      })
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(
        await screen.findByText(
          'This item was modified by another user. Please refresh and try again.',
        ),
      ).toBeInTheDocument()
      expect(onClose).not.toHaveBeenCalled()

      await user.click(screen.getByRole('button', { name: 'Reload' }))
      expect(screen.getByDisplayValue('Renamed elsewhere')).toBeInTheDocument()
      expect(screen.getByDisplayValue('Fresh description')).toBeInTheDocument()
      expect(screen.getByRole('radio', { name: /^Public/ })).toBeChecked()
      expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()

      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
      expect(onSave.mock.calls[1][1]).toBe(9)
      expect(onSave.mock.calls[1][2]).toMatchObject({ name: 'Renamed elsewhere', version: 9 })
    })

    it('lets an instructor remove scope attached elsewhere after a 409 reload', async () => {
      const user = userEvent.setup()
      const current = makeApiCollection({
        visibility: 'restricted',
        program_ids: [1, 2],
        group_ids: [10, 11],
        version: 3,
      })
      const onSave = vi
        .fn()
        .mockRejectedValueOnce(new ApiError(409, '', current))
        .mockResolvedValue(undefined)
      renderDialog(
        {
          onSave,
          collection: makeCollection({
            visibility: 'restricted',
            programIds: [1],
            groupIds: [10],
            version: 2,
          }),
        },
        makeAuth('instructor', { id: 7, program_ids: [1] }),
      )
      expect(screen.getByText('Program B').closest('.MuiChip-root')).toHaveClass('Mui-disabled')

      await user.click(screen.getByRole('button', { name: 'Save' }))
      await user.click(await screen.findByRole('button', { name: 'Reload' }))

      const programB = screen.getByText('Program B').closest('.MuiChip-root')
      const cohort2 = screen.getByText('Cohort 2').closest('.MuiChip-root')
      expect(programB).not.toHaveClass('Mui-disabled')
      expect(cohort2).not.toHaveClass('Mui-disabled')
      await user.click(programB!)
      await user.click(cohort2!)
      await user.click(screen.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2))
      expect(onSave.mock.calls[1][0]).toMatchObject({ programIds: [1], groupIds: [10] })
      expect(onSave.mock.calls[1][1]).toBe(3)
    })

    it('does not offer Reload for a 409 whose detail is not a collection', async () => {
      const user = userEvent.setup()
      const onSave = vi.fn().mockRejectedValue(new ApiError(409, 'Conflict'))
      renderDialog({ onSave, collection: makeCollection() })
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(await screen.findByText('Conflict')).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Reload' })).not.toBeInTheDocument()
    })
  })

  // Delete lives inside the edit dialog only (#1554) — the same
  // click-to-confirm pattern as EditImageModal.
  describe('delete', () => {
    it('shows no delete button in create mode', () => {
      renderDialog({ collection: null, onDelete: vi.fn() })
      expect(screen.queryByRole('button', { name: 'Delete Collection' })).not.toBeInTheDocument()
    })

    it('shows no delete button in edit mode without the onDelete prop', () => {
      renderDialog({ collection: makeCollection({ name: 'Mine' }) })
      expect(screen.queryByRole('button', { name: 'Delete Collection' })).not.toBeInTheDocument()
    })

    it('arms on the first click and deletes on the confirm click', async () => {
      const user = userEvent.setup()
      const onDelete = vi.fn().mockResolvedValue(undefined)
      renderDialog({ collection: makeCollection({ name: 'Doomed' }), onDelete })
      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))
      expect(onDelete).not.toHaveBeenCalled()
      expect(screen.getByText(/This action cannot be undone/)).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Confirm Delete Collection' }))
      await waitFor(() => expect(onDelete).toHaveBeenCalled())
    })

    it('re-arms and shows the API message when deletion fails', async () => {
      const user = userEvent.setup()
      const onDelete = vi.fn().mockRejectedValue(new ApiError(409, 'In use'))
      renderDialog({ collection: makeCollection({ name: 'Busy' }), onDelete })
      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))
      await user.click(screen.getByRole('button', { name: 'Confirm Delete Collection' }))
      expect(await screen.findByText('In use')).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Delete Collection' })).toBeInTheDocument()
    })

    it('warns that homed images move to Recently deleted, naming linked-elsewhere collections (#2101)', async () => {
      mockFetchDeleteImpact.mockResolvedValue({
        homed_count: 2,
        linked_count: 1,
        linked_elsewhere: [
          {
            image_id: 5,
            image_name: 'Knee x-ray',
            collections: [{ id: 40, name: 'Reference set' }],
            hidden_count: 0,
          },
        ],
      })
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ name: 'Holder' }),
        onDelete: vi.fn().mockResolvedValue(undefined),
        collectionHomesEnabled: true,
      })

      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))

      expect(mockFetchDeleteImpact).toHaveBeenCalledWith(1)
      expect(
        await screen.findByText(
          /2 images live in this collection — they move to Recently deleted, where an admin can restore them\. 1 linked member is removed with the collection/,
        ),
      ).toBeInTheDocument()
      expect(
        screen.getByText(/also linked in other collections \(Reference set\) — the links remain/),
      ).toBeInTheDocument()
      expect(screen.queryByText(/The images it references are not deleted/)).not.toBeInTheDocument()
    })

    it('keeps the references copy for a pure-link collection under the homes flag', async () => {
      mockFetchDeleteImpact.mockResolvedValue({
        homed_count: 0,
        linked_count: 3,
        linked_elsewhere: [],
      })
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ name: 'Linker' }),
        onDelete: vi.fn().mockResolvedValue(undefined),
        collectionHomesEnabled: true,
      })

      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))

      expect(
        await screen.findByText(
          /Its 3 linked members are removed, but the images themselves are not deleted/,
        ),
      ).toBeInTheDocument()
    })

    it('degrades to count-free copy when the impact preflight fails', async () => {
      mockFetchDeleteImpact.mockRejectedValue(new Error('nope'))
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ name: 'Holder' }),
        onDelete: vi.fn().mockResolvedValue(undefined),
        collectionHomesEnabled: true,
      })

      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))

      expect(
        await screen.findByText(
          /Images that live in this collection move to Recently deleted; images it only links are not deleted/,
        ),
      ).toBeInTheDocument()
      // Confirm still works — the preflight is informational.
      await user.click(screen.getByRole('button', { name: 'Confirm Delete Collection' }))
    })

    it('does not preflight when the homes flag is off', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: makeCollection({ name: 'Doomed' }),
        onDelete: vi.fn().mockResolvedValue(undefined),
      })

      await user.click(screen.getByRole('button', { name: 'Delete Collection' }))

      expect(mockFetchDeleteImpact).not.toHaveBeenCalled()
      expect(
        screen.getByText(/The images it references are not deleted\. This action cannot be undone/),
      ).toBeInTheDocument()
    })
  })

  it('disables Private with an explanation when the collection holds images (#2101)', () => {
    renderDialog({
      collection: makeCollection({ name: 'Holder', visibility: 'public', homedCount: 2 }),
      accessLevelsEnabled: true,
      collectionHomesEnabled: true,
    })

    expect(screen.getByRole('radio', { name: /^Private/ })).toBeDisabled()
    expect(screen.getByText(/move its images out first to make it Private/)).toBeVisible()
  })

  it('leaves Private available when the collection holds no images', () => {
    renderDialog({
      collection: makeCollection({ name: 'Linker', visibility: 'public', homedCount: 0 }),
      accessLevelsEnabled: true,
      collectionHomesEnabled: true,
    })

    expect(screen.getByRole('radio', { name: /^Private/ })).toBeEnabled()
  })

  it('re-seeds from the collection each time it opens', () => {
    const first = makeCollection({ name: 'First' })
    const { rerender } = render(
      <AuthContext.Provider value={makeAuth('admin')}>
        <CollectionEditDialog open onClose={vi.fn()} onSave={vi.fn()} collection={first} />
      </AuthContext.Provider>,
    )
    expect(screen.getByDisplayValue('First')).toBeInTheDocument()
    rerender(
      <AuthContext.Provider value={makeAuth('admin')}>
        <CollectionEditDialog open={false} onClose={vi.fn()} onSave={vi.fn()} collection={first} />
      </AuthContext.Provider>,
    )
    rerender(
      <AuthContext.Provider value={makeAuth('admin')}>
        <CollectionEditDialog
          open
          onClose={vi.fn()}
          onSave={vi.fn()}
          collection={makeCollection({ name: 'Second' })}
        />
      </AuthContext.Provider>,
    )
    expect(screen.getByDisplayValue('Second')).toBeInTheDocument()
  })

  it('advances baseline on a mid-open version bump without reseeding fields (#1567)', async () => {
    // After a partial save (metadata PATCH ok, chained move failed) the page
    // feeds the saved record back as `collection` — the dialog must adopt the
    // new version/baseline but keep the user's in-progress field values.
    const user = userEvent.setup()
    const saved = makeCollection({ id: 9, name: 'Saved name', version: 5 })
    const { rerender } = renderDialog({
      collection: makeCollection({ id: 9, name: 'Original', version: 4 }),
    })
    const nameField = screen.getByLabelText('Collection name')
    await user.clear(nameField)
    await user.type(nameField, 'Typed name')

    rerender(
      <AuthContext.Provider value={makeAuth('admin')}>
        <CollectionEditDialog open onClose={vi.fn()} onSave={vi.fn()} collection={saved} />
      </AuthContext.Provider>,
    )

    // The typed value survives — only baseline/version advance.
    expect(screen.getByDisplayValue('Typed name')).toBeInTheDocument()
  })

  it('does not regress baseline when the prop delivers an older record', () => {
    const { rerender } = renderDialog({
      collection: makeCollection({ id: 9, name: 'Newer', version: 5 }),
    })
    rerender(
      <AuthContext.Provider value={makeAuth('admin')}>
        <CollectionEditDialog
          open
          onClose={vi.fn()}
          onSave={vi.fn()}
          collection={makeCollection({ id: 9, name: 'Older', version: 3 })}
        />
      </AuthContext.Provider>,
    )
    // An older record arriving while open is stale data — ignore it.
    expect(screen.getByDisplayValue('Newer')).toBeInTheDocument()
  })
})
