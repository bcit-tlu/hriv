import { useContext, useState, useEffect, useRef, useMemo } from 'react'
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
import type { Category, CollectionVisibility, Group, Program } from '../types'
import { findIncompatibleDescendants, findIncompatibleDescendantsByGroup } from '../categoryUtils'
import { getAttachableProgramIds } from '../programAttach'

const filter = createFilterOptions<string>()

interface EditCategoryDialogProps {
  open: boolean
  onClose: () => void
  onSave: (
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
    status?: 'active' | 'hidden',
  ) => void | Promise<void>
  currentLabel: string
  siblingNames?: string[]
  programs?: Program[]
  currentProgramIds?: number[]
  /** Program IDs inherited from ancestor categories (read-only display). */
  inheritedProgramIds?: number[]
  groups?: Group[]
  currentGroupIds?: number[]
  /** Group IDs inherited from ancestor categories (read-only display). */
  inheritedGroupIds?: number[]
  /** Current visibility status of the category being edited. */
  categoryStatus?: string | null
  /** Whether an ancestor category is hidden (inherited hidden state). */
  ancestorHidden?: boolean
  /** Descendant categories walked recursively to detect incompatible program/group restrictions. */
  childCategories?: Category[]
}

export default function EditCategoryDialog({
  open,
  onClose,
  onSave,
  currentLabel,
  siblingNames = [],
  programs = [],
  currentProgramIds = [],
  inheritedProgramIds = [],
  groups = [],
  currentGroupIds = [],
  inheritedGroupIds = [],
  categoryStatus,
  ancestorHidden = false,
  childCategories = [],
}: EditCategoryDialogProps) {
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The unified ladder (#1982): 'restricted' = the category carries (or
  // inherits) program/group picks, 'public' = none; Hidden rides `status`.
  const [audience, setAudience] = useState<'restricted' | 'public'>('public')
  const [selectedProgramIds, setSelectedProgramIds] = useState<Set<number>>(new Set())
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<number>>(new Set())
  const [statusHidden, setStatusHidden] = useState(false)
  const auth = useContext(AuthContext)
  const user = auth?.currentUser ?? null
  const restrictProgramIds = getAttachableProgramIds(user)

  // Populate state from props when dialog opens (false → true transition only)
  const prevOpen = useRef(false)
  useEffect(() => {
    if (open && !prevOpen.current) {
      setLabel(currentLabel)
      setError(null)
      // When ancestor restrictions exist, filter out any selected programs
      // that aren't in the inherited set (they'd be unreachable anyway).
      const validIds =
        inheritedProgramIds.length > 0
          ? currentProgramIds.filter((id) => inheritedProgramIds.includes(id))
          : currentProgramIds
      setSelectedProgramIds(new Set(validIds))
      const validGroupIds =
        inheritedGroupIds.length > 0
          ? currentGroupIds.filter((id) => inheritedGroupIds.includes(id))
          : currentGroupIds
      setSelectedGroupIds(new Set(validGroupIds))
      setAudience(
        validIds.length +
          validGroupIds.length +
          inheritedProgramIds.length +
          inheritedGroupIds.length >
          0
          ? 'restricted'
          : 'public',
      )
      setStatusHidden(categoryStatus === 'hidden')
    }
    prevOpen.current = open
  }, [
    open,
    currentLabel,
    currentProgramIds,
    inheritedProgramIds,
    currentGroupIds,
    inheritedGroupIds,
    categoryStatus,
  ])

  const exactMatch = useMemo(
    () =>
      label.trim().toLowerCase() !== currentLabel.toLowerCase() &&
      siblingNames.some((s) => s.toLowerCase() === label.trim().toLowerCase()),
    [siblingNames, label, currentLabel],
  )

  const handleClose = () => {
    setLabel('')
    setError(null)
    setAudience('public')
    setSelectedProgramIds(new Set())
    setSelectedGroupIds(new Set())
    setStatusHidden(false)
    onClose()
  }

  // The audience radio writes picks-presence only — Hidden stays
  // `status='hidden'` on the header button (#2028), keeping the audience
  // picks underneath so a show restores them unchanged.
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

  const programsChanged = useMemo(() => {
    // Use the same filtered baseline that was used to initialize selectedProgramIds,
    // so that filtering out unreachable programs on open doesn't count as a change.
    const baseline =
      inheritedProgramIds.length > 0
        ? currentProgramIds.filter((id) => inheritedProgramIds.includes(id))
        : currentProgramIds
    const currentSet = new Set(baseline)
    const effectiveIds = audience === 'restricted' ? selectedProgramIds : new Set<number>()
    if (currentSet.size !== effectiveIds.size) return true
    for (const id of effectiveIds) {
      if (!currentSet.has(id)) return true
    }
    return false
  }, [currentProgramIds, inheritedProgramIds, selectedProgramIds, audience])

  const groupsChanged = useMemo(() => {
    const baseline =
      inheritedGroupIds.length > 0
        ? currentGroupIds.filter((id) => inheritedGroupIds.includes(id))
        : currentGroupIds
    const currentSet = new Set(baseline)
    const effectiveIds = audience === 'restricted' ? selectedGroupIds : new Set<number>()
    if (currentSet.size !== effectiveIds.size) return true
    for (const id of effectiveIds) {
      if (!currentSet.has(id)) return true
    }
    return false
  }, [currentGroupIds, inheritedGroupIds, selectedGroupIds, audience])

  const statusChanged = statusHidden !== (categoryStatus === 'hidden')

  const incompatibleChildren = useMemo(() => {
    if (audience !== 'restricted' || selectedProgramIds.size === 0) return []
    return findIncompatibleDescendants(childCategories, Array.from(selectedProgramIds))
  }, [childCategories, audience, selectedProgramIds])
  const incompatibleChildrenByGroup = useMemo(() => {
    if (audience !== 'restricted' || selectedGroupIds.size === 0) return []
    return findIncompatibleDescendantsByGroup(childCategories, Array.from(selectedGroupIds))
  }, [childCategories, audience, selectedGroupIds])

  const scopeMissing =
    audience === 'restricted' &&
    selectedProgramIds.size === 0 &&
    selectedGroupIds.size === 0 &&
    inheritedProgramIds.length === 0 &&
    inheritedGroupIds.length === 0

  const handleSubmit = async () => {
    const trimmed = label.trim()
    if (!trimmed) return
    const labelChanged = trimmed !== currentLabel
    if (!labelChanged && !programsChanged && !groupsChanged && !statusChanged) return
    const programIds =
      programs.length > 0 || inheritedProgramIds.length > 0
        ? audience === 'restricted'
          ? Array.from(selectedProgramIds)
          : []
        : undefined
    const groupIds =
      groups.length > 0 || inheritedGroupIds.length > 0
        ? audience === 'restricted'
          ? Array.from(selectedGroupIds)
          : []
        : undefined
    const status = statusChanged ? (statusHidden ? 'hidden' : 'active') : undefined
    setSaving(true)
    setError(null)
    try {
      await onSave(trimmed, programIds, groupIds, status)
      setLabel('')
      setAudience('public')
      setSelectedProgramIds(new Set())
      setSelectedGroupIds(new Set())
      setStatusHidden(false)
      onClose()
    } catch (err) {
      setError(userMessage(err, 'Failed to rename category.'))
    } finally {
      setSaving(false)
    }
  }

  const labelChanged = label.trim() !== '' && label.trim() !== currentLabel

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="xs" fullWidth>
      {/* The button sits beside the title, not inside the h2 — a button in
          the heading would leak into the dialog's accessible name. */}
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', pr: 2 }}>
        <DialogTitle sx={{ flex: '1 1 max-content', minWidth: 0 }}>Edit Category</DialogTitle>
        {/* Hidden rides this header button (#2028) as `status='hidden'`;
            a parent-hidden category reports the inherited state disabled,
            the "Hidden by Category" convention. */}
        <Box sx={{ flexShrink: 0, ml: 'auto' }}>
          <VisibilityStateMenu
            noun="category"
            hidden={statusHidden}
            onToggle={setStatusHidden}
            disabled={saving}
            inheritedHidden={ancestorHidden}
            inheritedLabel="Hidden by parent"
            inheritedTooltip="This category is hidden because a parent category is hidden."
          />
        </Box>
      </Box>
      <DialogContent>
        <Autocomplete
          freeSolo
          options={siblingNames}
          filterOptions={(options, state) => {
            if (!state.inputValue) return []
            return filter(options, state).filter(
              (o) => o.toLowerCase() !== currentLabel.toLowerCase(),
            )
          }}
          inputValue={label}
          onInputChange={(_e, value, reason) => {
            if (reason !== 'reset') setLabel(value)
          }}
          disableClearable
          renderInput={(params) => (
            <TextField
              {...params}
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
            currentProgramIds={currentProgramIds}
            currentGroupIds={currentGroupIds}
            inheritedProgramIds={inheritedProgramIds}
            inheritedGroupIds={inheritedGroupIds}
          >
            {incompatibleChildren.length > 0 && (
              <Alert severity="warning" sx={{ mt: 2 }}>
                The following sub-categor{incompatibleChildren.length === 1 ? 'y has' : 'ies have'}{' '}
                program restrictions that are incompatible with your selection and will become
                hidden from all students: <strong>{incompatibleChildren.join(', ')}</strong>.
              </Alert>
            )}
            {incompatibleChildrenByGroup.length > 0 && (
              <Alert severity="warning" sx={{ mt: 2 }}>
                The following sub-categor
                {incompatibleChildrenByGroup.length === 1 ? 'y has' : 'ies have'} group restrictions
                that are incompatible with your selection and will become hidden from all students:{' '}
                <strong>{incompatibleChildrenByGroup.join(', ')}</strong>.
              </Alert>
            )}
          </AccessLevelField>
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
          disabled={
            !label.trim() ||
            (!labelChanged && !programsChanged && !groupsChanged && !statusChanged) ||
            scopeMissing ||
            saving
          }
        >
          Save
        </Button>
      </DialogActions>
    </Dialog>
  )
}
