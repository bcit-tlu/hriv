/**
 * Unit tests for theme.ts – buildTheme() and getSurfaceVariant().
 */

import { describe, it, expect } from 'vitest'
import type { Theme } from '@mui/material/styles'
import {
  buildTheme,
  drawerHeadingColor,
  favouriteActiveFill,
  favouriteActiveStateFill,
  getGroupChipColors,
  getMarkerSourceColor,
  getPresentationColors,
  getSurfaceVariant,
  getVisibilityColors,
  markerAccentColor,
  markerFavouriteButtonSx,
  MARKER_SOURCE_LABELS,
} from '../src/theme'

describe('buildTheme', () => {
  it("returns a theme with palette.mode === 'light' for light mode", () => {
    const theme = buildTheme('light')
    expect(theme.palette.mode).toBe('light')
  })

  it("returns a theme with palette.mode === 'dark' for dark mode", () => {
    const theme = buildTheme('dark')
    expect(theme.palette.mode).toBe('dark')
  })

  it('uses the primary colour (#A74A4A) in light mode', () => {
    const theme = buildTheme('light')
    expect(theme.palette.primary.main).toBe('#A74A4A')
  })

  it('uses the dark-mode primary colour (#D58881) in dark mode', () => {
    const theme = buildTheme('dark')
    expect(theme.palette.primary.main).toBe('#D58881')
  })

  it('sets light background.default to #ECECEC', () => {
    const theme = buildTheme('light')
    expect(theme.palette.background.default).toBe('#ECECEC')
  })

  it('sets dark background.default to #1E1E1E', () => {
    const theme = buildTheme('dark')
    expect(theme.palette.background.default).toBe('#1E1E1E')
  })

  it('includes typography with Roboto font family', () => {
    const theme = buildTheme('light')
    expect(theme.typography.fontFamily).toContain('Roboto')
  })
})

describe('getSurfaceVariant', () => {
  it('returns #DAC7B5 for light mode', () => {
    expect(getSurfaceVariant('light')).toBe('#DAC7B5')
  })

  it('returns #3A3230 for dark mode', () => {
    expect(getSurfaceVariant('dark')).toBe('#3A3230')
  })
})

describe('getVisibilityColors', () => {
  it('returns light-mode visibility colours', () => {
    const c = getVisibilityColors('light')
    expect(c.active).toBe('rgba(0,0,0,0.45)')
    expect(c.inactive).toBe('#3E3C3Abf')
    expect(c.inactiveChipBg).toBe('#6B6966')
  })

  it('returns dark-mode visibility colours', () => {
    const c = getVisibilityColors('dark')
    expect(c.active).toBe('rgba(255,255,255,0.70)')
    expect(c.inactive).toBe('#E0DDD999')
    expect(c.inactiveChipBg).toBe('#6B6966')
  })
})

describe('getGroupChipColors', () => {
  it('returns light-mode group colours based on the secondary palette', () => {
    const c = getGroupChipColors('light')
    expect(c.solidBg).toBe('#7F665D')
    expect(c.solidText).toBe('#FFFFFF')
    expect(c.subtleBg).toBe('rgba(127, 102, 93, 0.16)')
    expect(c.subtleText).toBe('#3E3C3A')
  })

  it('returns dark-mode group colours based on the secondary palette', () => {
    const c = getGroupChipColors('dark')
    expect(c.solidBg).toBe('#A89288')
    expect(c.solidText).toBe('#1E1E1E')
    expect(c.subtleBg).toBe('rgba(168, 146, 136, 0.16)')
    expect(c.subtleText).toBe('#E0DDD9')
  })
})

describe('getPresentationColors', () => {
  it('returns light-mode laser and ink colours', () => {
    const c = getPresentationColors('light')
    expect(c.laser).toBe('#00CC00')
    expect(c.ink).toBe('#00E5FF')
  })

  it('returns dark-mode laser and ink colours', () => {
    // Both modes share the values deliberately — they must read against
    // imagery and projector screens, not UI surfaces.
    const c = getPresentationColors('dark')
    expect(c.laser).toBe('#00CC00')
    expect(c.ink).toBe('#00E5FF')
  })
})

describe('getMarkerSourceColor', () => {
  it('returns the same pin colours in both modes', () => {
    for (const mode of ['light', 'dark'] as const) {
      expect(getMarkerSourceColor(mode, 'mine', 'pin')).toBe('#1565C0')
      expect(getMarkerSourceColor(mode, 'instructor', 'pin')).toBe('#D97706')
      expect(getMarkerSourceColor(mode, 'public', 'pin')).toBe('#546E7A')
    }
  })

  it('returns light-mode surface colours', () => {
    expect(getMarkerSourceColor('light', 'mine')).toBe('#1565C0')
    expect(getMarkerSourceColor('light', 'instructor')).toBe('#B45309')
    expect(getMarkerSourceColor('light', 'public')).toBe('#6B6966')
  })

  it('returns dark-mode surface colours', () => {
    expect(getMarkerSourceColor('dark', 'mine')).toBe('#2196F3')
    expect(getMarkerSourceColor('dark', 'instructor')).toBe('#F59E0B')
    expect(getMarkerSourceColor('dark', 'public')).toBe('#90A4AE')
  })

  it('treats a null source as public and defaults to the surface surface', () => {
    expect(getMarkerSourceColor('light', null)).toBe('#6B6966')
    expect(getMarkerSourceColor('dark', null, 'pin')).toBe('#546E7A')
  })
})

describe('MARKER_SOURCE_LABELS', () => {
  it('names the three provenances', () => {
    expect(MARKER_SOURCE_LABELS).toEqual({
      mine: 'My markers',
      instructor: 'Instructor markers',
      public: 'Public & Shared',
    })
  })
})

describe('favourite-star face (#2068)', () => {
  it.each(['light', 'dark'] as const)('exposes the %s grey fills', (mode) => {
    const theme = buildTheme(mode)
    expect(favouriteActiveFill(theme)).toBe(mode === 'dark' ? '#424242' : '#E0E0E0')
    expect(favouriteActiveStateFill(theme)).toBe(mode === 'dark' ? '#3D3D3D' : '#D6D6D6')
  })
  it.each(['light', 'dark'] as const)(
    'renders the on face as a marker-blue star on the grey disc (%s)',
    (mode) => {
      const theme = buildTheme(mode)
      const sx = markerFavouriteButtonSx(true) as (theme: Theme) => Record<string, unknown>
      const resolved = sx(theme)
      expect(resolved.bgcolor).toBe(favouriteActiveFill(theme))
      expect(resolved['& .MuiSvgIcon-root']).toEqual({ color: markerAccentColor(theme) })
      for (const key of ['&:hover', '&.Mui-focusVisible', '&:active'])
        expect(resolved[key]).toEqual({ bgcolor: favouriteActiveStateFill(theme) })
    },
  )
  it('leaves the off face empty — a plain outline in the default icon colour', () => {
    expect(markerFavouriteButtonSx(false)).toEqual({})
  })
})

describe('drawerHeadingColor', () => {
  // Minimal WCAG math: sRGB channel → relative luminance → ratio.
  const chan = (v: number) => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  const luminance = (hex: string) => {
    const n = parseInt(hex.slice(1), 16)
    return (
      0.2126 * chan((n >> 16) & 0xff) + 0.7152 * chan((n >> 8) & 0xff) + 0.0722 * chan(n & 0xff)
    )
  }
  const contrast = (fg: string, bg: string) => {
    const [hi, lo] = [luminance(fg), luminance(bg)].sort((a, b) => b - a)
    return (hi + 0.05) / (lo + 0.05)
  }
  // The drawer group headers sit on `action.hover` over the surface
  // beneath — composite the two so the AA floor is tested against what
  // the eye actually sees.
  const over = (top: string, bottom: string) => {
    const [r, g, b, a] = top.match(/[\d.]+/g)!.map(Number)
    const bn = parseInt(bottom.slice(1), 16)
    const mix = (c: number, d: number) => Math.round(c * a + d * (1 - a))
    const hex = (v: number) => v.toString(16).padStart(2, '0')
    return `#${hex(mix(r, (bn >> 16) & 0xff))}${hex(mix(g, (bn >> 8) & 0xff))}${hex(mix(b, bn & 0xff))}`
  }
  it.each(['light', 'dark'] as const)(
    'passes WCAG AA (≥4.5:1) on the composited header surface in %s mode',
    (mode) => {
      const theme = buildTheme(mode)
      const headerBg = over(theme.palette.action.hover, theme.palette.background.paper)
      expect(contrast(drawerHeadingColor(theme), headerBg)).toBeGreaterThanOrEqual(4.5)
    },
  )
  it('returns primary.dark in light mode and primary.light in dark mode', () => {
    expect(drawerHeadingColor(buildTheme('light'))).toBe(buildTheme('light').palette.primary.dark)
    expect(drawerHeadingColor(buildTheme('dark'))).toBe(buildTheme('dark').palette.primary.light)
  })
  it('also clears AA on the greyer embedded-panel surface (light #e3e3e3)', () => {
    // The embedded panel can composite to a darker grey than
    // action.hover-on-paper — primary.main only reached 4.39 there.
    expect(contrast(drawerHeadingColor(buildTheme('light')), '#E3E3E3')).toBeGreaterThanOrEqual(4.5)
  })
})
