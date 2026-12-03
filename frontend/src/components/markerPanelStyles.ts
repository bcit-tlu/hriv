export const markerPanelSx = {
  position: 'absolute',
  top: 8,
  right: 'var(--hriv-marker-panel-right, 8px)',
  width: 360,
  maxWidth: 'calc(50% - 16px)',
  maxHeight: 'calc(100% - 72px)',
  overflowY: 'auto',
  zIndex: 31,
} as const

/** The amber "new Marker" dot — larger than MUI's 8px default so it reads on
 *  the viewer's canvas controls, with a surface-coloured ring (the
 *  AnnouncementsBell convention) so it pops on the dark triggers and the
 *  light panel tab alike (#2046). */
export const markerBadgeDotSx = {
  '& .MuiBadge-dot': {
    width: 10,
    height: 10,
    boxShadow: (theme: { palette: { background: { paper: string } } }) =>
      `0 0 0 2px ${theme.palette.background.paper}`,
  },
} as const
