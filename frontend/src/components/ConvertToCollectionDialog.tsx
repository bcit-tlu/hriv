import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'

export interface ConvertToCollectionDialogProps {
  open: boolean
  /** Label of the leaf category being converted. */
  categoryLabel?: string
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Category → collection conversion confirm (#2096, epic #2091 decision 24's
 * escape hatch): the leaf category's images become homed members of a new
 * sequence collection filed at the category's tile position, carrying its
 * name, cover, restrictions and visibility; the category is removed. Shared
 * by the Manage structure row menu and the Browse header overflow menu
 * (#2139). Eligibility (non-root leaf, no filed collections, no in-flight
 * writes) is decided by the caller's menu — this dialog only confirms.
 */
export default function ConvertToCollectionDialog({
  open,
  categoryLabel,
  onConfirm,
  onCancel,
}: ConvertToCollectionDialogProps) {
  return (
    <Dialog open={open} onClose={onCancel}>
      <DialogTitle>Convert to collection</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Convert <strong>{categoryLabel}</strong> to a collection?
        </DialogContentText>
        <DialogContentText sx={{ mt: 1 }}>
          Its images become members of a new sequence collection filed where the category is now,
          carrying the category&apos;s name, cover, restrictions and visibility. Students see one
          tile instead of two. The category is removed.
        </DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="small" onClick={onConfirm} variant="contained">
          Convert
        </Button>
      </DialogActions>
    </Dialog>
  )
}
