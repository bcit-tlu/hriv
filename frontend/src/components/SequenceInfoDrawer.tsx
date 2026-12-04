import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Slide from '@mui/material/Slide'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import { ViewerPanelToggle } from './ViewerSidePanel'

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
}

/** Width of the square close cap at the card's leading edge — the card
 *  sits immediately right of it so the two read as one bar. */
const CAP_PX = 48

// Shared translucent OSD-furniture styling — the same 55% black the
// viewer's translucent buttons use, so imagery shows through.
const translucentSx = {
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  backdropFilter: 'blur(2px)',
} as const

const capButtonSx = {
  ...translucentSx,
  '&:hover, &:focus-visible': {
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.75),
  },
  '&:active': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.85) },
} as const

/**
 * Left-anchored card carrying the current member's title and description —
 * the content the sequence viewer's caption row used to hold. Rendered
 * inside the OSD viewport via `viewportOverlay`, so positioned children
 * anchor to `viewer.container`. `data-hriv-canvas-ui` keeps presses inside
 * the card out of the viewer's selection tracking.
 *
 * The close cap stays pinned at the viewport's top-left corner — the spot
 * the OSD trigger occupied — while the card slides in behind it, so the
 * open reads as the toggle expanding into the card (the My collections
 * button landing on its sheet's title slot) rather than a detached panel.
 */
export default function SequenceInfoDrawer({
  title,
  active = true,
  description,
  open,
  onOpenChange,
  triggerRef,
  drawerId = 'sequence-info-drawer',
}: SequenceInfoDrawerProps) {
  const capRef = useRef<HTMLDivElement>(null)
  const titleId = `${drawerId}-title`
  const note = description?.trim() ? description : null

  // The cap outlives the card's exit slide — it only unmounts once the
  // card has fully retracted behind it, then the trigger un-hides.
  const [capShown, setCapShown] = useState(open)
  if (open && !capShown) setCapShown(true)

  const close = () => {
    onOpenChange(false)
    // The trigger only un-hides once the closed state renders — wait a frame.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <Box
      data-hriv-canvas-ui
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      {capShown && (
        <Box ref={capRef} sx={{ position: 'absolute', top: 8, left: 8, zIndex: 31 }}>
          <ViewerPanelToggle
            open
            side="left"
            label="Close image info"
            panelId={drawerId}
            onToggle={close}
            tooltipContainer={() => capRef.current?.parentElement ?? null}
            sx={capButtonSx}
          />
        </Box>
      )}
      <Slide
        direction="right"
        in={open}
        mountOnEnter
        unmountOnExit
        // Slide within the viewer container so the card emerges from the
        // viewer's left edge (behind the cap) instead of the window's.
        container={() => capRef.current?.offsetParent ?? null}
        onExited={() => setCapShown(false)}
      >
        <Paper
          component="aside"
          id={drawerId}
          aria-labelledby={titleId}
          square
          elevation={0}
          sx={{
            position: 'absolute',
            top: 8,
            left: 8 + CAP_PX,
            zIndex: 30,
            width: 'max-content',
            minWidth: 180,
            maxWidth: 'min(340px, calc(100% - 112px))',
            minHeight: CAP_PX,
            maxHeight: 'calc(100% - 16px)',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            ...translucentSx,
          }}
        >
          <Typography
            variant="h6"
            component="h2"
            id={titleId}
            sx={{ px: 1.5, pt: 1, pb: 0.5, overflowWrap: 'anywhere' }}
          >
            {title}
            {!active ? ' (inactive)' : ''}
          </Typography>
          {note != null ? (
            <Box tabIndex={0} sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 1.5, pb: 1.5 }}>
              <Typography
                variant="body1"
                component="p"
                sx={{
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere',
                  color: (theme) => alpha(theme.palette.common.white, 0.85),
                }}
              >
                {note}
              </Typography>
            </Box>
          ) : (
            <Box sx={{ pb: 0.5 }} />
          )}
        </Paper>
      </Slide>
    </Box>
  )
}
