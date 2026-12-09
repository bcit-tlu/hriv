import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { alpha, useTheme } from '@mui/material/styles'
import ChevronLeft from '@mui/icons-material/ChevronLeft'
import ChevronRight from '@mui/icons-material/ChevronRight'
import Pause from '@mui/icons-material/Pause'
import PlayArrow from '@mui/icons-material/PlayArrow'
import Room from '@mui/icons-material/Room'
import SkipPrevious from '@mui/icons-material/SkipPrevious'
import { getMarkerSourceColor } from '../theme'
import { translucentToolbarButtonSx } from './markerPanelStyles'
import type { MarkerSource } from '../types'

const DWELL_MS = 5500

/** Full-page Marker Playback bar (#2069): a translucent floating strip over
 *  the bottom-left of the OSD canvas — skip/previous/play/next controls, a
 *  provenance-coloured Board readout with the step counter, and a 2px
 *  spark-line that sweeps the 5.5s dwell once the viewport has settled at
 *  the current stop. Purely presentational: the parent owns the queue and
 *  the timer. */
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
  zIndex = 26,
}: {
  /** Playable stop count — zero disables every control. */
  count: number
  /** Current stop index, or null in the unstarted state. */
  index: number | null
  /** The current stop's Board title — "Other" for unboarded stops. */
  title: string | null
  /** Provenance tier of the current group; no pin icon when absent. */
  source?: MarkerSource
  playing: boolean
  /** True once the viewport animation at this stop has finished — the
   *  spark-line sweeps only while playing AND settled. */
  settled: boolean
  /** Left offset in the container — shifts right past the open legacy
   *  Markers drawer. */
  left?: number
  /** Raised above the drawer (31) when a narrow pane can't fit both. */
  zIndex?: number
  onFirst: () => void
  onPrev: () => void
  onPlayPause: () => void
  onNext: () => void
}) {
  const theme = useTheme()
  const last = index != null && index >= count - 1
  const buttonSx = { ...translucentToolbarButtonSx, width: 32, height: 32 }
  return (
    <Box
      data-hriv-canvas-ui
      data-hriv-playback-bar
      role="toolbar"
      aria-label="Marker Playback"
      sx={{
        position: 'absolute',
        bottom: 56,
        left,
        zIndex,
        borderRadius: 1,
        overflow: 'hidden',
        // The translucent face of translucentToolbarButtonSx, without its
        // button state fills — the buttons carry those themselves.
        color: 'common.white',
        bgcolor: (theme) => alpha(theme.palette.common.black, 0.55),
        backdropFilter: 'blur(2px)',
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', height: 40, px: '8px', gap: '4px' }}>
        <Tooltip title="Skip to first">
          <span>
            <IconButton
              size="small"
              aria-label="Skip to first"
              disabled={count === 0}
              onClick={onFirst}
              sx={buttonSx}
            >
              <SkipPrevious fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Previous marker">
          <span>
            <IconButton
              size="small"
              aria-label="Previous marker"
              disabled={index == null || index === 0}
              onClick={onPrev}
              sx={buttonSx}
            >
              <ChevronLeft fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title={playing ? 'Pause' : 'Play'}>
          <span>
            <IconButton
              size="small"
              aria-label={playing ? 'Pause' : 'Play'}
              aria-pressed={playing}
              disabled={count === 0}
              onClick={onPlayPause}
              sx={buttonSx}
            >
              {playing ? <Pause fontSize="small" /> : <PlayArrow fontSize="small" />}
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip title="Next marker">
          <span>
            <IconButton
              size="small"
              aria-label="Next marker"
              disabled={count === 0 || last}
              onClick={onNext}
              sx={buttonSx}
            >
              <ChevronRight fontSize="small" />
            </IconButton>
          </span>
        </Tooltip>
        <Box
          sx={{
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
            pl: '4px',
            color: 'common.white',
            whiteSpace: 'nowrap',
          }}
        >
          {source && (
            <Room
              sx={{
                fontSize: 16,
                color: getMarkerSourceColor(theme.palette.mode, source, 'surface'),
              }}
            />
          )}
          {index != null && (
            <Typography variant="caption" noWrap title={title ?? undefined} sx={{ maxWidth: 140 }}>
              {title}
            </Typography>
          )}
          <Typography variant="caption">
            {index != null ? `· ${index + 1} / ${count}` : `— / ${count}`}
          </Typography>
        </Box>
      </Box>
      <Box sx={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 2 }}>
        {playing && settled && (
          <Box
            key={index}
            data-testid="playback-dwell"
            sx={{
              height: '100%',
              bgcolor: 'primary.main',
              '@keyframes hriv-playback-dwell': {
                from: { width: '0%' },
                to: { width: '100%' },
              },
              animation: `hriv-playback-dwell ${DWELL_MS}ms linear forwards`,
            }}
          />
        )}
      </Box>
    </Box>
  )
}
