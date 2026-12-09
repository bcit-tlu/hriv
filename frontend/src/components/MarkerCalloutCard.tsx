import { Box, IconButton, Paper, Tooltip, Typography } from '@mui/material'
import { Edit, Star, StarBorder } from '@mui/icons-material'
import { markerFavouriteButtonSx } from '../theme'

/** Minimal pin-anchored callout card (#2068): title, optional description,
 *  an Edit pencil for editable Markers outside full-page, and the per-user
 *  star for every role. Positioned and tethered by MarkersLayer. In OSD
 *  full-page the card scales up to the Image Info drawer's body1 baseline
 *  for back-of-lab legibility (operator ruling 2026-12-09). */
export default function MarkerCalloutCard({
  title,
  description,
  favourite = false,
  canEdit = false,
  fullPage = false,
  busy = false,
  onEdit,
  onToggleFavourite,
}: {
  title: string
  description?: string | null
  favourite?: boolean
  canEdit?: boolean
  /** OSD full-page: presenter mode — the Edit pencil hides (#2068) and the
   *  card scales up (body1 text, medium buttons, ×1.25 padding). */
  fullPage?: boolean
  busy?: boolean
  onEdit?: () => void
  /** Absent on the draft card — the star button is hidden entirely. */
  onToggleFavourite?: () => void
}) {
  const buttonSize = fullPage ? 'medium' : 'small'
  const glyphSize = fullPage ? 'medium' : 'small'
  return (
    <Paper
      data-hriv-canvas-ui
      elevation={4}
      sx={{
        minWidth: fullPage ? 160 : 140,
        maxWidth: fullPage ? 280 : 220,
        px: fullPage ? '12px' : '10px',
        // 30px small IconButtons keep ≥5px vertical clearance inside the
        // card (#2068); the full-page scale is ~×1.25.
        py: fullPage ? '6px' : '5px',
        minHeight: 40,
        borderRadius: '6px',
        pointerEvents: 'auto',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
        <Typography
          variant={fullPage ? 'body1' : 'caption'}
          sx={{ flex: 1, minWidth: 0, fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}
        >
          {title}
        </Typography>
        {canEdit && !fullPage && onEdit && (
          <Tooltip title="Edit Marker">
            <IconButton
              size="small"
              aria-label={`Edit ${title}`}
              disabled={busy}
              onClick={onEdit}
              sx={{ flexShrink: 0 }}
            >
              <Edit fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
        {onToggleFavourite && (
          <Tooltip title={favourite ? 'Remove favourite' : 'Add favourite'}>
            <IconButton
              size={buttonSize}
              aria-label="Favourite"
              aria-pressed={favourite}
              disabled={busy}
              onClick={onToggleFavourite}
              sx={[markerFavouriteButtonSx(favourite), { flexShrink: 0 }]}
            >
              {favourite ? <Star fontSize={glyphSize} /> : <StarBorder fontSize={glyphSize} />}
            </IconButton>
          </Tooltip>
        )}
      </Box>
      {description && (
        <Typography
          variant={fullPage ? 'body1' : 'caption'}
          component="p"
          color="text.secondary"
          sx={{ mt: '4px', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
        >
          {description}
        </Typography>
      )}
    </Paper>
  )
}
