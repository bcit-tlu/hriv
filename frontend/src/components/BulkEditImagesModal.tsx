import { useState, useCallback } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import FormControlLabel from '@mui/material/FormControlLabel'
import Snackbar from '@mui/material/Snackbar'
import Switch from '@mui/material/Switch'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { isCategoryHiddenInTree } from '../treeUtils'
import CategoryPickerSelect from './CategoryPickerSelect'
import InstructorNoteField from './InstructorNoteField'
import { MAX_NOTE_LENGTH } from '../constants'
import type { Category, Group, Program } from '../types'

interface BulkEditImagesModalProps {
  open: boolean
  onClose: () => void
  onSave: (data: {
    category_id?: number | null
    copyright?: string
    description?: string
    instructor_note?: string
    active?: boolean
  }) => Promise<void>
  onDelete: () => Promise<void>
  categories: Category[]
  selectedCount: number
  programs?: Program[]
  groups?: Group[]
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<number | void>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<void>
  onToggleVisibility?: (categoryId: number) => Promise<void>
  /** True when ALL selected images are in hidden categories (disables visibility switch). */
  allCategoryHidden?: boolean
  /** RECYCLE_BIN_ENABLED — rewords the delete confirm to mention Recently
   *  deleted (epic #2084). */
  recycleBinEnabled?: boolean
}

export default function BulkEditImagesModal({
  open,
  onClose,
  onSave,
  onDelete,
  categories,
  selectedCount,
  programs,
  groups,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  allCategoryHidden = false,
  recycleBinEnabled = false,
}: BulkEditImagesModalProps) {
  const [categoryId, setCategoryId] = useState<number | null>(null)
  const [categoryChanged, setCategoryChanged] = useState(false)
  const [copyright, setCopyright] = useState('')
  const [description, setDescription] = useState('')
  const [instructorNote, setInstructorNote] = useState('')
  const [active, setActive] = useState(true)
  const [activeChanged, setActiveChanged] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const nextCategoryHidden =
    categoryChanged && categoryId != null ? isCategoryHiddenInTree(categories, categoryId) : false
  const visibilityDisabled = categoryChanged ? nextCategoryHidden : allCategoryHidden
  const visibilityLabel = visibilityDisabled
    ? 'Visibility (hidden by category)'
    : 'Visibility (visible to students)'

  const resetForm = useCallback(() => {
    setCategoryId(null)
    setCategoryChanged(false)
    setCopyright('')
    setDescription('')
    setInstructorNote('')
    setActive(true)
    setActiveChanged(false)
    setConfirmDelete(false)
    setDeleteError(null)
    setSaveError(null)
    setSaving(false)
  }, [])

  const handleEnter = useCallback(() => {
    resetForm()
  }, [resetForm])

  const handleClose = () => {
    resetForm()
    onClose()
  }

  const handleSave = async () => {
    setSaveError(null)
    const data: {
      category_id?: number | null
      copyright?: string
      description?: string
      instructor_note?: string
      active?: boolean
    } = {}
    if (categoryChanged) data.category_id = categoryId
    if (copyright.trim()) data.copyright = copyright.trim()
    // Blank means "no change": omitted fields keep each image's stored value.
    if (description.trim()) data.description = description.trim()
    if (instructorNote.trim()) data.instructor_note = instructorNote.trim()
    // A locked switch means the destination category governs visibility —
    // a toggle made before it locked must not leak into the payload.
    if (activeChanged && !visibilityDisabled) data.active = active
    setSaving(true)
    try {
      await onSave(data)
      resetForm()
    } catch {
      setSaving(false)
      setSaveError('Failed to save changes. Please try again.')
    }
  }

  const handleDelete = async () => {
    setDeleteError(null)
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setSaving(true)
    try {
      await onDelete()
      resetForm()
    } catch {
      setSaving(false)
      setDeleteError('Failed to delete images. Please try again.')
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      TransitionProps={{ onEnter: handleEnter }}
    >
      <DialogTitle>Bulk Edit Images</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          Editing {selectedCount} selected {selectedCount === 1 ? 'image' : 'images'}. Only fields
          you fill in will be updated.
        </Typography>

        <Box>
          <CategoryPickerSelect
            categories={categories}
            value={categoryId}
            onChange={(id) => {
              setCategoryId(id)
              setCategoryChanged(true)
            }}
            label="Move to Category"
            placeholder={!categoryChanged ? '(no change)' : undefined}
            onAddCategory={onAddCategory}
            onEditCategory={onEditCategory}
            onToggleVisibility={onToggleVisibility}
            programs={programs}
            groups={groups}
          />
        </Box>
        <TextField
          label="Copyright"
          fullWidth
          variant="outlined"
          value={copyright}
          onChange={(e) => setCopyright(e.target.value)}
        />
        <TextField
          label="Description"
          fullWidth
          variant="outlined"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          multiline
          minRows={3}
          maxRows={10}
          slotProps={{ htmlInput: { maxLength: MAX_NOTE_LENGTH } }}
          helperText={`${description.length}/${MAX_NOTE_LENGTH}`}
        />
        <InstructorNoteField value={instructorNote} onChange={setInstructorNote} />
        <FormControlLabel
          control={
            <Switch
              checked={active}
              onChange={(e) => {
                setActive(e.target.checked)
                setActiveChanged(true)
              }}
              disabled={visibilityDisabled}
            />
          }
          label={visibilityLabel}
        />

        <Divider />

        {/* Delete */}
        <Box>
          <Button
            size="small"
            color="error"
            variant={confirmDelete ? 'contained' : 'outlined'}
            onClick={handleDelete}
            disabled={saving}
            fullWidth
          >
            {confirmDelete
              ? `Confirm Delete ${selectedCount} ${selectedCount === 1 ? 'Image' : 'Images'}`
              : `Delete ${selectedCount} Selected ${selectedCount === 1 ? 'Image' : 'Images'}`}
          </Button>
          {confirmDelete && (
            <Typography
              variant="caption"
              color={recycleBinEnabled ? 'text.secondary' : 'error'}
              sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
            >
              {recycleBinEnabled
                ? 'This moves the images to Recently deleted. An admin can restore them. Click again to confirm.'
                : 'This action cannot be undone. Click again to confirm.'}
            </Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={handleClose} disabled={saving}>
          Cancel
        </Button>
        <Button size="small" onClick={handleSave} variant="contained" disabled={saving}>
          {saving ? 'Saving…' : 'Save Changes'}
        </Button>
      </DialogActions>
      <Snackbar
        open={deleteError !== null}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setDeleteError(null)
        }}
      >
        <Alert severity="error" variant="filled" onClose={() => setDeleteError(null)}>
          {deleteError}
        </Alert>
      </Snackbar>
      <Snackbar
        open={saveError !== null}
        autoHideDuration={6000}
        onClose={(_event, reason) => {
          if (reason === 'clickaway') return
          setSaveError(null)
        }}
      >
        <Alert severity="error" variant="filled" onClose={() => setSaveError(null)}>
          {saveError}
        </Alert>
      </Snackbar>
    </Dialog>
  )
}
