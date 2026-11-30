import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import CardContent from '@mui/material/CardContent'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import SpaceDashboardOutlined from '@mui/icons-material/SpaceDashboardOutlined'
import type { ReactNode } from 'react'
import { accessCueRenders } from '../accessLevel'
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
}

/**
 * Board card in the CategoryTile/CollectionCard style (#1978): full-width
 * cover, Boards icon + brand-red title, Marker count and access cue. The whole
 * face is a `CardActionArea`, so it gets the same ripple and hover/focus
 * highlight as category cards — there is no persistent selected state.
 */
export default function BoardCard({
  board,
  currentUser,
  onOpen,
  coverAction,
  titleHeadingLevel = 'h3',
  adminAccess = false,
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
    <Card data-testid="board-card" elevation={2} sx={{ height: '100%', position: 'relative' }}>
      {coverAction}
      <CardActionArea
        onClick={() => onOpen(board)}
        aria-label={`Open Board: ${board.name}`}
        sx={{
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          justifyContent: 'flex-start',
        }}
      >
        <BoardCover board={board} banner adminAccess={adminAccess} />
        <CardContent sx={{ flexGrow: 1, width: '100%' }}>
          <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
            {/* Centres the icon on the title's first line (CategoryTile's folder). */}
            <Box
              component="span"
              sx={{
                display: 'inline-flex',
                alignItems: 'center',
                typography: 'h6',
                height: '1lh',
                flexShrink: 0,
              }}
            >
              <SpaceDashboardOutlined color="primary" sx={{ fontSize: 24 }} />
            </Box>
            <Tooltip title={board.name}>
              <Typography
                component={titleHeadingLevel}
                variant="h6"
                sx={{
                  color: 'primary.main',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  wordBreak: 'break-word',
                }}
              >
                {board.name}
              </Typography>
            </Tooltip>
          </Box>
          <Typography variant="body2" color="text.secondary">
            {markerCount}
          </Typography>
          {/* Gate the row too: an empty wrapper would still add a gap (#1567). */}
          {accessCueRenders(cueProps) && (
            <Box sx={{ display: 'flex', mt: 0.5 }}>
              <AccessCue {...cueProps} />
            </Box>
          )}
        </CardContent>
      </CardActionArea>
    </Card>
  )
}
