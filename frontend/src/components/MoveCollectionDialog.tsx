import { useState, useCallback } from 'react'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Typography from '@mui/material/Typography'
import { privateFilingWarning } from '../collectionUtils'
import CategoryPickerSelect from './CategoryPickerSelect'
import { categoryDestination, destinationToCategoryId } from './categoryOptionUtils'
import type { Category, CollectionSummary, Group, Program } from '../types'

interface MoveCollectionDialogProps {
  open: boolean
  onClose: () => void
  onMove: (categoryId: number | null) => Promise<void> | void
  collection: CollectionSummary | null
  categories: Category[]
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<number | void>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<void>
  onToggleVisibility?: (categoryId: number) => Promise<void>
  programs?: Program[]
  groups?: Group[]
  /** `collection_homes` flag (#2099): course-category terminology and a
   *  blank, non-selectable root row (#2102) — unfiling lives in the
   *  manage-structure dialog, not here. */
  collectionHomesEnabled?: boolean
  domainsEnabled?: boolean
}

/**
 * File a collection into a Browse category (#1529). Mirrors
 * `MoveImageDialog`: an unfiled collection does not appear on Browse, and
 * the picker starts at the collection's current category so an
 * unchanged "Move" is a harmless no-op server-side.
 */
export default function MoveCollectionDialog({
  open,
  onClose,
  onMove,
  collection,
  categories,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  programs,
  groups,
  collectionHomesEnabled = false,
  domainsEnabled = false,
}: MoveCollectionDialogProps) {
  const [newCategoryId, setNewCategoryId] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

  const handleEnter = useCallback(() => {
    setNewCategoryId(collection?.categoryId ?? null)
  }, [collection])

  const handleMove = async () => {
    setSaving(true)
    try {
      await onMove(newCategoryId)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="xs"
      fullWidth
      TransitionProps={{ onEnter: handleEnter }}
    >
      <DialogTitle>
        {/* Epic #2091 decision 12 verb (#2102); legacy title when off. */}
        {collectionHomesEnabled ? 'Move to a course category' : 'Move Collection'}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
        {collection && (
          <Typography variant="body2" color="text.secondary">
            {domainsEnabled ? (
              <>Choose a course category for &ldquo;{collection.name}&rdquo;.</>
            ) : collectionHomesEnabled ? (
              <>
                Choose a course category for &ldquo;{collection.name}&rdquo;. Collections without a
                category don&apos;t appear on Browse.
              </>
            ) : (
              <>
                File &ldquo;{collection.name}&rdquo; into a Browse category. Collections that
                aren&apos;t filed don&apos;t appear on Browse.
              </>
            )}
          </Typography>
        )}
        <CategoryPickerSelect
          categories={categories}
          includeRoot={!domainsEnabled}
          value={categoryDestination(newCategoryId)}
          onChange={(d) => setNewCategoryId(destinationToCategoryId(d))}
          label="Destination"
          rootLabel={collectionHomesEnabled ? 'No category' : 'None. Access in Collections.'}
          blankRootRow={collectionHomesEnabled}
          onAddCategory={onAddCategory}
          onEditCategory={onEditCategory}
          onToggleVisibility={onToggleVisibility}
          programs={programs}
          groups={groups}
        />
        {newCategoryId != null && collection?.visibility === 'private' && (
          <Alert severity="warning">{privateFilingWarning()}</Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button
          size="small"
          onClick={handleMove}
          variant="contained"
          disabled={
            saving || (domainsEnabled && (collection?.categoryId == null || newCategoryId == null))
          }
        >
          {saving ? 'Moving…' : 'Move'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
