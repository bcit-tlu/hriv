import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import { fetchCollectionDeleteImpact, type CollectionDeleteImpact } from '../api'
import { linkedElsewhereSummary } from '../collectionUtils'
import type { CollectionSummary } from '../types'

export interface DeleteCollectionDialogProps {
  collection: CollectionSummary | null
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Delete-collection confirm (#2099) — shared by the Manage structure row
 * menu and the collection detail overflow menu (#2139). Preflights
 * `fetchCollectionDeleteImpact` on open: homed images go to Recently
 * deleted, linked members die with the collection (epic #2091 decision 13).
 * Confirm stays disabled while the impact loads so the warning is never
 * skipped; a failed fetch degrades to count-free wording.
 */
export default function DeleteCollectionDialog({
  collection,
  onConfirm,
  onCancel,
}: DeleteCollectionDialogProps) {
  // Result tagged with the collection id — a stale response never renders
  // against a different subject, so the effect needs no synchronous reset
  // (react-hooks/set-state-in-effect).
  const [impactResult, setImpactResult] = useState<
    { collectionId: number; impact: CollectionDeleteImpact | null } | undefined
  >(undefined)

  useEffect(() => {
    if (collection == null) return
    let stale = false
    fetchCollectionDeleteImpact(collection.id)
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

  const collectionDeleteImpactLoading =
    collection != null && impactResult?.collectionId !== collection.id
  const collectionDeleteImpact =
    impactResult != null && impactResult.collectionId === collection?.id
      ? impactResult.impact
      : null

  return (
    <Dialog open={collection != null} onClose={onCancel}>
      <DialogTitle>Delete Collection</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Are you sure you want to delete <strong>{collection?.name}</strong>?
        </DialogContentText>
        {(collectionDeleteImpact?.homed_count ?? 0) > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {collectionDeleteImpact!.homed_count} image
            {collectionDeleteImpact!.homed_count === 1 ? ' lives' : 's live'} in this collection —{' '}
            {collectionDeleteImpact!.homed_count === 1 ? 'it moves' : 'they move'} to Recently
            deleted. An admin can restore them.
          </DialogContentText>
        )}
        {(collectionDeleteImpact?.linked_count ?? 0) > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            {collectionDeleteImpact!.linked_count} linked member
            {collectionDeleteImpact!.linked_count === 1 ? ' is' : 's are'} removed with the
            collection; the images stay where they live.
          </DialogContentText>
        )}
        {collectionDeleteImpact != null &&
          collectionDeleteImpact.linked_elsewhere.length > 0 &&
          (() => {
            const summary = linkedElsewhereSummary(collectionDeleteImpact.linked_elsewhere)
            return summary != null ? (
              <DialogContentText sx={{ mt: 1 }}>
                Some of these images are also linked in other collections ({summary}) — the links
                remain and the images reappear there if restored.
              </DialogContentText>
            ) : null
          })()}
        {!collectionDeleteImpactLoading && collectionDeleteImpact == null && (
          <DialogContentText sx={{ mt: 1 }}>
            Images that live in this collection move to Recently deleted; linked members are removed
            with the collection.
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
          disabled={collectionDeleteImpactLoading}
        >
          Delete
        </Button>
      </DialogActions>
    </Dialog>
  )
}
