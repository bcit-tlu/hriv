import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Typography from '@mui/material/Typography'
import { restoredAudienceSentence } from '../accessLevel'
import type { CollectionVisibility, Group, Program } from '../types'

export interface ShowItemConfirmDialogProps {
  open: boolean
  /** 'collection' | 'board' — drives the title wording. */
  item: 'collection' | 'board'
  /** Stored audience the show restores. */
  visibility: CollectionVisibility
  /** Restricted scope kept under the flag — names the audience. */
  programIds?: number[]
  groupIds?: number[]
  programs?: readonly Program[]
  groups?: readonly Group[]
  /** In-flight save — locks the buttons. */
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Show-confirmation for collections and Boards (epic #1975 §4, #1982):
 * unhiding names the audience it restores — "Students in all programs will
 * see this" or the kept program/group names — so a one-click show cannot
 * quietly widen an audience. Categories and images stay one-click and never
 * use this dialog.
 */
export default function ShowItemConfirmDialog({
  open,
  item,
  visibility,
  programIds = [],
  groupIds = [],
  programs = [],
  groups = [],
  busy = false,
  onConfirm,
  onCancel,
}: ShowItemConfirmDialogProps) {
  const label = item === 'board' ? 'Board' : 'collection'
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Show {label}?</DialogTitle>
      <DialogContent>
        <Typography variant="body2">
          {restoredAudienceSentence({ visibility, programIds, groupIds, programs, groups })}
        </Typography>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button size="small" variant="contained" onClick={onConfirm} disabled={busy}>
          Show
        </Button>
      </DialogActions>
    </Dialog>
  )
}
