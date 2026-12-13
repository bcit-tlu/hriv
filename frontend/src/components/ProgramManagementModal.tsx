import { useState } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import Chip from '@mui/material/Chip'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import DeleteIcon from '@mui/icons-material/Delete'
import EditIcon from '@mui/icons-material/Edit'
import { reassignRequiredFromError, userMessage } from '../api'
import type { Program } from '../types'
import OwnershipTransferPicker, { type OwnershipTransferBlock } from './OwnershipTransferPicker'

interface ProgramManagementModalProps {
  open: boolean
  onClose: () => void
  programs: Program[]
  onAdd: (name: string, oidcGroup: string | null) => void
  onEdit: (id: number, name: string, oidcGroup: string | null) => void
  /** Rethrows on failure — the confirm dialog renders the error inline
   *  (epic #2091 decision 21: a 409 `reassign_required` keeps the dialog
   *  open with the transfer picker and the retry carries the target). */
  onDelete: (id: number, reassignToUserId?: number) => void | Promise<void>
}

export default function ProgramManagementModal({
  open,
  onClose,
  programs,
  onAdd,
  onEdit,
  onDelete,
}: ProgramManagementModalProps) {
  const [newName, setNewName] = useState('')
  const [newOidcGroup, setNewOidcGroup] = useState('')
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editingName, setEditingName] = useState('')
  const [editingOidcGroup, setEditingOidcGroup] = useState('')
  const [deleteTarget, setDeleteTarget] = useState<Program | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteBlock, setDeleteBlock] = useState<OwnershipTransferBlock | null>(null)

  const handleAdd = () => {
    const trimmed = newName.trim()
    if (trimmed) {
      onAdd(trimmed, newOidcGroup.trim() || null)
      setNewName('')
      setNewOidcGroup('')
    }
  }

  const startEdit = (program: Program) => {
    setEditingId(program.id)
    setEditingName(program.name)
    setEditingOidcGroup(program.oidc_group ?? '')
  }

  const handleEditSave = () => {
    const trimmed = editingName.trim()
    if (editingId !== null && trimmed) {
      onEdit(editingId, trimmed, editingOidcGroup.trim() || null)
      setEditingId(null)
      setEditingName('')
      setEditingOidcGroup('')
    }
  }

  const handleEditCancel = () => {
    setEditingId(null)
    setEditingName('')
    setEditingOidcGroup('')
  }

  const closeDeleteDialog = () => {
    if (deleting) return
    setDeleteTarget(null)
    setDeleteError(null)
    setDeleteBlock(null)
  }

  const handleDeleteConfirm = async () => {
    if (deleteTarget == null) return
    setDeleting(true)
    setDeleteError(null)
    try {
      await Promise.resolve(onDelete(deleteTarget.id, deleteBlock?.target?.id))
      setDeleteTarget(null)
      setDeleteBlock(null)
    } catch (err) {
      const blocked = reassignRequiredFromError(err)
      if (blocked) {
        // The dialog stays open with the transfer picker; no generic error.
        setDeleteBlock({ collections: blocked, target: null })
      } else {
        setDeleteError(userMessage(err, 'Failed to delete program.'))
      }
    } finally {
      setDeleting(false)
    }
  }

  return (
    <>
      <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
        <DialogTitle>Manage Programs</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', gap: 1, mb: 2, mt: 1, flexWrap: 'wrap' }}>
            <TextField
              label="New program name"
              size="small"
              fullWidth
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd()
              }}
            />
            <TextField
              label="OIDC group (optional)"
              size="small"
              fullWidth
              value={newOidcGroup}
              onChange={(e) => setNewOidcGroup(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAdd()
              }}
              helperText="IdP group name for auto-assignment"
            />
            <Button
              size="small"
              variant="contained"
              onClick={handleAdd}
              disabled={!newName.trim()}
              sx={{ whiteSpace: 'nowrap' }}
            >
              Add
            </Button>
          </Box>

          {programs.length === 0 ? (
            <Typography variant="body2" color="text.secondary">
              No programs yet.
            </Typography>
          ) : (
            <List dense>
              {programs.map((p) => (
                <ListItem
                  key={p.id}
                  secondaryAction={
                    editingId === p.id ? (
                      <Box sx={{ display: 'flex', gap: 0.5 }}>
                        <Button size="small" onClick={handleEditCancel}>
                          Cancel
                        </Button>
                        <Button
                          size="small"
                          variant="contained"
                          onClick={handleEditSave}
                          disabled={!editingName.trim()}
                        >
                          Save
                        </Button>
                      </Box>
                    ) : (
                      <Box sx={{ display: 'flex', gap: 0.5 }}>
                        <IconButton
                          size="small"
                          onClick={() => startEdit(p)}
                          aria-label="edit program"
                        >
                          <EditIcon fontSize="small" />
                        </IconButton>
                        <IconButton
                          size="small"
                          color="primary"
                          onClick={() => setDeleteTarget(p)}
                          aria-label="delete program"
                        >
                          <DeleteIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    )
                  }
                >
                  {editingId === p.id ? (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mr: 2 }}>
                      <TextField
                        size="small"
                        label="Name"
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleEditSave()
                          if (e.key === 'Escape') handleEditCancel()
                        }}
                        autoFocus
                      />
                      <TextField
                        size="small"
                        label="OIDC group"
                        value={editingOidcGroup}
                        onChange={(e) => setEditingOidcGroup(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') handleEditSave()
                          if (e.key === 'Escape') handleEditCancel()
                        }}
                      />
                    </Box>
                  ) : (
                    <ListItemText
                      primary={<Chip label={p.name} size="small" color="primary" />}
                      secondary={p.oidc_group ? `OIDC group: ${p.oidc_group}` : undefined}
                    />
                  )}
                </ListItem>
              ))}
            </List>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={onClose}>
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Delete confirmation — epic #2091 decision 21: a program whose
          deletion would strand collections holding images requires an
          ownership transfer in the same transaction. */}
      <Dialog open={deleteTarget != null} onClose={closeDeleteDialog} maxWidth="xs" fullWidth>
        <DialogTitle>Delete Program</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
          {deleteError && (
            <Alert severity="error" onClose={() => setDeleteError(null)}>
              {deleteError}
            </Alert>
          )}
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            Are you sure you want to delete <strong>{deleteTarget?.name}</strong>?
          </Typography>
          {deleteBlock && (
            <OwnershipTransferPicker
              collections={deleteBlock.collections}
              excludeUserIds={[]}
              value={deleteBlock.target}
              onChange={(u) => setDeleteBlock((prev) => (prev ? { ...prev, target: u } : prev))}
              disabled={deleting}
            />
          )}
          <Divider />
          <Box>
            <Button
              color="error"
              variant="contained"
              onClick={handleDeleteConfirm}
              disabled={deleting || (deleteBlock != null && deleteBlock.target == null)}
              startIcon={deleting ? <CircularProgress size={16} color="inherit" /> : undefined}
              fullWidth
            >
              Delete Program
            </Button>
            <Typography
              variant="caption"
              color="error"
              sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
            >
              This action cannot be undone.
            </Typography>
          </Box>
        </DialogContent>
        <DialogActions>
          <Button size="small" onClick={closeDeleteDialog} disabled={deleting}>
            Cancel
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
