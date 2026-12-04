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
import { InfoOutlined, Link, PushPin, PushPinOutlined, Room } from '@mui/icons-material'
import { ViewerControlHints } from './ImageDetailsDrawer'
import { markerBadgeDotSx } from './markerPanelStyles'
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
  hidden = false,
  tooltipContainer,
  sx,
}: {
  open: boolean
  onToggle: () => void
  panelId: string
  triggerRef?: RefObject<HTMLButtonElement | null>
  disabled?: boolean
  /** Amber attention dot — a saved Marker waits unseen in the Markers tab. */
  badged?: boolean
  /** Icon glyph anchor — 'left' mirrors the panel icon for left drawers. */
  side?: 'left' | 'right'
  /** Accessible name — defaults to the viewer panel wording. */
  label?: string
  /** Visually hide while the drawer it controls covers the trigger. */
  hidden?: boolean
  tooltipContainer?: HTMLElement | (() => HTMLElement | null) | null
  /** Extra IconButton styling — e.g. the info drawer's translucent cap
   *  overrides the open-state text-secondary-on-transparent look. */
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
        data-hriv-canvas-ui
        sx={[
          {
            width: 48,
            height: 48,
            borderRadius: 0,
            visibility: hidden ? 'hidden' : 'visible',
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
  /** Pinned panels stay open across viewer remounts for the session — the
   *  close control disappears until the pin is released (Collections drawer
   *  semantics). */
  pinned?: boolean
  onPinnedChange?: (pinned: boolean) => void
  /** Whether the Markers tab is offered at all — viewers without the
   *  markers feature still get the Links / Image details tabs. */
  markersTab?: boolean
  /** Amber dot on the Markers tab — a saved Marker waits unseen while the
   *  panel is open on another tab. */
  markersBadged?: boolean
  onTabChange: (tab: ViewerPanelTab) => void
  onClose: () => void
  panelId: string
  markers: ReactNode
  details?: ReactNode
  onShareView?: () => void
  /** Extra actions in the Links tab under Share View (e.g. Graph View). */
  linksActions?: ReactNode
}

export default function ViewerSidePanel({
  open,
  tab,
  pinned = false,
  onPinnedChange,
  markersTab = true,
  markersBadged = false,
  onTabChange,
  onClose,
  panelId,
  markers,
  details,
  onShareView,
  linksActions,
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
  return (
    <Paper
      ref={ref}
      component="aside"
      id={panelId}
      aria-label="Viewer panel"
      aria-hidden={!open}
      data-hriv-canvas-ui
      square
      elevation={0}
      sx={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        width: { xs: open ? '100%' : 0, sm: open ? 256 : 0 },
        visibility: open ? 'visible' : 'hidden',
        overflow: 'hidden',
        zIndex: 30,
        display: 'flex',
        flexDirection: 'column',
        borderLeft: open ? 1 : 0,
        borderColor: 'divider',
        transition: (theme) =>
          theme.transitions.create('width', {
            easing: theme.transitions.easing.sharp,
            duration: open
              ? theme.transitions.duration.enteringScreen
              : theme.transitions.duration.leavingScreen,
          }),
      }}
    >
      {open && (
        <>
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              flexShrink: 0,
              py: 0.5,
            }}
          >
            <IconButton
              aria-label={pinned ? 'Unpin viewer panel' : 'Pin viewer panel'}
              aria-pressed={pinned}
              onClick={() => onPinnedChange?.(!pinned)}
              sx={{ ml: 0.5, bgcolor: pinned ? 'action.selected' : undefined }}
            >
              {pinned ? <PushPin /> : <PushPinOutlined />}
            </IconButton>
            {/* The pinned panel is page furniture with no close control — it
            only goes away via unpin + close, matching the drawers. */}
            {!pinned && (
              <ViewerPanelToggle
                open
                onToggle={onClose}
                panelId={panelId}
                tooltipContainer={() => ref.current?.parentElement ?? null}
              />
            )}
          </Box>
          <Box sx={{ display: 'flex', flexShrink: 0, borderBottom: 1, borderColor: 'divider' }}>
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
              <Typography variant="caption" component="p" color="text.secondary">
                Share View copies a link to this exact position and zoom, so when you share the link
                with others, they can see the same thing.
              </Typography>
            ) : (
              <ViewerControlHints dense />
            )}
          </Box>
        </>
      )}
    </Paper>
  )
}
