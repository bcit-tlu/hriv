import { describe, expect, it } from 'vitest'
import {
  inZoomRange,
  layoutCallouts,
  MARKER_CARD_ZOOM_FACTOR,
  type Bounds,
  type CalloutQuadrant,
} from '../src/markerCalloutLayout'

const bounds: Bounds = { left: 0, top: 0, right: 600, bottom: 400 }
const size = { width: 160, height: 60 }
const card = (id: number, x: number, y: number, s = size) => ({
  id,
  pin: { x, y },
  size: s,
})
const none = new Map<number, CalloutQuadrant>()

describe('inZoomRange', () => {
  it('holds inside [saved/k, saved*k] and fails outside', () => {
    expect(inZoomRange(2.5, 2.5)).toBe(true)
    expect(inZoomRange(2.5 / MARKER_CARD_ZOOM_FACTOR, 2.5)).toBe(true)
    expect(inZoomRange(2.5 * MARKER_CARD_ZOOM_FACTOR, 2.5)).toBe(true)
    expect(inZoomRange(2.5 / MARKER_CARD_ZOOM_FACTOR - 0.01, 2.5)).toBe(false)
    expect(inZoomRange(2.5 * MARKER_CARD_ZOOM_FACTOR + 0.01, 2.5)).toBe(false)
  })
})

describe('layoutCallouts', () => {
  it('defaults to top-right, 56px past the 27px pin', () => {
    const [p] = layoutCallouts([card(1, 300, 200)], [card(1, 300, 200).pin], bounds, none)
    expect(p.quadrant).toBe('top-right')
    // Card's bottom-left corner sits 56px past the 13.5px pin radius.
    expect(p.rect.left).toBeCloseTo(300 + 13.5 + 56)
    expect(p.rect.bottom).toBeCloseTo(200 - 13.5 - 56)
    expect(p.corner).toEqual({ x: p.rect.left, y: p.rect.bottom })
    // The tether's pin end sits on the 13.5px circle toward the corner.
    const d = Math.hypot(p.pinEdge.x - 300, p.pinEdge.y - 200)
    expect(d).toBeCloseTo(13.5)
    expect(p.pinEdge.x).toBeGreaterThan(300)
    expect(p.pinEdge.y).toBeLessThan(200)
  })
  it('falls back to top-left against the right edge', () => {
    const [p] = layoutCallouts([card(1, 560, 200)], [{ x: 560, y: 200 }], bounds, none)
    expect(p.quadrant).toBe('top-left')
    expect(p.rect.right).toBeCloseTo(560 - 13.5 - 56)
    expect(p.corner).toEqual({ x: p.rect.right, y: p.rect.bottom })
  })
  it('falls back to bottom-right against the top edge', () => {
    const [p] = layoutCallouts([card(1, 300, 20)], [{ x: 300, y: 20 }], bounds, none)
    expect(p.quadrant).toBe('bottom-right')
    expect(p.rect.top).toBeCloseTo(20 + 13.5 + 56)
    expect(p.corner).toEqual({ x: p.rect.left, y: p.rect.top })
  })
  it('lands bottom-left in the top-right corner', () => {
    const pin = { x: 560, y: 20 }
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin], bounds, none)
    expect(p.quadrant).toBe('bottom-left')
    expect(p.rect.right).toBeCloseTo(pin.x - 13.5 - 56)
    expect(p.rect.top).toBeCloseTo(pin.y + 13.5 + 56)
    expect(p.corner).toEqual({ x: p.rect.right, y: p.rect.top })
  })
  it('clears a higher-priority card', () => {
    const first = card(1, 300, 200)
    const second = card(2, 380, 150)
    const [a, b] = layoutCallouts([first, second], [first.pin, second.pin], bounds, none)
    expect(a.quadrant).toBe('top-right')
    // Second card's top-right slot would overlap the first card's rect.
    expect(b.quadrant).not.toBe('top-right')
    const overlaps =
      b.rect.left < a.rect.right &&
      b.rect.right > a.rect.left &&
      b.rect.top < a.rect.bottom &&
      b.rect.bottom > a.rect.top
    expect(overlaps).toBe(false)
  })
  it('clears another visible pin', () => {
    const pin = { x: 300, y: 200 }
    // Another pin parked exactly in the top-right slot blocks it.
    const other = { x: 300 + 13.5 + 56 + 20, y: 200 - 13.5 - 56 - 20 }
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin, other], bounds, none)
    expect(p.quadrant).toBe('top-left')
  })
  it('keeps the previous quadrant until an earlier one clears by 20px', () => {
    // Card at the right edge sits top-left; top-right stays invalid while its
    // rect inflated by 20px would still cross the right bound.
    const pin = { x: 560, y: 200 }
    const previous = new Map<number, CalloutQuadrant>([[1, 'top-left']])
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin], bounds, previous)
    expect(p.quadrant).toBe('top-left')
    // Slide the pin left until top-right fits but not with 20px to spare:
    // top-right rect ends at pin.x + 69.5 + 160 → needs <= 580 for the
    // inflated check, i.e. stays top-left until pin.x <= 350.5… pick x=430:
    // top-right right edge = 430+229.5 = 659.5 > 600 → still invalid; move
    // further: right edge <= 580 ⇒ pin.x <= 350.5; raw fit needs <= 370.5.
    const mid = { x: 360, y: 200 } // raw top-right fits (589.5 <= 600) but not +20
    const prev2 = new Map<number, CalloutQuadrant>([[1, 'top-left']])
    const [q2] = layoutCallouts([card(1, mid.x, mid.y)], [mid], bounds, prev2)
    expect(q2.quadrant).toBe('top-left')
    const far = { x: 340, y: 200 } // inflated right edge = 340+229.5+20 = 589.5 <= 600
    const [q3] = layoutCallouts([card(1, far.x, far.y)], [far], bounds, prev2)
    expect(q3.quadrant).toBe('top-right')
  })
  it('picks the largest-overlap quadrant when nothing fits, then clamps', () => {
    // 300×100 bounds + a 160×60 card leave no valid slot near the corner;
    // only the bottom-right rect overlaps the bounds at all.
    const tight: Bounds = { left: 0, top: 0, right: 300, bottom: 100 }
    const pin = { x: 8, y: 8 }
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin], tight, none)
    expect(p.quadrant).toBe('bottom-right')
    // Bottom overflows (77.5+60 > 100) → shifted up; within bounds.
    expect(p.rect).toEqual({ left: 77.5, top: 40, right: 237.5, bottom: 100 })
    // The tether endpoints come from the clamped rect.
    expect(p.corner).toEqual({ x: 77.5, y: 40 })
    const d = Math.hypot(p.pinEdge.x - pin.x, p.pinEdge.y - pin.y)
    expect(d).toBeCloseTo(13.5)
    expect(p.pinEdge.x).toBeGreaterThan(pin.x)
    expect(p.pinEdge.y).toBeGreaterThan(pin.y)
  })
  it('prefers the previous quadrant on an overlap tie when nothing fits', () => {
    // Symmetric pin: bottom-right and bottom-left overlap identically.
    const tight: Bounds = { left: 0, top: 0, right: 300, bottom: 100 }
    const pin = { x: 150, y: 8 }
    const previous = new Map<number, CalloutQuadrant>([[1, 'bottom-left']])
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin], tight, previous)
    expect(p.quadrant).toBe('bottom-left')
    const [p2] = layoutCallouts([card(1, pin.x, pin.y)], [pin], tight, none)
    expect(p2.quadrant).toBe('bottom-right') // QUADRANT_ORDER tie-break
  })
  it('right-aligns a card wider than the bounds so its actions stay reachable', () => {
    const narrow: Bounds = { left: 0, top: 0, right: 150, bottom: 400 }
    const pin = { x: 100, y: 100 }
    const [p] = layoutCallouts(
      [{ id: 1, pin, size: { width: 200, height: 60 } }],
      [pin],
      narrow,
      none,
    )
    expect(p.rect.right).toBe(150)
    expect(p.rect.left).toBe(150 - 200)
    // The clamped rect's nearest corner feeds the tether.
    expect(p.corner).toEqual({ x: 150, y: 169.5 })
    expect(p.pinEdge.x).toBeGreaterThan(pin.x)
    expect(p.pinEdge.y).toBeGreaterThan(pin.y)
  })
  it('shifts a fitting-width card back into bounds horizontally', () => {
    // bottom-left wins on overlap; its rect pokes past the left edge.
    const b: Bounds = { left: 0, top: 0, right: 260, bottom: 400 }
    const pin = { x: 140, y: 100 }
    const [p] = layoutCallouts([card(1, pin.x, pin.y)], [pin], b, none)
    expect(p.quadrant).toBe('bottom-left')
    expect(p.rect.left).toBe(0)
    expect(p.rect.right).toBe(160)
    expect(p.rect.top).toBeCloseTo(169.5)
    expect(p.corner).toEqual({ x: 160, y: 169.5 })
  })
  it('places no card for a pin outside the bounds, but does just inside', () => {
    // A pin panned off-screen must not drag its card back over the canvas.
    expect(layoutCallouts([card(1, -30, 200)], [{ x: -30, y: 200 }], bounds, none)).toEqual([])
    expect(layoutCallouts([card(1, 700, 200)], [{ x: 700, y: 200 }], bounds, none)).toEqual([])
    expect(layoutCallouts([card(1, 300, -10)], [{ x: 300, y: -10 }], bounds, none)).toEqual([])
    // bounds.bottom already excludes the 56px toolbar strip.
    expect(layoutCallouts([card(1, 300, 410)], [{ x: 300, y: 410 }], bounds, none)).toEqual([])
    const [p] = layoutCallouts([card(1, 0, 0)], [{ x: 0, y: 0 }], bounds, none)
    expect(p.quadrant).toBe('bottom-right')
  })
  it('prefers the clamped candidate that covers no other pin', () => {
    const tight: Bounds = { left: 0, top: 0, right: 300, bottom: 100 }
    const a = card(1, 150, 50)
    const pinB = { x: 240, y: 50 }
    const [p] = layoutCallouts([a], [a.pin, pinB], tight, none)
    // The right-side clamped rects cover pin B's 27×27 box; the left ones
    // do not, so the left-hand candidate wins on coverage first.
    expect(p.quadrant).toBe('top-left')
    const box = {
      left: pinB.x - 13.5,
      top: pinB.y - 13.5,
      right: pinB.x + 13.5,
      bottom: pinB.y + 13.5,
    }
    const covers =
      p.rect.left < box.right &&
      p.rect.right > box.left &&
      p.rect.top < box.bottom &&
      p.rect.bottom > box.top
    expect(covers).toBe(false)
  })
  it("never covers the card's own pin, even when that costs another pin", () => {
    // 200×200 bounds, pin A near the top: both clamped top candidates would
    // cover A's own pin box while avoiding pin B; the bottom candidates
    // cover B. Keeping A clickable wins.
    const b2: Bounds = { left: 0, top: 0, right: 200, bottom: 200 }
    const a = card(1, 100, 20)
    const pinB = { x: 95, y: 120 }
    const [p] = layoutCallouts(
      [{ id: 1, pin: a.pin, size: { width: 100, height: 40 } }],
      [a.pin, pinB],
      b2,
      none,
    )
    expect(p.quadrant).toBe('bottom-right')
    const own = {
      left: a.pin.x - 13.5,
      top: a.pin.y - 13.5,
      right: a.pin.x + 13.5,
      bottom: a.pin.y + 13.5,
    }
    const coversOwn =
      p.rect.left < own.right &&
      p.rect.right > own.left &&
      p.rect.top < own.bottom &&
      p.rect.bottom > own.top
    expect(coversOwn).toBe(false)
  })
  it('is stable for identical input', () => {
    const first = card(1, 300, 200)
    const second = card(2, 380, 150)
    const pins = [first.pin, second.pin]
    const prev = new Map<number, CalloutQuadrant>([[2, 'bottom-left']])
    const a = layoutCallouts([first, second], pins, bounds, prev)
    const b = layoutCallouts([first, second], pins, bounds, prev)
    expect(a).toEqual(b)
  })
})
