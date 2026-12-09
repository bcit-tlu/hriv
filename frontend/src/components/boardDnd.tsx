import type { ReactNode } from 'react'
import { Box, IconButton, Typography } from '@mui/material'
import DragIndicator from '@mui/icons-material/DragIndicator'
import DriveFileMove from '@mui/icons-material/DriveFileMove'
import Block from '@mui/icons-material/Block'
import { useDraggable, useDroppable } from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { CollisionPriority } from '@dnd-kit/abstract'
import { farHalfReorderCollision } from './sortableTileGridUtils'
import { boardCardFrameSx } from './boardDndUtils'

export type SortableFrameProps = {
  id: string
  index: number
  type: string
  group: string
  disabled: boolean
  label: string
  children: ReactNode
  sortable?: boolean
  hideHandle?: boolean
}

export function SortableFrame(props: SortableFrameProps) {
  return props.sortable === false ? (
    <DraggableFrame {...props} />
  ) : (
    <ActiveSortableFrame {...props} />
  )
}

function DraggableFrame({ id, children, disabled, label }: SortableFrameProps) {
  const { ref, handleRef, isDragSource } = useDraggable({ id, type: 'board-member', disabled })
  return (
    <Box
      role="group"
      aria-label={label}
      ref={(node: HTMLDivElement | null) => {
        ref(node)
        handleRef(node)
      }}
      sx={{
        position: 'relative',
        minWidth: 0,
        opacity: isDragSource ? 0.5 : 1,
        outline: isDragSource ? '3px solid' : undefined,
        outlineColor: 'primary.main',
      }}
    >
      {children}
    </Box>
  )
}

function ActiveSortableFrame({
  id,
  index,
  type,
  group,
  disabled,
  label,
  children,
  hideHandle,
}: SortableFrameProps) {
  const { ref, handleRef, isDragSource } = useSortable({
    id,
    index,
    type,
    accept: type,
    group,
    disabled,
    collisionDetector: farHalfReorderCollision,
  })
  return (
    <Box
      role={hideHandle ? 'group' : undefined}
      aria-label={hideHandle ? label : undefined}
      ref={(node: HTMLDivElement | null) => {
        ref(node)
        if (hideHandle) handleRef(node)
      }}
      sx={{
        position: 'relative',
        opacity: isDragSource ? 0.5 : 1,
        outline: isDragSource ? '3px solid' : undefined,
        outlineColor: 'primary.main',
        minWidth: 0,
        ...(type === 'board-card' && boardCardFrameSx),
      }}
    >
      {!hideHandle && (
        <IconButton
          ref={handleRef}
          aria-label={`Reorder ${label}`}
          size="small"
          disabled={disabled}
          sx={{
            position: 'absolute',
            top: 5,
            right: 5,
            zIndex: 2,
            touchAction: 'none',
            cursor: 'grab',
            display: disabled ? 'none' : undefined,
          }}
        >
          <DragIndicator fontSize="small" />
        </IconButton>
      )}
      {children}
    </Box>
  )
}

export function DropArea({
  id,
  label,
  enabled,
  blocked,
  disabled = false,
  children,
}: {
  id: string
  label: string
  enabled: boolean
  blocked?: boolean
  /** Unregisters the drop receiver, e.g. while the Board dialog covers the row. */
  disabled?: boolean
  children: ReactNode
}) {
  const { ref, isDropTarget } = useDroppable({
    id,
    type: 'board-member-bin',
    accept: 'board-member',
    collisionPriority: CollisionPriority.High,
    disabled,
  })
  const active = enabled && isDropTarget
  const denied = blocked === true && isDropTarget
  return (
    <Box
      ref={ref}
      role="region"
      aria-label={label}
      sx={{
        borderRadius: 2,
        position: 'relative',
        // The dragged tile follows the pointer and can cover this region;
        // raising the highlighted drop zone keeps its overlay readable.
        zIndex: active || denied ? 1 : 0,
        outline: '3px dashed',
        outlineColor: active ? 'primary.main' : denied ? 'text.disabled' : 'transparent',
        outlineOffset: 3,
        transform: active ? 'scale(1.03)' : 'scale(1)',
        transition: 'outline-color 0.2s, transform 0.15s',
        minHeight: 0,
        // Lets the Board card fill the row height so cards line up (#1978).
        height: '100%',
      }}
    >
      {children}
      {(active || denied) && (
        // Opaque overlay like the Category/Image drop zones (#1567): an
        // "Add here" placeholder swaps the tile face while hovering; a
        // muted "Already saved" placeholder marks memberships instead.
        <Box
          sx={{
            position: 'absolute',
            inset: 0,
            zIndex: 1100,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            bgcolor: 'background.paper',
            borderRadius: 'inherit',
            pointerEvents: 'none',
            gap: 0.5,
          }}
        >
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: active ? 'primary.main' : 'action.disabled',
              color: active ? 'primary.contrastText' : 'background.paper',
            }}
          >
            {active ? <DriveFileMove sx={{ fontSize: 24 }} /> : <Block sx={{ fontSize: 24 }} />}
          </Box>
          <Typography
            variant="caption"
            sx={{ fontWeight: 600, color: active ? 'primary.main' : 'text.disabled' }}
          >
            {active ? 'Add here' : 'Already saved'}
          </Typography>
        </Box>
      )}
    </Box>
  )
}
