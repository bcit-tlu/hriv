import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import type { ReactNode } from 'react'
import { markerAccentColor } from '../theme'
import type { ApiBoardSummary, User } from '../types'
import AccessCue from './AccessCue'
import BoardCover from './BoardCover'

export interface BoardCardProps {
  board: ApiBoardSummary
  /** Signed-in viewer — decides whether the access cue shows (students: own Boards only). */
  currentUser: User | null
  onOpen: (board: ApiBoardSummary) => void
  /** Overlay control on the cover (e.g. My Boards' "Set cover image"), kept outside the
   *  action area so it isn't an interactive element nested in a button. */
  coverAction?: ReactNode
  /** Heading level that fits the surrounding page (h2 under the Boards page h1). */
  titleHeadingLevel?: 'h2' | 'h3'
  /** Admin view-all opt-in (#1985) for the cover's lookups and renewals. */
  adminAccess?: boolean
  /** The open Board's tile — trades the Marker-accent border for the brand colour. */
  selected?: boolean
}

/**
 * Compact Board tile (#1978): a horizontal card — 70px cover flush left
 * (pinned cover, else a member thumbnail, else the Boards icon), the h6 name
 * beside it and a metadata row with the Marker count left and the shared
 * access cue right. The whole face is a `CardActionArea`; the thick
 * Marker-accent border turns brand red on the open Board's tile.
 */
export default function BoardCard({
  board,
  currentUser,
  onOpen,
  coverAction,
  titleHeadingLevel = 'h3',
  adminAccess = false,
  selected = false,
}: BoardCardProps) {
  const markerCount = `${board.marker_count} ${board.marker_count === 1 ? 'Marker' : 'Markers'}`
  // The level rides the server `access_level` when present (#1982); students
  // see it only on Boards they own (user owner-row, #1979).
  const cueProps = {
    visibility: board.visibility,
    hidden: board.hidden,
    accessLevel: board.access_level,
    viewer: currentUser,
    owned: board.owners.some((o) => o.user_id === currentUser?.id),
  }
  return (
    <Card
      data-testid="board-card"
      elevation={2}
      sx={{
        height: '100%',
        position: 'relative',
        borderRadius: 2,
        borderWidth: 2,
        borderStyle: 'solid',
        borderColor: (theme) => (selected ? theme.palette.primary.main : markerAccentColor(theme)),
      }}
    >
      {coverAction}
      <CardActionArea
        onClick={() => onOpen(board)}
        aria-label={`Open Board: ${board.name}`}
        sx={{
          height: '100%',
          display: 'flex',
          justifyContent: 'flex-start',
          alignItems: 'stretch',
          gap: 1,
        }}
      >
        <BoardCover board={board} adminAccess={adminAccess} />
        <Stack
          // Right padding aligns the scope chip's right edge with the
          // cover-picker icon's (both 8px from the tile edge).
          sx={{ justifyContent: 'center', pl: 1.5, pr: 1, minWidth: 0, flex: 1 }}
          alignItems="stretch"
        >
          <Typography
            variant="h6"
            component={titleHeadingLevel}
            noWrap
            fontWeight={600}
            title={board.name}
            // Keep the name short of the cover-picker button's hit area
            // (~30px wide, 8px from the tile's right edge) when present.
            sx={{ pr: coverAction ? 4 : 0 }}
          >
            {board.name}
          </Typography>
          <Box
            sx={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 0.5,
            }}
          >
            <Typography variant="body2" color="text.secondary">
              {markerCount}
            </Typography>
            {/* Compact cue (#1979): the level rides the server `access_level`
                when present; students see it only on Boards they own. */}
            <AccessCue {...cueProps} />
          </Box>
        </Stack>
      </CardActionArea>
    </Card>
  )
}
