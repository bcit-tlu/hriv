import { alpha, type Theme } from '@mui/material/styles'

/** Translucent OSD-furniture button — the same 55% black + blur the viewer's
 *  translucent buttons use, so imagery shows through. Riding drawer toggles
 *  (edit dock cap, side-panel edge icon) share it so the icon keeps the
 *  toolbar look in both open and closed states while it sits over imagery. */
export const translucentToolbarButtonSx = {
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  backdropFilter: 'blur(2px)',
  '&:hover, &:focus-visible': {
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.75),
  },
  '&:active': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.85) },
} as const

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

/** One heading-band style for every side-panel section head — the Markers
 *  group headers (Board groups, Public & Shared, Other), the embedded
 *  Favourites chip row, and the Links / Image details headings. The band
 *  colour sits opposite the panel's paper surface and the bottom divider
 *  keeps a selected row right under a heading from blending into it
 *  (operator ruling 2026-12-09). */
export function panelHeadingBandSx(fullPage: boolean) {
  return {
    display: 'flex',
    alignItems: 'center',
    px: 1,
    py: 0.5,
    // Pinned to the Markers Board-heading band's rendered height —
    // ~32px small toggles + 2×4px padding + 1px divider (40px) normally,
    // 40px medium toggles (49px) at the full-page scale — so the
    // text-only Links / Image details rows match exactly (operator
    // ruling 2026-12-09).
    minHeight: fullPage ? 49 : 40,
    boxSizing: 'border-box',
    bgcolor: 'background.default',
    borderBottom: 1,
    borderColor: 'divider',
  } as const
}
