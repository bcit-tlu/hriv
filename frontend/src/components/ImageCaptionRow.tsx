import Box from '@mui/material/Box'
import Typography from '@mui/material/Typography'
import type { ReactNode } from 'react'
import ClampedContent from './ClampedContent'
import HiddenImageBadge from './HiddenImageBadge'

export interface ImageCaptionRowProps {
  /** Image name, rendered as an h2. */
  name: string
  /** false leads the title with the hidden-image badge. */
  active?: boolean
  /** The image's description; whitespace-only text renders nothing. */
  description?: string | null
  /** Whether the caller's description dialog is open (aria-expanded on "…more"). */
  noteDialogOpen?: boolean
  /** Open the full description (callers show a ViewportDialog). */
  onShowNote: () => void
  /** Right-hand content (position readout, Open image, fitted collections). */
  end?: ReactNode
}

/**
 * The caption row shared by the image view and the collection viewers:
 * `[h2 image title] [Description: … …more] {end}`. The description clamps to
 * one line with an "…more" affordance that opens the caller's dialog. When a
 * description is present the title is capped at min(468px, 40%) so the text
 * gets the room in narrow panes while typical image names still fit.
 *
 * The instructor note never shows here: this row sits under the viewer, which
 * instructors share on a projector. It lives in the image details instead.
 */
export default function ImageCaptionRow({
  name,
  active = true,
  description,
  noteDialogOpen = false,
  onShowNote,
  end,
}: ImageCaptionRowProps) {
  const descriptionText = description?.trim() ?? ''

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        columnGap: 1,
        rowGap: 0.5,
        mt: 0.5,
        flexShrink: 0,
        flexWrap: { xs: 'wrap', md: 'nowrap' },
      }}
    >
      {!active && <HiddenImageBadge sx={{ flexShrink: 0 }} />}
      <Typography
        variant="subtitle1"
        component="h2"
        noWrap
        title={name}
        sx={
          descriptionText !== ''
            ? { flex: '0 1 auto', minWidth: 0, maxWidth: 'min(468px, 40%)', mr: 4 }
            : { flex: 1, minWidth: 0 }
        }
      >
        {name}
      </Typography>
      {descriptionText !== '' && (
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            gap: 0.5,
            alignItems: 'baseline',
            // Match the title→Description gap before the end slot.
            ...(end != null ? { mr: 4 } : {}),
          }}
        >
          <Typography
            variant="body2"
            color="text.secondary"
            component="span"
            sx={{ whiteSpace: 'nowrap', flexShrink: 0, fontWeight: 'bold' }}
          >
            Description:
          </Typography>
          <ClampedContent
            lines={1}
            onMore={onShowNote}
            expanded={noteDialogOpen}
            moreAriaLabel="Show full description"
            sx={{ flex: 1, minWidth: 0 }}
          >
            {descriptionText.replace(/\s*\n\s*/g, ' ')}
          </ClampedContent>
        </Box>
      )}
      {end}
    </Box>
  )
}
