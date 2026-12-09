import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { useTheme } from '@mui/material/styles'
import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ChevronRight from '@mui/icons-material/ChevronRight'
import Pause from '@mui/icons-material/Pause'
import PlayArrow from '@mui/icons-material/PlayArrow'
import Room from '@mui/icons-material/Room'
import SkipPrevious from '@mui/icons-material/SkipPrevious'
import { getMarkerSourceColor } from '../theme'
import type { MarkerSource } from '../types'

const DWELL_MS = 5500

/** Full-page Marker Playback bar (#2069): a translucent floating strip over
 *  the bottom-left of the OSD canvas — skip/previous/play/next controls, a
 *  provenance-coloured Board readout with the step counter, and a 3px
 *  spark-line along the top edge that sweeps the 5.5s dwell once the
 *  viewport has settled at the current stop. Styled to match the OSD
 *  toolbar beneath it (operator ruling 2026-12-09): the same
 *  `rgba(0,0,0,0.333)` translucent face on square corners, 48×48 square
 *  buttons with ≈32px white glyphs, and the `#A74A4A` pressed fill — OSD's
 *  hover SVG is identical to rest, so hover changes nothing and
 *  focus-visible carries the outline instead. Purely presentational: the
 *  parent owns the queue and the timer. */
export default function MarkerPlaybackBar({
  count,
  index,
  title,
  source,
  playing,
  settled,
  onFirst,
  onPrev,
  onPlayPause,
  onNext,
  left = 8,
  bottom = 56,
  zIndex = 26,
  opacity = 1,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
}: {
  /** Playable stop count — zero disables every control. */
  count: number
  /** Current stop index, or null in the unstarted state. */
  index: number | null
  /** The current stop's Board title — "Other" for unboarded stops. */
  title: string | null
  /** Provenance tier of the current group; no pin disc when absent. */
  source?: MarkerSource
  playing: boolean
  /** True once the viewport animation at this stop has finished — the
   *  spark-line sweeps only while playing AND settled. */
  settled: boolean
  /** Left offset in the container — shifts right past the open legacy
   *  Markers drawer. */
  left?: number
  /** Bottom offset — raised past the clear-selections button when it sits
   *  above the selection button in the bar's lane. */
  bottom?: number
  /** Raised above the drawer (31) when a narrow pane can't fit both. */
  zIndex?: number
  onFirst: () => void
  onPrev: () => void
  onPlayPause: () => void
  onNext: () => void
  /** Mirrors the OSD toolbar's autoFade opacity while paused — the parent
   *  passes 1 while playing. */
  opacity?: number
  /** Hover/focus inside the bar re-shows the OSD controls (and thus the
   *  bar); the blur leave resumes the fade when the pointer is off the
   *  canvas. Wired to `setControlsEnabled` by the parent. */
  onMouseEnter?: () => void
  onMouseLeave?: () => void
  onFocus?: () => void
  onBlur?: (event: React.FocusEvent<HTMLElement>) => void
}) {
  const theme = useTheme()
  const last = index != null && index >= count - 1
  // OSD toolbar button: 48px square, no rest/hover background (the bar's
  // translucent face shows through), the #A74A4A pressed fill, and a dimmed
  // disabled like the zero-stop marker button.
  const buttonSx = {
    width: 48,
    height: 48,
    borderRadius: 0,
    color: 'common.white',
    '&:hover': { bgcolor: 'transparent' },
    '&:active': { bgcolor: '#A74A4A' },
    '&.Mui-focusVisible': {
      bgcolor: 'transparent',
      outline: '2px solid',
      outlineColor: 'common.white',
      outlineOffset: -2,
    },
    '&.Mui-disabled': { color: 'common.white', opacity: 0.35 },
    '& .MuiSvgIcon-root': { fontSize: 32 },
  }
  return (
    <Box
      data-hriv-canvas-ui
      data-hriv-playback-bar
      role="toolbar"
      aria-label="Marker Playback"
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      sx={{
        position: 'absolute',
        bottom,
        left,
        zIndex,
        opacity,
        pointerEvents: opacity <= 0 ? 'none' : undefined,
        overflow: 'hidden',
        color: 'common.white',
        bgcolor: 'rgba(0,0,0,0.333)',
      }}
    >
      {/* 3px provenance sweep over a 1px dark line — the dark underlay gives
       *  the light-translucent face's spark-line definition over bright
       *  imagery (same halo idea as the callout tether). The colour carries
       *  the current stop's provenance in its dark-surface variant (the bar
       *  is always dark regardless of theme mode), marker blue by default. */}
      {playing && settled && (
        <Box
          key={index}
          data-testid="playback-dwell"
          sx={{
            position: 'absolute',
            top: 0,
            left: 0,
            height: 4,
            background: `linear-gradient(to bottom, ${getMarkerSourceColor('dark', source ?? 'mine', 'surface')} 0 3px, rgba(0,0,0,0.6) 3px 4px)`,
            '@keyframes hriv-playback-dwell': {
              from: { width: '0%' },
              to: { width: '100%' },
            },
            animation: `hriv-playback-dwell ${DWELL_MS}ms linear forwards`,
          }}
        />
      )}
      <Box sx={{ display: 'flex', alignItems: 'center', height: 48, px: '8px' }}>
        <Tooltip title="Skip to first">
          <span>
            <IconButton
              aria-label="Skip to first"
              disabled={count === 0}
              onClick={onFirst}
              sx={buttonSx}
            >
              <SkipPrevious />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Previous marker">
          <span>
            <IconButton
              aria-label="Previous marker"
              disabled={index == null || index === 0}
              onClick={onPrev}
              sx={buttonSx}
            >
              <ChevronLeft />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={playing ? 'Pause' : 'Play'}>
          <span>
            <IconButton
              aria-label={playing ? 'Pause' : 'Play'}
              aria-pressed={playing}
              disabled={count === 0}
              onClick={onPlayPause}
              sx={buttonSx}
            >
              {playing ? <Pause /> : <PlayArrow />}
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Next marker">
          <span>
            <IconButton
              aria-label="Next marker"
              disabled={count === 0 || last}
              onClick={onNext}
              sx={buttonSx}
            >
              <ChevronRight />
            </IconButton>
          </span>
        </Tooltip>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            ml: '8px',
            color: 'common.white',
            whiteSpace: 'nowrap',
          }}
        >
          {source && (
            <Box
              sx={{
                width: 28,
                height: 28,
                borderRadius: '50%',
                bgcolor: '#fff',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Room
                sx={{
                  fontSize: 22,
                  color: getMarkerSourceColor(theme.palette.mode, source, 'pin'),
                }}
              />
            </Box>
          )}
          {index != null && (
            <Typography
              variant="body1"
              noWrap
              title={title ?? undefined}
              sx={{ maxWidth: 140, textShadow: '0 0 2px rgba(0,0,0,0.8)' }}
            >
              {title}
            </Typography>
          )}
          <Typography variant="body1" sx={{ ml: '8px', textShadow: '0 0 2px rgba(0,0,0,0.8)' }}>
            {index != null ? `· ${index + 1} / ${count}` : `— / ${count}`}
          </Typography>
        </Box>
      </Box>
    </Box>
  )
}
