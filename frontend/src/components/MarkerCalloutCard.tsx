import { Box, IconButton, Paper, Tooltip, Typography } from '@mui/material'
import type { Theme } from '@mui/material/styles'
import { Edit, Star, StarBorder } from '@mui/icons-material'
import { markerFavouriteButtonSx } from '../theme'

/** Minimal pin-anchored callout card (#2068): title, optional description,
 *  an Edit pencil for editable Markers outside full-page, and the per-user
 *  star for every role. Positioned and tethered by MarkersLayer. */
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
  /** OSD full-page is presenter mode — the Edit pencil hides (#2068). */
  fullPage?: boolean
  busy?: boolean
  onEdit?: () => void
  /** Absent on the draft card — the star button is hidden entirely. */
  onToggleFavourite?: () => void
}) {
  return (
    <Paper
      data-hriv-canvas-ui
      elevation={4}
      sx={{
        minWidth: 140,
        maxWidth: 220,
        px: '10px',
        py: '6px',
        borderRadius: '6px',
        pointerEvents: 'auto',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
        <Typography
          variant="caption"
          sx={{ flex: 1, minWidth: 0, fontWeight: 600, lineHeight: 1.3, overflowWrap: 'anywhere' }}
        >
          {title}
        </Typography>
        {canEdit && !fullPage && onEdit && (
          <Tooltip title="Edit Marker">
            <IconButton
              aria-label={`Edit ${title}`}
              disabled={busy}
              onClick={onEdit}
              sx={{ width: 24, height: 24, flexShrink: 0 }}
            >
              <Edit fontSize="inherit" />
            </IconButton>
          </Tooltip>
        )}
        {onToggleFavourite && (
          <Tooltip title={favourite ? 'Remove favourite' : 'Add favourite'}>
            <IconButton
              aria-label="Favourite"
              aria-pressed={favourite}
              disabled={busy}
              onClick={onToggleFavourite}
              sx={(theme: Theme) => ({
                width: 24,
                height: 24,
                flexShrink: 0,
                ...(markerFavouriteButtonSx(favourite) as (t: Theme) => object)(theme),
              })}
            >
              {favourite ? (
                <Star sx={{ color: 'common.white' }} fontSize="inherit" />
              ) : (
                <StarBorder sx={{ color: 'common.white' }} fontSize="inherit" />
              )}
            </IconButton>
          </Tooltip>
        )}
      </Box>
      {description && (
        <Typography
          variant="caption"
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
