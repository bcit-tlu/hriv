import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import OpenSeadragon from 'openseadragon'
import { Room } from '@mui/icons-material'
import { alpha, useTheme } from '@mui/material/styles'
import type { MarkerSource, MarkerView } from '../types'
import { adjustMarkerPixelForFlip, navigateToMarker } from '../markerViewport'
import { getMarkerSourceColor } from '../theme'
import {
  inZoomRange,
  layoutCallouts,
  type Bounds,
  type CalloutInput,
  type CalloutQuadrant,
} from '../markerCalloutLayout'
import MarkerCalloutCard from './MarkerCalloutCard'

export interface Marker extends MarkerView {
  id: number
  title: string
  description?: string | null
  favourite?: boolean
  /** Provenance tier — colours the pin (#2067). */
  source?: MarkerSource | null
  markerVisible?: boolean
  labelVisible?: boolean
  permissions?: { can_edit: boolean; can_delete: boolean }
}

export default function MarkersLayer({
  viewer,
  items,
  selectedId,
  onSelect,
  fullPage = false,
  onEdit,
  onToggleFavourite,
  favouriteBusyId = null,
  favouriteDisabledId = null,
  cardsHidden = false,
  peekResetKey,
}: {
  viewer: OpenSeadragon.Viewer
  items: Marker[]
  selectedId?: number | null
  onSelect?: (item: Marker) => void
  /** OSD full-page is presenter mode: Edit pencils hide, stars stay (#2068). */
  fullPage?: boolean
  onEdit?: (item: Marker) => void
  onToggleFavourite?: (item: Marker) => void
  favouriteBusyId?: number | null
  /** The Marker being edited in the dock — its star stays disabled so the
   *  open form's stale `favourite` can't be reverted mid-edit (#2068). */
  favouriteDisabledId?: number | null
  /** Canvas annotation edit mode owns the overlay — cards and tethers stay
   *  unmounted while it runs (#2068). Pins are untouched. */
  cardsHidden?: boolean
  /** Any change clears the assessment-mode peek (#2068); #2069's Playback
   *  stepping passes its step counter here. */
  peekResetKey?: unknown
}) {
  const theme = useTheme()
  // Assessment peek (#2068): with a Marker's labels off, a pin click reveals
  // just its card until re-click, another pin, a reset-key change, or the
  // zoom leaves the card's range.
  const [peekId, setPeekId] = useState<number | null>(null)
  // Reset-key change or the peeked Marker disappearing clears the peek —
  // render-phase adjustment per React's "adjusting state when props change".
  const [prevResetKey, setPrevResetKey] = useState(peekResetKey)
  if (peekResetKey !== prevResetKey) {
    setPrevResetKey(peekResetKey)
    setPeekId(null)
  }
  if (peekId != null && !items.some((item) => item.id === peekId)) setPeekId(null)
  // Set by a peek-triggering pin click so the navigation animation's
  // out-of-range frames don't clear the peek before it arrives.
  const peekArmed = useRef(false)
  const pinColor = (item: Marker) =>
    getMarkerSourceColor(theme.palette.mode, item.source ?? null, 'pin')
  const anchors = useRef(new Map<number, HTMLDivElement>())
  const cards = useRef(new Map<number, HTMLDivElement>())
  const tethers = useRef(new Map<number, { halo?: SVGLineElement; line?: SVGLineElement }>())
  const quadrants = useRef(new Map<number, CalloutQuadrant>())
  // Cards mount when they could be shown; the per-frame zoom gate then
  // fades them — React state never drives 60fps visibility (#2068).
  const cardMounted = (item: Marker) =>
    !cardsHidden &&
    item.markerVisible !== false &&
    (item.id === -1 || item.labelVisible !== false || item.id === peekId)
  const setTether = (
    id: number,
    show: boolean,
    edge?: { x: number; y: number },
    corner?: { x: number; y: number },
  ) => {
    const pair = tethers.current.get(id)
    for (const el of [pair?.halo, pair?.line]) {
      if (!el) continue
      if (show && edge && corner) {
        el.setAttribute('x1', String(edge.x))
        el.setAttribute('y1', String(edge.y))
        el.setAttribute('x2', String(corner.x))
        el.setAttribute('y2', String(corner.y))
        el.style.display = ''
      } else {
        el.style.display = 'none'
      }
    }
  }
  useLayoutEffect(() => {
    const hideCard = (id: number) => {
      const el = cards.current.get(id)
      if (el) {
        // Opacity fades out; visibility flips only once the fade finishes so
        // the card leaves the a11y tree / hit-testing without an abrupt cut.
        el.style.transition = 'opacity 150ms, visibility 0s linear 150ms'
        el.style.opacity = '0'
        el.style.visibility = 'hidden'
        el.style.pointerEvents = 'none'
      }
      setTether(id, false)
    }
    const position = (armedReset = false) => {
      if (armedReset) peekArmed.current = false
      const container = viewer.container
      const zoom = viewer.viewport.getZoom(true)
      const points = new Map<number, { x: number; y: number }>()
      const pins: { x: number; y: number }[] = []
      for (const item of items) {
        const point = adjustMarkerPixelForFlip(
          viewer,
          viewer.viewport.pixelFromPoint(new OpenSeadragon.Point(item.x, item.y), true),
        )
        points.set(item.id, point)
        const anchor = anchors.current.get(item.id)
        if (anchor) {
          anchor.style.left = point.x + 'px'
          anchor.style.top = point.y + 'px'
        }
        if (item.markerVisible !== false) pins.push(point)
      }
      if (peekId != null && !peekArmed.current) {
        const peeked = items.find((item) => item.id === peekId)
        if (!peeked || !inZoomRange(zoom, peeked.zoom)) setPeekId(null)
      }
      // The cardable area is the container minus the 56px toolbar and the
      // legacy Markers drawer, which overlays the left edge. The right-hand
      // ViewerSidePanel shrinks the container itself, so it needs no inset.
      const aside = container.querySelector('aside[aria-label="Markers"]')
      const containerLeft = container.getBoundingClientRect().left
      const leftInset = aside ? Math.max(0, aside.getBoundingClientRect().right - containerLeft) : 0
      const bounds: Bounds = {
        left: leftInset,
        top: 0,
        right: container.clientWidth,
        bottom: container.clientHeight - 56,
      }
      // Layout priority: the selected Marker's card first, then list order.
      const ordered = [
        ...items.filter((item) => item.id === selectedId),
        ...items.filter((item) => item.id !== selectedId),
      ]
      const inputs: CalloutInput[] = []
      for (const item of ordered) {
        const el = cards.current.get(item.id)
        const point = points.get(item.id)
        if (!el || !point) continue
        if (item.id !== -1 && !inZoomRange(zoom, item.zoom)) {
          hideCard(item.id)
          continue
        }
        inputs.push({
          id: item.id,
          pin: point,
          size: { width: el.offsetWidth, height: el.offsetHeight },
        })
      }
      const placements = layoutCallouts(inputs, pins, bounds, quadrants.current)
      quadrants.current = new Map(placements.map((p) => [p.id, p.quadrant]))
      const placed = new Map(placements.map((p) => [p.id, p]))
      for (const [id, el] of cards.current) {
        const placement = placed.get(id)
        if (!placement) {
          hideCard(id)
          continue
        }
        el.style.left = placement.rect.left + 'px'
        el.style.top = placement.rect.top + 'px'
        el.style.transition = 'opacity 150ms, visibility 0s'
        el.style.opacity = '1'
        el.style.visibility = 'visible'
        el.style.pointerEvents = 'auto'
        setTether(id, true, placement.pinEdge, placement.corner)
      }
    }
    const events = ['animation', 'open', 'resize', 'rotate', 'flip', 'zoom'] as const
    const onViewport = () => position()
    // The peek grace clears once the click-triggered navigation settles.
    const onFinish = () => position(true)
    events.forEach((event) => viewer.addHandler(event, onViewport))
    viewer.addHandler('animation-finish', onFinish)
    position()
    return () => {
      events.forEach((event) => viewer.removeHandler(event, onViewport))
      viewer.removeHandler('animation-finish', onFinish)
    }
  }, [viewer, items, peekId, selectedId, cardsHidden])
  return createPortal(
    <div
      data-hriv-canvas-ui
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 21 }}
    >
      <svg
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
          overflow: 'visible',
        }}
      >
        {items.filter(cardMounted).map((item) => (
          <g key={`tether-${item.id}`}>
            <line
              ref={(el) => {
                const pair = tethers.current.get(item.id) ?? {}
                pair.halo = el ?? undefined
                tethers.current.set(item.id, pair)
              }}
              stroke="rgba(0,0,0,0.55)"
              strokeWidth={3}
              style={{ display: 'none' }}
            />
            <line
              ref={(el) => {
                const pair = tethers.current.get(item.id) ?? {}
                pair.line = el ?? undefined
                tethers.current.set(item.id, pair)
              }}
              stroke="#fff"
              strokeWidth={1}
              style={{ display: 'none' }}
            />
          </g>
        ))}
      </svg>
      {items.map((item) => (
        <div
          key={item.id}
          data-marker-id={item.id}
          ref={(element) => {
            if (element) anchors.current.set(item.id, element)
            else anchors.current.delete(item.id)
          }}
          style={{ position: 'absolute', width: 0, height: 0 }}
        >
          {item.markerVisible !== false && (
            <button
              type="button"
              aria-label={`View Marker: ${item.title}`}
              aria-pressed={selectedId === item.id}
              onClick={(event) => {
                event.stopPropagation()
                navigateToMarker(viewer, item)
                onSelect?.(item)
                // Assessment peek: a pin click toggles just this card while
                // its labels are off (#2068); labels-on clicks change nothing.
                if (item.labelVisible === false) {
                  peekArmed.current = true
                  setPeekId((id) => (id === item.id ? null : item.id))
                }
              }}
              style={{
                position: 'absolute',
                left: -13.5,
                top: -13.5,
                width: 27,
                height: 27,
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                pointerEvents: 'auto',
                cursor: 'pointer',
                color: pinColor(item),
                border: 0,
                borderRadius: '50%',
                boxShadow: `0 1px 4px ${alpha(theme.palette.common.black, 1 / 3)}`,
                background: '#fff',
              }}
            >
              <Room sx={{ fontSize: 27, display: 'block' }} />
            </button>
          )}
        </div>
      ))}
      {items.filter(cardMounted).map((item) => (
        <div
          key={`callout-${item.id}`}
          data-callout-id={item.id}
          ref={(element) => {
            if (element) cards.current.set(item.id, element)
            else cards.current.delete(item.id)
          }}
          onMouseEnter={(event) => {
            event.currentTarget.style.zIndex = '2'
          }}
          onMouseLeave={(event) => {
            event.currentTarget.style.zIndex = '1'
          }}
          onFocus={(event) => {
            event.currentTarget.style.zIndex = '2'
          }}
          onBlur={(event) => {
            event.currentTarget.style.zIndex = '1'
          }}
          style={{
            position: 'absolute',
            opacity: 0,
            visibility: 'hidden',
            pointerEvents: 'none',
            transition: 'opacity 150ms, visibility 0s linear 150ms',
            zIndex: 1,
          }}
        >
          <MarkerCalloutCard
            title={item.title}
            description={item.id === -1 ? undefined : item.description}
            favourite={item.favourite ?? false}
            canEdit={item.permissions?.can_edit ?? false}
            fullPage={fullPage}
            busy={favouriteBusyId === item.id || favouriteDisabledId === item.id}
            onEdit={item.id === -1 ? undefined : () => onEdit?.(item)}
            onToggleFavourite={
              item.id === -1 || !onToggleFavourite ? undefined : () => onToggleFavourite(item)
            }
          />
        </div>
      ))}
    </div>,
    viewer.container,
  )
}
