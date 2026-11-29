import Box from '@mui/material/Box'
import Chip from '@mui/material/Chip'
import Tooltip from '@mui/material/Tooltip'
import GroupsIcon from '@mui/icons-material/Groups'
import LockIcon from '@mui/icons-material/Lock'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import type { SxProps, Theme } from '@mui/material/styles'
import {
  ACCESS_LEVEL_LABELS,
  accessCueRenders,
  deriveAccessLevel,
  type AccessCueGateInput,
} from '../accessLevel'
import { getGroupChipColors, getVisibilityColors } from '../theme'
import { useColorMode } from '../useColorMode'

export interface AccessCueProps extends AccessCueGateInput {
  /**
   * `chip` renders a small pill on tiles and detail headers; `icon` is the
   * compact form — an icon with a tooltip and an accessible name — for dense
   * lists (table rows, Board picker rows; epic §9).
   */
  variant?: 'chip' | 'icon'
  /** Icon edge in px for `variant="icon"` (the 14px lock convention). */
  iconSize?: number
  sx?: SxProps<Theme>
}

/**
 * The single access cue (#1975, #1979): one component renders the level on
 * every tile and list. Private = grey lock, Hidden = grey eye-off,
 * Restricted = nothing when program/group chips render beside it (otherwise
 * a group-palette fallback), Public = nothing — "no chip means the item has
 * no restriction of its own". All colours come from theme tokens.
 */
export default function AccessCue({
  variant = 'chip',
  hasScopeChips = false,
  viewer,
  owned = false,
  iconSize = 14,
  sx,
  ...levelInput
}: AccessCueProps) {
  const { mode } = useColorMode()
  const groupColors = getGroupChipColors(mode)
  const visColors = getVisibilityColors(mode)

  if (!accessCueRenders({ ...levelInput, viewer, owned, hasScopeChips })) return null

  const level = deriveAccessLevel(levelInput)
  const label = ACCESS_LEVEL_LABELS[level]

  if (variant === 'icon') {
    // Informational-icon convention: a non-interactive `role="img"` span
    // carries the accessible name — not `titleAccess` on the bare SVG, and
    // no `tabIndex` (query via `getByLabelText`, like category lock icons).
    const glyph =
      level === 'private' ? (
        <LockIcon sx={{ fontSize: iconSize, color: visColors.inactive }} />
      ) : level === 'hidden' ? (
        <VisibilityOffIcon sx={{ fontSize: iconSize, color: visColors.inactive }} />
      ) : (
        <GroupsIcon sx={{ fontSize: iconSize, color: groupColors.solidBg }} />
      )
    return (
      <Tooltip title={label}>
        <Box
          component="span"
          role="img"
          aria-label={label}
          data-testid="access-cue"
          data-access-level={level}
          sx={[{ display: 'inline-flex', flexShrink: 0 }, ...(Array.isArray(sx) ? sx : [sx])]}
        >
          {glyph}
        </Box>
      </Tooltip>
    )
  }

  // Chip icons sit at the 14px lock convention used beside category titles —
  // `.MuiChip-icon` (18px for small chips) otherwise overrides the icon's own
  // sx font-size, so the size must live on the chip (#1567). Grey state cues
  // use the visibility tokens (`common.white` replaces the old hard-coded
  // `#fff`); Restricted reuses the group-chip palette users already know.
  if (level === 'restricted') {
    return (
      <Chip
        data-testid="access-cue"
        data-access-level={level}
        label={label}
        size="small"
        sx={[
          { bgcolor: groupColors.solidBg, color: groupColors.solidText },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      />
    )
  }
  const CueIcon = level === 'private' ? LockIcon : VisibilityOffIcon
  return (
    <Chip
      data-testid="access-cue"
      data-access-level={level}
      label={label}
      size="small"
      icon={<CueIcon />}
      sx={[
        {
          bgcolor: visColors.inactiveChipBg,
          color: 'common.white',
          '& .MuiChip-icon': { color: 'common.white', fontSize: 14 },
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    />
  )
}
