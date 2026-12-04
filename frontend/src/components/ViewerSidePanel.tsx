import { useEffect, useRef } from 'react'
import type { ReactNode, RefObject } from 'react'
import {
  Badge,
  Box,
  Button,
  IconButton,
  Paper,
  Slide,
  SvgIcon,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from '@mui/material'
import { alpha, type SxProps, type Theme } from '@mui/material/styles'
import { InfoOutlined, Link, Room } from '@mui/icons-material'
import { ViewerControlHints } from './ImageDetailsDrawer'
import { markerBadgeDotSx, translucentToolbarButtonSx } from './markerPanelStyles'
import type { ViewerPanelTab } from '../useViewerPanelState'

export function ViewerPanelToggle({
  open,
  onToggle,
  panelId,
  triggerRef,
  disabled = false,
  badged = false,
  side = 'right',
  label,
  tooltipContainer,
  sx,
  tabIndex,
}: {
  open: boolean
  onToggle: () => void
  panelId: string
  triggerRef?: RefObject<HTMLButtonElement | null>
  disabled?: boolean
  /** Non-zero for copies hidden from the a11y tree (aria-hidden ancestors
   *  can't contain focusable elements — axe aria-hidden-focus). */
  tabIndex?: number
  /** Amber attention dot — a saved Marker waits unseen in the Markers tab. */
  badged?: boolean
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
  return (
    <Tooltip
      title={resolvedLabel}
      slotProps={{
        popper: tooltipContainer ? { container: tooltipContainer } : { disablePortal: true },
      }}
    >
      <IconButton
        ref={triggerRef}
        aria-label={`${resolvedLabel}${badged ? ' (new marker)' : ''}`}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        disabled={disabled}
        tabIndex={tabIndex}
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
          color="warning"
          overlap="circular"
          invisible={!badged}
          sx={markerBadgeDotSx}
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
  /** Extra caption in the Links tab's "About Links" footer (e.g. what the
   *  Graph View action does). */
  linksHint?: ReactNode
}

export default function ViewerSidePanel({
  open,
  tab,
  markersTab = true,
  markersBadged = false,
  disabled = false,
  onTabChange,
  onClose,
  panelId,
  markers,
  details,
  onShareView,
  linksActions,
  linksHint,
}: ViewerSidePanelProps) {
  const ref = useRef<HTMLElement>(null)
  const rootRef = useRef<HTMLDivElement>(null)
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
  // The panel and a 48px icon column at its left edge slide in as one unit —
  // the mirrored image of the info card's [card][icon] choreography on the
  // left. Opening carries the toggle from the corner to the panel's edge;
  // closing rides it back so it exits last through the corner, where the
  // closed-state trigger (rendered separately while the panel is closed)
  // is revealed underneath.
  return (
    <Slide
      direction="left"
      in={open}
      mountOnEnter
      unmountOnExit
      // No enter transition on mount — a persisted-open panel remounts
      // already shown so image/page navigation doesn't replay the slide.
      appear={false}
      container={() =>
        (rootRef.current?.closest('.openseadragon-container') as HTMLElement | null) ??
        document.body
      }
    >
      <Box
        ref={rootRef}
        data-hriv-canvas-ui
        sx={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          zIndex: 30,
          display: 'flex',
          width: { xs: '100%', sm: 'auto' },
          // The icon column overlays imagery — only the controls take clicks.
          pointerEvents: 'none',
        }}
      >
        {/* While closed, the corner trigger is the accessible control —
            the riding icon exits with the panel and stays out of the
            a11y tree so its name doesn't duplicate the trigger's. */}
        <Box aria-hidden={!open} sx={{ width: 48, flexShrink: 0, pointerEvents: 'auto' }}>
          <ViewerPanelToggle
            open={open}
            badged={markersBadged}
            disabled={disabled}
            onToggle={onClose}
            panelId={panelId}
            tabIndex={open ? undefined : -1}
            tooltipContainer={() => rootRef.current?.parentElement ?? null}
            sx={translucentToolbarButtonSx}
          />
        </Box>
        <Paper
          ref={ref}
          component="aside"
          id={panelId}
          aria-label="Viewer panel"
          square
          elevation={0}
          sx={{
            flex: { xs: 1, sm: '0 0 auto' },
            width: { sm: 256 },
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            borderLeft: 1,
            borderColor: 'divider',
            pointerEvents: 'auto',
          }}
        >
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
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
                ml: 1,
                gap: 0.5,
                '& .MuiToggleButtonGroup-grouped': {
                  border: 0,
                  borderRadius: 1,
                  color: 'text.secondary',
                  '&.Mui-selected': { bgcolor: 'action.selected', color: 'text.primary' },
                  '&:hover': { bgcolor: 'action.hover' },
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
                  aria-label={markersBadged ? 'Show Markers (new marker)' : 'Show Markers'}
                >
                  <Tooltip
                    title="Markers"
                    slotProps={{ popper: { container: () => ref.current?.parentElement ?? null } }}
                  >
                    <Badge
                      variant="dot"
                      color="warning"
                      overlap="circular"
                      invisible={!markersBadged}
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
          </Box>
          {activeTab !== 'markers' && (
            <Typography
              component="h2"
              variant="body2"
              sx={{ px: 1.5, py: 0.75, borderBottom: 1, borderColor: 'divider', flexShrink: 0 }}
            >
              {activeTab === 'links' ? 'Links' : 'Image details'}
            </Typography>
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
              <Box
                sx={{
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 1,
                  pt: 1,
                }}
              >
                <Button
                  variant="outlined"
                  size="small"
                  startIcon={<Link />}
                  onClick={onShareView}
                  disabled={!onShareView}
                >
                  Share View
                </Button>
                {linksActions}
              </Box>
            ) : (
              (details ?? (
                <Typography variant="caption" component="p" color="text.secondary">
                  No details available.
                </Typography>
              ))
            )}
          </Box>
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
            aria-label={
              activeTab === 'markers'
                ? 'About Markers'
                : activeTab === 'links'
                  ? 'About Links'
                  : 'Viewer controls'
            }
          >
            <Typography component="h3" variant="caption" sx={{ mb: 0.5, fontWeight: 'medium' }}>
              {activeTab === 'markers'
                ? 'About Markers:'
                : activeTab === 'links'
                  ? 'About Links:'
                  : 'Viewer controls'}
            </Typography>
            {activeTab === 'markers' ? (
              <Typography variant="caption" component="p" color="text.secondary">
                Markers save a location and zoom level so you can return to important areas of an
                image.
              </Typography>
            ) : activeTab === 'links' ? (
              <>
                <Typography variant="caption" component="p" color="text.secondary">
                  Share View copies a link to this exact position and zoom, so when you share the
                  link with others, they can see the same thing.
                </Typography>
                {linksHint}
              </>
            ) : (
              <ViewerControlHints dense />
            )}
          </Box>
        </Paper>
      </Box>
    </Slide>
  )
}
