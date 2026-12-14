import Box from '@mui/material/Box'
import Tooltip from '@mui/material/Tooltip'
import type { SxProps, Theme } from '@mui/material/styles'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import { alpha } from '@mui/material/styles'
import { useColorMode } from '../useColorMode'
import { getVisibilityColors } from '../theme'

export const HIDDEN_IMAGE_BADGE_LABEL = 'Hidden from students'

/**
 * Eye-off disc marking a hidden (`active: false`) image, centred on its
 * thumbnail. Thumbnails can already be greyscale (a hidden collection
 * desaturates its whole filmstrip), so the disc, not the grey, is what tells
 * a hidden image apart. Solid `inactiveChipBg` keeps the white glyph legible
 * over any image. It is a marker only — hiding is done elsewhere. The
 * thumbnail's container must be positioned; `sx` can adjust the placement.
 */
export default function HiddenImageBadge({
  size = 20,
  sx,
}: {
  size?: number
  sx?: SxProps<Theme>
}) {
  const { mode } = useColorMode()
  const visColors = getVisibilityColors(mode)
  return (
    <Tooltip title={HIDDEN_IMAGE_BADGE_LABEL}>
      <Box
        component="span"
        role="img"
        aria-label={HIDDEN_IMAGE_BADGE_LABEL}
        data-testid="hidden-image-badge"
        sx={[
          {
            position: 'absolute',
            top: '50%',
            left: '50%',
            transform: 'translate(-50%, -50%)',
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
            borderRadius: '50%',
            bgcolor: visColors.inactiveChipBg,
            color: 'common.white',
          },
          ...(Array.isArray(sx) ? sx : [sx]),
        ]}
      >
        <VisibilityOffIcon sx={{ fontSize: Math.round(size * 0.7) }} />
      </Box>
    </Tooltip>
  )
}

/**
 * Dim scrim with a centred eye-off over a hidden image's viewer. Mount it in
 * `ImageViewer`'s `viewportOverlay` ahead of any drawer so an open drawer
 * covers it; `pointer-events: none` keeps the canvas interactive.
 */
export function HiddenImageOverlay() {
  return (
    <Box
      role="img"
      aria-label={HIDDEN_IMAGE_BADGE_LABEL}
      data-testid="hidden-image-overlay"
      sx={(theme) => ({
        position: 'absolute',
        inset: 0,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        // Dark enough to read as "hidden" at a glance, light enough to study the image.
        bgcolor: alpha(theme.palette.common.black, 0.6),
        color: 'common.white',
        pointerEvents: 'none',
      })}
    >
      <VisibilityOffIcon sx={{ fontSize: 64 }} />
    </Box>
  )
}
