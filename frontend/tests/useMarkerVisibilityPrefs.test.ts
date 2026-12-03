import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_MARKER_VISIBILITY_ENTRIES,
  markerLabelShown,
  useMarkerVisibilityPrefs,
} from '../src/useMarkerVisibilityPrefs'
import { MARKER_FIXTURE as item } from '../src/components/markerFixtures'

beforeEach(() => localStorage.clear())
describe('useMarkerVisibilityPrefs', () => {
  it.each([
    null,
    '{',
    'null',
    '[]',
    '{"groups":{"mine":{"markerVisible":"no"}},"items":[null,{}, {"id":"7","source":"mine"}]}',
  ])('safely defaults corrupt/empty data %s', (raw) => {
    if (raw) localStorage.setItem('hriv.markerVisibility.9', raw)
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: true,
      labelVisible: true,
      labelUserSet: false,
    })
  })
  it('hides public markers by default while leaving their labels enabled', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor({ id: 7, source: 'public' })).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
  })
  it('persists independent overrides across remounts; group resets only its own dimension', () => {
    const first = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => first.result.current.setGroup('mine', 'markerVisible', false))
    act(() => first.result.current.setItem(item, 'markerVisible', true))
    act(() => first.result.current.setItem(item, 'labelVisible', false, { user: true }))
    first.unmount()
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: true,
      labelVisible: false,
      labelUserSet: true,
    })
    expect(result.current.visibilityFor({ id: 8, source: 'mine' })).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
    act(() => result.current.setGroup('mine', 'markerVisible', false))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: false,
      labelVisible: false,
      labelUserSet: true,
    })
    act(() => result.current.setGroup('mine', 'labelVisible', true))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
  })
  it('setItems batches overrides in one write, keeps other dimensions, and includes sourceless rows', () => {
    const other = { id: 8, source: 'instructor' as const }
    const sourceless = { id: 9, source: null }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => result.current.setItem(item, 'labelVisible', false, { user: true }))
    act(() => result.current.setItems([item, other, sourceless], 'markerVisible', false))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: false,
      labelVisible: false,
      labelUserSet: true,
    })
    expect(result.current.visibilityFor(other)).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
    expect(result.current.visibilityFor(sourceless).markerVisible).toBe(false)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toHaveLength(3)
    expect(stored.items).toContainEqual({ id: 9, source: null, markerVisible: false })
    act(() => result.current.setItems([item], 'markerVisible', true))
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
  })
  it('stores and reloads per-Marker overrides for sourceless (Hidden-Board) markers', () => {
    const sourceless = { id: 9, source: null }
    const first = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => first.result.current.setItem(sourceless, 'labelVisible', false, { user: true }))
    expect(first.result.current.visibilityFor(sourceless)).toEqual({
      markerVisible: true,
      labelVisible: false,
      labelUserSet: true,
    })
    first.unmount()
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(sourceless).labelVisible).toBe(false)
    // Group resets never touch a sourceless override.
    for (const name of ['mine', 'instructor', 'public'] as const)
      act(() => result.current.setGroup(name, 'labelVisible', true))
    expect(result.current.visibilityFor(sourceless).labelVisible).toBe(false)
  })
  it('setItems discards the other dimension when a row changed source', () => {
    const moved = { id: 8, source: 'instructor' as const }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    // Override belongs to (id, source) — a source change must not revive it.
    act(() => result.current.setItem({ id: 8, source: 'public' }, 'labelVisible', false))
    act(() => result.current.setItems([moved], 'markerVisible', false))
    expect(result.current.visibilityFor(moved)).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toEqual([{ id: 8, source: 'instructor', markerVisible: false }])
  })
  it('isolates user changes immediately, syncs mounted panes, and consumes storage events', () => {
    const a = renderHook(({ id }) => useMarkerVisibilityPrefs(id), { initialProps: { id: 9 } })
    const b = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => a.result.current.setItem(item, 'markerVisible', false))
    expect(b.result.current.visibilityFor(item).markerVisible).toBe(false)
    a.rerender({ id: 10 })
    expect(a.result.current.visibilityFor(item).markerVisible).toBe(true)
    act(() => a.result.current.setItem(item, 'labelVisible', false))
    expect(b.result.current.visibilityFor(item).labelVisible).toBe(true)
    a.rerender({ id: 9 })
    expect(a.result.current.visibilityFor(item)).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
    act(() => {
      localStorage.removeItem('hriv.markerVisibility.9')
      const event = new Event('storage')
      Object.defineProperty(event, 'key', { value: 'hriv.markerVisibility.9' })
      window.dispatchEvent(event)
    })
    expect(a.result.current.visibilityFor(item).markerVisible).toBe(true)
  })
  it('bounds saved entries and discards overrides when an item changes source', () => {
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        items: Array.from({ length: 600 }, (_, index) => ({
          id: index + 1,
          source: 'public',
          markerVisible: false,
        })),
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor({ id: 600, source: 'public' }).markerVisible).toBe(false)
    expect(result.current.visibilityFor({ id: 600, source: 'mine' }).markerVisible).toBe(true)
    act(() => result.current.setItem({ id: 1, source: 'mine' }, 'labelVisible', false))
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toHaveLength(MAX_MARKER_VISIBILITY_ENTRIES)
    expect(stored.items.at(-1)).toEqual({
      id: 1,
      source: 'mine',
      labelVisible: false,
      labelUserSet: false,
    })
  })
  it('works in memory when storage is blocked and does not touch storage when disabled', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const { result } = renderHook(() => useMarkerVisibilityPrefs(999))
    act(() => result.current.setItem(item, 'markerVisible', false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
    spy.mockRestore()
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const disabled = renderHook(() => useMarkerVisibilityPrefs(999, false))
    act(() => disabled.result.current.setGroup('mine', 'markerVisible', false))
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })
  it('marks intentional label choices user-set; auto writes and group resets stay automatic', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => result.current.setItem(item, 'labelVisible', false))
    expect(result.current.visibilityFor(item).labelUserSet).toBe(false)
    act(() => result.current.setItem(item, 'labelVisible', true, { user: true }))
    expect(result.current.visibilityFor(item).labelUserSet).toBe(true)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items.at(-1).labelUserSet).toBe(true)
    // A marker-visibility write keeps the flag; a group reset returns the row
    // to automatic (attention can label it again).
    act(() => result.current.setItem(item, 'markerVisible', false))
    expect(result.current.visibilityFor(item).labelUserSet).toBe(true)
    act(() => result.current.setGroup('mine', 'labelVisible', true))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: false,
      labelVisible: true,
      labelUserSet: false,
    })
  })
  it('rests labels on for automation rows; only intentional choices pin the state', () => {
    // The retired save-stamp persisted labelVisible:false without the user
    // flag — it must not hold labels off after the default-on revert.
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        groups: { mine: { markerVisible: true, labelVisible: true } },
        items: [
          { id: 7, source: 'mine', labelVisible: false },
          { id: 8, source: 'mine', labelVisible: false, labelUserSet: true },
        ],
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: true,
      labelVisible: true,
      labelUserSet: false,
    })
    expect(result.current.visibilityFor({ id: 8, source: 'mine' })).toEqual({
      markerVisible: true,
      labelVisible: false,
      labelUserSet: true,
    })
    // A non-user label write releases the pin to the group default too.
    act(() => result.current.setItem(item, 'labelVisible', false))
    expect(result.current.visibilityFor(item).labelVisible).toBe(true)
  })
  it('keeps unflagged true rows — the stamp only ever wrote false, so true is manual', () => {
    // A legacy "show label" choice predates the flag; it survives against a
    // group default of hidden, while a same-shape false is stamp-ambiguous.
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        groups: { mine: { markerVisible: true, labelVisible: false } },
        items: [
          { id: 7, source: 'mine', labelVisible: true },
          { id: 8, source: 'mine', labelVisible: false },
        ],
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: true,
      labelVisible: true,
      labelUserSet: false,
    })
    expect(result.current.visibilityFor({ id: 8, source: 'mine' })).toEqual({
      markerVisible: true,
      labelVisible: false,
      labelUserSet: false,
    })
  })
  it('markerLabelShown orders marker gate, intent, session mode, attention, preference', () => {
    const auto = { markerVisible: true, labelVisible: false, labelUserSet: false }
    const userOff = { markerVisible: true, labelVisible: false, labelUserSet: true }
    const userOn = { markerVisible: true, labelVisible: true, labelUserSet: true }
    // A hidden marker never labels itself, whatever else is true.
    expect(
      markerLabelShown({ ...userOn, markerVisible: false }, { mode: 'all', attention: true }),
    ).toBe(false)
    // Intentional choices win over the session switch and attention alike.
    expect(markerLabelShown(userOff, { mode: 'all', attention: true })).toBe(false)
    expect(markerLabelShown(userOn, { mode: 'none' })).toBe(true)
    // The session switch beats attention and the resting preference.
    expect(markerLabelShown(auto, { mode: 'all' })).toBe(true)
    expect(
      markerLabelShown({ ...auto, labelVisible: true }, { mode: 'none', attention: true }),
    ).toBe(false)
    // Attention beats the resting preference; nothing beats an explicit choice.
    expect(markerLabelShown(auto, { attention: true })).toBe(true)
    expect(markerLabelShown(auto)).toBe(false)
    expect(markerLabelShown({ ...auto, labelVisible: true })).toBe(true)
  })
})
