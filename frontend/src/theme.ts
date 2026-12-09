import {
  alpha,
  createTheme,
  type PaletteMode,
  type Theme,
  type ThemeOptions,
} from '@mui/material/styles'
import type { SystemStyleObject } from '@mui/system'
import type { MarkerSource } from './types'

// ---------------------------------------------------------------------------
// Colour palettes – edit these values to adjust light / dark appearance.
// Each palette maps the same semantic keys so the rest of the app stays
// consistent regardless of mode.
// ---------------------------------------------------------------------------

/** Light-mode colours (the original HRIV palette). */
const lightPalette = {
  primary: {
    main: '#A74A4A',
    light: '#D58881',
    dark: '#7A3535',
    contrastText: '#ECECEC',
  },
  secondary: {
    main: '#7F665D',
  },
  /** MUI's light-blue 800: white text on filled info alerts is 4.8 : 1 (default #0288d1 is 3.9 : 1). */
  info: {
    main: '#0277bd',
  },
  background: {
    default: '#ECECEC',
    paper: '#FFFFFF',
  },
  text: {
    primary: '#3E3C3A',
    secondary: '#6B6966',
  },
  /** Custom surface used for the People / Admin pages. */
  surfaceVariant: '#DAC7B5',
  /**
   * Groups use the secondary palette as their brand colour. The subtle
   * variant is a low-alpha fill with dark text so inherited/read-only states
   * stay WCAG-AA compliant without relying on whole-chip opacity.
   */
  groupChip: {
    solidBg: '#7F665D',
    solidText: '#FFFFFF',
    subtleBg: alpha('#7F665D', 0.16),
    subtleText: '#3E3C3A',
  },
  /**
   * Visibility status colours. Active uses a neutral dark-grey so the
   * default "visible" state stays unremarkable; inactive uses text.primary
   * at 0.75 alpha (#3E3C3Abf) giving ≈ 5.2 : 1 on white and ≈ 4.9 : 1 on a
   * selected table row — WCAG-AA (0.7 alpha fell to 4.3 : 1 when selected).
   */
  visibility: { active: 'rgba(0,0,0,0.45)', inactive: '#3E3C3Abf', inactiveChipBg: '#6B6966' },
  /**
   * Presentation pointer tools (epic #1876). A laser-green dot and bright
   * cyan ink — both must read against stained-tissue imagery and a
   * projection screen, so the values are identical across modes. The laser
   * is green, not the classic red, because H&E slides are overwhelmingly
   * red/pink and a red dot disappears into the tissue.
   */
  presentation: { laser: '#00CC00', ink: '#00E5FF' },
}

/** Dark-mode colours – a complementary set that keeps the same brand feel. */
const darkPalette = {
  primary: {
    main: '#D58881',
    light: '#E8AFA8',
    dark: '#A74A4A',
    contrastText: '#1E1E1E',
  },
  secondary: {
    main: '#A89288',
  },
  /** MUI's dark-mode default, kept as is (dark text on filled info alerts already passes). */
  info: {
    main: '#29b6f6',
  },
  background: {
    default: '#1E1E1E',
    paper: '#2A2A2A',
  },
  text: {
    primary: '#E0DDD9',
    secondary: '#A8A5A1',
  },
  /** Custom surface used for the People / Admin pages. */
  surfaceVariant: '#3A3230',
  /**
   * Groups use the secondary palette as their brand colour in dark mode too.
   * The subtle variant keeps light text over a low-alpha fill so it remains
   * WCAG-AA compliant on dark paper.
   */
  groupChip: {
    solidBg: '#A89288',
    solidText: '#1E1E1E',
    subtleBg: alpha('#A89288', 0.16),
    subtleText: '#E0DDD9',
  },
  /**
   * Visibility status colours (dark mode). Active uses a neutral
   * light-grey; inactive uses text.primary at 0.6 alpha (#E0DDD999)
   * giving ≈ 4.7 : 1 contrast on dark paper — matching the light ratio.
   */
  visibility: {
    active: 'rgba(255,255,255,0.70)',
    inactive: '#E0DDD999',
    inactiveChipBg: '#6B6966',
  },
  /** Presentation pointer tools — same values as light mode (see comment there). */
  presentation: { laser: '#00CC00', ink: '#00E5FF' },
}

// ---------------------------------------------------------------------------
// Theme factory
// ---------------------------------------------------------------------------

const sharedTypography: ThemeOptions['typography'] = {
  fontFamily: '"Roboto", "Helvetica", "Arial", sans-serif',
}

export type HrivThemeMode = 'light' | 'dark'

export function getThemePalette(mode: HrivThemeMode): typeof lightPalette {
  return mode === 'dark' ? darkPalette : lightPalette
}

export function buildTheme(mode: HrivThemeMode) {
  const palette = getThemePalette(mode)

  return createTheme({
    palette: {
      mode,
      primary: palette.primary,
      secondary: palette.secondary,
      info: palette.info,
      background: palette.background,
      text: {
        primary: palette.text.primary,
        secondary: palette.text.secondary,
      },
    },
    typography: sharedTypography,
    components: {
      MuiAlert: {
        styleOverrides: {
          /* Light-mode standard (soft) info alerts derive #758a96 on #ebf0f3
             = 3.13 : 1 — below AA. Light-blue 900 on that background is
             ≈ 6.5 : 1. Dark mode's default already passes. */
          standardInfo:
            mode === 'light'
              ? { color: '#01579B', '& .MuiAlert-icon': { color: 'inherit' } }
              : undefined,
        },
      },
    },
  })
}

/**
 * Retrieve the custom surfaceVariant colour for the current mode.
 * Use this for the People / Admin page backgrounds instead of a hard-coded hex.
 */
export function getSurfaceVariant(mode: HrivThemeMode): string {
  return mode === 'dark' ? darkPalette.surfaceVariant : lightPalette.surfaceVariant
}

/**
 * Group colours for the current mode. `solid*` is the primary group colour
 * treatment; `subtle*` is the lower-emphasis version for inherited/read-only
 * states that still meets WCAG-AA contrast.
 */
export function getGroupChipColors(mode: HrivThemeMode): {
  solidBg: string
  solidText: string
  subtleBg: string
  subtleText: string
} {
  return mode === 'dark' ? darkPalette.groupChip : lightPalette.groupChip
}

/**
 * Visibility status colours for the current mode. `active` is a neutral
 * grey so the default "visible" state stays unremarkable; `inactive` is a
 * WCAG-AA grey with built-in alpha so it can be used directly as a CSS
 * colour value.
 */
export function getVisibilityColors(mode: HrivThemeMode): {
  active: string
  inactive: string
  inactiveChipBg: string
} {
  return mode === 'dark' ? darkPalette.visibility : lightPalette.visibility
}

/**
 * Presentation pointer-tool colours for the current mode: `laser` is the
 * glowing dot/trail fill, `ink` the ephemeral freehand stroke colour.
 */
export function getPresentationColors(mode: HrivThemeMode): {
  laser: string
  ink: string
} {
  return mode === 'dark' ? darkPalette.presentation : lightPalette.presentation
}

// ---------------------------------------------------------------------------
// App-bar control sizing. Compact on mobile (xs), a step up on tablet (sm),
// full size on desktop (md+). Keyed by MUI breakpoints so the toolbar icons,
// the notification bell and the avatar all scale together and stay legible at
// each screen size.
// ---------------------------------------------------------------------------

/** Sizing for app-bar icon buttons (theme toggle, search, bell, hamburger).
 *  Spread into each button's `sx`. A uniform 40px box keeps adjacent icons
 *  evenly and tightly spaced; the glyph is a touch larger on mobile. */
export const appBarIconButtonSx = {
  p: 0.5,
  minWidth: 40,
  minHeight: 40,
  '& .MuiSvgIcon-root': { fontSize: { xs: 26, sm: 24, md: 24 } },
} as const

/** Responsive avatar dimensions matching {@link appBarIconButtonSx}. */
export const appBarAvatarSx = {
  width: { xs: 30, sm: 32, md: 34 },
  height: { xs: 30, sm: 32, md: 34 },
  fontSize: { xs: 13, sm: 13, md: 14 },
} as const

/** Responsive gap between the app-bar's right-hand controls. */
export const appBarClusterGap = { xs: 0.25, sm: 0.5, md: 1 } as const

// ---------------------------------------------------------------------------
// Marker provenance colours + favourite-star face
// ---------------------------------------------------------------------------

/** Where a Marker token is rendered: `pin` is the glyph on the white 27px
 *  canvas disc (same in both modes); `surface` is chrome on themed surfaces
 *  (drawer headings, tiles, badges). */
export type MarkerColorSurface = 'pin' | 'surface'

/** Display names for the three marker provenances (#2067). */
export const MARKER_SOURCE_LABELS: Record<MarkerSource, string> = {
  mine: 'My markers',
  instructor: 'Instructor markers',
  public: 'Public & Shared',
}

const MARKER_SOURCE_COLORS: Record<
  MarkerColorSurface,
  Record<PaletteMode, Record<MarkerSource, string>>
> = {
  pin: {
    light: { mine: '#1565C0', instructor: '#D97706', public: '#546E7A' },
    dark: { mine: '#1565C0', instructor: '#D97706', public: '#546E7A' },
  },
  surface: {
    // 'mine' surface = the pin blue in light mode (unified, operator
    // ruling 2026-12-08).
    light: { mine: '#1565C0', instructor: '#B45309', public: '#6B6966' },
    dark: { mine: '#2196F3', instructor: '#F59E0B', public: '#90A4AE' },
  },
}

/** Provenance colour for a Marker source; a null source (no contributing
 *  Board supplied one) renders as `public`. */
export function getMarkerSourceColor(
  mode: PaletteMode,
  source: MarkerSource | null,
  surface: MarkerColorSurface = 'surface',
): string {
  return MARKER_SOURCE_COLORS[surface][mode][source ?? 'public']
}

/** Primary-coloured heading text on the drawer's `action.hover` header
 *  surface (#2064 a11y, operator ruling 2026-12-09). Light mode needs
 *  primary.dark: primary.main is 5.18 : 1 on the composited #F5F5F5
 *  header but only ≈4.39 on the greyer embedded-panel surface — dark is
 *  8.07 / ≈6.4. Dark mode needs primary.light (#E8AFA8, 5.94 : 1) since
 *  primary.main is 4.09 and primary.dark 1.99 there. One token per mode
 *  keeps normal and full-page views identical. */
export function drawerHeadingColor(theme: Theme): string {
  return theme.palette.mode === 'dark' ? theme.palette.primary.light : theme.palette.primary.dark
}

/** Marker tile/pin accent — blue in both modes, deliberately distinct from
 *  the red primary brand colour. Equals the 'mine' surface colour. */
export function markerAccentColor(theme: Theme): string {
  return getMarkerSourceColor(theme.palette.mode, 'mine', 'surface')
}

/** Grey round fill behind an active favourite star — shared by the
 *  Favourites filter chip and `markerFavouriteButtonSx` (#2068). */
export function favouriteActiveFill(theme: Theme): string {
  return theme.palette.mode === 'dark' ? '#424242' : '#E0E0E0'
}

/** Hover / focus-visible / active fill for the active favourite star. */
export function favouriteActiveStateFill(theme: Theme): string {
  return theme.palette.mode === 'dark' ? '#3D3D3D' : '#D6D6D6'
}

/** The one favourite-star face (operator ruling, 2026-12-08): on = a
 *  marker-blue filled star on the grey round fill; off = a plain outline
 *  star in the surrounding default icon colour. Image overlay clusters are
 *  the one exception: they keep their translucent black disc for the off
 *  state via their `:not([data-favourite-star])` rule — a favourited star
 *  stays exempt so the grey disc shows (#2043). */
export function markerFavouriteButtonSx(
  favourite: boolean,
): SystemStyleObject<Theme> | ((theme: Theme) => SystemStyleObject<Theme>) {
  return favourite
    ? (theme: Theme) => ({
        bgcolor: favouriteActiveFill(theme),
        '& .MuiSvgIcon-root': { color: markerAccentColor(theme) },
        '&:hover': { bgcolor: favouriteActiveStateFill(theme) },
        '&.Mui-focusVisible': { bgcolor: favouriteActiveStateFill(theme) },
        '&:active': { bgcolor: favouriteActiveStateFill(theme) },
      })
    : {}
}
