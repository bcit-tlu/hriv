import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogTitle from '@mui/material/DialogTitle'
import Divider from '@mui/material/Divider'
import Typography from '@mui/material/Typography'
import { fetchLinkedElsewhere } from '../api'
import type { ApiImage } from '../api'

export interface DeleteImageDialogProps {
  image: ApiImage | null
  /** `collection_homes` flag (epic #2091) — homed members get the
   *  linked-elsewhere preflight; off renders the plain confirm. */
  collectionHomesEnabled?: boolean
  /** In-flight delete — locks the buttons. */
  deleting?: boolean
  /** Manage context only — points at the bulk-delete alternative. */
  showBulkHint?: boolean
  onConfirm: () => void
  onCancel: () => void
}

/** Up to three collection names, then a remainder count folding in the
 *  unviewable ones — mirrors `linkedElsewhereSummary` (#2101 warnings). */
function formatLinkingCollections(names: string[], hiddenCount = 0): string {
  const shown = names.slice(0, 3)
  const remainder = names.length - shown.length + hiddenCount
  if (shown.length === 0) return `${remainder} other collection${remainder === 1 ? '' : 's'}`
  let text = shown.join(', ')
  if (remainder > 0) text += `, and ${remainder} more`
  return text
}

/**
 * Delete-image confirm — shared by the Manage images row menu and the
 * image-view overflow menu (#2139). When the image is homed in a
 * collection, preflights `fetchLinkedElsewhere` so the wording can name
 * the linking collections the caller may view and count the rest (a plain
 * image-collections join would silently drop links into private
 * collections). Deleting moves the image to Recently deleted — an admin
 * can restore it.
 */
export default function DeleteImageDialog({
  image,
  collectionHomesEnabled = false,
  deleting = false,
  showBulkHint = false,
  onConfirm,
  onCancel,
}: DeleteImageDialogProps) {
  // Result tagged with the image id — a stale response never renders
  // against a different subject, so the effect needs no synchronous reset
  // (react-hooks/set-state-in-effect). Mirrors the original ManagePage
  // `deleteImageLinks` tag.
  const [links, setLinks] = useState<{
    imageId: number
    names: string[]
    hiddenCount: number
  } | null>(null)

  useEffect(() => {
    if (image == null || !collectionHomesEnabled || image.home_collection_id == null) {
      return
    }
    let stale = false
    void fetchLinkedElsewhere(image.home_collection_id)
      .then(({ images: entries }) => {
        if (stale) return
        const entry = entries.find((e) => e.image_id === image.id)
        const names = (entry?.collections ?? []).map((c) => c.name)
        setLinks({ imageId: image.id, names, hiddenCount: entry?.hidden_count ?? 0 })
      })
      .catch((err) => {
        if (!stale) console.error('Failed to load image collections', err)
      })
    return () => {
      stale = true
    }
  }, [image, collectionHomesEnabled])

  return (
    <Dialog open={image != null} onClose={deleting ? undefined : onCancel} maxWidth="xs" fullWidth>
      <DialogTitle>Delete Image</DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
          You are about to delete <strong>{image?.name}</strong>.
        </Typography>
        {collectionHomesEnabled && image?.home_collection_id != null && (
          <Typography variant="body2" color="text.secondary">
            This image lives in{' '}
            <strong>{image.location?.home_collection_name ?? 'a collection'}</strong> — deleting
            removes it there.
            {links != null &&
              links.imageId === image.id &&
              (links.names.length > 0 || links.hiddenCount > 0) &&
              ` It is also linked in ${formatLinkingCollections(links.names, links.hiddenCount)} — it disappears from all of them.`}
          </Typography>
        )}
        {showBulkHint && (
          <Typography variant="body2" color="text.secondary">
            To delete multiple images at once, select them and use the <strong>Bulk Edit</strong>{' '}
            option.
          </Typography>
        )}
        <Divider />
        <Box>
          <Button
            size="small"
            color="error"
            variant="contained"
            onClick={onConfirm}
            disabled={deleting}
            fullWidth
          >
            Delete Image
          </Button>
          <Typography
            variant="caption"
            color="text.secondary"
            sx={{ display: 'block', mt: 0.5, textAlign: 'center' }}
          >
            This moves the image to Recently deleted. An admin can restore it.
          </Typography>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onCancel} disabled={deleting}>
          Cancel
        </Button>
      </DialogActions>
    </Dialog>
  )
}
