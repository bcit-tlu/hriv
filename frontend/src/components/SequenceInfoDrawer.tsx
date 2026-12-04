import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import { ViewerPanelToggle } from './ViewerSidePanel'
import { translucentToolbarButtonSx } from './markerPanelStyles'

export interface SequenceInfoDrawerProps {
  /** Member title — the slot label under markers, else the image name. */
  title: string
  /** Shows "(inactive)" like the caption row did. */
  active?: boolean
  description?: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Shared with the riding toggle so close restores focus. */
  triggerRef: RefObject<HTMLButtonElement | null>
  drawerId?: string
  /** Canvas edit mode — the toggle locks like the other canvas controls. */
  disabled?: boolean
}

// Shared translucent OSD-furniture styling — the same 55% black the
// viewer's translucent buttons use, so imagery shows through.
const translucentSx = {
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  backdropFilter: 'blur(2px)',
} as const

/**
 * Left-anchored card carrying the current member's title and description —
 * the content the sequence viewer's caption row used to hold. Rendered
 * inside the same OSD TOP_LEFT control as the right panel's corner toggle
 * (the caller portals it via `viewportControlLeft`), so it abuts the
 * viewport's left edge like the right panel and fades in and out with the
 * rest of the OSD toolbar. `data-hriv-canvas-ui` keeps presses inside the
 * card out of the viewer's selection tracking.
 *
 * The mirrored panel glyph lives in a fixed column at the unit's left
 * edge — [icon column][card] — so one spot toggles the drawer both ways.
 * Opening slides the card out from behind the icon; closing slides it
 * left past the icon and off the viewport edge. The transform carries the
 * motion, so a remount that finds the card already open (image step, page
 * load) starts in place without replaying the slide.
 */
export default function SequenceInfoDrawer({
  title,
  active = true,
  description,
  open,
  onOpenChange,
  triggerRef,
  drawerId = 'sequence-info-drawer',
  disabled = false,
}: SequenceInfoDrawerProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const titleId = `${drawerId}-title`
  const note = description?.trim() ? description : null

  // Bound the card to the viewer — it hangs inside an OSD control whose
  // size is content-driven, so the viewport bound must be measured, not
  // percentage-based. Width leaves the 48px icon column plus a gap.
  const [bounds, setBounds] = useState<{ w: number; h: number } | null>(null)
  useEffect(() => {
    const container = rootRef.current?.closest('.openseadragon-container')
    if (!container || typeof ResizeObserver === 'undefined') return
    const measure = () =>
      setBounds({
        w: Math.max(160, container.clientWidth - 56),
        h: Math.max(96, container.clientHeight - 8),
      })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(container)
    return () => ro.disconnect()
  }, [])

  const close = () => {
    onOpenChange(false)
    // The toggle rides back to the corner with the card — restore focus
    // on it once state flushes.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  return (
    // The in-flow slot holds the toggle's place in the control row so
    // sibling triggers (markers) keep their positions open or closed.
    <Box
      ref={rootRef}
      data-hriv-canvas-ui
      sx={{ position: 'relative', width: 48, height: 48 }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          close()
        }
      }}
    >
      {/* [icon][card] — the icon column is fixed at the corner (one spot
          opens and closes); the card slides left past it and off the
          viewport edge when closed. */}
      <Box
        sx={{
          position: 'absolute',
          top: 0,
          left: 0,
          display: 'flex',
          alignItems: 'flex-start',
        }}
      >
        {/* The icon column carries the translucent surface down to the
            card's bottom so the open unit reads as one rectangle; closed,
            only the square icon peeks at the corner. It sits above the
            sliding card, which passes beneath it mid-transition. Closed,
            the column's invisible stretch must not catch canvas clicks —
            only the button stays interactive. */}
        <Box
          sx={{
            width: 48,
            flexShrink: 0,
            alignSelf: 'stretch',
            position: 'relative',
            zIndex: 1,
            pointerEvents: open ? 'auto' : 'none',
            ...(open ? translucentSx : {}),
          }}
        >
          <ViewerPanelToggle
            open={open}
            side="left"
            label={open ? 'Close image info' : 'Open image info'}
            panelId={drawerId}
            triggerRef={triggerRef}
            disabled={disabled}
            onToggle={() => (open ? close() : onOpenChange(true))}
            tooltipContainer={() =>
              (rootRef.current?.closest('.openseadragon-container') as HTMLElement | null) ?? null
            }
            sx={[
              translucentToolbarButtonSx,
              { pointerEvents: 'auto' },
              open && { bgcolor: 'transparent' },
            ]}
          />
        </Box>
        <Paper
          component="aside"
          id={drawerId}
          aria-labelledby={titleId}
          aria-hidden={!open}
          square
          elevation={0}
          sx={{
            width: 'max-content',
            minWidth: 180,
            maxWidth: bounds != null ? `min(292px, ${bounds.w}px)` : 'min(292px, 90vw)',
            maxHeight: bounds != null ? `${bounds.h}px` : '60vh',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            // The enclosing OSD control carries lineHeight: 0 for icon
            // geometry — restore normal text flow inside the card.
            lineHeight: 'normal',
            ...translucentSx,
            // -100% - 48px parks the card's right edge flush with the
            // icon's left edge — fully off the viewport's left edge.
            transform: open ? 'translateX(0)' : 'translateX(calc(-100% - 48px))',
            transition: (theme) =>
              theme.transitions.create('transform', {
                easing: theme.transitions.easing.sharp,
                duration: open
                  ? theme.transitions.duration.enteringScreen
                  : theme.transitions.duration.leavingScreen,
              }),
          }}
        >
          <Typography
            variant="h6"
            component="h2"
            id={titleId}
            sx={{ px: 1.5, py: 1, flexShrink: 0, overflowWrap: 'anywhere' }}
          >
            {title}
            {!active ? ' (inactive)' : ''}
          </Typography>
          {note != null && (
            <Box
              tabIndex={open ? 0 : -1}
              sx={{ flex: 1, minHeight: 0, overflowY: 'auto', px: 1.5, pb: 1.5 }}
            >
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
      </Box>
    </Box>
  )
}
