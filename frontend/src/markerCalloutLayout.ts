/** Pure geometry for the pin-anchored callout cards (#2068). No React/OSD —
 *  everything is plain CSS pixels inside the viewer container. */

/** Multiplicative zoom window around a Marker's saved zoom (#2068). */
export const MARKER_CARD_ZOOM_FACTOR = 1.5

export type CalloutQuadrant = 'top-right' | 'top-left' | 'bottom-right' | 'bottom-left'
/** Fallback order when the preferred slot clips or collides (#2068). */
export const QUADRANT_ORDER: CalloutQuadrant[] = [
  'top-right',
  'top-left',
  'bottom-right',
  'bottom-left',
]

export function inZoomRange(current: number, saved: number, k = MARKER_CARD_ZOOM_FACTOR): boolean {
  return current >= saved / k && current <= saved * k
}

export interface CalloutInput {
  id: number
  /** Pin centre in container pixels. */
  pin: { x: number; y: number }
  /** Measured card size in pixels. */
  size: { width: number; height: number }
}
export interface Bounds {
  left: number
  top: number
  right: number
  bottom: number
}
export interface CalloutPlacement {
  id: number
  quadrant: CalloutQuadrant
  rect: Bounds
  /** Card corner facing the pin — the tether's card end. */
  corner: { x: number; y: number }
  /** Point on the 13.5px-radius pin circle toward `corner` — the tether's
   *  pin end. */
  pinEdge: { x: number; y: number }
}

const PIN_RADIUS = 13.5
const OFFSET = 56

function rectFor(card: CalloutInput, quadrant: CalloutQuadrant): Bounds {
  const { x, y } = card.pin
  const { width, height } = card.size
  switch (quadrant) {
    case 'top-right':
      return {
        left: x + PIN_RADIUS + OFFSET,
        top: y - PIN_RADIUS - OFFSET - height,
        right: x + PIN_RADIUS + OFFSET + width,
        bottom: y - PIN_RADIUS - OFFSET,
      }
    case 'top-left':
      return {
        left: x - PIN_RADIUS - OFFSET - width,
        top: y - PIN_RADIUS - OFFSET - height,
        right: x - PIN_RADIUS - OFFSET,
        bottom: y - PIN_RADIUS - OFFSET,
      }
    case 'bottom-right':
      return {
        left: x + PIN_RADIUS + OFFSET,
        top: y + PIN_RADIUS + OFFSET,
        right: x + PIN_RADIUS + OFFSET + width,
        bottom: y + PIN_RADIUS + OFFSET + height,
      }
    case 'bottom-left':
      return {
        left: x - PIN_RADIUS - OFFSET - width,
        top: y + PIN_RADIUS + OFFSET,
        right: x - PIN_RADIUS - OFFSET,
        bottom: y + PIN_RADIUS + OFFSET + height,
      }
  }
}

/** The rect corner closest to the pin — the tether's card end. */
function nearestCorner(pin: { x: number; y: number }, rect: Bounds) {
  const corners = [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.left, y: rect.bottom },
    { x: rect.right, y: rect.bottom },
  ]
  let best = corners[0]
  let bestDist = Math.hypot(best.x - pin.x, best.y - pin.y)
  for (const corner of corners.slice(1)) {
    const dist = Math.hypot(corner.x - pin.x, corner.y - pin.y)
    if (dist < bestDist) {
      best = corner
      bestDist = dist
    }
  }
  return best
}

/** Shift a rect inside `bounds`. A card wider than the bounds right-aligns
 *  so its trailing Edit/Star buttons stay reachable; a taller one aligns its
 *  top so the title stays visible. */
function clampToBounds(rect: Bounds, bounds: Bounds): Bounds {
  const width = rect.right - rect.left
  const height = rect.bottom - rect.top
  let { left, top, right, bottom } = rect
  if (width >= bounds.right - bounds.left) {
    right = bounds.right
    left = right - width
  } else if (left < bounds.left) {
    right += bounds.left - left
    left = bounds.left
  } else if (right > bounds.right) {
    left -= right - bounds.right
    right = bounds.right
  }
  if (height >= bounds.bottom - bounds.top) {
    top = bounds.top
    bottom = top + height
  } else if (top < bounds.top) {
    bottom += bounds.top - top
    top = bounds.top
  } else if (bottom > bounds.bottom) {
    top -= bottom - bounds.bottom
    bottom = bounds.bottom
  }
  return { left, top, right, bottom }
}

function fits(rect: Bounds, bounds: Bounds): boolean {
  return (
    rect.left >= bounds.left &&
    rect.top >= bounds.top &&
    rect.right <= bounds.right &&
    rect.bottom <= bounds.bottom
  )
}
function intersects(a: Bounds, b: Bounds): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}
function inflate(rect: Bounds, margin: number): Bounds {
  return {
    left: rect.left - margin,
    top: rect.top - margin,
    right: rect.right + margin,
    bottom: rect.bottom + margin,
  }
}

/** Lay out callout cards around their pins (#2068). Cards are placed in the
 *  given priority order; each takes the first quadrant in QUADRANT_ORDER
 *  whose rect stays inside `bounds` and clears every placed card and every
 *  OTHER pin's 27×27 box. A previous quadrant survives unless an earlier
 *  candidate fits with `hysteresis` px of clearance, so cards do not bounce
 *  between slots while panning along an edge. A pin outside `bounds`
 *  gets no card at all. With no valid slot, the candidate covering the
 *  fewest other pins and placed cards is clamped into the bounds — a
 *  partially clipped card beats a vanished one, and a too-wide card
 *  keeps its right edge (and trailing actions) reachable. */
export function layoutCallouts(
  cards: CalloutInput[],
  pins: { x: number; y: number }[],
  bounds: Bounds,
  previous: ReadonlyMap<number, CalloutQuadrant>,
  hysteresis = 20,
): CalloutPlacement[] {
  const placed: Bounds[] = []
  const placements: CalloutPlacement[] = []
  for (const card of cards) {
    // A pin panned off-screen yields no card — clamping it back would cover
    // pins and controls that are actually visible.
    if (
      card.pin.x < bounds.left ||
      card.pin.x > bounds.right ||
      card.pin.y < bounds.top ||
      card.pin.y > bounds.bottom
    )
      continue
    const pinBoxes = pins
      .filter((pin) => pin.x !== card.pin.x || pin.y !== card.pin.y)
      .map((pin) => ({
        left: pin.x - PIN_RADIUS,
        top: pin.y - PIN_RADIUS,
        right: pin.x + PIN_RADIUS,
        bottom: pin.y + PIN_RADIUS,
      }))
    const obstacles = [...placed, ...pinBoxes]
    const rects = new Map(QUADRANT_ORDER.map((q) => [q, rectFor(card, q)]))
    const valid = (q: CalloutQuadrant, margin = 0) => {
      const rect = margin ? inflate(rects.get(q)!, margin) : rects.get(q)!
      return fits(rect, bounds) && obstacles.every((obstacle) => !intersects(rect, obstacle))
    }
    let quadrant = QUADRANT_ORDER.find((q) => valid(q)) ?? null
    const prev = previous.get(card.id)
    let rect: Bounds
    if (quadrant == null) {
      // Nothing fits: score each clamped candidate by how many other pins
      // and placed cards it would still cover, preferring the fewest;
      // ties go to the largest pre-clamp overlap area, then `previous`,
      // then QUADRANT_ORDER. A partially clipped card beats a vanished
      // one, and a too-wide card keeps its right edge (and trailing
      // actions) reachable in narrow panes.
      const overlapArea = (r: Bounds) =>
        Math.max(0, Math.min(r.right, bounds.right) - Math.max(r.left, bounds.left)) *
        Math.max(0, Math.min(r.bottom, bounds.bottom) - Math.max(r.top, bounds.top))
      const ownPin = {
        left: card.pin.x - PIN_RADIUS,
        top: card.pin.y - PIN_RADIUS,
        right: card.pin.x + PIN_RADIUS,
        bottom: card.pin.y + PIN_RADIUS,
      }
      const scored = QUADRANT_ORDER.map((q) => {
        const raw = rects.get(q)!
        const clamped = clampToBounds(raw, bounds)
        return {
          q,
          rect: clamped,
          area: overlapArea(raw),
          ownPin: intersects(clamped, ownPin) ? 1 : 0,
          pins: pinBoxes.filter((obstacle) => intersects(clamped, obstacle)).length,
          cards: placed.filter((obstacle) => intersects(clamped, obstacle)).length,
        }
      })
      let pick = scored[0]
      for (const s of scored.slice(1)) {
        if (
          s.ownPin < pick.ownPin ||
          (s.ownPin === pick.ownPin &&
            (s.pins < pick.pins ||
              (s.pins === pick.pins &&
                (s.cards < pick.cards ||
                  (s.cards === pick.cards &&
                    (s.area > pick.area || (s.area === pick.area && s.q === prev)))))))
        )
          pick = s
      }
      quadrant = pick.q
      rect = pick.rect
    } else {
      if (prev && valid(prev)) {
        const earlier = QUADRANT_ORDER.slice(0, QUADRANT_ORDER.indexOf(prev))
        if (!earlier.some((q) => valid(q, hysteresis))) quadrant = prev
      }
      rect = rects.get(quadrant)!
    }
    const corner = nearestCorner(card.pin, rect)
    const dx = corner.x - card.pin.x
    const dy = corner.y - card.pin.y
    const length = Math.hypot(dx, dy) || 1
    placed.push(rect)
    placements.push({
      id: card.id,
      quadrant,
      rect,
      corner,
      pinEdge: {
        x: card.pin.x + (dx / length) * PIN_RADIUS,
        y: card.pin.y + (dy / length) * PIN_RADIUS,
      },
    })
  }
  return placements
}
