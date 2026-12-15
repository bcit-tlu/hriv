import { Fragment } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Chip from '@mui/material/Chip'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Typography from '@mui/material/Typography'
import { restoredAudience } from '../accessLevel'
import { findCategoryPath } from '../treeUtils'
import type { Category, CollectionVisibility, Group, Program } from '../types'

export interface ShowItemConfirmDialogProps {
  open: boolean
  /** 'collection' | 'board' — drives the title wording. */
  item: 'collection' | 'board'
  name?: string
  domainsEnabled?: boolean
  categoryId?: number | null
  categories?: Category[]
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

/** Use the proposed filing and audience on edit, not the previous record. */
export default function ShowItemConfirmDialog({
  open,
  item,
  name,
  domainsEnabled,
  categoryId,
  categories = [],
  visibility,
  programIds = [],
  groupIds = [],
  programs = [],
  groups = [],
  busy = false,
  onConfirm,
  onCancel,
}: ShowItemConfirmDialogProps) {
  const label =
    item === 'board'
      ? 'Board'
      : !domainsEnabled
        ? 'collection'
        : categoryId == null
          ? 'Personal Collection'
          : 'Course Collection'
  const categoryPath = open && categoryId != null ? findCategoryPath(categories, categoryId) : []
  const { message, requirements } = restoredAudience({
    item,
    visibility,
    programIds,
    groupIds,
    programs,
    groups,
    categoryPath,
  })
  return (
    <Dialog open={open} onClose={busy ? undefined : onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Show {label}?</DialogTitle>
      <DialogContent sx={{ overflowWrap: 'anywhere' }}>
        {name && (
          <Typography component="p" variant="subtitle1" gutterBottom>
            {name}
          </Typography>
        )}
        <Typography variant="body2">{message}</Typography>
        {requirements.map(({ source, kind, names }, index) => (
          <Box key={index} sx={{ mt: 1.5 }}>
            <Typography variant="body2" color="text.secondary" gutterBottom>
              {source} · {kind}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
              {names.map((value, i) => (
                <Fragment key={i}>
                  {i > 0 && <Typography variant="body2">or</Typography>}
                  <Chip
                    size="small"
                    color={kind === 'Program' ? 'primary' : 'secondary'}
                    label={value}
                    sx={{
                      height: 'auto',
                      minHeight: 24,
                      '& .MuiChip-label': { whiteSpace: 'normal' },
                    }}
                  />
                </Fragment>
              ))}
            </Box>
          </Box>
        ))}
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
