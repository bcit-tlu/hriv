import { useEffect, useRef, useState } from 'react'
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

// Shared translucent OSD-furniture styling — the same 55% black the
// viewer's translucent buttons use, so imagery shows through.
const translucentSx = {
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  backdropFilter: 'blur(2px)',
} as const

const closeButtonSx = {
  ...translucentSx,
  '&:hover, &:focus-visible': {
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.75),
  },
  '&:active': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.85) },
} as const

/**
 * Left-anchored card carrying the current member's title and description —
 * the content the sequence viewer's caption row used to hold. Rendered
 * inside the same OSD TOP_LEFT control as the mirrored `ViewerPanelToggle`
 * (the caller portals both via `viewportControlLeft`), so the card abuts
 * the viewport's left edge like the right panel and fades in and out with
 * the rest of the OSD toolbar. `data-hriv-canvas-ui` keeps presses inside
 * the card out of the viewer's selection tracking.
 *
 * The card hangs directly under the persistent trigger — the sheet below
 * its button, the My collections pattern — and its own close control is
 * the same mirrored panel glyph at the title row's right edge. It slides
 * in from the viewer's left edge on toggle, but mounts instantly when a
 * remount (image step, page load) finds it already open.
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
  const rootRef = useRef<HTMLDivElement>(null)
  const titleId = `${drawerId}-title`
  const note = description?.trim() ? description : null

  // Bound the card to the viewer — it hangs inside an OSD control whose
  // size is content-driven, so the viewport bound must be measured, not
  // percentage-based. Height leaves room for the 48px trigger row above.
  const [bounds, setBounds] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const container = rootRef.current?.closest('.openseadragon-container')
    if (!container || typeof ResizeObserver === 'undefined') return
    const measure = () =>
      setBounds({
        w: Math.max(160, container.clientWidth - 8),
        h: Math.max(96, container.clientHeight - 56),
      })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    return () => ro.disconnect()
  }, [])

  const close = () => {
    onOpenChange(false)
    // The trigger is always mounted — restore focus once state flushes.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    <Box
      ref={rootRef}
      data-hriv-canvas-ui
      // Out of flow below the control's button row — sibling triggers in
      // the same control keep their places whether the card is open or not.
      sx={{ position: 'absolute', top: '100%', left: 0 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      <Slide
        direction="right"
        in={open}
        mountOnEnter
        unmountOnExit
        // No enter transition on mount — an open card remounts already
        // shown so image/page navigation doesn't replay the slide.
        appear={false}
        // Slide within the viewer container so the card emerges from the
        // viewer's left edge instead of the window's.
        container={() => rootRef.current?.closest('.openseadragon-container') ?? document.body}
      >
        <Paper
          component="aside"
          id={drawerId}
          aria-labelledby={titleId}
          square
          elevation={0}
          sx={{
            width: 'max-content',
            minWidth: 180,
            maxWidth: bounds != null ? `min(340px, ${bounds.w}px)` : 'min(340px, 90vw)',
            maxHeight: bounds != null ? `${bounds.h}px` : '60vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            // The enclosing OSD control carries lineHeight: 0 for icon
            // geometry — restore normal text flow inside the card.
            lineHeight: 'normal',
            ...translucentSx,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
            <Typography
              variant="h6"
              component="h2"
              id={titleId}
              sx={{
                flex: 1,
                minWidth: 0,
                px: 1.5,
                py: 1,
                overflowWrap: 'anywhere',
              }}
            >
              {title}
              {!active ? ' (inactive)' : ''}
            </Typography>
            <ViewerPanelToggle
              open
              side="left"
              label="Close image info"
              panelId={drawerId}
              onToggle={close}
              tooltipContainer={() => rootRef.current}
              sx={closeButtonSx}
            />
          </Box>
          {note != null && (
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
          )}
        </Paper>
      </Slide>
    </Box>
  )
}
