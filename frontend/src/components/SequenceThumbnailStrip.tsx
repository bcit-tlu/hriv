import { useCallback, useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import IconButton from '@mui/material/IconButton'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'

import type { Collection, ImageItem } from '../types'
import type { ApiImage } from '../api'
import { memberKey, renewSlotThumbnail } from '../collectionMembers'
import HiddenImageBadge, { HIDDEN_IMAGE_BADGE_LABEL } from './HiddenImageBadge'
import RenewingThumbnail from './RenewingThumbnail'
import LinkedMemberBadge from './LinkedMemberBadge'

/**
 * Selection ring drawn *inside* the thumbnail box via a negative
 * `outline-offset`. An outward `outline` sits outside the border box and gets
 * clipped asymmetrically by the strip's `overflow-x: auto` scroll port
 * (top/left/right edges have no padding), which cropped the active-image
 * highlight (#1561).
 */
// The ring is an inset ::after layer, not an outline: a hidden image's
// greyscale `filter` paints the thumb above its parent's outline.
const stripThumbRing = (isCurrent: boolean) =>
  ({
    outline: 'none',
    '&::after': {
      content: '""',
      position: 'absolute',
      inset: 0,
      zIndex: 1,
      borderRadius: 1,
      pointerEvents: 'none',
      border: isCurrent ? '2px solid' : '1px solid',
      borderColor: isCurrent ? 'primary.main' : 'divider',
    },
    // Keyboard focus needs its own cue — focus-visible swaps the selection
    // ring for a distinct info ring (the selection cue returns on blur).
    '&:focus-visible::after': {
      border: '4px solid',
      borderColor: 'info.main',
    },
  }) as const

const stripArrow = {
  position: 'absolute',
  // Centred on the 72px thumbnails, not the strip, so a visible scrollbar
  // below them doesn't shift the arrows.
  top: 36,
  transform: 'translateY(-50%)',
  zIndex: 1,
  bgcolor: 'background.paper',
  border: 1,
  borderColor: 'divider',
  boxShadow: 2,
  '&:hover': { bgcolor: 'background.paper', boxShadow: 4 },
} as const

export interface SequenceThumbnailStripProps {
  collectionId: number
  images: Collection['images']
  current: ImageItem
  /** Members whose tiles failed — dimmed and unselectable. */
  failedIds: ReadonlySet<number>
  markersEnabled: boolean
  /** Hidden collections desaturate the strip (#1566). */
  hidden: boolean
  onSelect: (image: Collection['images'][number]) => void
  onImageRenewed: (image: ApiImage) => void
  adminAccess: boolean
  /** "n of N" readout right-aligned on the strip row. */
  position: string
  /** Full-page variant — a translucent bar over the fullscreen viewport. */
  overlay?: boolean
  /** COLLECTION_HOMES_ENABLED + non-student viewer (#2101) — linked members
   *  carry the design-A Share-glyph badge inside the thumb's top-left. */
  homesEnabled?: boolean
}

/**
 * The sequence viewer's filmstrip: a horizontal strip of member thumbnails
 * with edge arrows where scrollbars hide, plus the "n of N" position readout
 * pinned to its right edge. Rendered above the viewer frame in the normal
 * layout and as a translucent overlay in OSD full-page mode.
 */
export default function SequenceThumbnailStrip({
  collectionId,
  images,
  current,
  failedIds,
  markersEnabled,
  hidden,
  onSelect,
  onImageRenewed,
  adminAccess,
  position,
  overlay = false,
  homesEnabled = false,
}: SequenceThumbnailStripProps) {
  // Filmstrip edge arrows hint that the strip scrolls sideways where the OS
  // hides scrollbars (macOS, iOS); each shows only while more thumbnails lie
  // that way.
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null)
  const [stripMore, setStripMore] = useState({ left: false, right: false })
  const measureStrip = useCallback(() => {
    if (!stripEl) return
    const left = stripEl.scrollLeft > 1
    const right = stripEl.scrollLeft + stripEl.clientWidth < stripEl.scrollWidth - 1
    setStripMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [stripEl])
  // A new observer reports once on observe, so this measures on mount and
  // whenever the member count changes, as well as on strip resizes.
  useEffect(() => {
    if (!stripEl || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measureStrip)
    ro.observe(stripEl)
    return () => ro.disconnect()
  }, [stripEl, measureStrip, images.length])
  const scrollStrip = (direction: -1 | 1) =>
    stripEl?.scrollBy({ left: direction * stripEl.clientWidth * 0.8, behavior: 'smooth' })

  return (
    <Box
      sx={{
        display: 'flex',
        alignItems: 'center',
        position: 'relative',
        ...(overlay
          ? {
              bgcolor: (theme: Theme) => alpha(theme.palette.background.paper, 0.92),
              px: 1,
              py: 0.5,
            }
          : {}),
      }}
    >
      <Box sx={{ position: 'relative', flex: 1, minWidth: 0 }}>
        <Box
          data-testid="sequence-thumbnail-strip"
          ref={setStripEl}
          onScroll={measureStrip}
          sx={{
            display: 'flex',
            gap: 1,
            pb: 1,
            overflowX: 'auto',
            // Where scrollbars always show (Windows), keep the bar slim so it
            // adds little height under the thumbnails.
            scrollbarWidth: 'thin',
            filter: hidden ? 'grayscale(100%)' : 'none',
          }}
        >
          {images.map((img, index) => {
            const isCurrent = memberKey(img) === memberKey(current)
            const isFailed = failedIds.has(memberKey(img))
            const isHiddenImage = !img.active
            const label = markersEnabled ? img.slot?.label || img.name : img.name
            return (
              <Box
                key={memberKey(img)}
                component="button"
                type="button"
                onClick={() => onSelect(img)}
                disabled={isFailed}
                aria-label={`Go to ${label}${isHiddenImage ? ` (${HIDDEN_IMAGE_BADGE_LABEL.toLowerCase()})` : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
                sx={{
                  ...stripThumbRing(isCurrent),
                  position: 'relative',
                  flex: '0 0 auto',
                  p: 0,
                  border: 'none',
                  bgcolor: 'transparent',
                  opacity: isFailed ? 0.35 : 1,
                  cursor: isFailed ? 'default' : 'pointer',
                  borderRadius: 1,
                  lineHeight: 0,
                }}
              >
                <RenewingThumbnail
                  image={{
                    ...img,
                    thumb: markersEnabled ? img.slot?.thumb || img.thumb : img.thumb,
                  }}
                  renewThumb={
                    markersEnabled && img.slot?.thumb
                      ? () => renewSlotThumbnail(collectionId, img, adminAccess)
                      : undefined
                  }
                  alt={markersEnabled && img.slot?.label ? '' : img.name}
                  onImageRenewed={onImageRenewed}
                  draggable={false}
                  sx={{
                    width: 72,
                    height: 72,
                    objectFit: 'cover',
                    borderRadius: 1,
                    ...(isHiddenImage ? { filter: 'grayscale(100%)' } : {}),
                  }}
                />
                {isHiddenImage && (
                  <HiddenImageBadge sx={{ position: 'absolute', left: 3, top: 3 }} />
                )}
                {homesEnabled && img.homeCollectionId !== collectionId && (
                  <LinkedMemberBadge
                    homeLabel={
                      img.location?.homeCollectionName ??
                      img.location?.categoryPath ??
                      (img.homeCollectionId == null && (img.categoryId ?? null) == null
                        ? 'Browse root'
                        : null)
                    }
                    size={18}
                    sx={{ top: 3, ...(isHiddenImage ? { right: 3 } : { left: 3 }) }}
                  />
                )}
                {/* 1-based sequence position. */}
                <Box
                  component="span"
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    right: 3,
                    bottom: 3,
                    minWidth: 18,
                    height: 18,
                    px: 0.5,
                    boxSizing: 'border-box',
                    borderRadius: 9,
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    bgcolor: 'primary.main',
                    color: 'primary.contrastText',
                    fontSize: 10,
                    fontWeight: 600,
                    boxShadow: 1,
                  }}
                >
                  {index + 1}
                </Box>
              </Box>
            )
          })}
        </Box>
        {/* Pointer-only shortcuts: keyboard users Tab through the thumbnails,
          which scrolls the strip to each one. */}
        {stripMore.left && (
          <IconButton
            size="small"
            tabIndex={-1}
            aria-label="Scroll thumbnails left"
            onClick={() => scrollStrip(-1)}
            sx={{ ...stripArrow, left: 4 }}
          >
            <ChevronLeftIcon fontSize="small" />
          </IconButton>
        )}
        {stripMore.right && (
          <IconButton
            size="small"
            tabIndex={-1}
            aria-label="Scroll thumbnails right"
            onClick={() => scrollStrip(1)}
            sx={{ ...stripArrow, right: 4 }}
          >
            <ChevronRightIcon fontSize="small" />
          </IconButton>
        )}
      </Box>
      <Typography
        variant="body2"
        color="text.secondary"
        aria-live="polite"
        data-testid="sequence-position"
        sx={{ flexShrink: 0, pl: 1 }}
      >
        {position}
      </Typography>
    </Box>
  )
}
