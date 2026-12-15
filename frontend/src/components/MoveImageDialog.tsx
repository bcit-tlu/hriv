import { useState, useCallback, useContext } from 'react'
import Button from '@mui/material/Button'
import Checkbox from '@mui/material/Checkbox'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import FormControlLabel from '@mui/material/FormControlLabel'
import Typography from '@mui/material/Typography'
import CategoryPickerSelect from './CategoryPickerSelect'
import {
  categoryDestination,
  flattenDestinationOptions,
  type PickerDestination,
} from './categoryOptionUtils'
import { CollectionDomainsContext } from '../useFeatures'
import type { ApiImageLocation } from '../api'
import type { Category, Group, Program } from '../types'

/** Narrow structural subject (#2101): `ApiImage` satisfies it directly, and
 *  the Manage dialog synthesizes it from a camelCase collection member. */
export interface MoveImageSubject {
  name: string
  category_id?: number | null
  home_collection_id?: number | null
  location?: ApiImageLocation | null
}

interface MoveImageDialogProps {
  open: boolean
  onClose: () => void
  /** Destination the image should move to; `keepLink` is the move-out
   *  choice for a homed image (epic #2091 decision 8) — stay as an ordinary
   *  linked member of the old home collection. */
  onMove: (destination: PickerDestination, keepLink: boolean) => Promise<void>
  image: MoveImageSubject | null
  categories: Category[]
  /** Collection homes (#2098) — collections appear as destinations. */
  collectionHomesEnabled?: boolean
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
}

function seedDestination(image: MoveImageSubject | null): PickerDestination {
  if (image?.home_collection_id != null) {
    return { kind: 'collection', collectionId: image.home_collection_id }
  }
  return categoryDestination(image?.category_id ?? null)
}

export default function MoveImageDialog({
  open,
  onClose,
  onMove,
  image,
  categories,
  collectionHomesEnabled = false,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
  programs,
  groups,
}: MoveImageDialogProps) {
  const domainsEnabled = useContext(CollectionDomainsContext)
  const [destination, setDestination] = useState<PickerDestination | null>(null)
  const [keepLink, setKeepLink] = useState(false)
  const [saving, setSaving] = useState(false)

  const handleEnter = useCallback(() => {
    const seed = seedDestination(image)
    // A legacy home may not be an eligible destination. Never silently
    // substitute the Browse root when asking where to move an original.
    const unavailable =
      domainsEnabled &&
      seed.kind === 'collection' &&
      !flattenDestinationOptions(categories).some(
        (option) => option.collection?.id === seed.collectionId,
      )
    setDestination(unavailable ? null : seed)
    setKeepLink(false)
  }, [image, categories, domainsEnabled])

  const homeCollectionId = image?.home_collection_id ?? null
  const homeCollectionName = image?.location?.home_collection_name ?? null
  // The keep-link choice applies only when the image actually leaves its
  // home collection (epic #2091 decision 8) — moving within the home is a
  // no-op, and unhomed images have no membership to keep.
  const movingOutOfHome =
    destination != null &&
    homeCollectionId != null &&
    !(destination.kind === 'collection' && destination.collectionId === homeCollectionId)

  const handleMove = async () => {
    if (!destination) return
    setSaving(true)
    try {
      await onMove(destination, movingOutOfHome && keepLink)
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
      <DialogTitle>Move Image</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
        {image && (
          <Typography variant="body2" color="text.secondary">
            Move &ldquo;{image.name}&rdquo; to a different{' '}
            {collectionHomesEnabled ? 'category or collection' : 'category'}.
            {domainsEnabled && homeCollectionName && ` Current home: ${homeCollectionName}.`}
          </Typography>
        )}
        <CategoryPickerSelect
          categories={categories}
          value={destination}
          onChange={setDestination}
          placeholder={destination == null ? 'Choose a destination' : undefined}
          label="Destination"
          includeCollections={collectionHomesEnabled}
          onAddCategory={onAddCategory}
          onEditCategory={onEditCategory}
          onToggleVisibility={onToggleVisibility}
          programs={programs}
          groups={groups}
        />
        {movingOutOfHome && (
          <FormControlLabel
            control={
              <Checkbox
                checked={keepLink}
                onChange={(e) => setKeepLink(e.target.checked)}
                size="small"
              />
            }
            label={
              <>
                Keep a link in &ldquo;{homeCollectionName ?? 'the collection'}&rdquo;
                <Typography component="span" variant="body2" color="text.secondary">
                  {' '}
                  — the image stays visible there as a linked member
                </Typography>
              </>
            }
          />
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
          disabled={saving || !destination}
        >
          {saving ? 'Moving…' : 'Move'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
