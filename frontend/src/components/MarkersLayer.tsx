import { useLayoutEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { createPortal } from 'react-dom'
import OpenSeadragon from 'openseadragon'
import { Room } from '@mui/icons-material'
import { alpha, useTheme } from '@mui/material/styles'
import type { MarkerView } from '../types'
import { adjustMarkerPixelForFlip, navigateToMarker } from '../markerViewport'
import { markerLabelShown, type MarkerLabelMode } from '../useMarkerVisibilityPrefs'

export interface Marker extends MarkerView {
  id: number
  title: string
  markerVisible?: boolean
  labelVisible?: boolean
  /** An intentional label choice suppresses the attention state. */
  labelUserSet?: boolean
}

export default function MarkersLayer({
  viewer,
  items,
  selectedId,
  focusId,
  labelMode = 'auto',
  activeId: activeIdProp,
  onActiveChange,
  onSelect,
}: {
  viewer: OpenSeadragon.Viewer
  items: Marker[]
  selectedId?: number | null
  focusId?: number | null
  /** Session label override (#2046): 'auto' follows each Marker's saved
   *  preference; 'all'/'none' force the whole image either way. */
  labelMode?: MarkerLabelMode
  /** The pin under the pointer or keyboard focus — controlled by the viewer so
   *  the drawer/card label controls reflect the same live state; falls back to
   *  internal state when no controller is given. */
  activeId?: number | null
  onActiveChange?: Dispatch<SetStateAction<number | null>>
  onSelect?: (item: Marker) => void
}) {
  const theme = useTheme()
  const [innerActive, setInnerActive] = useState<number | null>(null)
  const activeId = activeIdProp !== undefined ? activeIdProp : innerActive
  const setActive = onActiveChange ?? setInnerActive
  const showsLabel = (item: Marker) =>
    markerLabelShown(
      {
        markerVisible: item.markerVisible !== false,
        labelVisible: item.labelVisible !== false,
        labelUserSet: item.labelUserSet === true,
      },
      {
        mode: labelMode,
        attention: item.id === selectedId || item.id === focusId || item.id === activeId,
      },
    )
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
              onMouseEnter={() => setActive(item.id)}
              onMouseLeave={() => setActive((id) => (id === item.id ? null : id))}
              onFocus={() => setActive(item.id)}
              onBlur={() => setActive((id) => (id === item.id ? null : id))}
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
