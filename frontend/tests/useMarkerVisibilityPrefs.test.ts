import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  MAX_MARKER_VISIBILITY_ENTRIES,
  markerLabelShown,
  useMarkerVisibilityPrefs,
} from '../src/useMarkerVisibilityPrefs'
import { MARKER_FIXTURE as item } from '../src/components/markerFixtures'

const noBoards = { board_ids: [] as number[] }

beforeEach(() => localStorage.clear())
describe('useMarkerVisibilityPrefs', () => {
  it.each([
    null,
    '{',
    'null',
    '[]',
    '{"groups":{"mine":{"markerVisible":"no"}},"items":[null,{}, {"id":"7","source":"mine"}],"boards":[]}',
  ])('safely defaults corrupt/empty data %s', (raw) => {
    if (raw) localStorage.setItem('hriv.markerVisibility.9', raw)
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item)).toEqual({
      markerVisible: true,
      labelVisible: true,
    })
  })
  it('hides public markers by default while leaving their labels enabled', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor({ id: 7, source: 'public', ...noBoards })).toEqual({
      markerVisible: false,
      labelVisible: true,
    })
  })
  it('defaults per-Board labels on and persists setBoardLabels across remounts', () => {
    const first = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(first.result.current.boardLabelVisible(1)).toBe(true)
    act(() => first.result.current.setBoardLabels([1], false))
    expect(first.result.current.boardLabelVisible(1)).toBe(false)
    first.unmount()
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.boardLabelVisible(1)).toBe(false)
    act(() => result.current.setBoardLabels([1], true))
    expect(result.current.boardLabelVisible(1)).toBe(true)
  })
  it('hides a label when ANY Board it appears under has labels off', () => {
    const twoBoards = { ...item, board_ids: [1, 2] }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(twoBoards).labelVisible).toBe(true)
    act(() => result.current.setBoardLabels([2], false))
    expect(result.current.visibilityFor(twoBoards).labelVisible).toBe(false)
    // Turning the other Board off too keeps it off; both on restores it.
    act(() => result.current.setBoardLabels([1], false))
    expect(result.current.visibilityFor(twoBoards).labelVisible).toBe(false)
    act(() => result.current.setBoardLabels([1, 2], true))
    expect(result.current.visibilityFor(twoBoards).labelVisible).toBe(true)
  })
  it('covers pointer_board_ids in the every-Board rule', () => {
    const pointed = { ...item, board_ids: [], pointer_board_ids: [5] }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(pointed).labelVisible).toBe(true)
    act(() => result.current.setBoardLabels([5], false))
    expect(result.current.visibilityFor(pointed).labelVisible).toBe(false)
  })
  it('falls back to the source group label default for markers with no Board ids', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    const free = { id: 8, source: 'mine' as const, ...noBoards }
    expect(result.current.visibilityFor(free).labelVisible).toBe(true)
    act(() => result.current.setGroup('mine', 'labelVisible', false))
    expect(result.current.visibilityFor(free).labelVisible).toBe(false)
    // A null source defaults to labels-on.
    expect(result.current.visibilityFor({ id: 9, source: null, ...noBoards }).labelVisible).toBe(
      true,
    )
    // A Board-off write does not reach a marker that lists no Boards.
    act(() => result.current.setBoardLabels([1], false))
    expect(
      result.current.visibilityFor({ id: 10, source: 'instructor', ...noBoards }).labelVisible,
    ).toBe(true)
  })
  it('drops legacy per-item labelVisible/labelUserSet rows on parse', () => {
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        items: [
          { id: 7, source: 'mine', labelVisible: false, labelUserSet: true },
          { id: 8, source: 'mine', labelVisible: false },
          { id: 9, source: 'mine', markerVisible: false, labelVisible: false },
        ],
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    // Labels resolve from the Board/source default, not the legacy rows.
    expect(result.current.visibilityFor(item).labelVisible).toBe(true)
    expect(result.current.visibilityFor({ id: 8, source: 'mine', ...noBoards }).labelVisible).toBe(
      true,
    )
    // A row left with no markerVisible is discarded entirely; one that keeps
    // it still applies. The next write drops the legacy rows for good.
    expect(result.current.visibilityFor({ id: 9, source: 'mine', ...noBoards }).markerVisible).toBe(
      false,
    )
    act(() => result.current.setItem({ id: 1, source: 'mine' }, 'markerVisible', true))
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toEqual([
      { id: 9, source: 'mine', markerVisible: false },
      { id: 1, source: 'mine', markerVisible: true, individual: true },
    ])
  })
  it('persists markerVisible overrides across remounts; group resets only its own dimension', () => {
    const first = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => first.result.current.setGroup('mine', 'markerVisible', false))
    act(() => first.result.current.setItem(item, 'markerVisible', true))
    first.unmount()
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
    expect(result.current.visibilityFor({ id: 8, source: 'mine', ...noBoards }).markerVisible).toBe(
      false,
    )
    act(() => result.current.setGroup('mine', 'markerVisible', false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
  })
  it('setItems batches overrides in one write and includes sourceless rows', () => {
    const other = { id: 8, source: 'instructor' as const }
    const sourceless = { id: 9, source: null }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => result.current.setItems([item, other, sourceless], 'markerVisible', false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
    expect(result.current.visibilityFor({ ...other, ...noBoards }).markerVisible).toBe(false)
    expect(result.current.visibilityFor({ ...sourceless, ...noBoards }).markerVisible).toBe(false)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toHaveLength(3)
    expect(stored.items).toContainEqual({ id: 9, source: null, markerVisible: false })
    act(() => result.current.setItems([item], 'markerVisible', true))
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
  })
  it('setItems discards a row when the marker changed source', () => {
    const moved = { id: 8, source: 'instructor' as const }
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => result.current.setItem({ id: 8, source: 'public' }, 'markerVisible', true))
    act(() => result.current.setItems([moved], 'markerVisible', false))
    expect(result.current.visibilityFor({ ...moved, ...noBoards }).markerVisible).toBe(false)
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
    // A write under another user's key never leaks into this record.
    act(() => a.result.current.setBoardLabels([1], false))
    expect(b.result.current.boardLabelVisible(1)).toBe(true)
    a.rerender({ id: 9 })
    expect(a.result.current.visibilityFor(item).markerVisible).toBe(false)
    expect(a.result.current.boardLabelVisible(1)).toBe(true)
    act(() => {
      localStorage.removeItem('hriv.markerVisibility.9')
      const event = new Event('storage')
      Object.defineProperty(event, 'key', { value: 'hriv.markerVisibility.9' })
      window.dispatchEvent(event)
    })
    expect(a.result.current.visibilityFor(item).markerVisible).toBe(true)
  })
  it('bounds saved item entries', () => {
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        items: Array.from({ length: 600 }, (_, index) => ({
          id: index + 1,
          source: 'instructor',
          markerVisible: false,
        })),
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(
      result.current.visibilityFor({ id: 600, source: 'instructor', ...noBoards }).markerVisible,
    ).toBe(false)
    expect(
      result.current.visibilityFor({ id: 600, source: 'mine', ...noBoards }).markerVisible,
    ).toBe(true)
    act(() => result.current.setItem({ id: 1, source: 'mine' }, 'markerVisible', true))
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toHaveLength(MAX_MARKER_VISIBILITY_ENTRIES)
    expect(stored.items.at(-1)).toEqual({
      id: 1,
      source: 'mine',
      markerVisible: true,
      individual: true,
    })
  })
  it('bounds saved board entries, keeping the most recently written', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() =>
      result.current.setBoardLabels(
        Array.from({ length: MAX_MARKER_VISIBILITY_ENTRIES + 10 }, (_, index) => index + 1),
        false,
      ),
    )
    expect(result.current.boardLabelVisible(1)).toBe(true)
    expect(result.current.boardLabelVisible(11)).toBe(false)
    expect(result.current.boardLabelVisible(MAX_MARKER_VISIBILITY_ENTRIES + 10)).toBe(false)
    // A rewrite moves the Board to the recent end so it survives the cap.
    act(() => result.current.setBoardLabels([12], true))
    act(() =>
      result.current.setBoardLabels(
        Array.from({ length: 20 }, (_, index) => 900 + index),
        false,
      ),
    )
    expect(result.current.boardLabelVisible(12)).toBe(true)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.boards).toHaveLength(MAX_MARKER_VISIBILITY_ENTRIES)
  })
  it('evicts the oldest write, not the lowest Board id, at the cap', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    // Board 900 is written first; MAX newer writes all carry lower ids, so a
    // numeric-key ordering would wrongly keep 900 and drop the newest rows.
    act(() => result.current.setBoardLabels([900], false))
    act(() =>
      result.current.setBoardLabels(
        Array.from({ length: MAX_MARKER_VISIBILITY_ENTRIES }, (_, index) => index + 1),
        false,
      ),
    )
    // 900 is evicted (falls back to the default true); ids 1..500 survive.
    expect(result.current.boardLabelVisible(900)).toBe(true)
    expect(result.current.boardLabelVisible(1)).toBe(false)
    expect(result.current.boardLabelVisible(MAX_MARKER_VISIBILITY_ENTRIES)).toBe(false)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.boards).toHaveLength(MAX_MARKER_VISIBILITY_ENTRIES)
    expect(stored.boards.some((entry: { id: number }) => entry.id === 900)).toBe(false)
  })
  it('works in memory when storage is blocked and does not touch storage when disabled', () => {
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota')
    })
    const { result } = renderHook(() => useMarkerVisibilityPrefs(999))
    act(() => result.current.setItem(item, 'markerVisible', false))
    act(() => result.current.setBoardLabels([1], false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
    expect(result.current.boardLabelVisible(1)).toBe(false)
    spy.mockRestore()
    const read = vi.spyOn(Storage.prototype, 'getItem')
    const disabled = renderHook(() => useMarkerVisibilityPrefs(999, false))
    act(() => disabled.result.current.setGroup('mine', 'markerVisible', false))
    act(() => disabled.result.current.setBoardLabels([1], false))
    expect(read).not.toHaveBeenCalled()
    read.mockRestore()
  })
  it('markerLabelShown is marker gate and preference — attention no longer reveals', () => {
    const off = { markerVisible: true, labelVisible: false }
    const on = { markerVisible: true, labelVisible: true }
    // A hidden marker never labels itself.
    expect(markerLabelShown({ ...on, markerVisible: false })).toBe(false)
    // Attention no longer reveals a card (#2068) — assessment-mode reveal is
    // the MarkersLayer pin-click peek instead.
    expect(markerLabelShown(off)).toBe(false)
    expect(markerLabelShown(on)).toBe(true)
  })
})
describe('individual ⋮-write flag (#2068)', () => {
  it('flags only row ⋮ writes, clears on Board/group writes, and persists', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.isIndividual(item)).toBe(false)
    // A ⋮ write flags the row; a Board/section write clears it.
    act(() => result.current.setItem(item, 'markerVisible', false))
    expect(result.current.isIndividual(item)).toBe(true)
    act(() => result.current.setItems([item], 'markerVisible', true))
    expect(result.current.isIndividual(item)).toBe(false)
    // A reveal-style write never flags.
    act(() => result.current.setItem(item, 'markerVisible', false, { reveal: true }))
    expect(result.current.isIndividual(item)).toBe(false)
    // A group write clears a flagged row too.
    act(() => result.current.setItem(item, 'markerVisible', false))
    act(() => result.current.setGroup('mine', 'markerVisible', true))
    expect(result.current.isIndividual(item)).toBe(false)
  })
  it('keeps a reveal write transient — no flag, no persisted row (#2068)', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => result.current.setItem(item, 'markerVisible', false))
    expect(result.current.isIndividual(item)).toBe(true)
    // The Edit/focus reveal writes the transient layer only — the persisted
    // ⋮ row is untouched and the resolved state clears the flag.
    act(() => result.current.setItem(item, 'markerVisible', true, { reveal: true }))
    expect(result.current.isIndividual(item)).toBe(false)
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toEqual([
      { id: item.id, source: 'mine', markerVisible: false, individual: true },
    ])
  })
  it('persists the flag across remounts and drops malformed values', () => {
    const first = renderHook(() => useMarkerVisibilityPrefs(9))
    act(() => first.result.current.setItem(item, 'markerVisible', false))
    first.unmount()
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items[0].individual).toBe(true)
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9))
    expect(result.current.isIndividual(item)).toBe(true)
    // A non-boolean flag parses out — the override itself survives.
    localStorage.setItem(
      'hriv.markerVisibility.10',
      JSON.stringify({
        items: [{ id: 7, source: 'mine', markerVisible: false, individual: 'yes' }],
      }),
    )
    const other = renderHook(() => useMarkerVisibilityPrefs(10))
    expect(other.result.current.isIndividual(item)).toBe(false)
    expect(other.result.current.visibilityFor(item).markerVisible).toBe(false)
  })
})

describe('transient per-image layer (#2068)', () => {
  const publicItem = { id: 30, source: 'public' as const }
  it('keeps public ⋮ writes transient — resolved, flagged, never stored', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => result.current.setItem(publicItem, 'markerVisible', true))
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(true)
    expect(result.current.isIndividual(publicItem)).toBe(true)
    expect(localStorage.getItem('hriv.markerVisibility.9')).toBeNull()
    // Hiding it again stays transient too.
    act(() => result.current.setItem(publicItem, 'markerVisible', false))
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(false)
    expect(localStorage.getItem('hriv.markerVisibility.9')).toBeNull()
  })
  it('resets the transient layer when the image changes', () => {
    const { result, rerender } = renderHook(
      ({ imageId }) => useMarkerVisibilityPrefs(9, true, imageId),
      { initialProps: { imageId: 1 } },
    )
    act(() => result.current.setItem(publicItem, 'markerVisible', true))
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(true)
    rerender({ imageId: 2 })
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(false)
    // Returning to the first image starts fresh too.
    rerender({ imageId: 1 })
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(false)
  })
  it('drops the transient layer on remount while persisted rows survive', () => {
    const first = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => first.result.current.setItem(publicItem, 'markerVisible', true))
    act(() => first.result.current.setItem(item, 'markerVisible', false))
    first.unmount()
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(false)
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
  })
  it('splits a mixed Board header write — public rows transient, the rest persist', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => result.current.setItems([publicItem, item], 'markerVisible', true))
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(true)
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items).toEqual([{ id: item.id, source: 'mine', markerVisible: true }])
  })
  it('ignores persisted public rows on parse', () => {
    localStorage.setItem(
      'hriv.markerVisibility.9',
      JSON.stringify({
        items: [
          { id: 30, source: 'public', markerVisible: true, individual: true },
          { id: item.id, source: 'mine', markerVisible: false },
        ],
      }),
    )
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    // The legacy public row carries no meaning — the group default applies.
    expect(result.current.visibilityFor({ ...publicItem, ...noBoards }).markerVisible).toBe(false)
    expect(result.current.isIndividual(publicItem)).toBe(false)
    // The next write cleans storage naturally.
    act(() => result.current.setItem({ id: 2, source: 'mine' }, 'markerVisible', true))
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.items.find((row: { source: string }) => row.source === 'public')).toBeUndefined()
  })
  it('resolves transient > persisted > group for non-public rows', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => result.current.setItem(item, 'markerVisible', false))
    act(() => result.current.setItem(item, 'markerVisible', true, { reveal: true }))
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
    const { result: remount } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    expect(remount.current.visibilityFor(item).markerVisible).toBe(false)
  })
})

describe('persisted writes clear transient reveals (#2068)', () => {
  it('lets a ⋮ hide win over a transient reveal, flagging the row', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => result.current.setItem(item, 'markerVisible', false))
    act(() => result.current.setItem(item, 'markerVisible', true, { reveal: true }))
    expect(result.current.visibilityFor(item).markerVisible).toBe(true)
    act(() => result.current.setItem(item, 'markerVisible', false))
    // The transient entry is gone — the persisted hide resolves at once and
    // the ⋮ write flags the row for the differs badge.
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
    expect(result.current.isIndividual(item)).toBe(true)
  })
  it('lets a header eye hide win over a transient reveal', () => {
    const { result } = renderHook(() => useMarkerVisibilityPrefs(9, true, 1))
    act(() => result.current.setItem(item, 'markerVisible', true, { reveal: true }))
    act(() => result.current.setItems([item], 'markerVisible', false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
    // A group write clears the transient entries of that source too.
    act(() => result.current.setItem(item, 'markerVisible', true, { reveal: true }))
    act(() => result.current.setGroup('mine', 'markerVisible', false))
    expect(result.current.visibilityFor(item).markerVisible).toBe(false)
  })
})
