import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import { fetchConvertToCategoryImpact, type ConvertToCategoryImpact } from '../api'
import type { CollectionSummary } from '../types'

export interface ConvertToCategoryDialogProps {
  collection: CollectionSummary | null
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Convert collection → category confirm (#2099, epic #2091 decision 23) —
 * shared by the Manage structure row menu and the collection detail
 * overflow menu (#2139). Preflights `fetchConvertToCategoryImpact` on
 * open: linked members are dropped, saved views and labels are lost.
 * Confirm stays disabled while the impact loads so the warning is never
 * skipped; a failed fetch degrades to count-free wording.
 */
export default function ConvertToCategoryDialog({
  collection,
  onConfirm,
  onCancel,
}: ConvertToCategoryDialogProps) {
  // Result tagged with the collection id — a stale response never renders
  // against a different subject, so the effect needs no synchronous reset
  // (react-hooks/set-state-in-effect).
  const [impactResult, setImpactResult] = useState<
    { collectionId: number; impact: ConvertToCategoryImpact | null } | undefined
  >(undefined)

  useEffect(() => {
    if (collection == null) return
    let stale = false
    fetchConvertToCategoryImpact(collection.id)
      .then((impact) => {
        if (!stale) setImpactResult({ collectionId: collection.id, impact })
      })
      .catch(() => {
        if (!stale) setImpactResult({ collectionId: collection.id, impact: null })
      })
    return () => {
      stale = true
    }
  }, [collection])

  const convertToCategoryImpactLoading =
    collection != null && impactResult?.collectionId !== collection.id
  const convertToCategoryImpact =
    impactResult != null && impactResult.collectionId === collection?.id
      ? impactResult.impact
      : null

  return (
    <Dialog open={collection != null} onClose={onCancel}>
      <DialogTitle>Convert to category</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Convert <strong>{collection?.name}</strong> to a category?
        </DialogContentText>
        <DialogContentText sx={{ mt: 1 }}>
          Images that live in this collection move into a new category filed where the collection is
          now. The collection is removed.
        </DialogContentText>
        {(convertToCategoryImpact?.linked_members.length ?? 0) > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            These linked images are dropped from it (they stay where they live):{' '}
            {convertToCategoryImpact!.linked_members
              .slice(0, 5)
              .map((m) => m.image_name)
              .join(', ')}
            {convertToCategoryImpact!.linked_members.length > 5 &&
              `, and ${convertToCategoryImpact!.linked_members.length - 5} more`}
            .
          </DialogContentText>
        )}
        {convertToCategoryImpact != null &&
          (convertToCategoryImpact.saved_view_count > 0 ||
            convertToCategoryImpact.label_count > 0) && (
            <DialogContentText sx={{ mt: 1 }} color="error">
              {convertToCategoryImpact.saved_view_count} saved view
              {convertToCategoryImpact.saved_view_count === 1 ? '' : 's'} and{' '}
              {convertToCategoryImpact.label_count} label
              {convertToCategoryImpact.label_count === 1 ? '' : 's'} are lost.
            </DialogContentText>
          )}
        {!convertToCategoryImpactLoading && convertToCategoryImpact == null && (
          <DialogContentText sx={{ mt: 1 }} color="error">
            Any linked images are dropped from it (they stay where they live). Saved views and
            labels on the collection are lost.
          </DialogContentText>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onCancel}>
          Cancel
        </Button>
        <Button
          size="small"
          onClick={onConfirm}
          color="error"
          variant="contained"
          disabled={convertToCategoryImpactLoading}
        >
          Convert
        </Button>
      </DialogActions>
    </Dialog>
  )
}
