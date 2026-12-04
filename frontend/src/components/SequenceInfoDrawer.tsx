import { useRef } from 'react'
import type { RefObject } from 'react'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Slide from '@mui/material/Slide'
import Typography from '@mui/material/Typography'
import { alpha } from '@mui/material/styles'
import CloseIcon from '@mui/icons-material/Close'

export interface SequenceInfoDrawerProps {
  /** Member title — the slot label under markers, else the image name. */
  title: string
  /** Shows "(inactive)" like the caption row did. */
  active?: boolean
  description?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shared with the mirrored panel toggle so close restores focus. */
  triggerRef: RefObject<HTMLButtonElement | null>
  drawerId?: string
  /** Translucent OSD-furniture styling for full-page mode — the same
   *  55% black the viewer's translucent buttons use, so the image shows
   *  through below the card. */
  overlay?: boolean
}

/**
 * Left-anchored card carrying the current member's title and description —
 * the content the sequence viewer's caption row used to hold. Rendered
 * inside the OSD viewport via `viewportOverlay`, so positioned children
 * anchor to `viewer.container`. `data-hriv-canvas-ui` keeps presses inside
 * the card out of the viewer's selection tracking.
 */
export default function SequenceInfoDrawer({
  title,
  active = true,
  description,
  open,
  onOpenChange,
  triggerRef,
  drawerId = 'sequence-info-drawer',
  overlay = false,
}: SequenceInfoDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null)
  const titleId = `${drawerId}-title`
  const note = description?.trim() ? description : null

  const close = () => {
    onOpenChange(false)
    // The trigger only un-hides once the closed state renders — wait a frame.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <Slide direction="right" in={open} mountOnEnter unmountOnExit>
      <Paper
        component="aside"
        id={drawerId}
        aria-labelledby={titleId}
        elevation={overlay ? 0 : 8}
        data-hriv-canvas-ui
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            close()
          }
        }}
        sx={{
          position: 'absolute',
          top: 8,
          left: 8,
          zIndex: 30,
          width: 'max-content',
          minWidth: 220,
          maxWidth: 'min(360px, calc(100% - 64px))',
          maxHeight: 'calc(100% - 16px)',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          borderRadius: 2,
          ...(overlay
            ? {
                color: 'common.white',
                bgcolor: (theme) => alpha(theme.palette.common.black, 0.55),
                backdropFilter: 'blur(2px)',
              }
            : {}),
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: 1,
            pl: 2,
            pr: 1,
            pt: 1,
          }}
        >
          <Typography
            variant="subtitle1"
            component="h2"
            id={titleId}
            sx={{ overflowWrap: 'anywhere' }}
          >
            {title}
            {!active ? ' (inactive)' : ''}
          </Typography>
          <IconButton
            ref={closeRef}
            aria-label="Close image info"
            size="small"
            color={overlay ? 'inherit' : 'default'}
            onClick={close}
            sx={{ mt: -0.5, mr: -0.5 }}
          >
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>
        {note != null && (
          <Box tabIndex={0} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 2, pb: 1.5 }}>
            <Typography
              variant="body2"
              component="p"
              color={overlay ? 'inherit' : 'text.secondary'}
              sx={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
            >
              {note}
            </Typography>
          </Box>
        )}
        {note == null && <Box sx={{ pb: 1 }} />}
      </Paper>
    </Slide>
  )
}
