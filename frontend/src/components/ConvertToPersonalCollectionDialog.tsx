import { useEffect, useState } from 'react'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import CollectionsIcon from '@mui/icons-material/Collections'
import { fetchCollectionDeleteImpact, type CollectionDeleteImpact } from '../api'
import { linkedElsewhereSummary } from '../collectionUtils'
import type { CollectionSummary } from '../types'

export interface ConvertToPersonalCollectionDialogProps {
  collection: CollectionSummary | null
  onConfirm: () => void
  onCancel: () => void
}

/**
 * Convert collection → personal confirm (#2101) — shared by the Manage
 * structure row menu and the collection detail overflow menu (#2139).
 * Preflights `fetchCollectionDeleteImpact` on open: unfiling a collection
 * that holds images lands it Hidden until refiled (epic #2091 decision 12);
 * links elsewhere are unaffected. Confirm stays disabled while the impact
 * loads so the warning is never skipped.
 */
export default function ConvertToPersonalCollectionDialog({
  collection,
  onConfirm,
  onCancel,
}: ConvertToPersonalCollectionDialogProps) {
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

  const convertPersonalImpactLoading =
    collection != null && impactResult?.collectionId !== collection.id
  const convertPersonalImpact =
    impactResult != null && impactResult.collectionId === collection?.id
      ? impactResult.impact
      : null

  return (
    <Dialog open={collection != null} onClose={onCancel}>
      <DialogTitle>Convert to personal collection</DialogTitle>
      <DialogContent>
        <DialogContentText>
          Convert <strong>{collection?.name}</strong> to a personal collection? It will no longer be
          available within categories but can be opened from the{' '}
          <CollectionsIcon
            fontSize="inherit"
            sx={{ verticalAlign: '-0.125em', mr: 0.25 }}
            aria-hidden
          />
          Collections page.
        </DialogContentText>
        {(convertPersonalImpact?.homed_count ?? 0) > 0 && (
          <DialogContentText sx={{ mt: 1 }}>
            Because it holds {convertPersonalImpact!.homed_count} image
            {convertPersonalImpact!.homed_count === 1 ? '' : 's'}, it becomes hidden — including
            from students — until you file it into a category again. The images stay inside it.
          </DialogContentText>
        )}
        {convertPersonalImpact != null &&
          convertPersonalImpact.linked_elsewhere.length > 0 &&
          (() => {
            const summary = linkedElsewhereSummary(convertPersonalImpact.linked_elsewhere)
            return summary != null ? (
              <DialogContentText sx={{ mt: 1 }}>
                Some of these images are also linked in other collections ({summary}) — those links
                are unaffected.
              </DialogContentText>
            ) : null
          })()}
        {!convertPersonalImpactLoading && convertPersonalImpact == null && (
          <DialogContentText sx={{ mt: 1 }}>
            If it holds images, converting hides it — including from students — until you file it
            into a category again.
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
          disabled={convertPersonalImpactLoading}
        >
          Convert
        </Button>
      </DialogActions>
    </Dialog>
  )
}
