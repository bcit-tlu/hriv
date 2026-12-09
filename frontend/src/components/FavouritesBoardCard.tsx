import Box from '@mui/material/Box'
import Card from '@mui/material/Card'
import CardActionArea from '@mui/material/CardActionArea'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import Star from '@mui/icons-material/Star'
import { favouriteActiveFill, markerAccentColor } from '../theme'

/**
 * Virtual "Favourites" tile (#2066): a client-only Board-shaped card that
 * opens the starred-Markers view. It matches BoardCard's compact footprint —
 * square cover slot holding a circular favourite-active grey disc with a
 * marker-blue star — the favourite-star norm —
 * h-level title and a count line —
 * but is not a real Board: no sortable frame, no drop target, and it never
 * appears in Board pickers, All Boards, recent lists or `?board=` links.
 * Callers render it only while at least one Marker is starred.
 */
export default function FavouritesBoardCard({
  count,
  onOpen,
  titleHeadingLevel = 'h3',
}: {
  /** Number of starred Markers — the card is hidden at 0 by the caller. */
  count: number
  onOpen: () => void
  /** Heading level that fits the surrounding page (h2 under the Boards page h1). */
  titleHeadingLevel?: 'h2' | 'h3'
}) {
  return (
    <Card
      data-testid="favourites-board-card"
      elevation={2}
      sx={{
        height: '100%',
        position: 'relative',
        borderRadius: 2,
        borderWidth: 2,
        borderStyle: 'solid',
        borderColor: (theme) => markerAccentColor(theme),
      }}
    >
      <CardActionArea
        onClick={onOpen}
        aria-label="Open Board: Favourites"
        sx={{
          height: '100%',
          display: 'flex',
          justifyContent: 'flex-start',
          alignItems: 'stretch',
          gap: 1,
        }}
      >
        <Box
          aria-hidden
          sx={{
            width: 70,
            height: 70,
            alignSelf: 'center',
            ml: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
          }}
        >
          <Box
            sx={{
              width: 48,
              height: 48,
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              bgcolor: (theme) => favouriteActiveFill(theme),
            }}
          >
            <Star sx={{ color: (theme) => markerAccentColor(theme), fontSize: 28 }} />
          </Box>
        </Box>
        <Stack
          sx={{ justifyContent: 'center', pl: 1.5, pr: 1, minWidth: 0, flex: 1 }}
          alignItems="stretch"
        >
          <Typography variant="h6" component={titleHeadingLevel} noWrap>
            Favourites
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {count} {count === 1 ? 'Marker' : 'Markers'}
          </Typography>
        </Stack>
      </CardActionArea>
    </Card>
  )
}
