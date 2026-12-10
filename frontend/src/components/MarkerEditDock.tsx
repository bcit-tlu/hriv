import { createPortal } from 'react-dom'
import { Paper } from '@mui/material'
import type { ApiMarker } from '../types'

import { markerPanelSx } from './markerPanelStyles'
import MarkerFormDialog from './MarkerFormDialog'

/** Docked inline Marker editor (#2068): the old floating read-only
 *  information card is gone — callout cards on the canvas own viewing, so
 *  this is just the `markerPanelSx` dock hosting `MarkerFormDialog` while an
 *  edit is in flight. ImageViewer mounts it only while `editingMarker` is
 *  set. */
export default function MarkerEditDock({
  item,
  container,
  userId,
  onClose,
  onCancelEdit,
  onChanged,
  onOpenBoard,
}: {
  item: ApiMarker
  container: HTMLElement
  userId?: number
  /** Form's own Escape: also clears the canvas selection. */
  onClose: () => void
  /** Form Cancel: ends the edit, keeps the selection. */
  onCancelEdit?: () => void
  onChanged?: () => Promise<void> | void
  /** Saved Board names open the Board dialog, like the drawer headings;
   *  the dock stays mounted with its edits underneath. */
  onOpenBoard?: (boardId: number) => void
}) {
  return createPortal(
    <Paper
      component="section"
      aria-label="Edit Marker"
      data-hriv-canvas-ui
      elevation={8}
      sx={{ ...markerPanelSx, p: 2 }}
    >
      {item.permissions.can_edit && (
        <MarkerFormDialog
          key={item.id}
          inline
          imageId={item.image_id}
          item={item}
          view={item}
          userId={userId}
          container={container}
          onChanged={() => onChanged?.()}
          onOpenBoard={onOpenBoard}
          onClose={onCancelEdit ?? onClose}
          onEscape={onClose}
        />
      )}
    </Paper>,
    container,
  )
}
