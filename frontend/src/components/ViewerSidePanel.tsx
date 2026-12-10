import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import {
  Badge,
  Box,
  Button,
  IconButton,
  Paper,
  SvgIcon,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, type SxProps, type Theme } from '@mui/material/styles'
import { Edit, InfoOutlined, Link, Room } from '@mui/icons-material'
import { ViewerControlHints } from './ImageDetailsDrawer'
import { markerBadgeDotSx, panelHeadingBandSx } from './markerPanelStyles'
import { markerAccentColor } from '../theme'
import type { ViewerPanelTab } from '../useViewerPanelState'

export function ViewerPanelToggle({
  open,
  onToggle,
  panelId,
  triggerRef,
  disabled = false,
  badged = false,
  hiddenActive = false,
  starredOnly = false,
  side = 'right',
  label,
  tooltipContainer,
  sx,
  hidden,
}: {
  open: boolean
  onToggle: () => void
  panelId: string
  triggerRef?: RefObject<HTMLButtonElement | null>
  disabled?: boolean
  /** aria-hidden + tabIndex=-1 — a copy covered by its own drawer stays
   *  out of the a11y tree (aria-hidden regions can't contain focusables). */
  hidden?: boolean
  /** Amber attention dot — a saved Marker waits unseen in the Markers tab. */
  badged?: boolean
  /** Red attention dot — a pin hidden beyond its defaults or a label off.
   *  Amber wins (#2068). */
  hiddenActive?: boolean
  /** Marker-blue attention dot — Starred only is on and nothing redder
   *  applies. Only ever badges the closed panel (#2068). */
  starredOnly?: boolean
  /** Icon glyph anchor — 'left' mirrors the panel icon for left drawers. */
  side?: 'left' | 'right'
  /** Accessible name — defaults to the viewer panel wording. */
  label?: string
  tooltipContainer?: HTMLElement | (() => HTMLElement | null) | null
  /** Extra IconButton styling — e.g. controls that stay visible on the
   *  imagery while their drawer is open override the open-state
   *  text-secondary-on-transparent look with translucent toolbar colors. */
  sx?: SxProps<Theme>
}) {
  const resolvedLabel = label ?? (open ? 'Close viewer panel' : 'Open viewer panel')
  const attention = [
    badged ? 'new marker' : null,
    hiddenActive ? 'some markers or labels hidden' : null,
    starredOnly && !open ? 'showing starred markers only' : null,
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <Tooltip
      title={resolvedLabel}
      slotProps={{
        popper: tooltipContainer ? { container: tooltipContainer } : { disablePortal: true },
      }}
    >
      <IconButton
        ref={triggerRef}
        aria-label={`${resolvedLabel}${attention ? ` (${attention})` : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        disabled={disabled}
        tabIndex={hidden ? -1 : undefined}
        aria-hidden={hidden || undefined}
        data-hriv-canvas-ui
        sx={[
          {
            width: 48,
            height: 48,
            borderRadius: 0,
            color: open ? 'text.secondary' : 'common.white',
            bgcolor: open ? 'transparent' : (theme) => alpha(theme.palette.common.black, 1 / 3),
            '&:hover, &:focus-visible': {
              bgcolor: open ? 'action.hover' : (theme) => alpha(theme.palette.common.black, 7 / 15),
            },
            '&:active': {
              bgcolor: open ? 'action.selected' : (theme) => alpha(theme.palette.common.black, 0.6),
            },
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <Badge
          variant="dot"
          color={badged ? 'warning' : hiddenActive ? 'primary' : 'default'}
          overlap="circular"
          invisible={!badged && !hiddenActive && !(starredOnly && !open)}
          sx={[
            markerBadgeDotSx,
            // Marker blue when Starred only is the only cue (#2068).
            !badged && !hiddenActive && starredOnly && !open
              ? { '& .MuiBadge-dot': { bgcolor: (theme) => markerAccentColor(theme) } }
              : {},
          ]}
        >
          <SvgIcon>
            <rect
              x="3"
              y="4"
              width="18"
              height="16"
              rx="2"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            />
            {side === 'right' ? (
              <>
                <path d="M16 4v16" fill="none" stroke="currentColor" strokeWidth="2" />
                {open && <path d="M17 5h2a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1h-2z" />}
              </>
            ) : (
              <>
                <path d="M8 4v16" fill="none" stroke="currentColor" strokeWidth="2" />
                {open && <path d="M7 5H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h2z" />}
              </>
            )}
          </SvgIcon>
        </Badge>
      </IconButton>
    </Tooltip>
  )
}

export interface ViewerSidePanelProps {
  open: boolean
  tab: ViewerPanelTab
  /** Whether the Markers tab is offered at all — viewers without the
   *  markers feature still get the Links / Image details tabs. */
  markersTab?: boolean
  /** Amber dot on the Markers tab — a saved Marker waits unseen while the
   *  panel is open on another tab. */
  markersBadged?: boolean
  /** Red dot — a pin hidden beyond its defaults or a label off.
   *  Amber wins (#2068). */
  markersHiddenActive?: boolean
  /** Canvas edit mode — the edge toggle locks like the corner trigger. */
  disabled?: boolean
  onTabChange: (tab: ViewerPanelTab) => void
  onClose: () => void
  panelId: string
  markers: ReactNode
  details?: ReactNode
  onShareView?: () => void
  /** Extra actions in the Links tab under Share View (e.g. Graph View). */
  linksActions?: ReactNode
  /** Edit-details affordance beside the "Image details" heading — present
   *  only for callers whose users can edit the image (curators). */
  onEditDetails?: () => void
  /** Right-aligned content in the "Image details" header row (e.g. Open). */
  detailsActions?: ReactNode
  /** Extra caption under the Links tab's `linksActions` (e.g. what the
   *  Graph View action does). */
  linksHint?: ReactNode
  /** Membership list at the bottom of the Links tab (e.g. the collections
   *  the viewed image belongs to). */
  linksMembership?: ReactNode
  /** Drop the panel below a band overlaying the viewport's top edge — the
   *  sequence filmstrip's height in OSD full-page, matching the corner
   *  toggle's translated dock. */
  topInset?: number
  /** Presenter scale (#2077): the Links / Image details heading and tab
   *  labels step up with the markers list. */
  fullPage?: boolean
}

export default function ViewerSidePanel({
  open,
  tab,
  markersTab = true,
  markersBadged = false,
  markersHiddenActive = false,
  disabled = false,
  onTabChange,
  onClose,
  panelId,
  markers,
  details,
  onShareView,
  linksActions,
  onEditDetails,
  detailsActions,
  linksHint,
  linksMembership,
  topInset = 0,
  fullPage = false,
}: ViewerSidePanelProps) {
  const ref = useRef<HTMLElement>(null)
  // A persisted 'markers' selection outlives the markers flag — without the
  // tab the panel falls back to Links rather than rendering empty content.
  const activeTab = !markersTab && tab === 'markers' ? 'links' : tab
  useEffect(() => {
    if (open) {
      const panel = ref.current
      const selectedRow = panel?.querySelector<HTMLButtonElement>(
        '[data-marker-row][aria-pressed="true"]',
      )
      const selectedTab = panel?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
      ;(selectedRow ?? selectedTab)?.focus()
    }
  }, [open])
  // The paper's width transition runs in lockstep with the viewer
  // container's own shrink — one transform-free motion, so the drawer
  // pushes the image edge like the bottom drawers instead of jumping.
  // The corner trigger stays mounted as the closed remnant underneath,
  // revealed as the paper retracts past it. A persisted-open panel
  // remounts already open with no transition state to replay.
  // Content stays mounted on a fixed-width wrapper pinned to the paper's
  // right edge: the widening clip reveals it like a slide rather than
  // squishing it, and `visibility` flips at the exit's end (instantly on
  // entry), which also keeps the hidden content out of the a11y tree.
  return (
    <Paper
      ref={ref}
      component="aside"
      id={panelId}
      aria-label="Viewer panel"
      data-hriv-canvas-ui
      square
      elevation={0}
      sx={{
        position: 'absolute',
        top: topInset,
        right: 0,
        bottom: 0,
        width: { xs: open ? '100%' : 0, sm: open ? 256 : 0 },
        visibility: open ? 'visible' : 'hidden',
        overflow: 'hidden',
        zIndex: 30,
        borderLeft: open ? 1 : 0,
        borderColor: 'divider',
        transition: (theme) =>
          [
            theme.transitions.create('width', {
              easing: theme.transitions.easing.sharp,
              duration: open
                ? theme.transitions.duration.enteringScreen
                : theme.transitions.duration.leavingScreen,
            }),
            theme.transitions.create('visibility', {
              duration: 0,
              delay: open ? 0 : theme.transitions.duration.leavingScreen,
            }),
          ].join(', '),
      }}
    >
      {/* Fixed-width, right-anchored inside the clipping paper — the
          widening clip reveals the content like a slide. */}
      <Box
        sx={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          width: { xs: '100%', sm: 256 },
          minWidth: { xs: '100%', sm: 256 },
          display: 'flex',
          flexDirection: 'column',
        }}
      >
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexShrink: 0,
            borderBottom: 1,
            borderColor: 'divider',
          }}
        >
          <ToggleButtonGroup
            exclusive
            value={activeTab}
            aria-label="Viewer panel content"
            onChange={(_, value: ViewerPanelTab | null) => {
              if (value) onTabChange(value)
            }}
            sx={{
              // On xs the open panel spans the viewer's full width — the
              // row must clear the 48px top-left viewer toggle (z31) or it
              // deadens taps on the first tab.
              ml: { xs: '56px', sm: 1 },
              gap: 0.5,
              '& .MuiToggleButtonGroup-grouped': {
                border: 0,
                borderRadius: 1,
                color: 'text.secondary',
                // The selected tab takes the band colour and drops 1px over
                // the row's bottom divider, so it reads as a folder tab
                // merged into the heading band below (ruling 2026-12-09).
                '&.Mui-selected': {
                  bgcolor: 'background.default',
                  color: 'text.primary',
                  borderRadius: '4px 4px 0 0',
                  mb: '-1px',
                },
                '&:hover': { bgcolor: 'action.hover' },
                '&.Mui-selected:hover': { bgcolor: 'background.default' },
                '&:focus-visible': {
                  outline: '2px solid',
                  outlineColor: 'primary.main',
                  outlineOffset: '-2px',
                },
              },
            }}
          >
            {markersTab && (
              <ToggleButton
                disableRipple
                value="markers"
                aria-label={`Show Markers${markersBadged || markersHiddenActive ? ` (${[markersBadged ? 'new marker' : null, markersHiddenActive ? 'some markers or labels hidden' : null].filter(Boolean).join(', ')})` : ''}`}
              >
                <Tooltip
                  title="Markers"
                  slotProps={{ popper: { container: () => ref.current?.parentElement ?? null } }}
                >
                  <Badge
                    variant="dot"
                    color={markersBadged ? 'warning' : markersHiddenActive ? 'primary' : 'default'}
                    overlap="circular"
                    invisible={!markersBadged && !markersHiddenActive}
                    sx={markerBadgeDotSx}
                  >
                    <Room />
                  </Badge>
                </Tooltip>
              </ToggleButton>
            )}
            <ToggleButton disableRipple value="links" aria-label="Show Links">
              <Tooltip
                title="Links"
                slotProps={{ popper: { container: () => ref.current?.parentElement ?? null } }}
              >
                <Link />
              </Tooltip>
            </ToggleButton>
            <ToggleButton disableRipple value="details" aria-label="Show image details">
              <Tooltip
                title="Image details"
                slotProps={{ popper: { container: () => ref.current?.parentElement ?? null } }}
              >
                <InfoOutlined />
              </Tooltip>
            </ToggleButton>
          </ToggleButtonGroup>
          <ViewerPanelToggle
            open
            disabled={disabled}
            onToggle={onClose}
            panelId={panelId}
            tooltipContainer={() => ref.current?.parentElement ?? null}
          />
        </Box>
        {activeTab !== 'markers' && (
          <Box sx={{ ...panelHeadingBandSx(fullPage), gap: 0.5, flexShrink: 0 }}>
            <Typography
              component="h2"
              variant={fullPage ? 'subtitle1' : 'body2'}
              sx={{ fontWeight: 500 }}
            >
              {activeTab === 'links' ? 'Links' : 'Image details'}
            </Typography>
            {activeTab === 'details' && onEditDetails && (
              <Tooltip
                title="Edit image details"
                slotProps={{
                  popper: { container: () => ref.current?.parentElement ?? null },
                }}
              >
                <IconButton
                  size="small"
                  aria-label="Edit image details"
                  onClick={onEditDetails}
                  sx={{ p: 0.25 }}
                >
                  <Edit sx={{ fontSize: 16 }} />
                </IconButton>
              </Tooltip>
            )}
            {activeTab === 'details' && detailsActions && (
              <Box sx={{ ml: 'auto' }}>{detailsActions}</Box>
            )}
          </Box>
        )}
        <Box
          tabIndex={0}
          role="region"
          aria-label={
            activeTab === 'markers'
              ? 'Markers list'
              : activeTab === 'links'
                ? 'Links'
                : 'Image metadata'
          }
          sx={{
            flex: 1,
            minHeight: 0,
            overflowY: 'auto',
            ...(activeTab !== 'markers' ? { px: 1.5, py: 1 } : {}),
          }}
        >
          {activeTab === 'markers' ? (
            markers
          ) : activeTab === 'links' ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5, pt: 0.5 }}>
              <Box>
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Link />}
                  onClick={onShareView}
                  disabled={!onShareView}
                >
                  Share View
                </Button>
                <Typography variant="caption" component="p" color="text.secondary" sx={{ mt: 1 }}>
                  Share View copies a link to this exact position and zoom, so when you share the
                  link with others, they can see the same thing.
                </Typography>
              </Box>
              {linksActions && <Box>{linksActions}</Box>}
              {linksHint}
              {linksMembership}
            </Box>
          ) : (
            (details ?? (
              <Typography variant="caption" component="p" color="text.secondary">
                No details available.
              </Typography>
            ))
          )}
        </Box>
        {/* The Links tab carries its captions inline under each action —
            no instructive footer there. */}
        {activeTab !== 'links' && (
          <Box
            sx={{
              px: 1.5,
              py: 1,
              borderTop: 1,
              borderColor: 'divider',
              flexShrink: 0,
              maxHeight: '35%',
              overflowY: 'auto',
            }}
            tabIndex={0}
            role="region"
            aria-label={activeTab === 'markers' ? 'About Markers' : 'Viewer controls'}
          >
            <Typography component="h3" variant="caption" sx={{ mb: 0.5, fontWeight: 'medium' }}>
              {activeTab === 'markers' ? 'About Markers:' : 'Viewer controls'}
            </Typography>
            {activeTab === 'markers' ? (
              <Typography variant="caption" component="p" color="text.secondary">
                Markers save a location and zoom level so you can return to important areas of an
                image.
              </Typography>
            ) : (
              <ViewerControlHints dense />
            )}
          </Box>
        )}
      </Box>
    </Paper>
  )
}
