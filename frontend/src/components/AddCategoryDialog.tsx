import { useContext, useState, useRef, useCallback, useMemo } from 'react'
import Alert from '@mui/material/Alert'
import Autocomplete, { createFilterOptions } from '@mui/material/Autocomplete'
import Box from '@mui/material/Box'
import { userMessage } from '../api'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import TextField from '@mui/material/TextField'
import { AuthContext } from '../authContextValue'
import AccessLevelField from './AccessLevelField'
import VisibilityStateMenu from './VisibilityStateMenu'
import type { CollectionVisibility, Group, Program } from '../types'
import { getAttachableProgramIds } from '../programAttach'

const filter = createFilterOptions<string>()
const EMPTY_IDS: number[] = []

interface AddCategoryDialogProps {
  open: boolean
  onClose: () => void
  /** `status` carries the Hidden level (`'hidden'`); absent when the new
   *  category is Public or Restricted (#1982). */
  onAdd: (
    label: string,
    programIds: number[],
    groupIds: number[],
    status?: 'active' | 'hidden',
  ) => void | Promise<void>
  parentLabel?: string
  ancestorHidden?: boolean
  siblingNames?: string[]
  programs?: Program[]
  /** Effective inherited program IDs from ancestors (narrowing semantics). */
  inheritedProgramIds?: number[]
  groups?: Group[]
  /** Effective inherited group IDs from ancestors (narrowing semantics). */
  inheritedGroupIds?: number[]
}

export default function AddCategoryDialog({
  open,
  onClose,
  onAdd,
  parentLabel,
  ancestorHidden,
  siblingNames = [],
  programs = [],
  inheritedProgramIds = EMPTY_IDS,
  groups = [],
  inheritedGroupIds = EMPTY_IDS,
}: AddCategoryDialogProps) {
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The unified ladder (#1982): 'restricted' = the category carries program
  // or group picks, 'public' = none; Hidden rides `status`, not the audience.
  const [audience, setAudience] = useState<'restricted' | 'public'>('public')
  const [statusHidden, setStatusHidden] = useState(false)
  const [selectedProgramIds, setSelectedProgramIds] = useState<Set<number>>(new Set())
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<number>>(new Set())
  const inputRef = useRef<HTMLInputElement>(null)
  const auth = useContext(AuthContext)
  const user = auth?.currentUser ?? null
  const restrictProgramIds = getAttachableProgramIds(user)

  // Pre-populate with parent restrictions when dialog opens (render-time adjustment)
  const [prevDialogOpen, setPrevDialogOpen] = useState(false)
  if (open && !prevDialogOpen) {
    setLabel('')
    setError(null)
    setSaving(false)
    setStatusHidden(false)
    setSelectedProgramIds(new Set(inheritedProgramIds))
    setSelectedGroupIds(new Set(inheritedGroupIds))
    setAudience(inheritedProgramIds.length + inheritedGroupIds.length > 0 ? 'restricted' : 'public')
  }
  if (open !== prevDialogOpen) setPrevDialogOpen(open)

  const exactMatch = useMemo(
    () => siblingNames.some((s) => s.toLowerCase() === label.trim().toLowerCase()),
    [siblingNames, label],
  )

  const handleEntered = useCallback(() => {
    inputRef.current?.focus()
  }, [])

  const handleClose = () => {
    setLabel('')
    setError(null)
    setAudience('public')
    setStatusHidden(false)
    setSelectedProgramIds(new Set())
    setSelectedGroupIds(new Set())
    onClose()
  }

  // The audience radio writes picks-presence only — categories have no
  // `visibility` column; Hidden stays `status='hidden'` on the header
  // button (#2028), keeping the picks underneath so a show restores them.
  const applyAudience = (next: CollectionVisibility) => {
    if (next !== 'private') setAudience(next)
  }

  const toggleProgram = (programId: number) => {
    setSelectedProgramIds((prev) => {
      const next = new Set(prev)
      if (next.has(programId)) {
        next.delete(programId)
      } else {
        next.add(programId)
      }
      return next
    })
  }

  const toggleGroup = (groupId: number) => {
    setSelectedGroupIds((prev) => {
      const next = new Set(prev)
      if (next.has(groupId)) {
        next.delete(groupId)
      } else {
        next.add(groupId)
      }
      return next
    })
  }

  const scopeMissing =
    audience === 'restricted' &&
    selectedProgramIds.size === 0 &&
    selectedGroupIds.size === 0 &&
    inheritedProgramIds.length === 0 &&
    inheritedGroupIds.length === 0

  const handleSubmit = async () => {
    const trimmed = label.trim()
    if (!trimmed) return
    const programIds = audience === 'restricted' ? Array.from(selectedProgramIds) : []
    const groupIds = audience === 'restricted' ? Array.from(selectedGroupIds) : []
    setSaving(true)
    setError(null)
    try {
      await onAdd(trimmed, programIds, groupIds, statusHidden ? 'hidden' : undefined)
      setLabel('')
      setAudience('public')
      setStatusHidden(false)
      setSelectedProgramIds(new Set())
      setSelectedGroupIds(new Set())
      onClose()
    } catch (err) {
      setError(userMessage(err, 'Failed to add category.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="xs"
      fullWidth
      TransitionProps={{ onEntered: handleEntered }}
    >
      {/* The button sits beside the title, not inside the h2 — a button in
          the heading would leak into the dialog's accessible name. */}
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', pr: 2 }}>
        <DialogTitle sx={{ flex: '1 1 max-content', minWidth: 0 }}>
          {parentLabel ? `New Category in ${parentLabel}` : 'New Category'}
        </DialogTitle>
        {/* Hidden rides this header button (#2028) as `status='hidden'`. */}
        <Box sx={{ flexShrink: 0, ml: 'auto' }}>
          <VisibilityStateMenu
            noun="category"
            hidden={statusHidden}
            onToggle={setStatusHidden}
            disabled={saving}
          />
        </Box>
      </Box>
      <DialogContent>
        {ancestorHidden && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Hidden by parent. This visibility setting applies when the parent is shown.
          </Alert>
        )}
        <Autocomplete
          freeSolo
          options={siblingNames}
          filterOptions={(options, state) => {
            if (!state.inputValue) return []
            return filter(options, state)
          }}
          inputValue={label}
          onInputChange={(_e, value, reason) => {
            if (reason !== 'reset') setLabel(value)
          }}
          disableClearable
          renderInput={(params) => (
            <TextField
              {...params}
              inputRef={inputRef}
              autoFocus
              margin="dense"
              label="Category name"
              fullWidth
              variant="outlined"
              helperText={exactMatch ? 'This name already exists at this level' : undefined}
              error={exactMatch}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  e.stopPropagation()
                  handleSubmit()
                }
              }}
            />
          )}
        />
        <Box sx={{ mt: 2 }}>
          <AccessLevelField
            item="category"
            audience={audience}
            hidden={statusHidden}
            onAudienceChange={applyAudience}
            role={user?.role}
            userId={user?.id}
            programs={programs}
            groups={groups}
            selectedProgramIds={selectedProgramIds}
            selectedGroupIds={selectedGroupIds}
            onProgramToggle={toggleProgram}
            onGroupToggle={toggleGroup}
            attachableProgramIds={restrictProgramIds}
            inheritedProgramIds={inheritedProgramIds}
            inheritedGroupIds={inheritedGroupIds}
          />
        </Box>
        {error && (
          <Alert severity="error" sx={{ mt: 1 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={handleClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          onClick={handleSubmit}
          variant="contained"
          disabled={!label.trim() || scopeMissing || saving}
        >
          Create
        </Button>
      </DialogActions>
    </Dialog>
  )
}
