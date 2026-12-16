import { useState, useCallback, useEffect, useRef, useMemo } from 'react'
import type { ViewportState, OverlayRect } from './components/imageViewerUtils'
import { MAX_SHARE_OVERLAYS } from './components/imageViewerUtils'
import { buildNavHistoryState } from './useNavigationHistory'
import { collectionsPageUrlParam, INVENTORY_PAGE } from './navigation'
import { emitEvent } from './observability'
import { findImageInTree, resolveCategoryPathByLeaf } from './treeUtils'
import { fetchImage, type CollectionDomain } from './api'
import { apiImageToItem, parseCollectionIdParam, parseCollectionItemParam } from './collectionUtils'
import type { Category, ImageItem } from './types'
import { parseBoardLocation } from './boardUtils'

export function copyViewLink(
  url: string,
  onCopied: () => void,
  imageId?: number,
  categoryId?: number,
) {
  const startedAt = performance.now()
  const emitShareEvent = (outcome: 'success' | 'failure') => {
    emitEvent({
      event: 'image.share_selected',
      action: 'share',
      outcome,
      duration_ms: Math.round(performance.now() - startedAt),
      image_id: imageId,
      category_id: categoryId,
    })
  }
  const fallbackCopy = () => {
    // Removing a focused node drops keyboard focus on <body> — remember who
    // had it and hand it back afterwards (devin-review on #2140).
    const restoreTo = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const input = document.createElement('input')
    input.value = url
    document.body.appendChild(input)
    input.select()
    const copied = document.execCommand('copy')
    document.body.removeChild(input)
    if (restoreTo?.isConnected) restoreTo.focus({ preventScroll: true })
    if (copied) {
      onCopied()
      emitShareEvent('success')
      return
    }
    emitShareEvent('failure')
  }
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        onCopied()
        emitShareEvent('success')
      })
      .catch(() => fallbackCopy())
  } else {
    fallbackCopy()
  }
}

interface ParsedShareableUrl {
  boardId?: number | null
  imageId: number | null
  viewport: ViewportState | undefined
  overlays: OverlayRect[] | undefined
  catIds: number[] | null
  /** `?marker={id}` marker link target — select/reveal that marker on the image. */
  markerId: number | null
  /** `?collection={id}` deep link (docs/collections.md); wins over image/cat params. */
  collectionId: number | null
  /** `?item={image_id}` sequence position, only meaningful next to `?collection=`. */
  collectionItemId: number | null
}

/**
 * Parse shareable-link params from the current URL.
 * Extracted as a plain function so it can run synchronously during the
 * first render (via useRef initialisation), eliminating any dependency
 * on React effect execution order.
 */
export function parseShareableUrlParams(): ParsedShareableUrl {
  const params = new URLSearchParams(window.location.search)
  let imageId: number | null = null
  let viewport: ViewportState | undefined
  let overlays: OverlayRect[] | undefined
  let catIds: number[] | null = null
  let markerId: number | null = null

  if (params.get('page') === 'boards' && parseCollectionIdParam(window.location.search) == null) {
    return {
      imageId,
      viewport,
      overlays,
      catIds,
      markerId,
      collectionId: null,
      collectionItemId: null,
      ...parseBoardLocation(window.location.search),
    }
  }

  // A collection link opens the Collections page; `?item=` selects the
  // current image inside a sequence collection. `?cat=` may accompany
  // `?collection=` when the detail was opened from a Browse tile (#1529):
  // it names the Browse scope the back button should restore, so it is
  // still parsed (but `?image=`/`?zoom=` etc. stay ignored).
  const collectionId = parseCollectionIdParam(window.location.search)
  if (collectionId != null) {
    const collectionItemId = parseCollectionItemParam(window.location.search)
    const catStr = params.get('cat')
    if (catStr) {
      const ids = catStr
        .split(',')
        .map(Number)
        .filter((n) => !Number.isNaN(n))
      if (ids.length > 0) {
        catIds = ids
      }
    }
    return { imageId, viewport, overlays, catIds, markerId, collectionId, collectionItemId }
  }

  const imgId = params.get('image')
  if (imgId) {
    const parsedId = Number(imgId)
    if (!Number.isNaN(parsedId)) {
      imageId = parsedId
      const markerParam = params.get('marker')
      if (markerParam) {
        const parsedMarker = Number(markerParam)
        if (Number.isSafeInteger(parsedMarker) && parsedMarker > 0) markerId = parsedMarker
      }
      const z = params.get('zoom')
      const px = params.get('x')
      const py = params.get('y')
      if (z && px && py) {
        const zoom = parseFloat(z)
        const x = parseFloat(px)
        const y = parseFloat(py)
        if (!Number.isNaN(zoom) && !Number.isNaN(x) && !Number.isNaN(y)) {
          const rot = params.get('rotation')
          const rotation = rot ? parseFloat(rot) : undefined
          viewport = {
            zoom,
            x,
            y,
            rotation: rotation && !Number.isNaN(rotation) ? rotation : undefined,
          }
        }
      }
      const parsedOverlays: OverlayRect[] = []
      for (let i = 0; i < MAX_SHARE_OVERLAYS; i++) {
        const ov = params.get(`ov${i}`)
        if (!ov) continue
        const parts = ov.split(',').map(Number)
        if (parts.length === 4 && parts.every((n) => !Number.isNaN(n))) {
          parsedOverlays.push({
            x: parts[0],
            y: parts[1],
            w: parts[2],
            h: parts[3],
          })
        }
      }
      if (parsedOverlays.length > 0) {
        overlays = parsedOverlays
      }
    }
  }
  if (!imgId) {
    const catStr = params.get('cat')
    if (catStr) {
      const ids = catStr
        .split(',')
        .map(Number)
        .filter((n) => !Number.isNaN(n))
      if (ids.length > 0) {
        catIds = ids
      }
    }
  }
  return { imageId, viewport, overlays, catIds, markerId, collectionId, collectionItemId: null }
}

export interface UseShareableImageStateDeps {
  /** Currently selected image — changes trigger URL sync. */
  selectedImage: ImageItem | null
  categories: Category[]
  categoriesLoading: boolean
  uncategorizedImages: ImageItem[]
  /** Reactive load-completion flag — ref-shaped data cannot wake effects. */
  uncategorizedLoaded: boolean
  /** Active page — changes trigger URL sync (non-browse pages write `?page=`). */
  page: string
  /** `collection_homes` flag (#2102): the collections surface's `?page=`
   *  spelling becomes `my-collections` (the internal id stays `collections`). */
  collectionHomesEnabled?: boolean
  inventoryDomain?: CollectionDomain
  /** Written as `?board=` only while `page === 'boards'`. */
  boardId?: number | null
  /**
   * Marker navigated to from Boards or a `?marker=` link — written as
   * `?marker={id}` while its image is open so refresh/back restores the
   * selection and reveals the marker. `navigate` is in-memory only.
   */
  focusedMarker?: { id: number; imageId: number; navigate?: boolean } | null
  /** Current category path — changes trigger URL sync (`?cat=`). */
  path: Category[]
  /**
   * Collection open on the Collections page — written as `?collection={id}`
   * (instead of `?page=collections`) so the link re-opens it on refresh.
   */
  collectionId?: number | null
  /**
   * Current image inside a sequence collection — written as `&item={id}` so
   * the link restores the sequence position (#1416).
   */
  collectionItemId?: number | null
  /**
   * Collection-scoped slot inside a sequence — written as `&slot={id}` alongside
   * `item` so repeated images restore the correct member of this collection.
   */
  collectionSlotId?: number | null
  /**
   * Collection detail opened from a Browse tile (#1529): the URL sync keeps
   * `?cat=` next to `?collection=` so the deep link restores the Browse scope
   * — or `?from=browse` when that scope is the param-less root (#1592).
   */
  collectionFromBrowse?: boolean
  /**
   * Active Collections Type filter — written as `?type=` next to
   * `?page=collections` so the link restores the same filter (#1629).
   * Omit when the filter is `all`.
   */
  collectionTypeFilter?: 'sequence' | 'synchronized'
  setPath: React.Dispatch<React.SetStateAction<Category[]>>
  setSelectedImage: React.Dispatch<React.SetStateAction<ImageItem | null>>
  /**
   * When false, the hook skips all writes to `window.history` /
   * `window.location`:
   *  - the URL sync effect that mirrors page/path/selectedImage/viewport/
   *    overlay state into the query string, and
   *  - the URL-clearing `replaceState` call in the pending image
   *    resolution effect (fired when a shared-link image is not found).
   *
   * Note: pending image and category path resolution still run regardless,
   * because they only mutate hook STATE (selectedImage, path, viewport,
   * overlays) — not the URL. Consumers opting out are expected to still
   * want shared-link state restored into React state on mount.
   *
   * Defaults to true if omitted.
   */
  enableUrlSync?: boolean
}

export interface UseShareableImageStateReturn {
  viewportState: ViewportState | undefined
  setViewportState: React.Dispatch<React.SetStateAction<ViewportState | undefined>>
  overlays: OverlayRect[]
  setOverlays: React.Dispatch<React.SetStateAction<OverlayRect[]>>
  lockEngaged: boolean
  setLockEngaged: React.Dispatch<React.SetStateAction<boolean>>
  snackOpen: boolean
  setSnackOpen: React.Dispatch<React.SetStateAction<boolean>>
  initialViewport: ViewportState | undefined
  initialOverlays: OverlayRect[]
  lockedOverlays: OverlayRect[] | undefined
  hasLockedOverlays: boolean
  handleViewportChange: (state: ViewportState) => void
  handleOverlaysChange: (newOverlays: OverlayRect[]) => void
  copyShareLink: () => void
  clearImage: () => void
  clearPending: () => void
  pendingImageId: React.RefObject<number | null>
  /** Re-seed the pending refs and re-run the resolver — used by popstate
   *  when a traversed-to entry carries an image no local list can see. */
  requestImageResolution: (
    id: number,
    viewport?: ViewportState,
    overlayRects?: OverlayRect[],
  ) => void
}

export function useShareableImageState(
  deps: UseShareableImageStateDeps,
): UseShareableImageStateReturn {
  const {
    selectedImage,
    categories,
    categoriesLoading,
    uncategorizedImages,
    uncategorizedLoaded,
    page,
    collectionHomesEnabled = false,
    inventoryDomain,
    boardId = null,
    focusedMarker = null,
    path,
    collectionId = null,
    collectionItemId = null,
    collectionSlotId = null,
    collectionFromBrowse = false,
    collectionTypeFilter,
    setPath,
    setSelectedImage,
    enableUrlSync = true,
  } = deps

  // Shareable-URL state
  const [viewportState, setViewportState] = useState<ViewportState | undefined>(undefined)
  const [overlays, setOverlays] = useState<OverlayRect[]>([])
  const [lockEngaged, setLockEngaged] = useState(false)
  const [snackOpen, setSnackOpen] = useState(false)

  // Parse URL synchronously during the first render so that pending refs
  // are populated before any effects run.  This removes the implicit
  // dependency on effect execution order between this hook and App.tsx.
  const [initialUrl] = useState(parseShareableUrlParams)
  const pendingImageId = useRef<number | null>(initialUrl.imageId)
  const pendingViewport = useRef<ViewportState | undefined>(initialUrl.viewport)
  const pendingOverlays = useRef<OverlayRect[] | undefined>(initialUrl.overlays)
  const pendingCatIds = useRef<number[] | null>(initialUrl.catIds)
  // Homed images (epic #2091) never appear in the category tree or the
  // Browse-root bucket, so a shared `?image=` link to one misses both
  // resolver sources. Before declaring the link dead, fetch the image
  // directly once — the server gates it exactly like any other open.
  const pendingDirectFetchId = useRef<number | null>(null)
  // History traversal (Back/Forward) can also land on a homed image: the
  // popped `?image=` misses both resolver sources exactly like a fresh
  // share link, so popstate re-seeds the refs through this callback. The
  // nonce re-runs the resolver effect even when no other dep changed, and
  // URL sync keeps holding the popped URL while resolution is in flight.
  const [resolutionNonce, setResolutionNonce] = useState(0)
  const requestImageResolution = useCallback(
    (id: number, viewport?: ViewportState, overlayRects?: OverlayRect[]) => {
      pendingImageId.current = id
      pendingViewport.current = viewport
      pendingOverlays.current = overlayRects
      setResolutionNonce((n) => n + 1)
    },
    [],
  )

  // Once categories are loaded, restore a pending shared-link image
  useEffect(() => {
    if (pendingImageId.current === null || categoriesLoading) return
    const id = pendingImageId.current

    // Check uncategorized images first
    const uncatImg = uncategorizedImages.find((img) => img.id === id)
    if (uncatImg) {
      pendingImageId.current = null
      setSelectedImage(uncatImg)
      setViewportState(pendingViewport.current)
      pendingViewport.current = undefined
      if (pendingOverlays.current) {
        setOverlays(pendingOverlays.current)
        pendingOverlays.current = undefined
      }
      return
    }

    const result = findImageInTree(categories, id)
    if (result) {
      pendingImageId.current = null
      setPath(result.path)
      setSelectedImage(result.image)
      setViewportState(pendingViewport.current)
      pendingViewport.current = undefined
      if (pendingOverlays.current) {
        setOverlays(pendingOverlays.current)
        pendingOverlays.current = undefined
      }
    } else if (uncategorizedLoaded) {
      if (pendingDirectFetchId.current !== id) {
        pendingDirectFetchId.current = id
        void fetchImage(id)
          .then((img) => {
            if (pendingImageId.current !== id) return
            pendingImageId.current = null
            setSelectedImage(apiImageToItem(img))
            setViewportState(pendingViewport.current)
            pendingViewport.current = undefined
            if (pendingOverlays.current) {
              setOverlays(pendingOverlays.current)
              pendingOverlays.current = undefined
            }
          })
          .catch(() => {
            if (pendingImageId.current !== id) return
            // Image doesn't exist or isn't visible to the caller — clear
            // pending state and let URL sync rewrite the entry from the
            // CURRENT view state: a traversed-to entry keeps its restored
            // category and drops only the dead image/viewer params, instead
            // of being flattened to Browse root (devin-review on #2122).
            pendingImageId.current = null
            pendingViewport.current = undefined
            pendingOverlays.current = undefined
            setResolutionNonce((n) => n + 1)
          })
      }
      // Otherwise the direct fetch is in flight (or already settled) and
      // owns the pending state — nothing more to do here.
    }
    // Otherwise keep pendingImageId so we retry on the next data update.
  }, [
    categories,
    uncategorizedImages,
    categoriesLoading,
    uncategorizedLoaded,
    resolutionNonce,
    setSelectedImage,
    setPath,
    enableUrlSync,
  ])

  // Resolve pending category path from URL (when no image param is present)
  useEffect(() => {
    if (pendingCatIds.current === null || categoriesLoading) return
    const ids = pendingCatIds.current
    pendingCatIds.current = null
    const resolved = resolveCategoryPathByLeaf(categories, ids)
    if (resolved.length > 0) {
      setPath(resolved)
    }
  }, [categories, categoriesLoading, setPath])

  // Keep URL search params in sync with the current view.
  // Skipped when enableUrlSync is false so consumers that only need the
  // state/memos without URL side-effects can opt out.
  useEffect(() => {
    if (!enableUrlSync) return
    // Don't overwrite URL while a shared-link image is still pending resolution
    if (pendingImageId.current !== null) return
    const params = new URLSearchParams()
    if (page === 'collections' && collectionId != null) {
      // A collection detail opened from Browse keeps `?cat=` so the link
      // restores the Browse scope behind it (#1529); the param-less root
      // scope is marked `?from=browse` instead so reloads and copied links
      // keep the return path (#1592).
      if (collectionFromBrowse) {
        if (path.length > 0) {
          params.set('cat', path.map((c) => c.id).join(','))
        } else {
          params.set('from', 'browse')
        }
      }
      params.set('collection', String(collectionId))
      if (collectionSlotId != null) params.set('slot', String(collectionSlotId))
      if (collectionItemId != null) params.set('item', String(collectionItemId))
    } else if (page !== 'browse') {
      params.set(
        'page',
        page === 'collections' ? collectionsPageUrlParam(collectionHomesEnabled === true) : page,
      )
      if (page === 'boards' && boardId != null) {
        params.set('board', String(boardId))
      }
      if (page === 'collections' && collectionTypeFilter != null) {
        params.set('type', collectionTypeFilter)
      }
      // The guide page owns a ?doc= sub-param — preserve it so refreshes and
      // shared links keep the current document.
      const doc = new URLSearchParams(window.location.search).get('doc')
      if (doc) params.set('doc', doc)
    } else {
      if (path.length > 0) {
        params.set('cat', path.map((c) => c.id).join(','))
      }
      if (selectedImage) {
        params.set('image', String(selectedImage.id))
        if (focusedMarker && focusedMarker.imageId === selectedImage.id) {
          params.set('marker', String(focusedMarker.id))
        }
        if (viewportState) {
          params.set('zoom', viewportState.zoom.toFixed(4))
          params.set('x', viewportState.x.toFixed(6))
          params.set('y', viewportState.y.toFixed(6))
          if (viewportState.rotation) {
            params.set('rotation', viewportState.rotation.toFixed(1))
          }
        }
        // Serialize overlay rectangles (up to MAX_SHARE_OVERLAYS)
        for (let i = 0; i < Math.min(overlays.length, MAX_SHARE_OVERLAYS); i++) {
          const r = overlays[i]
          params.set(`ov${i}`, [r.x, r.y, r.w, r.h].map((n) => n.toPrecision(8)).join(','))
        }
      }
    }
    // Preserve the return destination through detail/sequence history,
    // never the administrator's in-memory opt-in.
    if (inventoryDomain) {
      params.set('page', INVENTORY_PAGE)
      params.set('domain', inventoryDomain)
      if (collectionTypeFilter) params.set('type', collectionTypeFilter)
    }
    const qs = params.toString()
    const newUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname
    window.history.replaceState(
      buildNavHistoryState(
        inventoryDomain ? INVENTORY_PAGE : page,
        path.map((c) => c.id),
        selectedImage?.id ?? null,
        undefined,
        // Preserve the Browse-origin marker on `?collection=` entries — for a
        // root-scope origin `?cat=` is absent, so history.state is the only
        // carrier left after this replaceState (#1529).
        page === 'collections' && collectionId != null ? collectionFromBrowse : undefined,
        page === 'boards' ? { boardId } : undefined,
      ),
      '',
      newUrl,
    )
  }, [
    enableUrlSync,
    page,
    inventoryDomain,
    collectionHomesEnabled,
    path,
    selectedImage,
    viewportState,
    overlays,
    collectionId,
    collectionItemId,
    collectionSlotId,
    collectionFromBrowse,
    collectionTypeFilter,
    boardId,
    focusedMarker,
    // Re-run after a resolution request settles so a failed direct fetch
    // rewrites the entry from the restored view state.
    resolutionNonce,
  ])

  const handleViewportChange = useCallback((state: ViewportState) => {
    setViewportState(state)
  }, [])

  const handleOverlaysChange = useCallback((newOverlays: OverlayRect[]) => {
    setOverlays(newOverlays)
  }, [])

  // Memoize initialViewport so it stays referentially stable per image.
  // Keyed on image ID so metadata-only updates (e.g. measurement settings)
  // do not reset the viewport and re-create the OSD viewer.
  const initialViewport = useMemo(() => viewportState, [selectedImage?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Derive locked overlays from the selected image's metadata.
  // Validates each entry has numeric x, y, w, h to guard against malformed JSONB data.
  const lockedOverlays = useMemo((): OverlayRect[] | undefined => {
    const meta = selectedImage?.metadataExtra
    if (!meta) return undefined
    const locked = meta.locked_overlays
    if (!Array.isArray(locked) || locked.length === 0) return undefined
    const valid = locked.filter(
      (entry): entry is OverlayRect =>
        entry != null &&
        typeof entry === 'object' &&
        typeof (entry as Record<string, unknown>).x === 'number' &&
        typeof (entry as Record<string, unknown>).y === 'number' &&
        typeof (entry as Record<string, unknown>).w === 'number' &&
        typeof (entry as Record<string, unknown>).h === 'number',
    )
    return valid.length > 0 ? valid : undefined
  }, [selectedImage])

  const hasLockedOverlays = lockedOverlays !== undefined && lockedOverlays.length > 0

  // Auto-engage lock when the image or its persisted-overlay status changes.
  const [prevLockImageId, setPrevLockImageId] = useState<number | null>(null)
  const [prevHasLockedOverlays, setPrevHasLockedOverlays] = useState<boolean | null>(null)
  const lockImageId = selectedImage?.id ?? null
  if (lockImageId !== prevLockImageId || hasLockedOverlays !== prevHasLockedOverlays) {
    setPrevLockImageId(lockImageId)
    setPrevHasLockedOverlays(hasLockedOverlays)
    setLockEngaged(hasLockedOverlays)
  }

  // Memoize initialOverlays: use locked overlays on initial load if no URL overlays.
  // Keyed on image ID so metadata-only updates do not re-create the viewer.
  const initialOverlays = useMemo(() => {
    if (lockedOverlays && lockedOverlays.length > 0 && overlays.length === 0) {
      return lockedOverlays
    }
    return overlays
  }, [selectedImage?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const copyShareLink = useCallback(() => {
    copyViewLink(
      window.location.href,
      () => setSnackOpen(true),
      selectedImage?.id,
      selectedImage?.categoryId ?? undefined,
    )
  }, [selectedImage?.categoryId, selectedImage?.id])

  const clearImage = useCallback(() => {
    setSelectedImage(null)
    setViewportState(undefined)
    setOverlays([])
  }, [setSelectedImage])

  const clearPending = useCallback(() => {
    pendingImageId.current = null
    pendingViewport.current = undefined
    pendingOverlays.current = undefined
    pendingCatIds.current = null
    pendingDirectFetchId.current = null
  }, [])

  return {
    viewportState,
    setViewportState,
    overlays,
    setOverlays,
    lockEngaged,
    setLockEngaged,
    snackOpen,
    setSnackOpen,
    initialViewport,
    initialOverlays,
    lockedOverlays,
    hasLockedOverlays,
    handleViewportChange,
    handleOverlaysChange,
    copyShareLink,
    clearImage,
    clearPending,
    pendingImageId,
    requestImageResolution,
  }
}
