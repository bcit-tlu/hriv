import { useCallback, useEffect, useRef } from 'react'
import { parseBoardLocation } from './boardUtils'

/** Navigation state stored in `history.state` for back/forward support. */
export interface NavHistoryState {
  _hriv: true
  page: string
  catIds: number[]
  imageId: number | null
  boardId?: number | null
  /**
   * `?collection=` entries opened from a Browse tile (#1529): "back" from
   * the detail returns to Browse (restoring `catIds`) rather than the
   * Collections list. Absent/false on entries from the Collections tab.
   */
  collectionFromBrowse?: boolean
  /** Position assigned to app-owned history entries for guarded traversal. */
  historyIndex?: number
  /** Identifies entries whose numeric positions belong to the same history segment. */
  historyKey?: string
}

const historySessionId = `${Date.now().toString(36)}-${window.crypto
  .getRandomValues(new Uint32Array(1))[0]
  .toString(36)}`
let historyGeneration = 0

function currentHistoryKey(): string {
  return `${historySessionId}:${historyGeneration}`
}

function startHistoryGeneration(): string {
  historyGeneration += 1
  return currentHistoryKey()
}

function historyIndexOf(state: unknown): number | undefined {
  if (state == null || typeof state !== 'object') return undefined
  const record = state as Record<string, unknown>
  if (record.historyKey !== currentHistoryKey()) return undefined
  const value = record.historyIndex
  return typeof value === 'number' ? value : undefined
}

function isNavState(s: unknown): s is NavHistoryState {
  if (s == null || typeof s !== 'object') return false
  const o = s as Record<string, unknown>
  return (
    o._hriv === true &&
    typeof o.page === 'string' &&
    Array.isArray(o.catIds) &&
    (o.imageId === null || typeof o.imageId === 'number')
  )
}

/** Build a NavHistoryState object (for use with `replaceState`). */
export function buildNavHistoryState(
  page: string,
  catIds: number[],
  imageId: number | null,
  historyIndex = historyIndexOf(window.history.state) ?? 0,
  collectionFromBrowse?: boolean,
  boardLocation?: { boardId: number | null },
): NavHistoryState {
  return {
    _hriv: true,
    page,
    catIds,
    imageId,
    collectionFromBrowse,
    ...boardLocation,
    historyIndex,
    historyKey: currentHistoryKey(),
  }
}

export interface NavigationTraversal {
  fromIndex: number
  toIndex?: number
  /**
   * Popped `?collection=` entry was opened from a Browse tile (#1529) —
   * present only when true so existing traversal comparisons stay equal.
   */
  collectionFromBrowse?: boolean
}

interface HistoryEntrySnapshot {
  state: unknown
  url: string
}

function currentUrl(): string {
  return `${window.location.pathname}${window.location.search}${window.location.hash}`
}

/**
 * Listen for `popstate` (back/forward) and provide `pushNavState` for
 * pushing new history entries on user-initiated navigation.
 */
export function useNavigationHistory(
  onPopState: (
    page: string,
    catIds: number[],
    imageId: number | null,
    traversal?: NavigationTraversal,
  ) => boolean | void,
  enableHistorySync = true,
  /**
   * Maps the internal page id to its written `?page=` spelling (#2102):
   * the collections surface is spelled `my-collections` once collection
   * homes replace the tab with the app-bar icon. `history.state.page`
   * always keeps the internal id, so popstate handling is unchanged.
   */
  urlPageParam?: (page: string) => string,
) {
  const callbackRef = useRef(onPopState)
  const currentIndexRef = useRef(historyIndexOf(window.history.state) ?? 0)
  const restoringIndexRef = useRef<number | null>(null)
  const replayingIndexRef = useRef<number | null>(null)
  const currentEntryRef = useRef<HistoryEntrySnapshot>({
    state: window.history.state,
    url: currentUrl(),
  })
  const pendingLegacyEntryRef = useRef(false)
  const replayingLegacyEntryRef = useRef(false)
  useEffect(() => {
    callbackRef.current = onPopState
    currentEntryRef.current = {
      state: window.history.state,
      url: currentUrl(),
    }
  })

  useEffect(() => {
    if (!enableHistorySync) return
    const handler = (event: PopStateEvent) => {
      const state = isNavState(event.state) ? event.state : null
      const targetIndex = historyIndexOf(state)

      if (targetIndex === restoringIndexRef.current) {
        currentIndexRef.current = targetIndex
        restoringIndexRef.current = null
        currentEntryRef.current = {
          state: event.state,
          url: currentUrl(),
        }
        return
      }

      const page = state?.page ?? 'browse'
      const catIds = state?.catIds ?? []
      const imageId = state?.imageId ?? null
      const collectionFromBrowse = state?.collectionFromBrowse === true
      const fromIndex = currentIndexRef.current
      const traversal: NavigationTraversal =
        targetIndex === undefined ? { fromIndex } : { fromIndex, toIndex: targetIndex }
      if (collectionFromBrowse) traversal.collectionFromBrowse = true

      if (replayingLegacyEntryRef.current) {
        const migratedIndex = fromIndex - 1
        const migratedState: NavHistoryState = state
          ? {
              ...state,
              historyIndex: migratedIndex,
              historyKey: currentHistoryKey(),
            }
          : buildNavHistoryState(page, catIds, imageId, migratedIndex)
        window.history.replaceState(migratedState, '', currentUrl())
        currentIndexRef.current = migratedIndex
        currentEntryRef.current = {
          state: migratedState,
          url: currentUrl(),
        }
        replayingLegacyEntryRef.current = false
        callbackRef.current(page, catIds, imageId, {
          fromIndex,
          toIndex: migratedIndex,
        })
        return
      }

      if (targetIndex === replayingIndexRef.current) {
        currentIndexRef.current = targetIndex
        replayingIndexRef.current = null
        currentEntryRef.current = {
          state: event.state,
          url: currentUrl(),
        }
        callbackRef.current(page, catIds, imageId, traversal!)
        return
      }

      const accepted = callbackRef.current(page, catIds, imageId, traversal)
      if (accepted === false && targetIndex !== undefined && targetIndex !== fromIndex) {
        restoringIndexRef.current = fromIndex
        window.history.go(fromIndex - targetIndex)
        return
      }
      if (accepted === false && targetIndex === undefined) {
        // A legacy entry has no trustworthy offset. Preserve it at the current
        // cursor and push the displayed editor immediately after it, avoiding
        // any direction probe that could cross into another document.
        const currentEntry = currentEntryRef.current
        const restoredIndex = 1
        const historyKey = startHistoryGeneration()
        const restoredState = isNavState(currentEntry.state)
          ? {
              ...currentEntry.state,
              historyIndex: restoredIndex,
              historyKey,
            }
          : currentEntry.state
        window.history.pushState(restoredState, '', currentEntry.url)
        currentIndexRef.current = restoredIndex
        currentEntryRef.current = {
          state: restoredState,
          url: currentEntry.url,
        }
        pendingLegacyEntryRef.current = true
        return
      }

      if (targetIndex !== undefined) {
        currentIndexRef.current = targetIndex
      } else if (state) {
        const historyKey = pendingLegacyEntryRef.current
          ? currentHistoryKey()
          : startHistoryGeneration()
        const migratedState: NavHistoryState = {
          ...state,
          historyIndex: 0,
          historyKey,
        }
        pendingLegacyEntryRef.current = false
        window.history.replaceState(migratedState, '', currentUrl())
        currentIndexRef.current = 0
        currentEntryRef.current = {
          state: migratedState,
          url: currentUrl(),
        }
        return
      } else {
        startHistoryGeneration()
        const migratedState = buildNavHistoryState(page, catIds, imageId, 0)
        window.history.replaceState(migratedState, '', currentUrl())
        currentIndexRef.current = 0
        currentEntryRef.current = {
          state: migratedState,
          url: currentUrl(),
        }
        return
      }
    }
    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [enableHistorySync])

  /**
   * Push a history entry. `catIds` and `imageId` are only meaningful
   * for the "browse" page — they are stored in state but omitted from
   * the URL for other pages, except that a `?collection=` entry opened
   * from Browse (#1529) also writes `?cat=` so the deep link restores
   * the Browse location behind the detail view — or `?from=browse` when
   * that location is the param-less root (#1592).
   */
  const writeNavState = useCallback(
    (
      page: string,
      catIds: number[] = [],
      imageId: number | null = null,
      extraParams?: Record<string, string>,
      opts?: { collectionFromBrowse?: boolean },
      replace?: boolean,
    ) => {
      if (!enableHistorySync) return
      const historyIndex = replace ? currentIndexRef.current : currentIndexRef.current + 1
      const state = buildNavHistoryState(
        page,
        catIds,
        imageId,
        historyIndex,
        opts?.collectionFromBrowse,
        page === 'boards'
          ? parseBoardLocation('?' + new URLSearchParams({ page, ...extraParams }).toString())
          : undefined,
      )
      const params = new URLSearchParams()
      if (extraParams?.collection != null) {
        // `?collection={id}` alone identifies the Collections page (see
        // parseShareableUrlParams); `?cat=` rides along when the detail was
        // opened from a Browse tile so the deep link restores that scope.
        // The root scope has no `?cat=` — `?from=browse` marks it instead
        // so a reload or copied link keeps the Browse return path (#1592).
        if (opts?.collectionFromBrowse) {
          if (catIds.length > 0) {
            params.set('cat', catIds.join(','))
          } else {
            params.set('from', 'browse')
          }
        }
      } else if (page !== 'browse') {
        params.set('page', urlPageParam ? urlPageParam(page) : page)
      } else {
        if (catIds.length > 0) params.set('cat', catIds.join(','))
        if (imageId != null) params.set('image', String(imageId))
      }
      if (extraParams) {
        for (const [key, value] of Object.entries(extraParams)) params.set(key, value)
      }
      const qs = params.toString()
      const url = qs ? `${window.location.pathname}?${qs}` : window.location.pathname
      if (replace) {
        window.history.replaceState(state, '', url)
      } else {
        window.history.pushState(state, '', url)
      }
      currentIndexRef.current = historyIndex
      currentEntryRef.current = { state, url }
      pendingLegacyEntryRef.current = false
    },
    [enableHistorySync, urlPageParam],
  )

  const pushNavState = useCallback(
    (
      page: string,
      catIds: number[] = [],
      imageId: number | null = null,
      extraParams?: Record<string, string>,
      opts?: { collectionFromBrowse?: boolean },
    ) => writeNavState(page, catIds, imageId, extraParams, opts),
    [writeNavState],
  )

  /**
   * Rewrite the current entry in place — for navigation forced by the
   * destruction of the object the current entry points at (e.g. the open
   * collection was converted or deleted). Pushing would leave the dead
   * entry immediately behind, so browser Back would reopen it (#2123).
   */
  const replaceNavState = useCallback(
    (
      page: string,
      catIds: number[] = [],
      imageId: number | null = null,
      extraParams?: Record<string, string>,
      opts?: { collectionFromBrowse?: boolean },
    ) => writeNavState(page, catIds, imageId, extraParams, opts, true),
    [writeNavState],
  )

  const replayPopState = useCallback(
    (historyIndex?: number) => {
      if (!enableHistorySync) return
      const fromIndex = currentIndexRef.current
      if (historyIndex === undefined) {
        if (!pendingLegacyEntryRef.current) return
        pendingLegacyEntryRef.current = false
        replayingLegacyEntryRef.current = true
        // The guarded legacy destination is now known to be exactly one entry back.
        window.history.back()
        return
      }
      if (historyIndex === fromIndex) return
      replayingIndexRef.current = historyIndex
      window.history.go(historyIndex - fromIndex)
    },
    [enableHistorySync],
  )

  return { pushNavState, replaceNavState, replayPopState }
}
