import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import OpenSeadragon from 'openseadragon'
import { Room } from '@mui/icons-material'
import { alpha, useTheme } from '@mui/material/styles'
import type { MarkerView } from '../types'
import { adjustMarkerPixelForFlip, navigateToMarker } from '../markerViewport'
import type { MarkerLabelMode } from './ImageMarkersDrawer'

export interface Marker extends MarkerView {
  id: number
  title: string
  markerVisible?: boolean
  labelVisible?: boolean
}

export default function MarkersLayer({
  viewer,
  items,
  selectedId,
  focusId,
  labelMode = 'auto',
  onSelect,
}: {
  viewer: OpenSeadragon.Viewer
  items: Marker[]
  selectedId?: number | null
  focusId?: number | null
  /** Session label override (#2046): 'auto' follows each Marker's saved
   *  preference; 'all'/'none' force the whole image either way. */
  labelMode?: MarkerLabelMode
  onSelect?: (item: Marker) => void
}) {
  const theme = useTheme()
  // The pin under the pointer (or keyboard focus) always names itself — the
  // saved label preference only governs pins at rest.
  const [activeId, setActiveId] = useState<number | null>(null)
  const showsLabel = (item: Marker) =>
    item.markerVisible !== false &&
    (labelMode === 'all' ||
      (labelMode !== 'none' &&
        (item.labelVisible !== false ||
          item.id === selectedId ||
          item.id === focusId ||
          item.id === activeId)))
  const anchors = useRef(new Map<number, HTMLDivElement>())
  useLayoutEffect(() => {
    const position = () => {
      for (const item of items) {
        const element = anchors.current.get(item.id)
        if (!element) continue
        const point = adjustMarkerPixelForFlip(
          viewer,
          viewer.viewport.pixelFromPoint(new OpenSeadragon.Point(item.x, item.y), true),
        )
        element.style.left = point.x + 'px'
        element.style.top = point.y + 'px'
      }
    }
    const events = ['animation', 'animation-finish', 'open', 'resize', 'rotate', 'flip'] as const
    events.forEach((event) => viewer.addHandler(event, position))
    position()
    return () => events.forEach((event) => viewer.removeHandler(event, position))
  }, [viewer, items])
  return createPortal(
    <div
      data-hriv-canvas-ui
      style={{ position: 'absolute', inset: 0, pointerEvents: 'none', zIndex: 21 }}
    >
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
              }}
              onMouseEnter={() => setActiveId(item.id)}
              onMouseLeave={() => setActiveId((id) => (id === item.id ? null : id))}
              onFocus={() => setActiveId(item.id)}
              onBlur={() => setActiveId((id) => (id === item.id ? null : id))}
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
                color: '#1565c0',
                border: 0,
                borderRadius: '50%',
                boxShadow: `0 1px 4px ${alpha(theme.palette.common.black, 1 / 3)}`,
                background: '#fff',
              }}
            >
              <Room sx={{ fontSize: 27, display: 'block' }} />
            </button>
          )}
          {showsLabel(item) && (
            <span
              style={{
                position: 'absolute',
                left: 21,
                top: -12,
                whiteSpace: 'nowrap',
                maxWidth: 240,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                borderRadius: 4,
                font: '500 13px/24px Roboto, sans-serif',
                padding: '0 7px',
                color: '#fff',
                background: selectedId === item.id ? '#1565c0' : '#212121e6',
              }}
            >
              {item.title}
            </span>
          )}
        </div>
      ))}
    </div>,
    viewer.container,
  )
}
