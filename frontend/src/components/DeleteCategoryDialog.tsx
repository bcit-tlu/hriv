import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import List from '@mui/material/List'
import ListItem from '@mui/material/ListItem'
import ListItemText from '@mui/material/ListItemText'
import { fetchCategoryDeleteImpact, type CategoryDeleteImpact } from '../api'
import { linkedElsewhereSummary } from '../collectionUtils'

export interface DeleteCategorySubject {
  id: number
  label: string
  /** Sub-category count — surfaced in the permanent-delete warning. */
  childCount: number
}

export interface DeleteCategoryDialogProps {
  category: DeleteCategorySubject | null
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Delete-category confirm (#2088) — shared by the Manage structure row icon
 * and the Browse header overflow menu (#2139). Preflights
 * `fetchCategoryDeleteImpact` on open: a category cannot be deleted while
 * its subtree still contains collections (epic #2091 decision 24); images
 * move to Recently deleted. Confirm stays disabled while the impact loads
 * so the warning is never skipped.
 */
export default function DeleteCategoryDialog({
  category,
  onConfirm,
  onCancel,
}: DeleteCategoryDialogProps) {
  // Result tagged with the category id — a stale response never renders
  // against a different subject, so the effect needs no synchronous reset
  // (react-hooks/set-state-in-effect).
  const [impactResult, setImpactResult] = useState<
    { categoryId: number; impact: CategoryDeleteImpact | null } | undefined
  >(undefined)

  useEffect(() => {
    if (category == null) return
    let stale = false
    fetchCategoryDeleteImpact(category.id)
      .then((impact) => {
        if (!stale) setImpactResult({ categoryId: category.id, impact })
      })
      .catch(() => {
        if (!stale) setImpactResult({ categoryId: category.id, impact: null })
      })
    return () => {
      stale = true
    }
  }, [category])

  const deleteImpactLoading = category != null && impactResult?.categoryId !== category.id
  const deleteImpact =
    impactResult != null && impactResult.categoryId === category?.id ? impactResult.impact : null

  return (
    <Dialog open={category != null} onClose={onCancel}>
      <DialogTitle>Delete Category</DialogTitle>
      <DialogContent>
        {(deleteImpact?.collections.length ?? 0) > 0 ? (
          <>
            <DialogContentText>
              <strong>{category?.label}</strong> cannot be deleted — a category cannot be deleted
              while it or any of its sub-categories contains a collection.
            </DialogContentText>
            <DialogContentText sx={{ mt: 1 }}>
              Convert or remove these collections first:
            </DialogContentText>
            <List dense disablePadding sx={{ mt: 0.5 }}>
              {deleteImpact!.collections.map((c) => (
                <ListItem key={c.id} disableGutters sx={{ py: 0, pl: 2 }}>
                  <ListItemText primary={c.name} />
                </ListItem>
              ))}
            </List>
          </>
        ) : (
          <>
            <DialogContentText>
              Are you sure you want to delete <strong>{category?.label}</strong>?
            </DialogContentText>
            <DialogContentText sx={{ mt: 1 }}>
              The images in this category and its sub-categories
              {deleteImpact != null &&
                ` (${deleteImpact.image_count} image${deleteImpact.image_count === 1 ? '' : 's'})`}{' '}
              will be moved to Recently deleted. An admin can restore them.
            </DialogContentText>
            {(category?.childCount ?? 0) > 0 && (
              <DialogContentText sx={{ mt: 1 }} color="error">
                This category has {category?.childCount} sub-categor
                {category?.childCount === 1 ? 'y' : 'ies'} that will also be permanently deleted.
              </DialogContentText>
            )}
            {deleteImpact != null &&
              deleteImpact.linked_elsewhere.length > 0 &&
              (() => {
                const summary = linkedElsewhereSummary(deleteImpact.linked_elsewhere)
                return summary != null ? (
                  <DialogContentText sx={{ mt: 1 }}>
                    {deleteImpact.linked_elsewhere.length} of these images{' '}
                    {deleteImpact.linked_elsewhere.length === 1 ? 'is' : 'are'} also linked in other
                    collections ({summary}); the links remain and the images reappear there if
                    restored.
                  </DialogContentText>
                ) : null
              })()}
          </>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onCancel}>
          {(deleteImpact?.collections.length ?? 0) > 0 ? 'Close' : 'Cancel'}
        </Button>
        {(deleteImpact?.collections.length ?? 0) === 0 && (
          <Button
            size="small"
            onClick={onConfirm}
            color="error"
            variant="contained"
            disabled={deleteImpactLoading}
          >
            Delete
          </Button>
        )}
      </DialogActions>
    </Dialog>
  )
}
