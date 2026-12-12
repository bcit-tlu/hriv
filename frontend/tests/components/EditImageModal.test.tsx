import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import EditImageModal from '../../src/components/EditImageModal'
import type { ApiImage } from '../../src/api'

const baseImage: ApiImage = {
  id: 1,
  name: 'Test Image',
  thumb: '/thumb/1.jpg',
  tile_sources: '/tiles/1',
  category_id: null,
  copyright: null,
  description: null,
  active: true,
  sort_order: 0,
  metadata_extra: null,
  version: 1,
  width: 100,
  height: 100,
  file_size: 1024,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

function renderModal(overrides: Partial<Parameters<typeof EditImageModal>[0]> = {}) {
  const onClose = overrides.onClose ?? vi.fn()
  const onSave = overrides.onSave ?? vi.fn()
  const onDelete = overrides.onDelete ?? vi.fn()
  const onReplace = overrides.onReplace ?? undefined
  const result = render(
    <EditImageModal
      open={overrides.open ?? true}
      onClose={onClose}
      onSave={onSave}
      onDelete={onDelete}
      onReplace={onReplace}
      onCancelReplace={overrides.onCancelReplace}
      replaceUploadProgress={overrides.replaceUploadProgress}
      image={overrides.image ?? baseImage}
      categories={overrides.categories ?? []}
      programs={overrides.programs ?? []}
      groups={overrides.groups}
      recycleBinEnabled={overrides.recycleBinEnabled}
      onAddCategory={overrides.onAddCategory}
      onEditCategory={overrides.onEditCategory}
      onToggleVisibility={overrides.onToggleVisibility}
      onViewImage={overrides.onViewImage}
    />,
  )
  return { ...result, onClose, onSave, onDelete }
}

describe('EditImageModal – delete error toast', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows an error toast when delete fails', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockRejectedValue(new Error('Server error'))
    renderModal({ onDelete })

    const deleteBtn = screen.getByRole('button', { name: /delete/i })
    await user.click(deleteBtn)

    const confirmBtn = screen.getByRole('button', { name: /confirm delete/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(screen.getByText('Failed to delete image. Please try again.')).toBeInTheDocument()
    })
  })

  it('does not show an error toast when delete succeeds', async () => {
    const user = userEvent.setup()
    const onDelete = vi.fn().mockResolvedValue(undefined)
    renderModal({ onDelete })

    const deleteBtn = screen.getByRole('button', { name: /delete/i })
    await user.click(deleteBtn)

    const confirmBtn = screen.getByRole('button', { name: /confirm delete/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(onDelete).toHaveBeenCalledTimes(1)
    })
    expect(screen.queryByText('Failed to delete image. Please try again.')).not.toBeInTheDocument()
  })

  it('warns the delete is permanent when the recycle bin is off', async () => {
    const user = userEvent.setup()
    renderModal()

    await user.click(screen.getByRole('button', { name: /^delete image$/i }))

    expect(
      screen.getByText('This action cannot be undone. Click again to confirm.'),
    ).toBeInTheDocument()
  })

  it('points at Recently deleted when the recycle bin is on (#2089)', async () => {
    const user = userEvent.setup()
    renderModal({ recycleBinEnabled: true })

    await user.click(screen.getByRole('button', { name: /^delete image$/i }))

    expect(
      screen.getByText(
        'This moves the image to Recently deleted. An admin can restore it. Click again to confirm.',
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/cannot be undone/)).not.toBeInTheDocument()
  })
})

describe('EditImageModal – image replacement', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows drop zone text when onReplace is provided', () => {
    const onReplace = vi.fn()
    renderModal({ onReplace })

    expect(screen.getByText('Drag and drop to replace image')).toBeInTheDocument()
    expect(screen.getByText(/browse to upload/)).toBeInTheDocument()
  })

  it('shows Replace & Save button after file is selected', async () => {
    const user = userEvent.setup()
    const onReplace = vi.fn().mockResolvedValue(undefined)
    renderModal({ onReplace })

    const file = new File(['image-data'], 'photo.jpg', { type: 'image/jpeg' })
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(fileInput, file)

    expect(screen.getByText('photo.jpg')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /replace & save/i })).toBeInTheDocument()
  })

  it('shows confirmation warning on first Replace & Save click', async () => {
    const user = userEvent.setup()
    const onReplace = vi.fn().mockResolvedValue(undefined)
    renderModal({ onReplace })

    const file = new File(['image-data'], 'photo.jpg', { type: 'image/jpeg' })
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(fileInput, file)

    const replaceBtn = screen.getByRole('button', { name: /replace & save/i })
    await user.click(replaceBtn)

    await waitFor(() => {
      expect(screen.getByText(/replacing this image will delete/i)).toBeInTheDocument()
    })
    expect(screen.getByRole('button', { name: /confirm replace & save/i })).toBeInTheDocument()
  })

  it('calls onReplace after confirmation', async () => {
    const user = userEvent.setup()
    const onReplace = vi.fn().mockResolvedValue(undefined)
    renderModal({ onReplace })

    const file = new File(['image-data'], 'photo.jpg', { type: 'image/jpeg' })
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(fileInput, file)

    // First click: show confirmation
    const replaceBtn = screen.getByRole('button', { name: /replace & save/i })
    await user.click(replaceBtn)

    // Second click: confirm
    const confirmBtn = screen.getByRole('button', { name: /confirm replace & save/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(onReplace).toHaveBeenCalledTimes(1)
    })
    const callArgs = onReplace.mock.calls[0][0]
    expect(callArgs.file.name).toBe('photo.jpg')
    expect(callArgs.formData.name).toBe('Test Image')
  })

  it('clears selected file when Clear button is clicked', async () => {
    const user = userEvent.setup()
    const onReplace = vi.fn()
    renderModal({ onReplace })

    const file = new File(['image-data'], 'photo.jpg', { type: 'image/jpeg' })
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(fileInput, file)

    expect(screen.getByText('photo.jpg')).toBeInTheDocument()

    const clearBtn = screen.getByRole('button', { name: /clear/i })
    await user.click(clearBtn)

    expect(screen.queryByText('photo.jpg')).not.toBeInTheDocument()
    expect(screen.getByText('Drag and drop to replace image')).toBeInTheDocument()
  })

  it('shows Save button when no replacement file is selected', () => {
    const onReplace = vi.fn()
    renderModal({ onReplace })

    expect(screen.getByRole('button', { name: /^save$/i })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /replace & save/i })).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — form fields and save
// ---------------------------------------------------------------------------

describe('EditImageModal – form fields and save', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders all form fields with initial values', () => {
    renderModal({
      image: {
        ...baseImage,
        name: 'My Image',
        copyright: '© 2026',
        description: 'Test note',
        instructor_note: 'Staff note',
      },
    })

    expect(screen.getByDisplayValue('My Image')).toBeInTheDocument()
    expect(screen.getByDisplayValue('© 2026')).toBeInTheDocument()
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('Test note')
    expect(screen.getByRole('textbox', { name: 'Instructor note' })).toHaveValue('Staff note')
    expect(
      screen.getByText('Visible to instructors, staff and admins · 10/500'),
    ).toBeInTheDocument()
  })

  it('orders Name, Description, Copyright, Instructor note, Category (#2102 follow-up)', () => {
    renderModal()

    const fields = [
      screen.getByRole('textbox', { name: 'Name' }),
      screen.getByRole('textbox', { name: 'Description' }),
      screen.getByRole('textbox', { name: 'Copyright' }),
      screen.getByRole('textbox', { name: 'Instructor note' }),
      screen.getByRole('combobox', { name: 'Category' }),
    ]
    fields.slice(1).forEach((field, i) => {
      expect(fields[i].compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    })
  })

  it('calls onSave with form data when Save is clicked', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledTimes(1)
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Test Image',
        category_id: null,
        active: true,
      }),
    )
  })

  it('disables Save when name is empty', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    const nameInput = screen.getByDisplayValue('Test Image')
    await user.clear(nameInput)

    // Save button should be disabled when name is empty
    const saveBtn = screen.getByRole('button', { name: /^save$/i })
    expect(saveBtn).toBeDisabled()
    expect(onSave).not.toHaveBeenCalled()
  })

  it('updates copyright field', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    const copyrightInput = screen.getByLabelText('Copyright')
    await user.type(copyrightInput, '© BCIT 2026')

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ copyright: '© BCIT 2026' }))
  })

  it('updates the description field', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    const noteInput = screen.getByRole('textbox', { name: 'Description' })
    await user.type(noteInput, 'A sample note')

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ description: 'A sample note' }))
  })

  it('saves a trimmed instructor note', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    await user.type(screen.getByRole('textbox', { name: 'Instructor note' }), '  Staff only  ')
    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ instructor_note: 'Staff only' }))
  })

  it('sends empty values when existing description and instructor note are cleared', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal({
      image: {
        ...baseImage,
        description: 'Existing note',
        instructor_note: 'Existing staff note',
      },
    })

    await user.clear(screen.getByRole('textbox', { name: 'Description' }))
    await user.clear(screen.getByRole('textbox', { name: 'Instructor note' }))
    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({ description: '', instructor_note: '' }),
    )
  })

  it('includes measurement_scale and measurement_unit in metadata_extra', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal()

    const scaleInput = screen.getByLabelText('Scale (px per unit)')
    const unitInput = screen.getByLabelText('Unit')

    await user.type(scaleInput, '2.5')
    await user.click(unitInput)
    await user.click(screen.getByRole('option', { name: 'mm' }))

    await user.click(screen.getByRole('button', { name: /^save$/i }))

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata_extra: expect.objectContaining({
          measurement_scale: 2.5,
          measurement_unit: 'mm',
        }),
      }),
    )
  })

  it('saves a selected objective as objective_power without touching the scale', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal({
      image: { ...baseImage, metadata_extra: { canvas_annotations: [{ id: 'a' }] } },
    })
    await user.click(screen.getByLabelText('Objective'))
    await user.click(screen.getByRole('option', { name: '×40' }))
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    const saved = onSave.mock.calls[0][0].metadata_extra
    expect(saved).toEqual({ canvas_annotations: [{ id: 'a' }], objective_power: 40 })
  })

  it('pre-populates and clears a stored objective, keeping unusual values selectable', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal({
      image: { ...baseImage, metadata_extra: { objective_power: 2.5 } },
    })
    const objective = screen.getByLabelText('Objective')
    expect(objective).toHaveTextContent('×2.5')
    await user.click(objective)
    await user.click(screen.getByRole('option', { name: 'None' }))
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    expect(onSave.mock.calls[0][0].metadata_extra).toEqual({ objective_power: null })
  })

  it('does not send objective_power when the objective is unchanged', async () => {
    const user = userEvent.setup()
    const { onSave } = renderModal({
      image: { ...baseImage, metadata_extra: { objective_power: 40, measurement_scale: 7.3 } },
    })
    await user.clear(screen.getByLabelText('Name'))
    await user.type(screen.getByLabelText('Name'), 'Renamed')
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    expect(onSave.mock.calls[0][0].metadata_extra).toEqual({
      objective_power: 40,
      measurement_scale: 7.3,
      measurement_unit: null,
    })
  })

  it('renders Created and Modified timestamps', () => {
    renderModal({
      image: {
        ...baseImage,
        created_at: '2026-01-15T10:30:00Z',
        updated_at: '2026-02-20T14:00:00Z',
      },
    })

    expect(screen.getByText('Created:')).toBeInTheDocument()
    expect(screen.getByText('Modified:')).toBeInTheDocument()
  })

  it('renders measurement settings section', () => {
    renderModal()
    expect(screen.getByText('Measurement Settings')).toBeInTheDocument()
    expect(screen.getByLabelText('Scale (px per unit)')).toBeInTheDocument()
    expect(screen.getByLabelText('Unit')).toBeInTheDocument()
  })

  it('pre-populates measurement fields from metadata_extra', () => {
    renderModal({
      image: {
        ...baseImage,
        metadata_extra: { measurement_scale: 5.0, measurement_unit: 'um' },
      },
    })

    expect(screen.getByDisplayValue('5')).toBeInTheDocument()
    expect(screen.getByLabelText('Unit')).toHaveTextContent('µm')
  })

  it('keeps a legacy free-text unit selectable', async () => {
    const user = userEvent.setup()
    renderModal({
      image: {
        ...baseImage,
        metadata_extra: { measurement_scale: 5.0, measurement_unit: 'px' },
      },
    })
    const unit = screen.getByLabelText('Unit')
    expect(unit).toHaveTextContent('px')
    await user.click(unit)
    expect(screen.getByRole('option', { name: 'cm' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'None' })).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — View Image with unsaved changes
// ---------------------------------------------------------------------------

describe('EditImageModal – View Image', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders View Image button when onViewImage is provided', () => {
    renderModal({ onViewImage: vi.fn() })
    expect(screen.getByRole('button', { name: /view image/i })).toBeInTheDocument()
  })

  it('does not render View Image button when onViewImage is omitted', () => {
    renderModal()
    expect(screen.queryByRole('button', { name: /view image/i })).not.toBeInTheDocument()
  })

  it('calls onViewImage directly when form is not dirty', async () => {
    const user = userEvent.setup()
    const onViewImage = vi.fn()
    renderModal({ onViewImage })

    await user.click(screen.getByRole('button', { name: /view image/i }))
    expect(onViewImage).toHaveBeenCalledTimes(1)
  })

  it('shows unsaved changes warning when form is dirty', async () => {
    const user = userEvent.setup()
    const onViewImage = vi.fn()
    renderModal({ onViewImage })

    // Make the form dirty by changing the name
    const nameInput = screen.getByDisplayValue('Test Image')
    await user.type(nameInput, ' modified')

    await user.click(screen.getByRole('button', { name: /view image/i }))

    expect(onViewImage).not.toHaveBeenCalled()
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /discard & view/i })).toBeInTheDocument()
  })

  it('treats an instructor note edit as an unsaved change', async () => {
    const user = userEvent.setup()
    const onViewImage = vi.fn()
    renderModal({ onViewImage })

    await user.type(screen.getByRole('textbox', { name: 'Instructor note' }), 'x')
    await user.click(screen.getByRole('button', { name: /view image/i }))

    expect(onViewImage).not.toHaveBeenCalled()
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument()
  })

  it('calls onViewImage when Discard & View is clicked', async () => {
    const user = userEvent.setup()
    const onViewImage = vi.fn()
    renderModal({ onViewImage })

    const nameInput = screen.getByDisplayValue('Test Image')
    await user.type(nameInput, ' modified')

    await user.click(screen.getByRole('button', { name: /view image/i }))
    await user.click(screen.getByRole('button', { name: /discard & view/i }))

    expect(onViewImage).toHaveBeenCalledTimes(1)
  })

  it('cancels unsaved changes warning', async () => {
    const user = userEvent.setup()
    const onViewImage = vi.fn()
    renderModal({ onViewImage })

    const nameInput = screen.getByDisplayValue('Test Image')
    await user.type(nameInput, ' modified')

    await user.click(screen.getByRole('button', { name: /view image/i }))
    expect(screen.getByText(/unsaved changes/i)).toBeInTheDocument()

    // Scope to the warning bar so we click its Cancel, not the dialog-actions Cancel
    const warningBar = screen
      .getByText(/unsaved changes/i)
      .closest('[data-testid="unsaved-changes-bar"]')!
    await user.click(within(warningBar as HTMLElement).getByRole('button', { name: /cancel/i }))

    await waitFor(() => {
      expect(screen.queryByText(/unsaved changes/i)).not.toBeInTheDocument()
    })
    expect(onViewImage).not.toHaveBeenCalled()
  })
})

// ---------------------------------------------------------------------------
// Tests — replace error handling
// ---------------------------------------------------------------------------

describe('EditImageModal – replace error', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('shows error alert when replace fails', async () => {
    const user = userEvent.setup()
    const onReplace = vi.fn().mockRejectedValue(new Error('Upload failed'))
    renderModal({ onReplace })

    const file = new File(['image-data'], 'photo.jpg', { type: 'image/jpeg' })
    const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement
    await user.upload(fileInput, file)

    // First click: show confirmation
    const replaceBtn = screen.getByRole('button', { name: /replace & save/i })
    await user.click(replaceBtn)

    // Second click: confirm
    const confirmBtn = screen.getByRole('button', { name: /confirm replace & save/i })
    await user.click(confirmBtn)

    await waitFor(() => {
      expect(screen.getByText('Failed to replace image. Please try again.')).toBeInTheDocument()
    })
  })

  it('shows upload progress bar when replaceUploadProgress is set', () => {
    renderModal({
      onReplace: vi.fn(),
      replaceUploadProgress: 0.45,
    })

    expect(screen.getByText(/uploading replacement/i)).toBeInTheDocument()
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — dialog open/close
// ---------------------------------------------------------------------------

describe('EditImageModal – dialog behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not render content when open is false', () => {
    renderModal({ open: false })
    expect(screen.queryByText('Edit Details')).not.toBeInTheDocument()
  })

  it('calls onClose when Cancel button is clicked', async () => {
    const user = userEvent.setup()
    const { onClose } = renderModal()

    await user.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('does not render form when open is false', () => {
    renderModal({ open: false })
    expect(screen.queryByText('Edit Details')).not.toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Tests — 3-state visibility button
// ---------------------------------------------------------------------------

describe('EditImageModal – visibility button states', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const hiddenCategory = {
    id: 10,
    label: 'Hidden Cat',
    parentId: null,
    status: 'hidden' as const,
    sortOrder: 0,
    version: 1,
    programIds: [] as number[],
    groupIds: [] as number[],
    children: [],
    images: [],
  }

  const visibleCategory = {
    id: 20,
    label: 'Visible Cat',
    parentId: null,
    status: null,
    sortOrder: 0,
    version: 1,
    programIds: [] as number[],
    groupIds: [] as number[],
    children: [],
    images: [],
  }

  it('shows "Hide Image" button when image is active and category is visible', () => {
    renderModal({
      image: { ...baseImage, active: true, category_id: 20 },
      categories: [visibleCategory],
    })

    const btn = screen.getByRole('button', { name: /hide \w+ from students/i })
    expect(btn).toBeEnabled()
    expect(btn).toHaveTextContent('Hide Image')
  })

  it('shows "Show Image" button when image is directly hidden', () => {
    renderModal({
      image: { ...baseImage, active: false, category_id: 20 },
      categories: [visibleCategory],
    })

    const btn = screen.getByRole('button', { name: /show \w+ to students/i })
    expect(btn).toBeEnabled()
    expect(btn).toHaveTextContent('Show Image')
  })

  it('shows disabled "Hidden by Category" when image category is hidden', () => {
    renderModal({
      image: { ...baseImage, active: true, category_id: 10 },
      categories: [hiddenCategory],
    })

    const btn = screen.getByRole('button', { name: /hidden by category/i })
    expect(btn).toBeDisabled()
    expect(btn).toHaveTextContent('Hidden by Category')
  })

  it('toggles local active state without calling API — committed on Save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    renderModal({
      onSave,
      image: { ...baseImage, active: true, category_id: 20 },
      categories: [visibleCategory],
    })

    // Click "Hide Image" — should flip to "Show Image" locally
    await user.click(screen.getByRole('button', { name: /hide \w+ from students/i }))
    expect(screen.getByRole('button', { name: /show \w+ to students/i })).toBeInTheDocument()

    // Click Save — onSave should receive active: false
    await user.click(screen.getByRole('button', { name: /^save$/i }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ active: false }))
  })

  it('toggling visibility twice reverts to original active value on save', async () => {
    const user = userEvent.setup()
    const onSave = vi.fn()
    renderModal({
      onSave,
      image: { ...baseImage, active: true, category_id: 20 },
      categories: [visibleCategory],
    })

    // Toggle off then back on
    await user.click(screen.getByRole('button', { name: /hide \w+ from students/i }))
    await user.click(screen.getByRole('button', { name: /show \w+ to students/i }))

    await user.click(screen.getByRole('button', { name: /^save$/i }))
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ active: true }))
  })

  it('shows "Hidden by Category" when image is in a child of a hidden ancestor', () => {
    const parentHidden = {
      ...hiddenCategory,
      id: 10,
      label: 'Hidden Parent',
      children: [
        {
          id: 30,
          label: 'Child Cat',
          parentId: 10,
          status: null,
          sortOrder: 0,
          version: 1,
          programIds: [] as number[],
          groupIds: [] as number[],
          children: [],
          images: [],
        },
      ],
    }
    renderModal({
      image: { ...baseImage, active: true, category_id: 30 },
      categories: [parentHidden],
    })

    const btn = screen.getByRole('button', { name: /hidden by category/i })
    expect(btn).toBeDisabled()
  })
})

describe('EditImageModal – homed images (#2122)', () => {
  it('replaces the category picker with a move hint for collection-held images', () => {
    renderModal({ image: { ...baseImage, home_collection_id: 12 } as ApiImage })
    expect(screen.queryByRole('combobox', { name: /category/i })).not.toBeInTheDocument()
    expect(screen.getByText(/held by a collection/)).toBeInTheDocument()
  })

  it('keeps the category picker for non-homed images', () => {
    renderModal({})
    expect(screen.getByRole('combobox', { name: /category/i })).toBeInTheDocument()
    expect(screen.queryByText(/held by a collection/)).not.toBeInTheDocument()
  })
})
