import { useMemo, useState, useSyncExternalStore } from 'react'
import type { ApiMarker, MarkerSource } from './types'
import { markerBoardIds } from './markerBoardIds'

export type VisibilityKind = 'markerVisible' | 'labelVisible'
type Visibility = Record<VisibilityKind, boolean>
/** A per-Marker override row — marker visibility only (#2067). Label state
 *  lives on the per-Board `boards` list instead of per-Marker rows. */
type Override = {
  id: number
  source: MarkerSource | null
  markerVisible?: boolean
  /** Set only by a row's own ⋮ Show/Hide — Board/section writes and
   *  programmatic reveals never flag it (#2068). */
  individual?: boolean
}
export type MarkerVisibility = Visibility
/** Live label state shared by the viewport layer and the drawers/list: a
 *  hidden marker never labels itself, otherwise the resolved preference
 *  rules. Attention no longer reveals a card (#2068) — assessment-mode
 *  reveal is the MarkersLayer pin-click peek instead. */
export function markerLabelShown(state: MarkerVisibility): boolean {
  return state.markerVisible && state.labelVisible
}
interface Preferences {
  groups: Record<MarkerSource, Visibility>
  items: Override[]
  /** Per-Board label preference — a label hides when ANY Board group it
   *  appears under has labels off (Assessment mode favours the instructor's
   *  choice over a student's own-Board re-show, #2067). Ordered oldest →
   *  newest write; a re-write moves the Board to the end, so the entry cap
   *  evicts the oldest write regardless of Board id. */
  boards: BoardLabelEntry[]
}
type BoardLabelEntry = { id: number; labelVisible: boolean }
export const MAX_MARKER_VISIBILITY_ENTRIES = 500
const eventName = 'hriv:marker-visibility'
const fallback = new Map<string, string>()
const sources: MarkerSource[] = ['mine', 'instructor', 'public']
const defaults = (): Preferences => ({
  groups: {
    mine: { markerVisible: true, labelVisible: true },
    instructor: { markerVisible: true, labelVisible: true },
    public: { markerVisible: false, labelVisible: true },
  },
  items: [],
  boards: [],
})
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function source(value: unknown): value is MarkerSource {
  return value === 'mine' || value === 'instructor' || value === 'public'
}
function parse(raw: string | null): Preferences {
  const result = defaults()
  try {
    const value: unknown = raw ? JSON.parse(raw) : null
    if (!record(value)) return result
    for (const name of sources) {
      const group = record(value.groups) ? value.groups[name] : null
      if (!record(group)) continue
      for (const kind of ['markerVisible', 'labelVisible'] as const) {
        if (typeof group[kind] === 'boolean') result.groups[name][kind] = group[kind]
      }
    }
    if (Array.isArray(value.items)) {
      const items = new Map<number, Override>()
      for (const item of value.items.slice(-MAX_MARKER_VISIBILITY_ENTRIES)) {
        if (
          !record(item) ||
          typeof item.id !== 'number' ||
          !Number.isSafeInteger(item.id) ||
          item.id < 1 ||
          (item.source !== null && !source(item.source))
        )
          continue
        const entry: Override = { id: item.id, source: item.source }
        if (typeof item.markerVisible === 'boolean') entry.markerVisible = item.markerVisible
        if (typeof item.individual === 'boolean') entry.individual = item.individual
        // Legacy labelVisible / labelUserSet rows are dropped: labels are a
        // per-Board preference now, so a stale per-Marker label row carries
        // no meaning and is silently ignored on read.
        if (entry.markerVisible === undefined) continue
        // Persisted public rows are dropped too: Public & Shared pins are
        // opt-in per image for every role and never remembered — their
        // overrides live in the viewer's transient layer instead (#2068,
        // operator ruling 2026-12-08).
        if (entry.source === 'public') continue
        items.set(entry.id, entry)
      }
      result.items = [...items.values()]
    }
    if (Array.isArray(value.boards)) {
      // Dedupe by re-inserting: the last occurrence of an id wins the value
      // and the recency position, then the cap keeps the newest writes.
      const entries = new Map<number, BoardLabelEntry>()
      for (const entry of value.boards) {
        if (
          !record(entry) ||
          typeof entry.id !== 'number' ||
          !Number.isSafeInteger(entry.id) ||
          entry.id < 1 ||
          typeof entry.labelVisible !== 'boolean'
        )
          continue
        entries.delete(entry.id)
        entries.set(entry.id, { id: entry.id, labelVisible: entry.labelVisible })
      }
      result.boards = [...entries.values()].slice(-MAX_MARKER_VISIBILITY_ENTRIES)
    }
  } catch {
    /* Corrupt or old preferences fall back to visible markers and labels. */
  }
  return result
}
function read(key: string, persist: boolean): string | null {
  if (fallback.has(key)) return fallback.get(key) ?? null
  try {
    return persist ? localStorage.getItem(key) : null
  } catch {
    return null
  }
}
function write(key: string, persist: boolean, value: Preferences) {
  const raw = JSON.stringify(value)
  try {
    if (persist) {
      localStorage.setItem(key, raw)
      fallback.delete(key)
    } else fallback.set(key, raw)
  } catch {
    fallback.set(key, raw)
  }
  window.dispatchEvent(new Event(eventName))
}

export function resetMarkerVisibilityPrefsForTests() {
  fallback.clear()
}

type TransientEntry = {
  id: number
  source: MarkerSource | null
  markerVisible: boolean
  individual?: boolean
}
const EMPTY_TRANSIENT: ReadonlyMap<number, TransientEntry> = new Map()

export function useMarkerVisibilityPrefs(userId?: number, enabled = true, imageId?: number) {
  const key = `hriv.markerVisibility.${userId ?? 'session'}`
  const persist = userId != null
  // Transient per-image layer (#2068, operator ruling 2026-12-08): Public &
  // Shared pin writes are opt-in for the current image only, and reveal paths
  // (select/focus/Edit) show a hidden pin for the visit only — neither is
  // remembered. React state keyed by imageId: it resets on image change and
  // unmount, is never written to localStorage, and is private to this hook
  // instance, so synchronized/sequence viewers stay independent.
  const [transient, setTransient] = useState<{
    imageId?: number
    items: Map<number, TransientEntry>
  }>({ items: new Map() })
  // Reset on image change — including navigating back — so a stale layer
  // can never resurface (render-time reset, the React prop-change pattern).
  if (transient.imageId !== imageId) setTransient({ imageId, items: new Map() })
  const transientItems = transient.imageId === imageId ? transient.items : EMPTY_TRANSIENT
  const setTransientItem = (
    item: Pick<ApiMarker, 'id' | 'source'>,
    visible: boolean,
    individual?: boolean,
  ) =>
    setTransient((prev) => {
      const items = prev.imageId === imageId ? new Map(prev.items) : new Map()
      items.set(item.id, {
        id: item.id,
        source: item.source,
        markerVisible: visible,
        individual,
      })
      return { imageId, items }
    })
  /** A persisted write must win over a transient reveal for the same rows —
   *  e.g. a ⋮ Hide after a `?marker=` reveal (#2068). */
  const clearTransient = (match: (entry: TransientEntry) => boolean) =>
    setTransient((prev) => {
      if (prev.imageId !== imageId || !prev.items.size) return prev
      const items = new Map(prev.items)
      let changed = false
      for (const [id, entry] of items) if (match(entry)) changed = items.delete(id)
      return changed ? { imageId, items } : prev
    })
  const raw = useSyncExternalStore(
    (notify) => {
      if (!enabled) return () => {}
      const onStorage = (event: StorageEvent) => {
        if (event.key === key || event.key === null) {
          fallback.delete(key)
          notify()
        }
      }
      window.addEventListener(eventName, notify)
      window.addEventListener('storage', onStorage)
      return () => {
        window.removeEventListener(eventName, notify)
        window.removeEventListener('storage', onStorage)
      }
    },
    () => (enabled ? read(key, persist) : null),
    () => null,
  )
  const prefs = useMemo(() => parse(raw), [raw])
  const boardPrefs = useMemo(
    () => new Map(prefs.boards.map((entry) => [entry.id, entry.labelVisible])),
    [prefs],
  )
  const visibilityFor = (
    item: Pick<ApiMarker, 'id' | 'source' | 'board_ids' | 'pointer_board_ids'>,
  ): MarkerVisibility => {
    const group = item.source
      ? prefs.groups[item.source]
      : { markerVisible: true, labelVisible: true }
    const transientEntry = transientItems.get(item.id)
    const override =
      transientEntry?.source === item.source
        ? transientEntry
        : prefs.items.find((entry) => entry.id === item.id && entry.source === item.source)
    const ids = markerBoardIds(item)
    return {
      // Transient > persisted item override > group default (#2068).
      markerVisible: override?.markerVisible ?? group.markerVisible,
      // A label hides when ANY Board group it appears under has labels off;
      // a Marker on no visible Board falls back to its source group default.
      labelVisible: ids.length ? ids.every((id) => boardPrefs.get(id) ?? true) : group.labelVisible,
    }
  }
  return {
    groups: prefs.groups,
    visibilityFor,
    /** The built-in per-source pin default (mine/instructor on, Public &
     *  Shared off, null on) — NOT the user's current group value, so the
     *  "something is hidden" badge ignores stock-hidden public pins (#2068). */
    defaultMarkerVisible(itemSource: MarkerSource | null): boolean {
      return itemSource ? defaults().groups[itemSource].markerVisible : true
    },
    boardLabelVisible(boardId: number): boolean {
      return boardPrefs.get(boardId) ?? true
    },
    setBoardLabels(boardIds: number[], visible: boolean) {
      if (!enabled || !boardIds.length) return
      const next = parse(read(key, persist))
      const ids = new Set(boardIds)
      // Re-append so the most recently written Board wins the entry cap.
      next.boards = next.boards.filter((entry) => !ids.has(entry.id))
      for (const id of ids) next.boards.push({ id, labelVisible: visible })
      next.boards = next.boards.slice(-MAX_MARKER_VISIBILITY_ENTRIES)
      write(key, persist, next)
    },
    setGroup(name: MarkerSource, kind: VisibilityKind, visible: boolean) {
      if (!enabled) return
      const next = parse(read(key, persist))
      next.groups[name][kind] = visible
      if (kind === 'markerVisible') {
        clearTransient((entry) => entry.source === name)
        for (const item of next.items)
          if (item.source === name) {
            delete item.markerVisible
            delete item.individual
          }
      }
      next.items = next.items.filter((item) => item.markerVisible !== undefined)
      write(key, persist, next)
    },
    /** `individual` marks the write as the row's own ⋮ Show/Hide — the
     *  default. `reveal` is the viewer's programmatic un-hide
     *  (select/focus/Edit): it writes the transient per-image layer so it
     *  never persists and never flags (#2068). Every write on a
     *  `source: 'public'` Marker is transient too — Public & Shared pins are
     *  opt-in per image for every role and never remembered. */
    setItem(
      item: Pick<ApiMarker, 'id' | 'source'>,
      kind: 'markerVisible',
      visible: boolean,
      { individual = true, reveal = false }: { individual?: boolean; reveal?: boolean } = {},
    ) {
      if (!enabled) return
      if (reveal || item.source === 'public') {
        setTransientItem(item, visible, reveal ? undefined : individual || undefined)
        return
      }
      clearTransient((entry) => entry.id === item.id)
      const next = parse(read(key, persist))
      const existing = next.items.find(
        (entry) => entry.id === item.id && entry.source === item.source,
      )
      next.items = next.items.filter((entry) => entry.id !== item.id)
      next.items.push({
        ...existing,
        id: item.id,
        source: item.source,
        [kind]: visible,
        // A reveal write clears any flag a previous ⋮ write left (#2068).
        individual: individual ? true : undefined,
      })
      next.items = next.items.slice(-MAX_MARKER_VISIBILITY_ENTRIES)
      write(key, persist, next)
    },
    setItems(rows: Pick<ApiMarker, 'id' | 'source'>[], kind: 'markerVisible', visible: boolean) {
      if (!enabled || !rows.length) return
      // A Board group can mix sources: public rows take the transient
      // per-image write, the rest persist (#2068).
      const persisted = rows.filter((item) => item.source !== 'public')
      for (const item of rows)
        if (item.source === 'public') setTransientItem(item, visible, undefined)
      if (!persisted.length) return
      const ids = new Set(persisted.map((item) => item.id))
      clearTransient((entry) => ids.has(entry.id))
      const next = parse(read(key, persist))
      const previous = new Map(
        next.items.filter((entry) => ids.has(entry.id)).map((entry) => [entry.id, entry]),
      )
      next.items = next.items.filter((entry) => !ids.has(entry.id))
      for (const item of persisted) {
        const prior = previous.get(item.id)
        next.items.push({
          ...(prior?.source === item.source ? prior : {}),
          // A Board/section write rewrites the row — it is no longer an
          // individual choice (#2068).
          individual: undefined,
          id: item.id,
          source: item.source,
          [kind]: visible,
        })
      }
      next.items = next.items.slice(-MAX_MARKER_VISIBILITY_ENTRIES)
      write(key, persist, next)
    },
    /** True when this Marker's visibility was last written by its own ⋮
     *  menu rather than a Board/section/group write (#2068). */
    isIndividual(item: Pick<ApiMarker, 'id' | 'source'>): boolean {
      const transientEntry = transientItems.get(item.id)
      if (transientEntry && transientEntry.source === item.source)
        return transientEntry.individual === true
      return (
        prefs.items.find((entry) => entry.id === item.id && entry.source === item.source)
          ?.individual === true
      )
    },
  }
}
export type MarkerVisibilityPrefs = ReturnType<typeof useMarkerVisibilityPrefs>
