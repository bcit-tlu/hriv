import Box from '@mui/material/Box'
import { alpha, type SxProps, type Theme } from '@mui/material/styles'

/**
 * Unobtrusive 1-based position number in a thumbnail's bottom-right corner,
 * shared by the sequence filmstrip and both Manage Images layouts so every
 * thumbnail numbers alike. The dark translucent fill keeps it legible on any
 * image. Callers may shift it via `sx`.
 */
export default function PositionChip({ position, sx }: { position: number; sx?: SxProps<Theme> }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={[
        {
          position: 'absolute',
          right: 3,
          bottom: 3,
          minWidth: 14,
          px: 0.25,
          borderRadius: 0.5,
          fontSize: 10,
          fontWeight: 'medium',
          lineHeight: '14px',
          textAlign: 'center',
          color: 'common.white',
          bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
        },
        ...(Array.isArray(sx) ? sx : [sx]),
      ]}
    >
      {position}
    </Box>
  )
}
