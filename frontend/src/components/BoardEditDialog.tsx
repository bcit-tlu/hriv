import { useContext, useRef, useState } from 'react'
import { isSubmitKey, useInitialFocus } from '../formKeys'
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Stack,
  TextField,
  Typography,
} from '@mui/material'
import { ApiError, createBoard, deleteBoard, fetchBoard, updateBoard, userMessage } from '../api'
import { AuthContext } from '../authContextValue'
import { getAttachableProgramIds } from '../programAttach'
import AccessLevelField from './AccessLevelField'
import HideShowButton from './HideShowButton'
import type { ApiBoardSummary, BoardVisibility, Group, Program } from '../types'

export interface BoardEditDialogProps {
  board?: ApiBoardSummary | null
  programs?: Program[]
  groups?: Group[]
  onClose: () => void
  onSaved: (board: ApiBoardSummary) => void
  onDeleted?: () => void
  /** Admin view-all opt-in (#1985) — rides the edit/delete/reload calls so
   *  an open elevated Board stays writable. */
  adminAccess?: boolean
  /** Portal host — forwarded so the dialog stays inside a fullscreen
   *  viewer when it's opened from a portalled Board dialog. */
  container?: HTMLElement | null
}

export interface BoardFieldsProps {
  name: string
  onNameChange: (value: string) => void
  description: string
  onDescriptionChange: (value: string) => void
  visibility: BoardVisibility
  onVisibilityChange: (value: BoardVisibility) => void
  /** Curatorial flag — stored as `hidden` and toggled by the host's header
   *  Hide/Show button, not the radio (epic #1975 §11, #2028). */
  hidden: boolean
  programIds: number[]
  onProgramIdsChange: (value: number[]) => void
  groupIds: number[]
  onGroupIdsChange: (value: number[]) => void
  baseline?: ApiBoardSummary | null
  programs?: Program[]
  groups?: Group[]
  disabled?: boolean
}

/** The editable Board fields shared by BoardEditDialog and MarkerFormDialog's
 *  slide-in Add Board pane: name, description and the "Visible to" audience
 *  control — scope changes need `can_change_scope`; the `hidden` flag rides
 *  `can_hide` alone and toggles from the host's header Hide/Show button
 *  (the curatorial carve-out, #1981, #2028). */
export function BoardFields({
  name,
  onNameChange,
  description,
  onDescriptionChange,
  visibility,
  onVisibilityChange,
  hidden,
  programIds,
  onProgramIdsChange,
  groupIds,
  onGroupIdsChange,
  baseline = null,
  programs = [],
  groups = [],
  disabled = false,
}: BoardFieldsProps) {
  const user = useContext(AuthContext)?.currentUser ?? null
  const canChangeScope = baseline == null || baseline.permissions.can_change_scope
  const attachable = getAttachableProgramIds(user)
  const nameRef = useRef<HTMLInputElement>(null)
  useInitialFocus(nameRef, !disabled)
  const toggle = (ids: number[], id: number) =>
    ids.includes(id) ? ids.filter((value) => value !== id) : [...ids, id]
  return (
    <>
      <TextField
        label="Name"
        required
        inputRef={nameRef}
        value={name}
        onChange={(e) => onNameChange(e.target.value)}
        disabled={disabled}
      />
      <TextField
        label="Description"
        multiline
        minRows={2}
        value={description}
        onChange={(e) => onDescriptionChange(e.target.value)}
        disabled={disabled}
      />
      <AccessLevelField
        item="board"
        audience={visibility}
        hidden={hidden}
        onAudienceChange={onVisibilityChange}
        role={user?.role}
        userId={user?.id}
        canChangeScope={canChangeScope}
        hasCoOwners={(baseline?.owners.length ?? 0) > 1}
        disabled={disabled}
        programs={programs}
        groups={groups}
        selectedProgramIds={new Set(programIds)}
        selectedGroupIds={new Set(groupIds)}
        onProgramToggle={(id) => onProgramIdsChange(toggle(programIds, id))}
        onGroupToggle={(id) => onGroupIdsChange(toggle(groupIds, id))}
        attachableProgramIds={attachable}
        currentProgramIds={baseline?.program_ids ?? []}
        currentGroupIds={baseline?.group_ids ?? []}
      />
    </>
  )
}

export default function BoardEditDialog({
  board = null,
  programs = [],
  groups = [],
  onClose,
  onSaved,
  onDeleted,
  adminAccess = false,
  container,
}: BoardEditDialogProps) {
  const [baseline, setBaseline] = useState(board)
  const [name, setName] = useState(board?.name ?? '')
  const [description, setDescription] = useState(board?.description ?? '')
  const [visibility, setVisibility] = useState<BoardVisibility>(board?.visibility ?? 'private')
  const [hidden, setHidden] = useState(board?.hidden ?? false)
  const [programIds, setProgramIds] = useState<number[]>(board?.program_ids ?? [])
  const [groupIds, setGroupIds] = useState<number[]>(board?.group_ids ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const user = useContext(AuthContext)?.currentUser ?? null
  const isCurator = user?.role === 'instructor' || user?.role === 'admin'
  const canChangeScope = baseline == null || baseline.permissions.can_change_scope
  const canHide = baseline == null ? isCurator : baseline.permissions.can_hide
  const reload = async () => {
    if (!baseline) return
    setBusy(true)
    try {
      const fresh = await fetchBoard(baseline.id, undefined, adminAccess)
      setBaseline(fresh)
      setName(fresh.name)
      setDescription(fresh.description ?? '')
      setVisibility(fresh.visibility)
      setHidden(fresh.hidden)
      setProgramIds(fresh.program_ids)
      setGroupIds(fresh.group_ids)
      setConflict(false)
      setConfirmDelete(false)
      setError(null)
    } catch (err) {
      setError(userMessage(err, 'Unable to reload Board.'))
    } finally {
      setBusy(false)
    }
  }
  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      const scope = canChangeScope
        ? {
            visibility,
            program_ids: visibility === 'restricted' ? programIds : [],
            group_ids: visibility === 'restricted' ? groupIds : [],
          }
        : {}
      // `hidden` rides its own authority (can_hide) and is only sent when it
      // actually changes — the backend 403s on the key for callers without
      // hide authority, even a no-op (epic #1975 §11).
      const hide = canHide && hidden !== (baseline?.hidden ?? false) ? { hidden } : {}
      const values = {
        name: name.trim(),
        description: description.trim() || null,
        ...scope,
        ...hide,
      }
      const saved = baseline
        ? await updateBoard(baseline.id, { ...values, version: baseline.version }, adminAccess)
        : await createBoard(values)
      onSaved(saved)
      onClose()
    } catch (err) {
      setConflict(err instanceof ApiError && err.status === 409)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'This Board changed. Reload the latest version before saving.'
          : userMessage(err, 'Unable to save Board.'),
      )
    } finally {
      setBusy(false)
    }
  }
  const remove = async () => {
    if (!baseline || !onDeleted) return
    if (!confirmDelete) {
      setConfirmDelete(true)
      return
    }
    setBusy(true)
    setError(null)
    try {
      await deleteBoard(baseline.id, baseline.version, adminAccess)
      onDeleted()
      onClose()
    } catch (err) {
      setConflict(err instanceof ApiError && err.status === 409)
      setError(
        err instanceof ApiError && err.status === 409
          ? 'This Board changed. Reload the latest version before deleting.'
          : userMessage(err, 'Unable to delete Board.'),
      )
    } finally {
      setBusy(false)
    }
  }
  const editable = !baseline || baseline.permissions.can_edit
  const canSave =
    !busy &&
    !conflict &&
    editable &&
    !!name.trim() &&
    !(visibility === 'restricted' && programIds.length + groupIds.length === 0)
  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      fullWidth
      maxWidth="sm"
      container={container ?? undefined}
      aria-labelledby="board-edit-dialog-title"
    >
      {/* The button sits beside the title, not inside the h2 — a button in
          the heading would leak into the dialog's accessible name. */}
      <Box sx={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', pr: 2 }}>
        <DialogTitle
          id="board-edit-dialog-title"
          sx={{ flex: 1, minWidth: 0, pb: baseline ? undefined : 1 }}
        >
          {baseline ? 'Edit Board' : 'New Board'}
        </DialogTitle>
        {/* Hidden rides this header button (#2028); Private greys it since
            the flag can never pair with a private audience. */}
        {(canHide || hidden) && (
          <Box sx={{ flexShrink: 0, ml: 'auto' }}>
            <HideShowButton
              noun="Board"
              hidden={hidden}
              onToggle={setHidden}
              disabled={busy || visibility === 'private' || !canHide}
              disabledLabel={!canHide && hidden ? 'Hidden' : undefined}
            />
          </Box>
        )}
      </Box>
      <DialogContent
        onKeyDown={(event) => {
          if (!canSave || !isSubmitKey(event)) return
          event.preventDefault()
          void save()
        }}
      >
        {!baseline && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Boards collect saved image views (Markers) for study and sharing.
          </Typography>
        )}
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && (
            <Alert
              severity="error"
              action={
                conflict ? (
                  <Button size="small" onClick={() => void reload()} disabled={busy}>
                    Reload latest
                  </Button>
                ) : undefined
              }
            >
              {error}
            </Alert>
          )}
          <BoardFields
            name={name}
            onNameChange={setName}
            description={description}
            onDescriptionChange={setDescription}
            visibility={visibility}
            onVisibilityChange={setVisibility}
            hidden={hidden}
            programIds={programIds}
            onProgramIdsChange={setProgramIds}
            groupIds={groupIds}
            onGroupIdsChange={setGroupIds}
            baseline={baseline}
            programs={programs}
            groups={groups}
            disabled={busy || !editable}
          />
          {baseline?.permissions.can_delete && onDeleted && (
            <>
              <Divider sx={{ my: 2 }} />
              <Box>
                <Button
                  size="small"
                  color="error"
                  variant={confirmDelete ? 'contained' : 'outlined'}
                  fullWidth
                  disabled={busy || conflict}
                  onClick={() => void remove()}
                >
                  {confirmDelete ? 'Confirm Delete Board' : 'Delete Board'}
                </Button>
                {confirmDelete && (
                  <Typography
                    variant="caption"
                    color="error"
                    sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
                  >
                    Delete “{baseline.name}”? Its links will be removed. Markers only on this Board
                    will be permanently deleted. This action cannot be undone.
                  </Typography>
                )}
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button size="small" variant="contained" onClick={() => void save()} disabled={!canSave}>
          Save Board
        </Button>
      </DialogActions>
    </Dialog>
  )
}
