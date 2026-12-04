import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import { createPortal } from 'react-dom'
import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { alpha } from '@mui/material/styles'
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
  /** Drop the card below a band overlaying the viewport's top edge — the
   *  full-page filmstrip's height. The riding toggle moves the same amount
   *  inside the OSD dock (the viewer translates the whole dock). */
  topInset?: number
}

/** The icon's column width — the card's surface runs underneath it so the
 *  open unit reads as one rectangle and the button needs no surface of its
 *  own while open. */
const ICON_COLUMN = 48

/**
 * Left-anchored card carrying the current member's title and description —
 * the content the sequence viewer's caption row used to hold.
 *
 * The toggle lives in the caller's `viewportControlLeft` slot (the OSD
 * TOP_LEFT dock) so it fades in and out with the rest of the OSD toolbar,
 * while the card is portalled straight into `.openseadragon-container` —
 * outside the fading control — so the title/description stay visible the
 * whole time the drawer is open. The card slides under the icon's corner
 * spot and its surface runs beneath it, so the icon only needs its own
 * button surface while closed (the standard toolbar look); open, it is
 * transparent over the card. Closing slides the card left and fully off
 * the viewport edge. The transform carries the motion, so a remount that
 * finds the card already open (image step, page load) starts in place
 * without replaying the slide.
 *
 * In OSD full-page the filmstrip bands the viewport's top edge —
 * `topInset` drops the card below it and the caller translates the
 * toggle's dock by the same amount, so the open unit stays intact under
 * the strip instead of covering it.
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
  topInset = 0,
}: SequenceInfoDrawerProps) {
  const rootRef = useRef<HTMLDivElement>(null)
  const titleId = `${drawerId}-title`
  const note = description?.trim() ? description : null

  // Bound the card to the viewer — it hangs inside `.openseadragon-container`
  // directly, so the viewport bound must be measured, not percentage-based.
  // Width leaves the 48px icon column plus a gap.
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const [bounds, setBounds] = useState<{ w: number; h: number } | null>(null)
  // The slot portals into the TOP_LEFT control div before `addControl`
  // anchors it inside `.openseadragon-container`, so the container may not
  // be reachable on the first frame — retry until it lands (a fresh run
  // also fires whenever `open` flips, covering a late first open).
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    let ro: ResizeObserver | undefined
    let raf = 0
    let tries = 0
    const attach = () => {
      const el = rootRef.current?.closest('.openseadragon-container')
      if (!(el instanceof HTMLElement)) {
        if (tries++ < 240) raf = requestAnimationFrame(attach)
        return
      }
      setContainer(el)
      const measure = () =>
        setBounds({
          w: Math.max(160, el.clientWidth - 56),
          h: Math.max(96, el.clientHeight - 8 - topInset),
        })
      measure()
      ro = new ResizeObserver(measure)
      ro.observe(el)
    }
    attach()
    return () => {
      cancelAnimationFrame(raf)
      ro?.disconnect()
    }
  }, [open, topInset])

  const close = () => {
    onOpenChange(false)
    // The toggle stays at the corner — restore focus on it once state
    // flushes.
    requestAnimationFrame(() => triggerRef.current?.focus())
  }
  const onCardKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      close()
    }
  }

  const card =
    container == null ? null : (
      <Paper
        component="aside"
        id={drawerId}
        aria-labelledby={titleId}
        aria-hidden={!open}
        data-hriv-canvas-ui
        square
        elevation={0}
        onKeyDown={onCardKeyDown}
        sx={{
          position: 'absolute',
          top: topInset,
          left: 0,
          width: 'max-content',
          minWidth: 180,
          maxWidth: bounds != null ? `min(292px, ${bounds.w}px)` : 'min(292px, 90vw)',
          maxHeight: bounds != null ? `${bounds.h}px` : '60vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden',
          // Content clears the icon column — the surface runs under the
          // corner button so the open unit is one continuous rectangle.
          pl: `${ICON_COLUMN}px`,
          zIndex: 30,
          color: 'common.white',
          // Paper's own background.paper would sit between the ::before and
          // the imagery — keep it transparent so the blur samples the
          // viewport, not an opaque sheet.
          bgcolor: 'transparent',
          // The translucent surface rides an oversized ::before clipped by
          // overflow:hidden — a backdrop blur drawn at the element's own
          // edge leaves a ~1px un-blurred fringe that reads as a bright
          // outline against light imagery.
          '&::before': {
            content: '""',
            position: 'absolute',
            inset: -2,
            zIndex: -1,
            bgcolor: (theme) => alpha(theme.palette.common.black, 0.55),
            backdropFilter: 'blur(2px)',
          },
          // The card starts flush to the viewport's left edge (under the
          // icon); -100% parks it fully off that edge when closed.
          transform: open ? 'translateX(0)' : 'translateX(-100%)',
          transition: (theme) =>
            theme.transitions.create('transform', {
              easing: theme.transitions.easing.sharp,
              duration: open
                ? theme.transitions.duration.enteringScreen
                : theme.transitions.duration.leavingScreen,
            }),
        }}
      >
        {/* One scroll region for title + description — a title tall enough
            to fill the card must still scroll away so the description is
            reachable (flexShrink:0 on the title alone would hide it). */}
        <Box
          tabIndex={open ? 0 : -1}
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            px: 1.5,
            pb: 1.5,
            // The UA focus ring paints a hard bright border around the
            // text area; keep a subdued indicator for keyboard users only.
            outline: 'none',
            '&:focus-visible': {
              outline: (theme) => `1px solid ${alpha(theme.palette.common.white, 0.65)}`,
              outlineOffset: -1,
            },
            // A default scrollbar shows as a pale strip against the dark
            // surface — keep it thin and low-contrast when text overflows.
            scrollbarWidth: 'thin',
            scrollbarColor: (theme) => `${alpha(theme.palette.common.white, 0.3)} transparent`,
          }}
        >
          <Typography
            variant="h6"
            component="h2"
            id={titleId}
            sx={{ py: 1, overflowWrap: 'anywhere' }}
          >
            {title}
            {!active ? ' (inactive)' : ''}
          </Typography>
          {note != null && (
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
          )}
        </Box>
      </Paper>
    )

  return (
    // The in-flow slot holds the toggle's place in the control row so
    // sibling triggers (markers) keep their positions open or closed. It
    // stays pointer-transparent off the button so canvas clicks under the
    // corner pass through.
    <Box
      ref={rootRef}
      data-hriv-canvas-ui
      sx={{ width: ICON_COLUMN, height: ICON_COLUMN }}
      onKeyDown={onCardKeyDown}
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
        sx={[translucentToolbarButtonSx, open && { bgcolor: 'transparent' }]}
      />
      {/* The card lives outside this fading control — see the component
          doc for the fade split. */}
      {container != null && card != null && createPortal(card, container)}
    </Box>
  )
}
