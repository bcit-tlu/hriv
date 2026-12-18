import Box from '@mui/material/Box'
import Tooltip from '@mui/material/Tooltip'
import ShareIcon from '@mui/icons-material/Share'
import type { SxProps, Theme } from '@mui/material/styles'

/**
 * Design-A linked-member marker (epic #2091, #2100/#2101): a small circular
 * badge carrying the Share glyph at a linked member tile's top-left corner —
 * the OS-shortcut metaphor for "this tile points at an image that lives
 * elsewhere". Homed members render no mark; synchronized collections never
 * render it at all, and students never see it (curatorial surfaces only).
 *
 * The badge is placement-agnostic — hosts position it with `sx` (the Manage
 * dialog mirrors the remove control exactly at 22×22; the filmstrip uses a
 * smaller disc inside the thumb, clear of the position chip). `homeLabel`
 * names the home in the tooltip; null falls back to a generic line (the
 * home is not always resolved on a freshly staged member).
 */
export default function LinkedMemberBadge({
  homeLabel,
  moveLabel,
  onMove,
  size = 22,
  sx,
}: {
  homeLabel: string | null
  moveLabel?: string
  onMove?: () => void
  /** Disc diameter in px — 22 mirrors the Manage dialog's remove control;
   *  the filmstrip passes 18. */
  size?: number
  sx?: SxProps<Theme>
}) {
  const label =
    homeLabel != null
      ? `Linked member — the image lives in “${homeLabel}”`
      : 'Linked member — the image lives outside this collection'
  return (
    <Tooltip title={onMove ? `${label}. Move original here` : label}>
      <Box
        component={onMove ? 'button' : 'span'}
        type={onMove ? 'button' : undefined}
        onClick={onMove}
        role={onMove ? undefined : 'img'}
        aria-label={onMove ? `Move original here: ${moveLabel}` : label}
        data-testid="linked-member-badge"
        sx={{
          position: 'absolute',
          border: 0,
          p: 0,
          ...(onMove && { cursor: 'pointer', '&:hover': { color: 'primary.main' } }),
          width: size,
          height: size,
          borderRadius: '50%',
          bgcolor: 'background.paper',
          color: 'text.secondary',
          boxShadow: 1,
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1,
          pointerEvents: 'auto',
          ...sx,
        }}
      >
        <ShareIcon sx={{ fontSize: size * 0.64 }} />
      </Box>
    </Tooltip>
  )
}
