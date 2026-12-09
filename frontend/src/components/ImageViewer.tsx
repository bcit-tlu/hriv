import { useEffect, useEffectEvent, useRef, useCallback, useState, useContext, useId } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import OpenSeadragon from 'openseadragon'
import Box from '@mui/material/Box'
import Alert from '@mui/material/Alert'
import Button from '@mui/material/Button'
import Snackbar from '@mui/material/Snackbar'
import { copyViewLink } from '../useShareableImageState'
import { AuthContext } from '../authContextValue'
import type { ApiMarker, MarkerView } from '../types'
import { useImageMarkers } from '../useImageMarkers'
import { adjustMarkerPixelForFlip, navigateToMarker, navigateToView } from '../markerViewport'
import { useMarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'
import { buildDrawerGroups, buildPlaybackQueue } from '../markerDrawerGroups'
import MarkerPlaybackBar from './MarkerPlaybackBar'
import { usePinnedDrawerState } from '../usePinnedDrawerState'
import ViewerSidePanel, { ViewerPanelToggle } from './ViewerSidePanel'
import { useViewerPanelState } from '../useViewerPanelState'
import useMediaQuery from '@mui/material/useMediaQuery'
import ImageMarkersDrawer, { ImageMarkersTrigger, ImageMarkersList } from './ImageMarkersDrawer'
import { undoItems } from './boardDndUtils'
import MarkerFormDialog, { MarkerDeleteDialog } from './MarkerFormDialog'
import MarkersLayer from './MarkersLayer'
import MarkerEditDock from './MarkerEditDock'
import { useTheme } from '@mui/material/styles'
import type { ResponsiveStyleValue } from '@mui/system'
import {
  emitEvent,
  emitEventNow,
  emitFrontendError,
  emitFrontendPerformance,
} from '../observability'
import {
  ApiError,
  deleteMarker,
  fetchMarker,
  reorderImageMarkers,
  setMarkerFavourite,
  userMessage,
  type ApiImage,
} from '../api'
import { isTileTokenAuthorizationFailure, renewImageRecord } from '../tileTokenRenewal'
import CanvasOverlay from './CanvasOverlay'
import type { CanvasAnnotation } from './CanvasOverlay'
import SelectionCountLayer from './SelectionCountLayer'
import {
  createPresentationLayer,
  inkStrokeAlpha,
  strokePathD,
  trailAlpha,
  INK_FADE_START_MS,
  INK_MIN_POINT_PX,
  LASER_CORE_RADIUS,
  LASER_TRAIL_MS,
  LASER_TRAIL_POINTS,
  MAX_INK_STROKES,
  type InkStroke,
  type PresentationLayer,
  type PresentationTool,
} from './presentationTools'
import { getPresentationColors } from '../theme'
import {
  formatMeasurement,
  createMeasurementLabel,
  computeMagnification,
  createPinchRotationTracker,
  MAX_SHARE_OVERLAYS,
  type ViewportState,
  type MeasurementConfig,
  type OverlayRect,
} from './imageViewerUtils'

let pendingFullScreenHandoff: string | number | null = null
// True when the pending handoff is OSD's full-page fallback rather than
// browser fullscreen (no element fullscreen, e.g. iPhone Safari) — #1841.
let pendingHandoffIsFallback = false

// Every mounted viewer's root element — the toolbar keyboard shortcuts use
// it to decide which of several viewers (e.g. collection panes) owns a key.
const mountedViewerElements = new Set<HTMLElement>()

// OSD starts asynchronous tile-source work during construction but does not
// cancel every continuation when it is destroyed. React Strict Mode's
// development-only effect replay can therefore let a discarded viewer create a
// TiledImage after its drawer has been destroyed, producing a false assertion.
// Delay construction until after that replay; production and test mounts stay
// synchronous.
const deferViewerInitializationForStrictMode =
  import.meta.env.DEV && import.meta.env.MODE !== 'test'

const isViewportAtHome = (viewer: OpenSeadragon.Viewer) => {
  const { viewport } = viewer
  const homeZoom = viewport.getHomeZoom()
  const homeBounds = viewport.getHomeBounds()
  if (!Number.isFinite(homeZoom) || homeZoom <= 0 || homeBounds.width <= 0) return false

  const homeCenter = homeBounds.getCenter()
  const center = viewport.getCenter(false)
  const rotation = ((viewport.getRotation(false) % 360) + 360) % 360
  const rotationDistance = Math.min(rotation, 360 - rotation)
  const centerTolerance = homeBounds.width * 1e-3
  return (
    Math.abs(viewport.getZoom(false) - homeZoom) <= homeZoom * 1e-3 &&
    Math.abs(center.x - homeCenter.x) <= centerTolerance &&
    Math.abs(center.y - homeCenter.y) <= centerTolerance &&
    rotationDistance <= 1e-3 &&
    !viewport.getFlip()
  )
}

interface ImageViewerProps {
  markersEnabled?: boolean
  onMarkersDrawerOpenChange?: (open: boolean) => void
  /** Opens the Board dialog for a drawer group heading; carries this
   * viewer's container so the dialog stays visible in full-page mode. */
  onOpenBoard?: (boardId: number, container?: HTMLElement | null) => void
  /**
   * Marker an external flow wants selected and revealed (e.g. a Boards &
   * Markers list click or a `?marker=` link). A fresh object re-triggers the
   * focus even for the same marker id. `navigate` re-centres on the marker's
   * saved view — omitted when an explicit shared viewport should win.
   */
  markerFocus?: {
    id: number
    imageId: number
    navigate?: boolean
    viewport?: ViewportState
    /** Record supplied by a caller that already loaded it — skips the fetch. */
    marker?: ApiMarker
  } | null
  /** Bumped when Marker/Board data mutates elsewhere (in-place Board dialog) — reloads markers. */
  markersReloadSignal?: number
  tileSources: OpenSeadragon.TileSourceOptions | string
  /** Id of the image being viewed; emitted as a structured telemetry field. */
  imageId?: number
  /** Id of the image's category; emitted as a structured telemetry field. */
  categoryId?: number
  fullScreenHandoffKey?: string | number
  height?: ResponsiveStyleValue<string | number>
  initialViewport?: ViewportState
  onViewportChange?: (state: ViewportState) => void
  measurement?: MeasurementConfig
  /** Overlay rectangles to restore (e.g. from a share link) */
  initialOverlays?: OverlayRect[]
  /** Called whenever the set of overlay rectangles changes */
  onOverlaysChange?: (overlays: OverlayRect[]) => void
  /** Whether the current user can edit content (admin/instructor) */
  canEditContent?: boolean
  /** Whether overlays are currently locked (persisted to image metadata) */
  overlaysLocked?: boolean
  /** Called when the user locks overlays — parent should persist to metadata */
  onLockOverlays?: (overlays: OverlayRect[]) => void
  /** Called when the user unlocks overlays — parent should remove from metadata */
  onUnlockOverlays?: () => void
  /** Called when overlays are cleared — parent should remove locked_overlays from metadata */
  onClearOverlays?: () => void
  /** Canvas annotations (shapes, text, links) persisted in image metadata */
  canvasAnnotations?: CanvasAnnotation[]
  /** Called when canvas annotations change — parent should persist to metadata */
  onCanvasAnnotationsChange?: (annotations: CanvasAnnotation[]) => void
  /** Persist the exact canvas annotation snapshot and return success. */
  onSaveCanvasAnnotations?: (annotations: CanvasAnnotation[]) => Promise<boolean>
  /** Whether the current canvas edit draft has unsaved changes. */
  canvasDraftDirty?: boolean
  /** Notified when canvas edit mode changes (so parent can disable conflicting UI) */
  onCanvasEditModeChange?: (active: boolean) => void
  /** Notified when the viewer re-fetches an image record with fresh tile URLs. */
  onTileSourceRenewed?: (image: ApiImage) => void
  /** Surface unrecoverable viewer errors through the app's existing error UI. */
  onError?: (message: string) => void
  /**
   * Receives the OpenSeadragon instance once mounted (and `null` before
   * destroy) so parents like the synchronized collection viewer can attach
   * raw `viewport-change` handlers and drive the viewport imperatively.
   */
  onViewerReady?: (viewer: OpenSeadragon.Viewer | null) => void
  /** Extra UI portaled into the OSD container (`viewer.container`) so it stays visible in OSD full-page mode. */
  viewportOverlay?: ReactNode
  /** False for Synchronized panes, which retain their independent legacy drawers. */
  viewerPanel?: boolean
  /** Offer the tabbed side panel even without the markers feature — the
   *  sequence viewer uses it for Links / Image details. */
  sidePanelEnabled?: boolean
  /** localStorage namespace for the panel's open/pinned/tab prefs —
   *  surfaces that should not share the image viewer's state pass their own. */
  panelDrawerName?: string
  /** Metadata rendered lazily when the feature-on panel selects Details. */
  sidePanelDetails?: ReactNode
  /** Right-aligned content in the Details tab's header row (e.g. Open). */
  sidePanelDetailsActions?: ReactNode
  /** Edit-details affordance beside the Details heading — curator-only at
   *  the call site; absent for read-only viewers. */
  onSidePanelEditDetails?: () => void
  /** Extra actions rendered in the Links tab under Share View. */
  sidePanelLinks?: ReactNode
  /** Extra caption under the Links tab's extra actions (e.g. what the
   *  Graph View action does). */
  sidePanelLinksHint?: ReactNode
  /** Membership list at the bottom of the Links tab (e.g. the collections
   *  the viewed image belongs to). */
  sidePanelLinksMembership?: ReactNode
  onShareView?: () => void
  /** Reports the reserved desktop width; closed panels and xs overlays report zero. */
  onViewerPanelWidthChange?: (width: number) => void
  /**
   * UI portaled into a top-right OSD control so it fades with the toolbar
   * (OSD `autoFade`) and also survives full-page mode.
   */
  viewportControl?: ReactNode
  /** UI portaled into a top-left OSD control — same lifecycle as
   *  `viewportControl`, opposite corner. */
  viewportControlLeft?: ReactNode
  /** Inset the viewport's top edge this many px — e.g. the sequence
   *  filmstrip's height in OSD full-page, so the image area and the corner
   *  docks start below the band instead of painting under it. */
  viewportTopInset?: number
}

interface DragState {
  overlayElement: HTMLDivElement
  startPos: OpenSeadragon.Point
  widthLabel: HTMLDivElement
  heightLabel: HTMLDivElement
}

export default function ImageViewer({
  markersEnabled = false,
  onMarkersDrawerOpenChange,
  onOpenBoard,
  markerFocus,
  markersReloadSignal,
  tileSources,
  imageId,
  categoryId,
  fullScreenHandoffKey,
  height = '70vh',
  initialViewport,
  onViewportChange,
  measurement,
  initialOverlays,
  onOverlaysChange,
  canEditContent = false,
  overlaysLocked = false,
  onLockOverlays,
  onUnlockOverlays,
  onClearOverlays,
  canvasAnnotations,
  onCanvasAnnotationsChange,
  onSaveCanvasAnnotations,
  canvasDraftDirty = false,
  onCanvasEditModeChange,
  onTileSourceRenewed,
  onError,
  onViewerReady,
  viewportOverlay,
  viewportControl,
  viewportControlLeft,
  viewerPanel = true,
  sidePanelEnabled = false,
  panelDrawerName = 'viewer-panel',
  sidePanelDetails,
  sidePanelDetailsActions,
  onSidePanelEditDetails,
  sidePanelLinks,
  sidePanelLinksHint,
  sidePanelLinksMembership,
  onShareView,
  onViewerPanelWidthChange,
  viewportTopInset = 0,
}: ImageViewerProps) {
  const auth = useContext(AuthContext)
  const [shareCopied, setShareCopied] = useState(false)
  const shareOverlaysRef = useRef<OverlayRect[]>(initialOverlays ?? [])
  const markers = useImageMarkers(imageId, markersEnabled)
  const visibilityPrefs = useMarkerVisibilityPrefs(
    auth?.currentUser?.id,
    markersEnabled,
    imageId ?? undefined,
  )
  const drawerId = useId()
  const panelEnabled = viewerPanel && imageId != null && (markersEnabled || sidePanelEnabled)
  const panelState = useViewerPanelState(auth?.currentUser?.id, panelEnabled, panelDrawerName)
  // Stable presence flag — the mount effect creates the top-left OSD control
  // once; the ReactNode itself portals in per render.
  const hasViewportLeftControl = viewportControlLeft != null
  const drawerIdentity = `${auth?.currentUser?.id ?? 'session'}:${imageId}`
  const drawerState = usePinnedDrawerState(
    auth?.currentUser?.id != null ? String(auth.currentUser.id) : 'anonymous',
    'markers-drawer',
    markersEnabled && !viewerPanel,
  )
  const [drawerFor, setDrawerFor] = useState<string | null>(null)
  // Saving a Marker no longer opens the markers surface — an orange dot badges
  // its trigger (and the Markers tab while the panel sits on another tab) until
  // the list is seen. Keyed to the image identity like `drawerFor`; cleared in
  // the handlers that reveal the list rather than an effect.
  const [badgeFor, setBadgeFor] = useState<string | null>(null)
  const setMarkersDrawerOpen = (open: boolean) => {
    drawerState.setOpen(open)
    if (open) setBadgeFor(null)
    setDrawerFor(open ? drawerIdentity : null)
  }
  const markersBadge = badgeFor === drawerIdentity
  const markersTriggerRef = useRef<HTMLButtonElement>(null)
  const [leftControlWrapper, setLeftControlWrapper] = useState<HTMLDivElement | null>(null)
  const [markerDraft, setMarkerDraft] = useState<{ imageId: number; view: MarkerView } | null>(null)
  const [editingMarker, setEditingMarker] = useState<ApiMarker | null>(null)
  const [selectedMarkerId, setSelectedMarkerId] = useState<number | null>(null)
  const [focusMarkerId, setFocusMarkerId] = useState<number | null>(null)
  // The callout card opens only on intent (#2068): a pin or drawer-row click,
  // a new Marker, a deep link — never on hover, selection or zoom level.
  const [openCardId, setOpenCardId] = useState<number | null>(null)
  // A card closed only because its Marker lost pin/label visibility is
  // suspended, not forgotten — showing it again restores the card unless a
  // press, pan/zoom, Escape or another card happened in between (#2068,
  // operator ruling 2026-12-08).
  const [suspendedCardId, setSuspendedCardId] = useState<number | null>(null)
  // The last card that survived to a committed render — only a card that was
  // actually displayed may suspend, not one reaped on the render that opened
  // it (e.g. a row press while its labels were already off).
  const [cardShownId, setCardShownId] = useState<number | null>(null)
  // OSD full-page is presenter mode (#2068): callout cards hide their Edit
  // pencil. Synced from the viewer's 'full-page' handler.
  const [fullPage, setFullPage] = useState(false)
  const [favouriteBusyId, setFavouriteBusyId] = useState<number | null>(null)
  const [favouriteError, setFavouriteError] = useState<string | null>(null)
  // Starred-only filter (#2067) — session state, not persisted. Applies to
  // both the canvas pins and the drawer/panel list.
  const [starredOnly, setStarredOnly] = useState(false)
  const starredCount = markers.items.reduce(
    (count, item) => count + (item.favourite === true ? 1 : 0),
    0,
  )
  // Render-phase reset: nothing left to filter by (unstarred the last one,
  // or switched to an image with none).
  if (starredOnly && starredCount === 0) setStarredOnly(false)
  // "Something is hidden" cues on the Markers triggers (#2068): a pin
  // hidden beyond its stock per-source default (Public & Shared
  // default-hidden doesn't count) or a visible pin whose labels are off
  // reads red; Starred only alone reads marker blue. This image's markers
  // only; the draft is excluded. Amber wins while a new marker is unseen —
  // the Badge resolves the precedence.
  const markersHiddenActive = markers.items.some((item) => {
    const vis = visibilityPrefs.visibilityFor(item)
    return (
      (vis.markerVisible === false && visibilityPrefs.defaultMarkerVisible(item.source)) ||
      (vis.markerVisible !== false && vis.labelVisible === false)
    )
  })
  const [draftTitle, setDraftTitle] = useState('New Marker')
  const [deletingMarker, setDeletingMarker] = useState<ApiMarker | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteConflict, setDeleteConflict] = useState(false)
  // Drawer reorder write error (#2040) — surfaced on the drawer's error row.
  const [markerOrderError, setMarkerOrderError] = useState<string | null>(null)
  const [markerOrderSaved, setMarkerOrderSaved] = useState<{
    imageId: number
    undo: { marker_id: number; version: number }[] | null
  } | null>(null)
  const cancelMarkerDraft = useEffectEvent(() => {
    if (!markerDraft || markerDraft.imageId !== imageId) return false
    setMarkerDraft(null)
    return true
  })
  const placeMarker = useEffectEvent((view: MarkerView) => {
    if (imageId == null || !markersEnabled) return
    if (editingMarker) return false
    if (markerDraft?.imageId === imageId) return
    setEditingMarker(null)
    setFocusMarkerId(null)
    setDraftTitle('New Marker')
    setMarkerDraft({ imageId, view })
    if (panelEnabled && panelState.open) {
      panelState.setTab('markers')
      setBadgeFor(null)
    }
    return true
  })
  const containerRef = useRef<HTMLDivElement>(null)
  const viewerRef = useRef<OpenSeadragon.Viewer | null>(null)
  const theme = useTheme()
  const [canvasEditMode, setCanvasEditMode] = useState(false)
  const mobilePanel = useMediaQuery(theme.breakpoints.down('sm'))
  const panelOpen = panelEnabled && panelState.open
  const markersDrawerOpen =
    markersEnabled &&
    !viewerPanel &&
    imageId != null &&
    drawerState.open &&
    (drawerState.pinned || drawerFor === drawerIdentity) &&
    !canvasEditMode
  const markersListVisible = panelEnabled
    ? panelOpen && panelState.tab === 'markers'
    : markersDrawerOpen
  useEffect(() => {
    onMarkersDrawerOpenChange?.(markersDrawerOpen)
    return () => onMarkersDrawerOpenChange?.(false)
  }, [markersDrawerOpen, onMarkersDrawerOpenChange])
  const [panelHost, setPanelHost] = useState<HTMLElement | null>(null)
  const [viewerInstance, setViewerInstance] = useState<OpenSeadragon.Viewer | null>(null)
  // Selecting a marker via an explicit open intent (edit/delete actions,
  // `?marker=` focus) reveals it on the canvas: a hidden marker gets a
  // `markerVisible` override so it doesn't land invisible. Drawer row clicks
  // pass `reveal: false` — they only navigate and select, leaving the
  // viewer's visibility choices untouched.
  const selectMarker = (item: ApiMarker, opts: { focus?: boolean; reveal?: boolean } = {}) => {
    const { focus = false, reveal = true } = opts
    if (reveal && visibilityPrefs.visibilityFor(item).markerVisible === false)
      // A reveal shows the pin for this visit only — transient, never
      // persisted, and not the row's own ⋮ choice so it never flags (#2068).
      visibilityPrefs.setItem(item, 'markerVisible', true, { reveal: true })
    setSelectedMarkerId(item.id)
    setFocusMarkerId(focus ? item.id : null)
  }
  const [savedToast, setSavedToast] = useState<{ marker: ApiMarker; names: string[] } | null>(null)
  const beginMarkerEdit = (item: ApiMarker) => {
    if (!viewerInstance || (editingMarker && editingMarker.id !== item.id)) return
    navigateToMarker(viewerInstance, item)
    selectMarker(item, { focus: true })
    setMarkerDraft(null)
    setEditingMarker(item)
  }
  const beginMarkerDelete = (item: ApiMarker) => {
    if (editingMarker) return
    selectMarker(item, { focus: true })
    setDeleteError(null)
    setDeleteConflict(false)
    setDeletingMarker(item)
  }
  // Consume an externally requested marker focus (Boards & Markers click,
  // `?marker=` link): selecting is render-phase adjustment per "adjusting
  // state when a prop changes"; navigation/reveal stay in the effect below.
  // A fresh object re-triggers the focus even for the same marker id.
  const [appliedFocus, setAppliedFocus] = useState<typeof markerFocus>(null)
  // A focused marker can sit outside the drawer list — e.g. its only Board
  // is Hidden, which supplies no marker source (epic #1975 §8), so the
  // image-markers endpoint drops it. Resolve it through the authorized
  // single-marker endpoint instead; the result feeds selection, the info
  // card and navigation but is never added to the drawer.
  const [externalFocusMarker, setExternalFocusMarker] = useState<ApiMarker | null>(null)
  const [externalFocusFor, setExternalFocusFor] = useState(markerFocus)
  if (markerFocus !== externalFocusFor) {
    setExternalFocusFor(markerFocus)
    // A caller that already holds the record (e.g. an elevated board list)
    // hands it through — the viewer's own fetches never need elevating.
    const carried = markerFocus?.marker
    setExternalFocusMarker(
      carried != null && carried.image_id === markerFocus?.imageId ? carried : null,
    )
  }
  useEffect(() => {
    // Wait until the drawer list has actually loaded for this image — items
    // is empty while the fetch is in flight, which is not "absent". A carried
    // record is already seeded into externalFocusMarker by the render-phase
    // adjustment above, so there is nothing to fetch.
    if (
      !markerFocus ||
      !markers.loaded ||
      markerFocus.marker != null ||
      markers.items.some((value) => value.id === markerFocus.id)
    )
      return
    let cancelled = false
    fetchMarker(markerFocus.id).then(
      (marker) => {
        if (!cancelled)
          setExternalFocusMarker(marker.image_id === markerFocus.imageId ? marker : null)
      },
      (error) => {
        // A 404 means the marker was deleted — drop the cached row so the
        // canvas pin and callout card disappear instead of lingering.
        if (!cancelled && error instanceof ApiError && error.status === 404)
          setExternalFocusMarker(null)
      },
    )
    return () => {
      cancelled = true
    }
  }, [markerFocus, markers.items, markers.loaded])
  const focusItem = markerFocus
    ? (markers.items.find((value) => value.id === markerFocus.id) ??
      (externalFocusMarker?.id === markerFocus.id ? externalFocusMarker : undefined))
    : undefined
  // The externally resolved focus marker joins canvas rendering, selection
  // and the info-card lookup — but never the drawer list, which is driven
  // by markers.items alone.
  const displayItems =
    externalFocusMarker && !markers.items.some((v) => v.id === externalFocusMarker.id)
      ? [...markers.items, externalFocusMarker]
      : markers.items
  // The starred-only filter drops non-favourites from the canvas and the
  // drawer list; the Marker being edited stays visible so an in-progress
  // edit can't be filtered out from under the user.
  const visibleItems = starredOnly
    ? displayItems.filter((item) => item.favourite || item.id === editingMarker?.id)
    : displayItems
  const drawerItems = starredOnly
    ? markers.items.filter((item) => item.favourite || item.id === editingMarker?.id)
    : markers.items
  // Marker Playback (#2069): the full-page bar walks the visible drawer
  // order — own, instructor and shared Board groups, then Other — with the
  // same Marker under several Boards as separate stops.
  const [playback, setPlayback] = useState<{
    open: boolean
    index: number | null
    playing: boolean
    settled: boolean
  }>({ open: false, index: null, playing: false, settled: false })
  const playbackGroups = buildDrawerGroups(
    drawerItems,
    markers.boards ?? undefined,
    auth?.currentUser ?? null,
  )
  const playbackQueue = buildPlaybackQueue(
    playbackGroups,
    (item) => visibilityPrefs.visibilityFor(item).markerVisible !== false,
  )
  const playbackStop = playback.index != null ? (playbackQueue[playback.index] ?? null) : null
  // Queue churn (visibility toggles, starring, filters) re-indexes the
  // current stop by key; a vanished stop returns to unstarted.
  const playbackQueueKey = playbackQueue.map((stop) => stop.key).join(' ')
  const [playbackSeenQueueKey, setPlaybackSeenQueueKey] = useState(playbackQueueKey)
  if (playbackQueueKey !== playbackSeenQueueKey) {
    const currentKey =
      playback.open && playback.index != null
        ? (playbackSeenQueueKey.split(' ')[playback.index] ?? null)
        : null
    setPlaybackSeenQueueKey(playbackQueueKey)
    if (currentKey != null) {
      const nextIndex = playbackQueue.findIndex((stop) => stop.key === currentKey)
      if (nextIndex < 0) setPlayback((p) => ({ ...p, index: null, playing: false, settled: false }))
      else if (nextIndex !== playback.index) setPlayback((p) => ({ ...p, index: nextIndex }))
    }
  }
  // Per-step settle bookkeeping (#2069): the dwell must start only after the
  // viewport actually arrives. A real navigation raises 'animation-start'
  // then 'animation-finish'; when the stop is already in view OSD fires
  // neither, so a 150ms no-movement fallback settles instead — shorter than
  // any real spring, so it can never flip mid-animation. The generation
  // counter makes a stale 'animation-finish' from a previous step
  // un-settleable, and an 'animation-start' cancels its own step's fallback.
  const playbackStepRef = useRef<{
    generation: number
    animStarted: boolean
    fallbackId: number | null
  } | null>(null)
  const playbackGenerationRef = useRef(0)
  const playbackSettle = useEffectEvent((force = false) => {
    const step = playbackStepRef.current
    // A finish for a step that never animated belongs to the previous
    // step — only the forced no-movement fallback may settle those.
    if (step && !step.animStarted && !force) return
    if (step?.fallbackId != null) window.clearTimeout(step.fallbackId)
    playbackStepRef.current = null
    setPlayback((p) => (p.index != null && !p.settled ? { ...p, settled: true } : p))
  })
  const playbackClearStep = useEffectEvent(() => {
    const step = playbackStepRef.current
    if (step?.fallbackId != null) window.clearTimeout(step.fallbackId)
    playbackStepRef.current = null
  })
  const playbackGoTo = useEffectEvent((index: number) => {
    const stop = playbackQueue[index]
    const viewer = viewerInstance
    if (!stop || !viewer) return
    playbackClearStep()
    const generation = ++playbackGenerationRef.current
    navigateToMarker(viewer, stop.marker)
    setSelectedMarkerId(stop.marker.id)
    setOpenCardId(visibilityPrefs.visibilityFor(stop.marker).labelVisible ? stop.marker.id : null)
    setSuspendedCardId(null)
    setPlayback((p) => ({ ...p, index, settled: false }))
    const step: { generation: number; animStarted: boolean; fallbackId: number | null } = {
      generation,
      animStarted: false,
      fallbackId: null,
    }
    playbackStepRef.current = step
    // Real movement cancels the no-movement fallback and waits for
    // 'animation-finish' via the listener below.
    viewer.addOnceHandler('animation-start', () => {
      if (step.generation !== playbackGenerationRef.current) return
      step.animStarted = true
      if (step.fallbackId != null) {
        window.clearTimeout(step.fallbackId)
        step.fallbackId = null
      }
    })
    step.fallbackId = window.setTimeout(() => {
      step.fallbackId = null
      if (!step.animStarted && step.generation === playbackGenerationRef.current)
        playbackSettle(true)
    }, 150)
  })
  const playbackPause = useEffectEvent(() => {
    setPlayback((p) => (p.playing ? { ...p, playing: false } : p))
  })
  const playbackPlayPause = useEffectEvent(() => {
    if (!playback.open || playbackQueue.length === 0) return
    if (playback.playing) {
      playbackPause()
      return
    }
    setPlayback((p) => ({ ...p, playing: true }))
    // Unstarted or parked on the last stop restarts from the first.
    if (playback.index == null || playback.index >= playbackQueue.length - 1) playbackGoTo(0)
  })
  const playbackFirst = useEffectEvent(() => {
    if (playbackQueue.length > 0) playbackGoTo(0)
  })
  const playbackNext = useEffectEvent(() => {
    if (playback.index == null) playbackFirst()
    else if (playback.index < playbackQueue.length - 1) playbackGoTo(playback.index + 1)
  })
  const playbackPrev = useEffectEvent(() => {
    if (playback.index != null && playback.index > 0) playbackGoTo(playback.index - 1)
  })
  const playbackToggle = useEffectEvent(() => {
    playbackClearStep()
    setPlayback(() => ({ open: !playback.open, index: null, playing: false, settled: false }))
  })
  const playbackClose = useEffectEvent(() => {
    playbackClearStep()
    setPlayback({ open: false, index: null, playing: false, settled: false })
  })
  // Settling on the last stop stops playing with no trailing countdown.
  if (
    playback.open &&
    playback.playing &&
    playback.settled &&
    playback.index != null &&
    playback.index >= playbackQueue.length - 1
  )
    setPlayback((p) => ({ ...p, playing: false }))
  // The 5.5s dwell: only after the viewport settles at a non-last stop.
  useEffect(() => {
    if (!playback.settled || !playback.playing || playback.index == null) return
    if (playback.index >= playbackQueue.length - 1) return
    const next = playback.index + 1
    const dwell = window.setTimeout(() => playbackGoTo(next), 5500)
    return () => window.clearTimeout(dwell)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- playbackGoTo is a stable useEffectEvent
  }, [playback.settled, playback.playing, playback.index])
  useEffect(
    () => () => {
      const step = playbackStepRef.current
      if (step?.fallbackId != null) window.clearTimeout(step.fallbackId)
      playbackStepRef.current = null
    },
    [],
  )
  useEffect(() => {
    const viewer = viewerInstance
    if (!viewer) return
    const onFinish = () => playbackSettle()
    viewer.addHandler('animation-finish', onFinish)
    return () => viewer.removeHandler('animation-finish', onFinish)
  }, [viewerInstance])
  // Bridge for the OSD init effect's imperative handlers (toolbar keys,
  // canvas gestures, the marker button, the full-page swap) — refreshed
  // each commit so they see the latest playback state.
  const playbackCtl = useRef({
    open: false,
    count: 0,
    totalMarkers: 0,
    toggle: () => {},
    pause: () => {},
    playPause: () => {},
    prev: () => {},
    next: () => {},
    first: () => {},
    close: () => {},
    cancelEdit: () => {},
  })
  const syncMarkerButtonRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    playbackCtl.current = {
      open: playback.open,
      count: playbackQueue.length,
      totalMarkers: markers.items.length,
      toggle: playbackToggle,
      pause: playbackPause,
      playPause: playbackPlayPause,
      prev: playbackPrev,
      next: playbackNext,
      first: playbackFirst,
      close: playbackClose,
      cancelEdit: () => {
        cancelMarkerDraft()
        setEditingMarker(null)
      },
    }
  })
  // Playback state that reaches the toolbar button face (open/active,
  // playable-count dimming) is React-side — re-sync after each change.
  useEffect(() => {
    syncMarkerButtonRef.current?.()
  }, [playback.open, playbackQueue.length, fullPage])
  // Stable props for the bar: delegate through the control bridge so the
  // callbacks always act on the latest playback state (a useEffectEvent
  // can't be handed to a child directly).
  const [playbackBarActions] = useState(() => ({
    first: () => playbackCtl.current.first(),
    prev: () => playbackCtl.current.prev(),
    playPause: () => playbackCtl.current.playPause(),
    next: () => playbackCtl.current.next(),
  }))
  // The open legacy Markers drawer overlays the bar's left edge (z 30):
  // shift the bar past the drawer's rendered right edge, or — when that
  // would push it off a narrow pane — lift it above the drawer instead.
  const [playbackBarInset, setPlaybackBarInset] = useState<{
    left: number
    aboveDrawer: boolean
    height: number
    bottom: number
  }>({ left: 8, aboveDrawer: false, height: 0, bottom: 56 })
  // Mirrors the clear-selections button's shown/hidden state so the
  // measure effect re-runs when it appears above the selection button.
  const [clearButtonVisible, setClearButtonVisible] = useState(false)
  useEffect(() => {
    const container = viewerInstance?.container
    if (!container || !playback.open || !fullPage) return
    const measure = () => {
      const bar = container.querySelector<HTMLElement>('[data-hriv-playback-bar]')
      const aside = container.querySelector<HTMLElement>('aside[aria-label="Markers"]')
      // The clear-selections button hovers above the selection button in
      // the bar's bottom-left lane — lift the bar past it while they
      // horizontally overlap (2026-12-09 ruling).
      const clear = container.querySelector<HTMLElement>('[data-hriv-clear-overlays]')
      let bottom = 56
      if (bar && clearButtonVisible && clear) {
        const barRect = bar.getBoundingClientRect()
        const clearRect = clear.getBoundingClientRect()
        if (clearRect.left < barRect.right && clearRect.right > barRect.left)
          bottom = 56 + (clearRect.height || 48)
      }
      if (!aside || !markersDrawerOpen) {
        setPlaybackBarInset((prev) =>
          prev.left === 8 && !prev.aboveDrawer
            ? { ...prev, height: bar?.offsetHeight ?? prev.height, bottom }
            : { left: 8, aboveDrawer: false, height: bar?.offsetHeight ?? 0, bottom },
        )
        return
      }
      const containerRect = container.getBoundingClientRect()
      const drawerRight = aside.getBoundingClientRect().right - containerRect.left
      const barWidth = bar?.offsetWidth || 320
      const fits = drawerRight + 8 + barWidth <= containerRect.width
      setPlaybackBarInset({
        left: fits ? drawerRight + 8 : 8,
        aboveDrawer: !fits,
        height: bar?.offsetHeight ?? 0,
        bottom,
      })
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(container)
    container
      .querySelectorAll('aside[aria-label="Markers"], [data-hriv-playback-bar]')
      .forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [
    viewerInstance,
    playback.open,
    playback.index,
    fullPage,
    markersDrawerOpen,
    clearButtonVisible,
  ])
  // Render-phase reset (the cardShownId pattern): a closed bar or normal
  // view carries no inset, so stale state can't resurface on reopen.
  if (
    (!playback.open || !fullPage) &&
    (playbackBarInset.left !== 8 ||
      playbackBarInset.aboveDrawer ||
      playbackBarInset.height !== 0 ||
      playbackBarInset.bottom !== 56)
  )
    setPlaybackBarInset({ left: 8, aboveDrawer: false, height: 0, bottom: 56 })
  // OSD's autoFade animates the controls' inline opacity
  // (Control.setOpacity → wrapper.style.opacity each frame); a paused or
  // unstarted bar mirrors the toolbar's fade so presenter chrome doesn't
  // linger over the canvas. While playing it stays at opacity 1, and
  // hover/focus inside the bar re-shows the controls (and thus the bar) —
  // the same keepControlsEnabled/releaseControls contract as the corner
  // triggers (operator ruling 2026-12-09).
  const [toolbarDock, setToolbarDock] = useState<HTMLElement | null>(null)
  const [toolbarOpacity, setToolbarOpacity] = useState(1)
  useEffect(() => {
    if (!toolbarDock || !playback.open || !fullPage) return
    // autoFade animates every control *wrapper* (dock children) in
    // lockstep — the dock's own style never changes, so read a child's.
    const read = () => {
      const wrapper = toolbarDock.firstElementChild as HTMLElement | null
      const raw = wrapper?.style.opacity ?? ''
      setToolbarOpacity(raw === '' ? 1 : Number(raw))
    }
    const observer = new MutationObserver(read)
    observer.observe(toolbarDock, {
      attributes: true,
      attributeFilter: ['style'],
      subtree: true,
    })
    const frame = requestAnimationFrame(read)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [toolbarDock, playback.open, fullPage])
  if ((!playback.open || !fullPage) && toolbarOpacity !== 1) setToolbarOpacity(1)
  // A focused bar can't ride the fade: a keyboard step can move the image
  // while focus sits on a bar button and the pointer is off the viewer, so
  // OSD restarts auto-hide mid-interaction. While focus is inside, hold
  // the bar at full opacity (and re-show OSD's toolbar on each focusin).
  const [barHasFocus, setBarHasFocus] = useState(false)
  if ((!playback.open || !fullPage) && barHasFocus) setBarHasFocus(false)
  const navigatedFocus = useRef<typeof appliedFocus>(null)
  const [focusRevealPending, setFocusRevealPending] = useState(false)
  // An open card closes when its Marker leaves the canvas list, loses its
  // pin/label visibility or is filtered out — a hidden pin can never carry a
  // card (#2068).
  const openCardItem = visibleItems.find((item) => item.id === openCardId)
  const openCardListed = openCardItem ?? displayItems.find((item) => item.id === openCardId)
  if (openCardId != null) {
    const openCardVisible = openCardListed
      ? visibilityPrefs.visibilityFor(openCardListed)
      : undefined
    // An external focus opens the card before its reveal/navigation effect
    // has run — don't reap it while that reveal is still pending. The flag
    // clears once the focused Marker is visible, so hiding it again later
    // (e.g. from the drawer) closes the card normally.
    const awaitingFocusReveal =
      focusRevealPending &&
      appliedFocus?.id === openCardListed?.id &&
      openCardVisible?.markerVisible === false
    if (
      !awaitingFocusReveal &&
      (!openCardItem ||
        openCardVisible?.markerVisible === false ||
        openCardVisible?.labelVisible === false)
    ) {
      setOpenCardId(null)
      // Suspend the card only while its Marker is merely hidden or filtered —
      // one that left the list (deleted, or another image) is forgotten, as is
      // a card reaped before it ever displayed (#2068).
      setSuspendedCardId(openCardListed && cardShownId === openCardId ? openCardId : null)
    }
  }
  // A different open card discards the suspension.
  if (suspendedCardId != null && openCardId != null && openCardId !== suspendedCardId)
    setSuspendedCardId(null)
  // Showing the suspended Marker again with its labels on restores its card.
  if (suspendedCardId != null && openCardId == null) {
    const suspendedItem = visibleItems.find((item) => item.id === suspendedCardId)
    if (!suspendedItem) {
      // A filtered-out Marker stays suspended; one that left the list
      // entirely (deleted, or another image) is forgotten.
      if (!displayItems.some((item) => item.id === suspendedCardId)) setSuspendedCardId(null)
    } else {
      const suspendedVisible = visibilityPrefs.visibilityFor(suspendedItem)
      if (suspendedVisible.markerVisible && suspendedVisible.labelVisible) {
        setOpenCardId(suspendedCardId)
        setSuspendedCardId(null)
      }
    }
  }
  // Track the card that survived this render — the reap above runs first, so
  // a card reaped while hidden never lands here.
  if (cardShownId !== openCardId) setCardShownId(openCardId)
  if (
    focusRevealPending &&
    (focusItem == null || visibilityPrefs.visibilityFor(focusItem).markerVisible !== false)
  )
    setFocusRevealPending(false)
  if (markerFocus && markerFocus !== appliedFocus) {
    const item = focusItem
    if (item) {
      setAppliedFocus(markerFocus)
      setSelectedMarkerId(item.id)
      setFocusMarkerId(item.id)
      setOpenCardId(item.id)
      if (visibilityPrefs.visibilityFor(item).markerVisible === false) setFocusRevealPending(true)
      // An external focus on a non-starred marker must not land hidden by the
      // starred-only filter.
      if (starredOnly && item.favourite !== true) setStarredOnly(false)
    }
  } else if (!markerFocus && appliedFocus) {
    setAppliedFocus(null)
  }
  useEffect(() => {
    if (!appliedFocus) {
      navigatedFocus.current = null
      return
    }
    if (navigatedFocus.current === appliedFocus || !viewerInstance) return
    const item =
      markers.items.find((value) => value.id === appliedFocus.id) ??
      (externalFocusMarker?.id === appliedFocus.id ? externalFocusMarker : undefined)
    if (!item) return
    navigatedFocus.current = appliedFocus
    if (appliedFocus.navigate !== false) navigateToMarker(viewerInstance, item)
    else if (appliedFocus.viewport) navigateToView(viewerInstance, appliedFocus.viewport)
    if (visibilityPrefs.visibilityFor(item).markerVisible === false)
      visibilityPrefs.setItem(item, 'markerVisible', true, { reveal: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- visibilityPrefs churns identity; only marker identity matters
  }, [appliedFocus, markers.items, externalFocusMarker, viewerInstance])
  // Marker/Board data can mutate elsewhere while the viewer stays mounted
  // (in-place Board dialog favourites, edits, deletes) — reload on the bump.
  const seenReloadSignal = useRef(markersReloadSignal)
  useEffect(() => {
    if (markersReloadSignal == null || markersReloadSignal === seenReloadSignal.current) return
    seenReloadSignal.current = markersReloadSignal
    void markers.reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload identity churns; only the signal matters
  }, [markersReloadSignal])
  // Drawer headings report only the Board id — attach this viewer's
  // container so the dialog can portal inside full-page mode.
  const handleOpenBoard = onOpenBoard
    ? (id: number) => onOpenBoard(id, viewerInstance?.container ?? null)
    : undefined
  const clearDelete = () => {
    setDeletingMarker(null)
    setDeleteError(null)
    setDeleteConflict(false)
  }
  // Per-image drawer reorder (#2040): the drawer hands back the image's
  // editable Markers in their new order; write then reload so stale
  // versions recover on the next drop. The Undo payload replays the prior
  // stored order pinned to the versions the write returned.
  const handleReorderMarkers = (ordered: ApiMarker[]) => {
    if (imageId == null) return
    const image = imageId
    // With Starred only on the payload covers just the starred editable
    // rows and the server returns versions only for those — scope Undo to
    // the submitted ids so filtered-out Markers don't void it (#2072).
    const submitted = new Set(ordered.map((row) => row.id))
    const previousIds = markers.items
      .filter((row) => submitted.has(row.id))
      .sort((a, b) => a.image_sort_order - b.image_sort_order || a.id - b.id)
      .map((row) => row.id)
    void reorderImageMarkers(
      image,
      ordered.map(({ id, version }) => ({ marker_id: id, version })),
    ).then(
      (saved) => {
        setMarkerOrderError(null)
        setMarkerOrderSaved({
          imageId: image,
          undo: undoItems(previousIds, saved, (marker_id, version) => ({
            marker_id,
            version,
          })),
        })
        void markers.reload()
      },
      (err) => {
        setMarkerOrderError(userMessage(err, 'Unable to reorder Markers.'))
        void markers.reload()
      },
    )
  }
  // Per-user star from the callout card (#2066, #2068): the PUT/DELETE
  // endpoints need no edit permission and no OCC, so failures just land in
  // the shared marker error alert slot.
  const toggleMarkerFavourite = (item: ApiMarker) => {
    setFavouriteBusyId(item.id)
    void setMarkerFavourite(item, !item.favourite)
      .then(
        () => {
          setFavouriteError(null)
          void markers.reload()
        },
        (err) => setFavouriteError(userMessage(err, 'Unable to change favourite.')),
      )
      .finally(() => setFavouriteBusyId(null))
  }
  // Canvas presses outside pins/cards and this viewer's own chrome clear the
  // Marker selection — the dismissal the retired information card owned
  // (#2068). Chrome inside a second Synchronized viewer's subtree does not
  // count as "inside". An open editor keeps its draft either way.
  useEffect(() => {
    // The side panel shrinks the OSD container in panel mode; in legacy
    // drawer mode fall back to the viewer container itself (matches the old
    // chromeRoot ?? container behaviour).
    const host = panelHost ?? viewerInstance?.container
    if (!host) return
    const doc = host.ownerDocument
    const hasSelection = () =>
      selectedMarkerId != null ||
      focusMarkerId != null ||
      openCardId != null ||
      suspendedCardId != null
    const outside = (event: PointerEvent) => {
      if (editingMarker || !hasSelection() || !(event.target instanceof Element)) return
      // Presses on this viewer's own chrome — the open card, its pins, the
      // drawer, the toolbar — are exempt; a pin press opens its own card.
      const chrome = event.target.closest('[data-hriv-canvas-ui]')
      if (chrome && host.contains(chrome)) return
      setSelectedMarkerId(null)
      setFocusMarkerId(null)
      setOpenCardId(null)
      setSuspendedCardId(null)
    }
    const inMarkersSurface = (target: EventTarget | null) =>
      target instanceof Element && target.closest('[data-hriv-markers-surface]') != null
    const dropSelection = (event: KeyboardEvent) => {
      if (editingMarker || !hasSelection() || event.key !== 'Escape' || event.defaultPrevented)
        return
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('[role="dialog"], [role="menu"], [role="listbox"]')
      )
        return
      setSelectedMarkerId(null)
      setFocusMarkerId(null)
      setOpenCardId(null)
      setSuspendedCardId(null)
    }
    // Capture phase, Markers surfaces only: an Escape the unpinned drawer
    // stops on its own element handler still reaches us — one press closes
    // both card and drawer (#2068). Other viewer chrome (Image Info etc.)
    // stops its own Escape before the bubble phase, so the bubble listener
    // leaves it untouched; it also skips surface targets capture handled.
    // Neither listener stops propagation.
    const escapeCapture = (event: KeyboardEvent) => {
      if (!inMarkersSurface(event.target)) return
      dropSelection(event)
    }
    const escape = (event: KeyboardEvent) => {
      if (inMarkersSurface(event.target)) return
      dropSelection(event)
    }
    doc.addEventListener('pointerdown', outside, true)
    doc.addEventListener('keydown', escapeCapture, true)
    doc.addEventListener('keydown', escape)
    return () => {
      doc.removeEventListener('pointerdown', outside, true)
      doc.removeEventListener('keydown', escapeCapture, true)
      doc.removeEventListener('keydown', escape)
    }
  }, [
    panelHost,
    viewerInstance,
    editingMarker,
    selectedMarkerId,
    focusMarkerId,
    openCardId,
    suspendedCardId,
  ])
  const undoMarkerReorder = () => {
    const saved = markerOrderSaved
    setMarkerOrderSaved(null)
    if (!saved?.undo) return
    void reorderImageMarkers(saved.imageId, saved.undo).then(
      () => void markers.reload(),
      (err) => {
        setMarkerOrderError(userMessage(err, 'Unable to reorder Markers.'))
        void markers.reload()
      },
    )
  }
  const confirmMarkerDelete = async () => {
    if (!deletingMarker) return
    setDeleteBusy(true)
    setDeleteError(null)
    try {
      await deleteMarker(deletingMarker.id, deletingMarker.version)
      await markers.reload()
      setSelectedMarkerId((id) => (id === deletingMarker.id ? null : id))
      setFocusMarkerId((id) => (id === deletingMarker.id ? null : id))
      setOpenCardId((id) => (id === deletingMarker.id ? null : id))
      clearDelete()
    } catch (err) {
      const conflict = err instanceof ApiError && err.status === 409
      setDeleteConflict(conflict)
      setDeleteError(
        conflict
          ? 'This Marker changed. Reload the list before deleting it.'
          : userMessage(err, 'Unable to delete Marker.'),
      )
    } finally {
      setDeleteBusy(false)
    }
  }
  useEffect(() => {
    const width = panelOpen && !mobilePanel ? 256 : 0
    onViewerPanelWidthChange?.(width)
    return () => onViewerPanelWidthChange?.(0)
  }, [panelOpen, mobilePanel, onViewerPanelWidthChange])
  useEffect(() => {
    const container = viewerRef.current?.container
    if (!container) return
    const shrink = panelEnabled && panelOpen && !mobilePanel
    // The effect owns width/transition outright — restoring prior values
    // in cleanup re-applied '100%' under the old (empty) transition, which
    // snapped the close resize instantly instead of sliding with the drawer.
    container.style.width = shrink ? 'calc(100% - 256px)' : '100%'
    // A band overlaying the frame's top edge (the sequence filmstrip in
    // OSD full-page) insets the viewport's top — the image area and every
    // container child (corner docks, callout cards, nav) start below the band
    // instead of painting under it.
    container.style.top = viewportTopInset > 0 ? `${viewportTopInset}px` : '0px'
    container.style.height = viewportTopInset > 0 ? `calc(100% - ${viewportTopInset}px)` : '100%'
    container.style.transition = theme.transitions.create('width', {
      easing: theme.transitions.easing.sharp,
      duration: shrink
        ? theme.transitions.duration.enteringScreen
        : theme.transitions.duration.leavingScreen,
    })
    if (!panelEnabled) return
    container.style.setProperty('--hriv-marker-panel-right', panelOpen ? '8px' : '56px')
    container.dataset.viewerImageArea = 'true'
    return () => {
      container.style.removeProperty('--hriv-marker-panel-right')
      delete container.dataset.viewerImageArea
    }
  }, [viewerInstance, panelEnabled, panelOpen, mobilePanel, theme, viewportTopInset])
  // Object counting (epic #1661): drawn selections with stable keys.
  const [countSelections, setCountSelections] = useState<
    { key: number; index: number; rect: { x: number; y: number; width: number; height: number } }[]
  >([])
  const [clearedToken, setClearedToken] = useState(0)
  const [presentationLayer, setPresentationLayer] = useState<PresentationLayer | null>(null)
  const [selectionDrawing, setSelectionDrawing] = useState(false)
  const [controlWrapper, setControlWrapper] = useState<HTMLDivElement | null>(null)
  const [viewerMountReady, setViewerMountReady] = useState(!deferViewerInitializationForStrictMode)
  const canvasEditModeRef = useRef(false)
  const onViewportChangeRef = useRef(onViewportChange)
  const onOverlaysChangeRef = useRef(onOverlaysChange)
  const selectionModeRef = useRef(false)
  const dragRef = useRef<DragState | null>(null)
  const overlaysRef = useRef<HTMLDivElement[]>([])
  const measurementRef = useRef(measurement)
  const onLockOverlaysRef = useRef(onLockOverlays)
  const onUnlockOverlaysRef = useRef(onUnlockOverlays)
  const onClearOverlaysRef = useRef(onClearOverlays)
  const overlaysLockedRef = useRef(overlaysLocked)
  const canEditContentRef = useRef(canEditContent)
  const viewStartTimeRef = useRef<number | null>(null)
  const imageIdRef = useRef(imageId)
  const categoryIdRef = useRef(categoryId)
  const tileSourcesRef = useRef(tileSources)
  const fullScreenHandoffKeyRef = useRef(fullScreenHandoffKey)
  // Which image the open tile sources belong to — lets the prop-change
  // reopen below tell a same-image refresh (re-tokenized URLs, e.g. a
  // save-response refetch) from a different image arriving mid-life (#1567).
  const openSourcesImageIdRef = useRef(imageId)
  const renewalTimerRef = useRef<number | null>(null)
  const renewalInFlightRef = useRef(false)
  const renewedTileSourceKeysRef = useRef(new Set<string>())
  const renewalFailureSurfacedRef = useRef(false)
  const renewalAttemptsRef = useRef(0)
  const renewalGenerationRef = useRef(0)
  const pendingRenewalViewportRef = useRef<ViewportState | null>(null)
  const homeViewportAtLastSettledStateRef = useRef<boolean | null>(null)
  const onTileSourceRenewedRef = useRef(onTileSourceRenewed)
  const onErrorRef = useRef(onError)
  const onViewerReadyRef = useRef(onViewerReady)
  const onCanvasEditModeChangeRef = useRef(onCanvasEditModeChange)
  const getCurrentTileSources = useEffectEvent(() => tileSources)
  const resetRenewalState = useCallback(() => {
    renewalGenerationRef.current += 1
    renewalInFlightRef.current = false
    pendingRenewalViewportRef.current = null
    renewedTileSourceKeysRef.current.clear()
    renewalFailureSurfacedRef.current = false
    renewalAttemptsRef.current = 0
    if (renewalTimerRef.current != null) {
      window.clearTimeout(renewalTimerRef.current)
      renewalTimerRef.current = null
    }
  }, [])
  useEffect(() => {
    const canClaimFullScreenHandoff =
      fullScreenHandoffKey != null && pendingFullScreenHandoff === fullScreenHandoffKey
    if (viewerMountReady || canClaimFullScreenHandoff) return
    const timer = window.setTimeout(() => setViewerMountReady(true), 0)
    return () => window.clearTimeout(timer)
  }, [fullScreenHandoffKey, viewerMountReady])

  useEffect(() => {
    imageIdRef.current = imageId
    resetRenewalState()
    return resetRenewalState
  }, [imageId, resetRenewalState])
  useEffect(() => {
    categoryIdRef.current = categoryId
  }, [categoryId])
  useEffect(() => {
    fullScreenHandoffKeyRef.current = fullScreenHandoffKey
  }, [fullScreenHandoffKey])
  useEffect(() => {
    onTileSourceRenewedRef.current = onTileSourceRenewed
  }, [onTileSourceRenewed])
  useEffect(() => {
    onErrorRef.current = onError
  }, [onError])
  useEffect(() => {
    onViewerReadyRef.current = onViewerReady
  }, [onViewerReady])
  useEffect(() => {
    onCanvasEditModeChangeRef.current = onCanvasEditModeChange
  }, [onCanvasEditModeChange])
  // Keep the presentation overlay on the active palette (#1876).
  useEffect(() => {
    presentationLayer?.setColors(getPresentationColors(theme.palette.mode))
  }, [presentationLayer, theme.palette.mode])
  const getCurrentPresentationColors = useEffectEvent(() =>
    getPresentationColors(theme.palette.mode),
  )
  const emitToolbarAction = useCallback((action: string) => {
    emitEvent({
      event: 'ui.toolbar_action',
      action,
      outcome: 'success',
      image_id: imageIdRef.current,
      category_id: categoryIdRef.current,
    })
  }, [])
  const updateLockUiRef = useRef<(() => void) | null>(null)
  const updateCanvasEditUiRef = useRef<((active: boolean) => void) | null>(null)
  // Single arbiter for viewer.setMouseNavEnabled — selection, canvas edit and
  // the ink tool all disable navigation, so raw set(true) calls can stomp an
  // armed mode (epic #1876).
  const syncMouseNavRef = useRef<(() => void) | null>(null)
  // Arms a presentation tool queued while a dirty canvas draft blocked it;
  // invoked when edit mode exits (epic #1876).
  const notifyCanvasEditExitedRef = useRef<(() => void) | null>(null)
  const canvasCancelRef = useRef<(() => Promise<void>) | null>(null)
  const registerCanvasCancel = useCallback((handler: (() => Promise<void>) | null) => {
    canvasCancelRef.current = handler
  }, [])
  const updateMagnificationRef = useRef<(() => void) | null>(null)
  useEffect(() => {
    onViewportChangeRef.current = onViewportChange
  }, [onViewportChange])
  useEffect(() => {
    onOverlaysChangeRef.current = onOverlaysChange
  }, [onOverlaysChange])
  useEffect(() => {
    measurementRef.current = measurement
    updateMagnificationRef.current?.()
  }, [measurement])
  useEffect(() => {
    onLockOverlaysRef.current = onLockOverlays
  }, [onLockOverlays])
  useEffect(() => {
    onUnlockOverlaysRef.current = onUnlockOverlays
  }, [onUnlockOverlays])
  useEffect(() => {
    onClearOverlaysRef.current = onClearOverlays
  }, [onClearOverlays])
  useEffect(() => {
    overlaysLockedRef.current = overlaysLocked
  }, [overlaysLocked])
  useEffect(() => {
    canEditContentRef.current = canEditContent
  }, [canEditContent])

  const emitViewport = useCallback(() => {
    const viewer = viewerRef.current
    if (!viewer?.viewport) return
    const zoom = viewer.viewport.getZoom()
    const center = viewer.viewport.getCenter()
    const rotation = viewer.viewport.getRotation()
    onViewportChangeRef.current?.({ zoom, x: center.x, y: center.y, rotation })
  }, [])

  const tileSourceKey = useCallback((source: OpenSeadragon.TileSourceOptions | string) => {
    if (typeof source === 'string') return source
    try {
      return JSON.stringify(source)
    } catch {
      return String(source)
    }
  }, [])

  const currentViewportState = useCallback((): ViewportState | null => {
    const viewer = viewerRef.current
    if (!viewer?.viewport) return null
    const center = viewer.viewport.getCenter()
    return {
      zoom: viewer.viewport.getZoom(),
      x: center.x,
      y: center.y,
      rotation: viewer.viewport.getRotation(),
    }
  }, [])

  const surfaceRenewalFailure = useCallback((err?: unknown) => {
    if (renewalFailureSurfacedRef.current) return
    renewalFailureSurfacedRef.current = true
    const message = userMessage(
      err,
      'Image tiles could not be refreshed. You may no longer have access to this image.',
    )
    onErrorRef.current?.(message)
    emitFrontendError({
      action: 'image_viewer_tile_token_renewal',
      error: 'image_viewer',
      errorCode: 'image_viewer_tile_token_renewal_failed',
      imageId: imageIdRef.current,
      categoryId: categoryIdRef.current,
    })
  }, [])

  const restorePendingRenewalViewport = useCallback(() => {
    const viewer = viewerRef.current
    const viewportToRestore = pendingRenewalViewportRef.current
    pendingRenewalViewportRef.current = null
    if (!viewer?.viewport || !viewportToRestore) return
    viewer.viewport.zoomTo(viewportToRestore.zoom, undefined, true)
    viewer.viewport.panTo(new OpenSeadragon.Point(viewportToRestore.x, viewportToRestore.y), true)
    if (viewportToRestore.rotation) {
      viewer.viewport.setRotation(viewportToRestore.rotation, true)
    }
    homeViewportAtLastSettledStateRef.current = isViewportAtHome(viewer)
  }, [])

  const runTileSourceRenewal = useCallback(async () => {
    const imageIdForRenewal = imageIdRef.current
    const viewer = viewerRef.current
    if (!imageIdForRenewal || !viewer) return
    const renewalGeneration = renewalGenerationRef.current

    const oldKey = tileSourceKey(tileSourcesRef.current)
    if (renewalAttemptsRef.current >= 2 || renewedTileSourceKeysRef.current.has(oldKey)) {
      surfaceRenewalFailure()
      return
    }
    renewedTileSourceKeysRef.current.add(oldKey)
    renewalAttemptsRef.current += 1
    renewalInFlightRef.current = true

    try {
      pendingRenewalViewportRef.current = currentViewportState()
      const fresh = await renewImageRecord(imageIdForRenewal)
      if (
        imageIdRef.current !== imageIdForRenewal ||
        renewalGenerationRef.current !== renewalGeneration
      ) {
        return
      }
      onTileSourceRenewedRef.current?.(fresh)
      if (!fresh.tile_sources) {
        surfaceRenewalFailure()
        return
      }
      tileSourcesRef.current = fresh.tile_sources
      viewer.addOnceHandler('open', restorePendingRenewalViewport)
      const previousPreserveOverlays = viewer.preserveOverlays
      viewer.preserveOverlays = true
      try {
        viewer.open(fresh.tile_sources as unknown as OpenSeadragon.TileSourceSpecifier)
      } finally {
        viewer.preserveOverlays = previousPreserveOverlays
      }
      renewalFailureSurfacedRef.current = false
    } catch (err) {
      if (
        imageIdRef.current === imageIdForRenewal &&
        renewalGenerationRef.current === renewalGeneration
      ) {
        surfaceRenewalFailure(err)
      }
    } finally {
      if (
        imageIdRef.current === imageIdForRenewal &&
        renewalGenerationRef.current === renewalGeneration
      ) {
        renewalInFlightRef.current = false
      }
    }
  }, [currentViewportState, restorePendingRenewalViewport, surfaceRenewalFailure, tileSourceKey])

  const scheduleTileSourceRenewal = useCallback(() => {
    if (!imageIdRef.current || renewalInFlightRef.current || renewalTimerRef.current != null) return
    renewalTimerRef.current = window.setTimeout(() => {
      renewalTimerRef.current = null
      void runTileSourceRenewal()
    }, 100)
  }, [runTileSourceRenewal])

  /** Get the content size of the tiled image */
  const getContentSize = useCallback((): OpenSeadragon.Point => {
    const viewer = viewerRef.current
    if (!viewer) return new OpenSeadragon.Point(1, 1)
    const tiledImage = viewer.world.getItemAt(0)
    if (!tiledImage) return new OpenSeadragon.Point(1, 1)
    return tiledImage.getContentSize()
  }, [])

  /**
   * Position the width label centered along the bottom edge of the rectangle,
   * and the height label centered along the right edge.
   */
  const updateMeasurementLabels = useCallback(
    (rect: OpenSeadragon.Rect, widthLabel: HTMLDivElement, heightLabel: HTMLDivElement) => {
      const viewer = viewerRef.current
      if (!viewer?.viewport) return

      const size = getContentSize()

      const wText = formatMeasurement(rect.width, size.x, measurementRef.current)
      const hText = formatMeasurement(rect.height, size.x, measurementRef.current)
      widthLabel.textContent = wText
      heightLabel.textContent = hText

      // Convert viewport rect corners to web (pixel) coordinates
      const topLeft = viewer.viewport.pixelFromPoint(new OpenSeadragon.Point(rect.x, rect.y))
      const bottomRight = viewer.viewport.pixelFromPoint(
        new OpenSeadragon.Point(rect.x + rect.width, rect.y + rect.height),
      )

      // Width label: centered below the bottom edge
      const wMidX = (topLeft.x + bottomRight.x) / 2
      widthLabel.style.left = `${wMidX}px`
      widthLabel.style.top = `${bottomRight.y + 4}px`
      widthLabel.style.transform = 'translateX(-50%)'
      widthLabel.style.display = 'block'

      // Height label: centered to the right of the right edge
      const hMidY = (topLeft.y + bottomRight.y) / 2
      heightLabel.style.left = `${bottomRight.x + 4}px`
      heightLabel.style.top = `${hMidY}px`
      heightLabel.style.transform = 'translateY(-50%)'
      heightLabel.style.display = 'block'
    },
    [getContentSize],
  )

  useEffect(() => {
    homeViewportAtLastSettledStateRef.current = null
    const handoffKey = fullScreenHandoffKeyRef.current
    const canClaimFullScreenHandoff = handoffKey != null && pendingFullScreenHandoff === handoffKey
    if ((!viewerMountReady && !canClaimFullScreenHandoff) || !containerRef.current) return

    const initialTileSources = getCurrentTileSources()
    tileSourcesRef.current = initialTileSources
    viewStartTimeRef.current = performance.now()
    emitEvent({
      event: 'image.view.started',
      action: 'view',
      image_id: imageIdRef.current,
      category_id: categoryIdRef.current,
    })

    const viewerOptions: OpenSeadragon.Options = {
      element: containerRef.current,
      tileSources: initialTileSources,
      // Some catalogued DZI pyramids are hosted on a different origin. Their
      // tile servers permit anonymous CORS, which WebGL requires before it can
      // upload tile images as textures.
      crossOriginPolicy: 'Anonymous',
      prefixUrl: '/openseadragon-svg-icons/',
      navImages: {
        zoomIn: {
          REST: 'zoomin_rest.svg',
          GROUP: 'zoomin_grouphover.svg',
          HOVER: 'zoomin_hover.svg',
          DOWN: 'zoomin_pressed.svg',
        },
        zoomOut: {
          REST: 'zoomout_rest.svg',
          GROUP: 'zoomout_grouphover.svg',
          HOVER: 'zoomout_hover.svg',
          DOWN: 'zoomout_pressed.svg',
        },
        home: {
          REST: 'home_rest.svg',
          GROUP: 'home_grouphover.svg',
          HOVER: 'home_hover.svg',
          DOWN: 'home_pressed.svg',
        },
        fullpage: {
          REST: 'fullpage_rest.svg',
          GROUP: 'fullpage_grouphover.svg',
          HOVER: 'fullpage_hover.svg',
          DOWN: 'fullpage_pressed.svg',
        },
        rotateleft: {
          REST: 'rotateleft_rest.svg',
          GROUP: 'rotateleft_grouphover.svg',
          HOVER: 'rotateleft_hover.svg',
          DOWN: 'rotateleft_pressed.svg',
        },
        rotateright: {
          REST: 'rotateright_rest.svg',
          GROUP: 'rotateright_grouphover.svg',
          HOVER: 'rotateright_hover.svg',
          DOWN: 'rotateright_pressed.svg',
        },
        previous: {
          REST: 'previous_rest.svg',
          GROUP: 'previous_grouphover.svg',
          HOVER: 'previous_hover.svg',
          DOWN: 'previous_pressed.svg',
        },
        next: {
          REST: 'next_rest.svg',
          GROUP: 'next_grouphover.svg',
          HOVER: 'next_hover.svg',
          DOWN: 'next_pressed.svg',
        },
        flip: {
          REST: 'flip_rest.svg',
          GROUP: 'flip_grouphover.svg',
          HOVER: 'flip_hover.svg',
          DOWN: 'flip_pressed.svg',
        },
      },
      animationTime: 0.4,
      blendTime: 0.1,
      minZoomImageRatio: 0.8,
      maxZoomPixelRatio: 4,
      visibilityRatio: 1,
      constrainDuringPan: true,
      showNavigator: true,
      navigatorPosition: 'BOTTOM_RIGHT',
      navigatorSizeRatio: 0.15,
      // Scroll zooms; a plain click does not (user testing found click-to-zoom
      // unused, and it would fire on every laser-pointer/ink click — #1877).
      gestureSettingsMouse: { scrollToZoom: true, clickToZoom: false },
      // Rotation controls
      showRotationControl: true,
      gestureSettingsTouch: { pinchRotate: true },
      // Position controls at bottom-left
      navigationControlAnchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
      // The minimap does not need WebGL; canvas avoids a second context
      // (and its create/destroy warnings) per viewer.
      navigatorDrawer: 'canvas',
    }
    try {
      viewerRef.current = OpenSeadragon(viewerOptions)
    } catch (error) {
      emitFrontendError({
        action: 'image_viewer_init',
        error: 'image_viewer',
        errorCode: 'image_viewer_init_failed',
        imageId: imageIdRef.current,
        categoryId: categoryIdRef.current,
      })
      throw error
    }

    const viewer = viewerRef.current
    const initialViewerWidth = viewer.element.style.width
    const initialViewerHeight = viewer.element.style.height
    let pendingHomeResize: boolean | null = null
    const claimedHandoff = handoffKey != null && pendingFullScreenHandoff === handoffKey
    const claimedFallback = claimedHandoff && pendingHandoffIsFallback
    if (claimedHandoff) {
      pendingFullScreenHandoff = null
      pendingHandoffIsFallback = false
    }
    let handleFullscreenChange: (() => void) | null = null
    if (claimedFallback) {
      // Full-page fallback: there is no browser fullscreen to rejoin or watch.
      viewer.setFullPage(true)
    } else if (claimedHandoff && OpenSeadragon.isFullScreen()) {
      viewer.setFullPage(true)
      viewer.element.style.width = '100%'
      viewer.element.style.height = '100%'
      handleFullscreenChange = () => {
        if (OpenSeadragon.isFullScreen() || !viewer.isFullPage()) return
        viewer.setFullPage(false)
        viewer.element.style.width = initialViewerWidth
        viewer.element.style.height = initialViewerHeight
      }
      // OSD's normalized name covers vendor-prefixed fullscreen (e.g. older WebKit).
      document.addEventListener(OpenSeadragon.fullScreenEventName, handleFullscreenChange)
    }

    // --- Measurement label container (lives inside the OSD canvas) ---
    const labelContainer = document.createElement('div')
    labelContainer.style.position = 'absolute'
    labelContainer.style.top = '0'
    labelContainer.style.left = '0'
    labelContainer.style.width = '100%'
    labelContainer.style.height = '100%'
    labelContainer.style.pointerEvents = 'none'
    labelContainer.style.overflow = 'visible'
    labelContainer.style.zIndex = '10'
    viewer.canvas.appendChild(labelContainer)

    // Track all label pairs so we can reposition them on zoom/pan. Each pair
    // gets a stable `key` so the object-counting UI can address it (the key
    // is per-draw, never persisted, and resets with the viewer).
    let nextSelectionKey = 1
    const labelPairs: Array<{
      key: number
      rect: OpenSeadragon.Rect
      widthLabel: HTMLDivElement
      heightLabel: HTMLDivElement
    }> = []

    const syncCountSelections = () => {
      setCountSelections(
        labelPairs.map((p, i) => ({
          key: p.key,
          index: i + 1,
          rect: { x: p.rect.x, y: p.rect.y, width: p.rect.width, height: p.rect.height },
        })),
      )
    }

    /** Notify the parent about the current set of overlay rects (max MAX_SHARE_OVERLAYS) */
    const emitOverlays = () => {
      const rects: OverlayRect[] = labelPairs.slice(0, MAX_SHARE_OVERLAYS).map((p) => ({
        x: p.rect.x,
        y: p.rect.y,
        w: p.rect.width,
        h: p.rect.height,
      }))
      shareOverlaysRef.current = rects
      onOverlaysChangeRef.current?.(rects)
    }

    /** Add an overlay rectangle with measurement labels programmatically */
    const addOverlayRect = (r: OverlayRect) => {
      const el = document.createElement('div')
      el.style.border = '2px solid red'
      el.style.boxSizing = 'border-box'
      const rect = new OpenSeadragon.Rect(r.x, r.y, r.w, r.h)
      viewer.addOverlay(el, rect)
      overlaysRef.current.push(el)
      const wl = createMeasurementLabel()
      const hl = createMeasurementLabel()
      labelContainer.appendChild(wl)
      labelContainer.appendChild(hl)
      labelPairs.push({ key: nextSelectionKey++, rect, widthLabel: wl, heightLabel: hl })
      updateMeasurementLabels(rect, wl, hl)
      syncCountSelections()
    }

    // --- Toolbar buttons ---
    const prefix = '/openseadragon-svg-icons/'
    const suffixes = ['rest', 'grouphover', 'hover', 'pressed']
    const setButtonIcons = (button: OpenSeadragon.Button, base: string) => {
      button.element.querySelectorAll('img').forEach((img, i) => {
        if (i < suffixes.length) {
          img.src = prefix + base + '_' + suffixes[i] + '.svg'
        }
      })
    }

    // --- Clear overlays toolbar button ---
    const clearButton = new OpenSeadragon.Button({
      tooltip: 'Clear all selection rectangles',
      srcRest: prefix + 'clear_rest.svg',
      srcGroup: prefix + 'clear_grouphover.svg',
      srcHover: prefix + 'clear_hover.svg',
      srcDown: prefix + 'clear_pressed.svg',
      onClick: () => {
        if (overlaysLockedRef.current) return
        emitToolbarAction('clear_overlays')
        for (const el of overlaysRef.current) {
          viewer.removeOverlay(el)
        }
        overlaysRef.current = []
        for (const pair of labelPairs) {
          pair.widthLabel.remove()
          pair.heightLabel.remove()
        }
        labelPairs.length = 0
        syncCountSelections()
        setClearedToken((t) => t + 1)
        emitOverlays()
        updateClearButtonState()
        updateLockIcon()
        onClearOverlaysRef.current?.()
      },
    })
    // The clear button is not an OSD control of its own — it lives inside
    // the selection wrapper, pinned directly above the selection button,
    // so the two travel together (2026-12-09 ruling). It carries a marker
    // attribute for the playback bar's overlap measurement.
    const clearWrapper = document.createElement('div')
    clearWrapper.dataset.hrivClearOverlays = ''
    clearWrapper.style.position = 'absolute'
    clearWrapper.style.left = '0'
    clearWrapper.style.bottom = '100%'
    clearWrapper.style.display = 'inline-block'
    clearButton.element.style.lineHeight = '0'
    clearWrapper.appendChild(clearButton.element)

    const updateClearButtonState = () => {
      const locked = overlaysLockedRef.current
      const empty = overlaysRef.current.length === 0
      const disabled = locked || empty
      clearWrapper.style.display = disabled ? 'none' : 'inline-block'
      setClearButtonVisible(!disabled)
      clearButton.element.style.opacity = disabled ? '0.3' : '1'
      clearButton.element.style.pointerEvents = disabled ? 'none' : 'auto'
      clearWrapper.style.cursor = disabled ? 'not-allowed' : 'pointer'
      clearWrapper.title = locked
        ? 'Overlays are locked by the instructor'
        : empty
          ? 'No selection rectangles to clear'
          : 'Clear all selection rectangles'
    }

    // --- Selection rectangle toolbar button ---
    const selectionButton = new OpenSeadragon.Button({
      tooltip: 'Draw selection rectangle',
      srcRest: prefix + 'selection_rest.svg',
      srcGroup: prefix + 'selection_grouphover.svg',
      srcHover: prefix + 'selection_hover.svg',
      srcDown: prefix + 'selection_pressed.svg',
      onClick: () => toggleSelectionMode(),
    })
    selectionButton.element.style.lineHeight = '0'
    // The wrapper is the BOTTOM_LEFT control: the selection button stays
    // in flow while the clear button hovers above it out of flow — DOM
    // order keeps the clear button next in the tab order.
    const selectionWrapper = document.createElement('div')
    selectionWrapper.style.position = 'relative'
    selectionWrapper.style.display = 'inline-block'
    selectionWrapper.style.lineHeight = '0'
    selectionWrapper.appendChild(selectionButton.element)
    selectionWrapper.appendChild(clearWrapper)
    viewer.addControl(selectionWrapper, {
      anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
    })
    let markerMode = false
    let pendingMarkerPlacement = false
    let markerButton: OpenSeadragon.Button | null = null
    // The marker button's face follows the mode: Add Marker in normal view,
    // Marker Playback in full-page — dimmed to a non-interactive hint when
    // nothing can play so the toolbar slot never shifts (#2069).
    const syncMarkerButton = () => {
      if (!markerButton) return
      // OpenSeadragon's Button type doesn't expose `options`, but the
      // button keeps it — update it alongside the element title.
      const options = (markerButton as unknown as { options?: { tooltip?: string } }).options
      if (!viewer.isFullPage()) {
        if (options) options.tooltip = 'Add Marker'
        markerButton.element.title = 'Add Marker'
        markerButton.element.setAttribute('aria-label', 'Add Marker')
        markerButton.element.setAttribute('aria-pressed', String(markerMode))
        markerButton.element.removeAttribute('aria-disabled')
        markerButton.element.style.opacity = ''
        markerButton.element.style.cursor = ''
        setButtonIcons(markerButton, markerMode ? 'marker_active' : 'marker')
        return
      }
      const ctl = playbackCtl.current
      const disabled = ctl.count === 0 && !ctl.open
      const tooltip = disabled
        ? ctl.totalMarkers === 0
          ? 'No markers for playback — add markers in normal view'
          : 'No visible markers for playback — show markers in the panel'
        : 'Marker Playback'
      if (options) options.tooltip = tooltip
      markerButton.element.title = tooltip
      markerButton.element.setAttribute('aria-label', 'Marker Playback')
      markerButton.element.setAttribute('aria-pressed', String(ctl.open))
      if (disabled) markerButton.element.setAttribute('aria-disabled', 'true')
      else markerButton.element.removeAttribute('aria-disabled')
      markerButton.element.style.opacity = disabled ? '0.35' : ''
      markerButton.element.style.cursor = disabled ? 'not-allowed' : ''
      setButtonIcons(markerButton, ctl.open ? 'marker_play_active' : 'marker_play')
    }
    const markerButtonPress = () => {
      if (viewer.isFullPage()) {
        const ctl = playbackCtl.current
        // Zero playable stops is a dead click — unless the bar is still open
        // after its queue emptied, in which case the press closes it.
        if (ctl.count > 0 || ctl.open) ctl.toggle()
      } else {
        setMarkerMode(!markerMode)
      }
    }
    const setMarkerMode = (active: boolean) => {
      if (active && canvasEditModeRef.current && canvasCancelRef.current) {
        pendingMarkerPlacement = true
        pendingPresentationTool = null
        void canvasCancelRef.current()
        return
      }
      pendingMarkerPlacement = false
      markerMode = active
      if (active) {
        setPresentationTool(null)
        selectionModeRef.current = false
        setSelectionDrawing(false)
        setButtonIcons(selectionButton, 'selection')
      }
      viewer.canvas.style.cursor = active ? 'crosshair' : ''
      if (markerButton) {
        if (viewer.isFullPage()) syncMarkerButton()
        else {
          markerButton.element.setAttribute('aria-pressed', String(active))
          if (active) setButtonIcons(markerButton, 'marker_active')
          else setButtonIcons(markerButton, 'marker')
        }
      }
      syncMouseNav()
    }
    if (markersEnabled && imageId != null) {
      markerButton = new OpenSeadragon.Button({
        tooltip: 'Add Marker',
        srcRest: prefix + 'marker_rest.svg',
        srcGroup: prefix + 'marker_grouphover.svg',
        srcHover: prefix + 'marker_hover.svg',
        srcDown: prefix + 'marker_pressed.svg',
        onClick: markerButtonPress,
      })
      markerButton.element.style.lineHeight = '0'
      markerButton.element.setAttribute('role', 'button')
      markerButton.element.setAttribute('aria-label', 'Add Marker')
      markerButton.element.setAttribute('aria-pressed', 'false')
      markerButton.element.tabIndex = 0
      markerButton.element.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          markerButtonPress()
        }
      })
      viewer.addControl(markerButton.element, { anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT })
    }
    const handleMarkerClick = (event: OpenSeadragon.CanvasClickEvent) => {
      if (!markerMode || !event.quick || !event.position) return
      const target = event.originalEvent?.target
      if (target instanceof Element && target.closest('[data-hriv-canvas-ui]')) return
      event.preventDefaultAction = true
      const point = viewer.viewport.pointFromPixel(event.position)
      const view = {
        x: point.x,
        y: point.y,
        zoom: viewer.viewport.getZoom(),
        rotation: viewer.viewport.getRotation(),
      }
      if (placeMarker(view)) {
        const pixel = adjustMarkerPixelForFlip(viewer, event.position)
        const width = viewer.container.clientWidth
        if (width > 0 && pixel.x > width - Math.min(320, width / 2 - 16) - 24 && pixel.y < 400) {
          viewer.viewport.panTo(new OpenSeadragon.Point(view.x, view.y))
        }
      }
    }
    viewer.addHandler('canvas-click', handleMarkerClick)
    const cancelMarkerPlacement = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (cancelMarkerDraft()) {
        event.stopPropagation()
        event.preventDefault()
        return
      }
      if (markerMode || pendingMarkerPlacement) setMarkerMode(false)
    }
    document.addEventListener('keydown', cancelMarkerPlacement, true)

    // --- Presentation pointer tools (epic #1876): laser pointer + ephemeral
    // ink, armed only in OSD full-page mode. Ink is never persisted.
    const presentationUi = createPresentationLayer(getCurrentPresentationColors())
    setPresentationLayer(presentationUi)
    viewer.canvas.appendChild(presentationUi.svg)

    let presentationTool: PresentationTool | null = null
    // A tool queued while a dirty canvas draft blocked arming (a discard
    // prompt can end in "Keep editing", which leaves edit mode active).
    let pendingPresentationTool: PresentationTool | null = null
    const inkStrokes: InkStroke[] = []
    let inkDrawing: InkStroke | null = null
    let inkLastPx: OpenSeadragon.Point | null = null
    const trailPoints: { x: number; y: number; t: number }[] = []
    let presentationRaf: number | null = null
    // One-shot wake so opaque strokes don't keep the RAF loop alive.
    let inkWakeTimer: number | null = null

    const syncMouseNav = () => {
      viewer.setMouseNavEnabled(
        !(selectionModeRef.current || canvasEditModeRef.current || presentationTool === 'ink'),
      )
    }
    syncMouseNavRef.current = syncMouseNav

    const projectToCanvas = (p: { x: number; y: number }) =>
      viewer.viewport.pixelFromPoint(new OpenSeadragon.Point(p.x, p.y), true)

    const reprojectInk = () => {
      for (const stroke of inkStrokes) {
        stroke.element.setAttribute('d', strokePathD(stroke.points.map(projectToCanvas)))
      }
    }

    const clearInk = () => {
      inkDrawing = null
      inkLastPx = null
      for (const stroke of inkStrokes) stroke.element.remove()
      inkStrokes.length = 0
    }

    const presentationTick = () => {
      presentationRaf = null
      const now = performance.now()
      while (trailPoints.length > 0 && now - trailPoints[0].t > LASER_TRAIL_MS) {
        trailPoints.shift()
      }
      presentationUi.trailDots.forEach((dot, i) => {
        const point = trailPoints[trailPoints.length - 1 - i]
        if (!point) {
          dot.setAttribute('opacity', '0')
          return
        }
        dot.setAttribute('cx', point.x.toFixed(1))
        dot.setAttribute('cy', point.y.toFixed(1))
        dot.setAttribute('r', Math.max(0.5, LASER_CORE_RADIUS - i * 0.3).toFixed(1))
        dot.setAttribute('opacity', (trailAlpha(now - point.t) * 0.7).toFixed(2))
      })
      let inkFading = false
      let inkWakeAt = Number.POSITIVE_INFINITY
      for (let i = inkStrokes.length - 1; i >= 0; i -= 1) {
        const stroke = inkStrokes[i]
        if (stroke.finishedAt == null) continue
        const alpha = inkStrokeAlpha(now - stroke.finishedAt)
        if (alpha <= 0) {
          stroke.element.remove()
          inkStrokes.splice(i, 1)
        } else {
          stroke.element.setAttribute('opacity', alpha.toFixed(2))
          if (alpha < 1) inkFading = true
          else inkWakeAt = Math.min(inkWakeAt, stroke.finishedAt + INK_FADE_START_MS)
        }
      }
      if (trailPoints.length > 0 || inkFading) {
        presentationRaf = window.requestAnimationFrame(presentationTick)
      } else if (inkWakeAt !== Number.POSITIVE_INFINITY) {
        // Opaque strokes look identical every frame — wake once when the
        // earliest one reaches its fade start instead of spinning on RAF.
        if (inkWakeTimer != null) window.clearTimeout(inkWakeTimer)
        inkWakeTimer = window.setTimeout(
          () => {
            inkWakeTimer = null
            ensurePresentationTicker()
          },
          Math.max(0, inkWakeAt - now),
        )
      }
    }
    const ensurePresentationTicker = () => {
      if (presentationRaf == null) {
        presentationRaf = window.requestAnimationFrame(presentationTick)
      }
    }

    const startInkStroke = (position: OpenSeadragon.Point) => {
      const vp = viewer.viewport.pointFromPixel(position)
      const stroke: InkStroke = {
        points: [{ x: vp.x, y: vp.y }],
        finishedAt: null,
        element: presentationUi.createStrokeElement(),
      }
      inkStrokes.push(stroke)
      if (inkStrokes.length > MAX_INK_STROKES) {
        inkStrokes.shift()?.element.remove()
      }
      inkDrawing = stroke
      inkLastPx = position
      stroke.element.setAttribute('d', strokePathD([{ x: position.x, y: position.y }]))
      ensurePresentationTicker()
    }

    const appendInkPoint = (position: OpenSeadragon.Point) => {
      if (!inkDrawing || !inkLastPx) return
      const dx = position.x - inkLastPx.x
      const dy = position.y - inkLastPx.y
      if (dx * dx + dy * dy < INK_MIN_POINT_PX * INK_MIN_POINT_PX) return
      inkLastPx = position
      const vp = viewer.viewport.pointFromPixel(position)
      inkDrawing.points.push({ x: vp.x, y: vp.y })
      // Append the new segment only — reprojecting the whole polyline per
      // sample would make long strokes quadratic.
      const px = projectToCanvas({ x: vp.x, y: vp.y })
      const d = inkDrawing.element.getAttribute('d') ?? ''
      inkDrawing.element.setAttribute('d', `${d} L${px.x.toFixed(1)} ${px.y.toFixed(1)}`)
    }

    const finishInkStroke = () => {
      if (!inkDrawing) return
      // A lone point needs a degenerate segment so the round caps render a dot.
      if (inkDrawing.points.length === 1) {
        inkDrawing.points.push({ ...inkDrawing.points[0] })
        reprojectInk()
      }
      inkDrawing.finishedAt = performance.now()
      inkDrawing = null
      inkLastPx = null
      ensurePresentationTicker()
    }

    const laserMoved = (position: OpenSeadragon.Point) => {
      presentationUi.setLaserVisible(true)
      presentationUi.setLaserPosition(position.x, position.y)
      trailPoints.push({ x: position.x, y: position.y, t: performance.now() })
      if (trailPoints.length > LASER_TRAIL_POINTS) trailPoints.shift()
      ensurePresentationTicker()
    }

    const setPresentationTool = (tool: PresentationTool | null) => {
      if (tool === presentationTool) return
      // A canvas draft gates arming: its cancel flow may open a discard
      // prompt, and "Keep editing" leaves edit mode active — a pointer tool
      // must never arm over the Fabric canvas. The queued tool arms via
      // notifyCanvasEditExited when edit mode actually exits.
      if (tool != null && canvasEditModeRef.current && canvasCancelRef.current) {
        pendingPresentationTool = tool
        void canvasCancelRef.current()
        return
      }
      const leaving = presentationTool
      presentationTool = tool
      // Arming Ink pauses Marker Playback; the bar stays open (#2069).
      if (tool === 'ink') playbackCtl.current.pause()
      if (leaving === 'laser') {
        presentationUi.setLaserVisible(false)
        trailPoints.length = 0
      }
      if (leaving === 'ink') finishInkStroke()
      viewer.canvas.style.cursor = ''
      if (tool != null) {
        setMarkerMode(false)
        if (selectionModeRef.current) {
          selectionModeRef.current = false
          setSelectionDrawing(false)
          setButtonIcons(selectionButton, 'selection')
        }
        emitToolbarAction(tool === 'laser' ? 'laser_pointer_on' : 'ink_on')
      } else if (leaving != null) {
        emitToolbarAction(leaving === 'laser' ? 'laser_pointer_off' : 'ink_off')
      }
      if (tool === 'laser') {
        // The dot stays hidden until the first pointermove — no stale (0,0).
        presentationUi.setLaserVisible(false)
        viewer.canvas.style.cursor = 'none'
      } else if (tool === 'ink') {
        viewer.canvas.style.cursor = 'crosshair'
      }
      syncMouseNav()
      setButtonIcons(laserButton, tool === 'laser' ? 'laser_pointer_active' : 'laser_pointer')
      setButtonIcons(inkButton, tool === 'ink' ? 'ink_active' : 'ink')
    }

    const toggleSelectionMode = () => {
      setMarkerMode(false)
      selectionModeRef.current = !selectionModeRef.current
      emitToolbarAction(selectionModeRef.current ? 'selection_mode_on' : 'selection_mode_off')
      if (selectionModeRef.current) setPresentationTool(null)
      syncMouseNav()
      setButtonIcons(selectionButton, selectionModeRef.current ? 'selection_active' : 'selection')
    }
    const toggleLaser = () => setPresentationTool(presentationTool === 'laser' ? null : 'laser')
    const toggleInk = () => setPresentationTool(presentationTool === 'ink' ? null : 'ink')

    const laserButton = new OpenSeadragon.Button({
      tooltip: 'Laser pointer',
      srcRest: prefix + 'laser_pointer_rest.svg',
      srcGroup: prefix + 'laser_pointer_grouphover.svg',
      srcHover: prefix + 'laser_pointer_hover.svg',
      srcDown: prefix + 'laser_pointer_pressed.svg',
      onClick: () => toggleLaser(),
    })
    laserButton.element.style.lineHeight = '0'
    const laserWrapper = document.createElement('div')
    laserWrapper.style.display = 'none'
    laserWrapper.appendChild(laserButton.element)

    const inkButton = new OpenSeadragon.Button({
      tooltip: 'Freehand ink',
      srcRest: prefix + 'ink_rest.svg',
      srcGroup: prefix + 'ink_grouphover.svg',
      srcHover: prefix + 'ink_hover.svg',
      srcDown: prefix + 'ink_pressed.svg',
      onClick: () => toggleInk(),
    })
    inkButton.element.style.lineHeight = '0'
    const inkWrapper = document.createElement('div')
    inkWrapper.style.display = 'none'
    inkWrapper.appendChild(inkButton.element)

    // Toolbar keyboard shortcuts — H: home, B: selection box, L: laser,
    // I: ink. Chosen to avoid OSD's own keys (WASD/arrows pan, F flips,
    // R rotates, 0 homes, J/K page). Laser/ink mirror their buttons and
    // only respond in full-page. Ignored while typing, inside dialogs, or
    // when the pointer/focus belongs to a different viewer on the page.
    const handleToolbarKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return
      const target = event.target
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable ||
          target.closest('[role="dialog"]') != null)
      ) {
        return
      }
      if (target instanceof Node && !viewer.element.contains(target)) {
        // Focus inside a different mounted viewer (e.g. a collection pane)
        // wins over merely hovering this one; a keypress outside every
        // viewer goes to whichever viewer is hovered.
        const insideOtherViewer = Array.from(mountedViewerElements).some(
          (el) => el !== viewer.element && el.contains(target),
        )
        if (insideOtherViewer || !viewer.container.matches(':hover')) return
      }
      switch (event.key.toLowerCase()) {
        case 'h':
          viewer.viewport.goHome()
          break
        case 'b':
          toggleSelectionMode()
          break
        case 'l':
          if (viewer.isFullPage()) toggleLaser()
          break
        case 'i':
          if (viewer.isFullPage()) toggleInk()
          break
        case ' ': {
          // Space keeps its native activation on focused controls — a
          // focused toolbar button must press on Space, not toggle
          // playback — and an unhandled Space is never prevented.
          const onInteractive =
            target instanceof Element &&
            target.closest(
              'button, a, [role="button"], [role="menuitem"], [role="checkbox"], [role="switch"], input, textarea, select, [contenteditable]',
            ) != null
          if (!viewer.isFullPage() || !playbackCtl.current.open || onInteractive) return
          playbackCtl.current.playPause()
          break
        }
        case '[':
          if (viewer.isFullPage() && playbackCtl.current.open) playbackCtl.current.prev()
          break
        case ']':
          if (viewer.isFullPage() && playbackCtl.current.open) playbackCtl.current.next()
          break
        default:
          return
      }
      event.preventDefault()
    }
    document.addEventListener('keydown', handleToolbarKey)
    mountedViewerElements.add(viewer.element)

    // Full-page entry arms the laser; exit disarms and clears all ink.
    // Auto-arming is skipped while canvas edit mode is active — annotation
    // editing works in full-page too, so entering must not tear it down.
    const applyFullPagePresentation = (fullPage: boolean) => {
      laserWrapper.style.display = fullPage ? 'inline-block' : 'none'
      inkWrapper.style.display = fullPage ? 'inline-block' : 'none'
      if (fullPage) {
        // Editing continues into full-page, so the entry auto-arm becomes a
        // queued arm — the laser turns on when edit mode exits.
        if (canvasEditModeRef.current) pendingPresentationTool = 'laser'
        else setPresentationTool('laser')
      } else {
        pendingPresentationTool = null
        setPresentationTool(null)
        clearInk()
      }
    }

    // When canvas edit mode exits, arm the tool a presenter queued behind a
    // dirty-draft discard prompt — but only while still in full-page, since
    // the buttons are hidden otherwise.
    notifyCanvasEditExitedRef.current = () => {
      if (pendingMarkerPlacement) {
        pendingMarkerPlacement = false
        setMarkerMode(true)
        return
      }
      const pending = pendingPresentationTool
      pendingPresentationTool = null
      if (pending != null && viewer.isFullPage()) setPresentationTool(pending)
    }

    // User testing found the +/- and rotation buttons useless while
    // presenting; hide them in full-screen so the dock stays decluttered.
    // They stay in normal view (#1877). The canvas-edit pencil joins the
    // list at creation below: full-page is presenter mode, editing happens
    // in normal view.
    const fullPageHiddenEls: HTMLElement[] = []
    const setNavControlsHidden = (hidden: boolean) => {
      // Restore 'inline-block' — ControlDock.addControl sets it inline; a
      // blank string would collapse the buttons to display:block stacking.
      for (const el of fullPageHiddenEls) {
        el.style.display = hidden ? 'none' : 'inline-block'
      }
    }
    for (const button of [
      viewer.zoomInButton,
      viewer.zoomOutButton,
      viewer.rotateLeftButton,
      viewer.rotateRightButton,
    ]) {
      if (button?.element) fullPageHiddenEls.push(button.element)
    }

    // --- Mouse tracker for drawing selection rectangles ---
    let currentRect: OpenSeadragon.Rect | null = null

    const selectionTracker = new OpenSeadragon.MouseTracker({
      // Scoped to the container, not viewer.element: event.position is
      // element-relative, and the container's top edge can sit below the
      // element's (the full-page filmstrip insets it) — element scope
      // would offset the laser/ink/selection math by that gap (#2051).
      element: viewer.container,
      // CanvasOverlay portals its UI (edit toolbar, link annotations, fabric
      // canvas) into viewer.container, inside this tracker's element. Without
      // this guard the tracker would capture every such press to its own
      // element — retargeting pointerup/click away from the real target
      // — and preventDefault the pointerdown, which suppresses focus and
      // breaks the toolbar's arrow-key nudge. preventGesture skips both.
      preProcessEventHandler: (event: OpenSeadragon.PreProcessMouseTrackerEvent) => {
        if (markerMode) {
          event.preventGesture = true
          event.preventDefault = false
          return
        }
        if (event.eventType === 'click') event.preventDefault = false
        const target = event.originalEvent?.target
        if (target instanceof Element && target.closest('[data-hriv-canvas-ui]')) {
          event.preventGesture = true
          event.preventDefault = false
          return
        }
        // A press on the OSD control dock or navigator must not start a rect
        // or ink stroke — but check only gesture START: once OSD captures the
        // pointer, every move/up retargets to the tracker's element (outside
        // viewer.canvas), and blocking those would cancel the drag (#1881).
        if (
          event.eventType === 'pointerdown' &&
          target instanceof Element &&
          !viewer.canvas.contains(target)
        ) {
          event.preventGesture = true
        }
      },
      pressHandler: (event: OpenSeadragon.MouseTrackerEvent) => {
        if (presentationTool === 'ink') {
          if (event.position) startInkStroke(event.position)
          return
        }
        if (!selectionModeRef.current || !event.position) return
        setSelectionDrawing(true)
        const overlayElement = document.createElement('div')
        overlayElement.style.border = '2px solid red'
        overlayElement.style.boxSizing = 'border-box'
        const viewportPos = viewer.viewport.pointFromPixel(event.position)
        viewer.addOverlay(
          overlayElement,
          new OpenSeadragon.Rect(viewportPos.x, viewportPos.y, 0, 0),
        )
        overlaysRef.current.push(overlayElement)

        // Create measurement labels
        const widthLabel = createMeasurementLabel()
        const heightLabel = createMeasurementLabel()
        labelContainer.appendChild(widthLabel)
        labelContainer.appendChild(heightLabel)

        dragRef.current = { overlayElement, startPos: viewportPos, widthLabel, heightLabel }
        currentRect = new OpenSeadragon.Rect(viewportPos.x, viewportPos.y, 0, 0)
      },
      moveHandler: (event: OpenSeadragon.MouseTrackerEvent) => {
        if (presentationTool !== 'laser' || !event.position) return
        laserMoved(event.position)
      },
      leaveHandler: () => {
        presentationUi.setLaserVisible(false)
        trailPoints.length = 0
      },
      dragHandler: (event: OpenSeadragon.MouseTrackerEvent) => {
        if (inkDrawing) {
          if (event.position) appendInkPoint(event.position)
          return
        }
        if (!dragRef.current || !event.position) return
        const viewportPos = viewer.viewport.pointFromPixel(event.position)
        let diffX = viewportPos.x - dragRef.current.startPos.x
        let diffY = viewportPos.y - dragRef.current.startPos.y

        // Hold Shift to constrain the rectangle to a square
        const origEvent = event.originalEvent as MouseEvent | undefined
        if (origEvent?.shiftKey) {
          const maxDim = Math.max(Math.abs(diffX), Math.abs(diffY))
          diffX = (Math.sign(diffX) || 1) * maxDim
          diffY = (Math.sign(diffY) || 1) * maxDim
        }

        const location = new OpenSeadragon.Rect(
          Math.min(dragRef.current.startPos.x, dragRef.current.startPos.x + diffX),
          Math.min(dragRef.current.startPos.y, dragRef.current.startPos.y + diffY),
          Math.abs(diffX),
          Math.abs(diffY),
        )
        viewer.updateOverlay(dragRef.current.overlayElement, location)
        currentRect = location

        // Update measurement labels during drag
        updateMeasurementLabels(location, dragRef.current.widthLabel, dragRef.current.heightLabel)
      },
      releaseHandler: () => {
        if (inkDrawing) {
          finishInkStroke()
          return
        }
        if (!dragRef.current) return
        // Store the final rect and labels for repositioning on zoom/pan
        if (currentRect && currentRect.width > 0 && currentRect.height > 0) {
          labelPairs.push({
            key: nextSelectionKey++,
            rect: currentRect,
            widthLabel: dragRef.current.widthLabel,
            heightLabel: dragRef.current.heightLabel,
          })
          syncCountSelections()
          emitOverlays()
          updateClearButtonState()
          updateLockIcon()
        } else {
          // Remove phantom overlay and labels for click-without-drag
          viewer.removeOverlay(dragRef.current.overlayElement)
          overlaysRef.current = overlaysRef.current.filter(
            (el) => el !== dragRef.current!.overlayElement,
          )
          dragRef.current.widthLabel.remove()
          dragRef.current.heightLabel.remove()
        }
        dragRef.current = null
        currentRect = null
        selectionModeRef.current = false
        setSelectionDrawing(false)
        syncMouseNav()
        setButtonIcons(selectionButton, 'selection')
      },
    })

    // Reposition measurement labels when the viewport changes (zoom/pan)
    const repositionLabels = () => {
      for (const pair of labelPairs) {
        updateMeasurementLabels(pair.rect, pair.widthLabel, pair.heightLabel)
      }
      // Also reposition labels for the rectangle currently being drawn
      if (dragRef.current && currentRect) {
        updateMeasurementLabels(
          currentRect,
          dragRef.current.widthLabel,
          dragRef.current.heightLabel,
        )
      }
    }
    viewer.addHandler('animation', repositionLabels)
    viewer.addHandler('animation-finish', repositionLabels)
    // Ink strokes are image-anchored: reproject viewport points on every
    // viewport/frame change so they track the underlying structures.
    for (const eventName of [
      'animation',
      'animation-finish',
      'resize',
      'viewport-change',
      'open',
    ] as const) {
      viewer.addHandler(eventName, reprojectInk)
    }

    // --- Lock overlay toolbar button (visible to admin/instructor) ---
    let lockButton: OpenSeadragon.Button | null = null
    let lockWrapper: HTMLDivElement | null = null
    const updateLockIcon = () => {
      if (!lockButton) return
      const locked = overlaysLockedRef.current
      const empty = overlaysRef.current.length === 0
      const state = locked ? 'lock_closed' : 'lock_open'
      setButtonIcons(lockButton, state)
      // The closed-lock icon fills red; no extra outline is needed.
      lockButton.element.style.outline = 'none'
      // Disable when not locked and no rectangles exist
      const disabled = !locked && empty
      if (lockWrapper) lockWrapper.style.display = disabled ? 'none' : 'inline-block'
      lockButton.element.style.opacity = disabled ? '0.3' : '1'
      lockButton.element.style.pointerEvents = disabled ? 'none' : 'auto'
      if (lockWrapper) {
        lockWrapper.style.cursor = disabled ? 'not-allowed' : 'pointer'
        const titleText = locked
          ? 'Unlock selection rectangles'
          : empty
            ? 'No selection rectangles to lock'
            : 'Lock selection rectangles'
        lockWrapper.title = titleText
        lockButton.element.title = titleText
      }
    }
    if (canEditContentRef.current) {
      lockButton = new OpenSeadragon.Button({
        tooltip: 'Lock selection rectangles',
        srcRest: prefix + 'lock_open_rest.svg',
        srcGroup: prefix + 'lock_open_grouphover.svg',
        srcHover: prefix + 'lock_open_hover.svg',
        srcDown: prefix + 'lock_open_pressed.svg',
        onClick: () => {
          emitToolbarAction(overlaysLockedRef.current ? 'overlays_unlock' : 'overlays_lock')
          if (overlaysLockedRef.current) {
            onUnlockOverlaysRef.current?.()
          } else {
            const rects: OverlayRect[] = labelPairs.slice(0, MAX_SHARE_OVERLAYS).map((p) => ({
              x: p.rect.x,
              y: p.rect.y,
              w: p.rect.width,
              h: p.rect.height,
            }))
            if (rects.length > 0) {
              onLockOverlaysRef.current?.(rects)
            }
          }
        },
      })
      lockButton.element.style.lineHeight = '0'
      lockWrapper = document.createElement('div')
      lockWrapper.style.display = 'inline-block'
      lockWrapper.appendChild(lockButton.element)
      viewer.addControl(lockWrapper, {
        anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
      })
      updateLockIcon()
    }

    // The clear button rides inside the selection wrapper added above —
    // not a control of its own, so ControlDock never forces its display
    // and updateClearButtonState's initial 'none' holds.
    updateClearButtonState()

    // Presentation tools dock after the selection-adjacent controls (the
    // selection+clear wrapper, lock) so they sit right after; laser/ink
    // are hidden outside full-page anyway.
    viewer.addControl(laserWrapper, {
      anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
    })
    viewer.addControl(inkWrapper, {
      anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
    })

    // --- Canvas edit mode toolbar button (visible to admin/instructor) ---
    // Docked last so the pencil is always the final icon in the toolbar.
    if (canEditContentRef.current) {
      const canvasEditButton = new OpenSeadragon.Button({
        tooltip: 'Canvas annotations (add shapes, text, links)',
        srcRest: prefix + 'canvas_edit_rest.svg',
        srcGroup: prefix + 'canvas_edit_grouphover.svg',
        srcHover: prefix + 'canvas_edit_hover.svg',
        srcDown: prefix + 'canvas_edit_pressed.svg',
        onClick: () => {
          const entering = !canvasEditModeRef.current
          emitToolbarAction(entering ? 'canvas_edit_on' : 'canvas_edit_off')
          if (!entering && canvasCancelRef.current) {
            // Exit through the overlay's cancel flow so unsaved changes are discarded
            void canvasCancelRef.current()
            return
          }
          canvasEditModeRef.current = entering
          if (entering) setMarkerMode(false)
          setCanvasEditMode(entering)
          if (entering) setPresentationTool(null)
          syncMouseNav()
          onCanvasEditModeChangeRef.current?.(entering)
          setButtonIcons(canvasEditButton, entering ? 'canvas_edit_active' : 'canvas_edit')
        },
      })
      canvasEditButton.element.style.lineHeight = '0'
      // Hidden in full-page like zoom/rotate: presenting and editing are
      // separate modes — exit full-screen to reach the pencil again.
      fullPageHiddenEls.push(canvasEditButton.element)
      viewer.addControl(canvasEditButton.element, {
        anchor: OpenSeadragon.ControlAnchor.BOTTOM_LEFT,
      })

      // Allow external code (e.g. CanvasOverlay "Done" button) to update the button state
      updateCanvasEditUiRef.current = (active: boolean) => {
        setButtonIcons(canvasEditButton, active ? 'canvas_edit_active' : 'canvas_edit')
      }
    }

    // Keep the bottom-left toolbar above the canvas edit overlay (zIndex 15/20)
    // so its buttons stay visible and clickable while in canvas edit mode.
    let toolbarAnchor: HTMLElement | null = selectionButton.element
    while (toolbarAnchor && toolbarAnchor.parentElement !== viewer.container) {
      toolbarAnchor = toolbarAnchor.parentElement
    }
    if (toolbarAnchor) toolbarAnchor.style.zIndex = '25'
    setToolbarDock(toolbarAnchor)

    // --- Top-right viewport control (e.g. the "Image details" trigger) ---
    // Anchored as an OSD control so autoFade fades it with the toolbar;
    // keyboard focus keeps it (and the controls) visible.
    const topRightControl = document.createElement('div')
    topRightControl.style.display = 'inline-block'
    topRightControl.style.lineHeight = '0'
    const topLeftControl =
      imageId != null && (markersEnabled || hasViewportLeftControl)
        ? document.createElement('div')
        : null
    if (topLeftControl) {
      topLeftControl.style.display = 'inline-block'
      topLeftControl.style.lineHeight = '0'
    }
    const keepControlsEnabled = () => viewer.setControlsEnabled(true)
    // Don't start auto-hide when focus moves within the control, or while
    // the pointer still hovers the viewer — OSD's own leave handler resumes it.
    const releaseControls = (e: FocusEvent) => {
      if (e.relatedTarget instanceof Node && topRightControl.contains(e.relatedTarget)) return
      if (e.relatedTarget instanceof Node && topLeftControl?.contains(e.relatedTarget)) return
      if (viewer.container.matches(':hover')) return
      viewer.setControlsEnabled(false)
    }
    topRightControl.addEventListener('focusin', keepControlsEnabled)
    topRightControl.addEventListener('focusout', releaseControls)
    viewer.addControl(topRightControl, {
      anchor: OpenSeadragon.ControlAnchor.TOP_RIGHT,
    })
    let topRightAnchor: HTMLElement | null = topRightControl
    while (topRightAnchor && topRightAnchor.parentElement !== viewer.container) {
      topRightAnchor = topRightAnchor.parentElement
    }
    if (topRightAnchor) topRightAnchor.style.zIndex = '26'
    setControlWrapper(topRightControl)
    if (topLeftControl) {
      topLeftControl.addEventListener('focusin', keepControlsEnabled)
      topLeftControl.addEventListener('focusout', releaseControls)
      viewer.addControl(topLeftControl, { anchor: OpenSeadragon.ControlAnchor.TOP_LEFT })
      let anchor: HTMLElement | null = topLeftControl
      while (anchor && anchor.parentElement !== viewer.container) anchor = anchor.parentElement
      // Above the z30 viewport overlays — the filmstrip overlay band sits
      // at z30; keep the corner triggers clickable wherever they land.
      if (anchor) anchor.style.zIndex = '31'
      setLeftControlWrapper(topLeftControl)
    }

    // --- Magnification factor badge (inside the navigator mini-map) ---
    // Only visible when the image has measurement settings (scale + unit).
    const magBadge = document.createElement('div')
    magBadge.style.position = 'absolute'
    magBadge.style.bottom = '2px'
    magBadge.style.left = '2px'
    magBadge.style.minWidth = '28px'
    magBadge.style.height = '18px'
    magBadge.style.lineHeight = '18px'
    magBadge.style.textAlign = 'center'
    magBadge.style.padding = '0 3px'
    magBadge.style.fontFamily = 'monospace'
    magBadge.style.fontSize = '11px'
    magBadge.style.fontWeight = '700'
    magBadge.style.color = '#e0e0e0'
    magBadge.style.background = 'rgba(0,0,0,0.6)'
    magBadge.style.borderRadius = '3px'
    magBadge.style.userSelect = 'none'
    magBadge.style.pointerEvents = 'none'
    magBadge.style.zIndex = '1'
    magBadge.style.display = 'none'
    if (viewer.navigator) {
      viewer.navigator.element.appendChild(magBadge)
    }

    // OSD wraps each control in an inline-block wrapper that sits on a text
    // baseline; the line-box strut leaves a few px of dead space under the
    // bottom-anchored chrome. Bottom-align every element in the bottom docks so
    // the toolbar and navigator sit flush with the bottom edge of the frame.
    let navigatorAnchor: HTMLElement | null = viewer.navigator?.element ?? null
    while (navigatorAnchor && navigatorAnchor.parentElement !== viewer.container) {
      navigatorAnchor = navigatorAnchor.parentElement
    }
    for (const dock of [toolbarAnchor, navigatorAnchor]) {
      dock?.querySelectorAll<HTMLElement>('*').forEach((el) => {
        el.style.verticalAlign = 'bottom'
      })
    }

    const updateMagnification = () => {
      if (!viewer.viewport) return
      const imageZoom = viewer.viewport.viewportToImageZoom(viewer.viewport.getZoom())
      const mag = computeMagnification(imageZoom, measurementRef.current, window.devicePixelRatio)
      if (mag === undefined) {
        magBadge.style.display = 'none'
        return
      }
      magBadge.style.display = ''
      const rounded = Math.round(mag)
      magBadge.textContent = rounded < 1 ? '<1X' : `${rounded}X`
    }
    viewer.addHandler('animation', updateMagnification)
    viewer.addHandler('animation-finish', updateMagnification)
    updateMagnificationRef.current = updateMagnification

    // Expose a function to reactively update lock/clear UI when overlaysLocked changes
    updateLockUiRef.current = () => {
      updateLockIcon()
      updateClearButtonState()
    }

    // Expose viewer instance to React state for child components
    setViewerInstance(viewer)
    setPanelHost(containerRef.current)
    onViewerReadyRef.current?.(viewer)

    // Restore viewport state and initial overlays after the image has loaded
    viewer.addOnceHandler('open', () => {
      const duration = viewStartTimeRef.current
        ? Math.round(performance.now() - viewStartTimeRef.current)
        : undefined
      emitEvent({
        event: 'image.view.ready',
        action: 'view',
        outcome: 'success',
        duration_ms: duration,
        image_id: imageIdRef.current,
        category_id: categoryIdRef.current,
      })
      if (duration !== undefined) {
        emitFrontendPerformance({
          metric: 'image_ready',
          value: duration,
          unit: 'ms',
          imageId: imageIdRef.current,
          categoryId: categoryIdRef.current,
        })
      }
      const viewportToRestore = pendingRenewalViewportRef.current ?? initialViewport
      pendingRenewalViewportRef.current = null
      if (viewportToRestore) {
        viewer.viewport.zoomTo(viewportToRestore.zoom, undefined, true)
        viewer.viewport.panTo(
          new OpenSeadragon.Point(viewportToRestore.x, viewportToRestore.y),
          true,
        )
        if (viewportToRestore.rotation) {
          viewer.viewport.setRotation(viewportToRestore.rotation, true)
        }
      }
      // Restore overlay rectangles from share link
      if (initialOverlays?.length) {
        for (const r of initialOverlays.slice(0, MAX_SHARE_OVERLAYS)) {
          addOverlayRect(r)
        }
        updateClearButtonState()
        updateLockIcon()
      }
      updateMagnification()
      homeViewportAtLastSettledStateRef.current = isViewportAtHome(viewer)
    })

    viewer.addHandler('open-failed', (event) => {
      if (imageIdRef.current && isTileTokenAuthorizationFailure(event)) {
        scheduleTileSourceRenewal()
        return
      }
      const duration = viewStartTimeRef.current
        ? Math.round(performance.now() - viewStartTimeRef.current)
        : undefined
      const errorMessage = typeof event?.message === 'string' ? event.message : undefined
      emitEvent({
        event: 'image.view.failed',
        action: 'view',
        outcome: 'failure',
        duration_ms: duration,
        image_id: imageIdRef.current,
        category_id: categoryIdRef.current,
        error_message: errorMessage,
      })
      emitFrontendError({
        action: 'image_viewer_open',
        error: 'image_viewer',
        errorCode: 'image_viewer_open_failed',
        message: errorMessage,
        imageId: imageIdRef.current,
        categoryId: categoryIdRef.current,
      })
      // Non-auth open failures (deleted image, dead tile host) used to only
      // emit telemetry — surface them so hosts can react (the sequence
      // viewer skips the broken member; the image view shows a snackbar).
      onErrorRef.current?.(
        'This image could not be loaded. It may have been removed or you may not have access to it.',
      )
    })

    viewer.addHandler('tile-load-failed', (event) => {
      if (isTileTokenAuthorizationFailure(event, true)) scheduleTileSourceRenewal()
    })
    viewer.addHandler('add-item-failed', (event) => {
      if (isTileTokenAuthorizationFailure(event)) scheduleTileSourceRenewal()
    })

    // Reset rotation to 0 when the home button is clicked
    viewer.addHandler('home', () => {
      emitToolbarAction('home')
      viewer.viewport.setRotation(0)
    })
    // Swap the fullscreen button between outward and inward arrows.
    const syncFullPageIcon = () => {
      const fullPageButton = viewer.fullPageButton
      if (!fullPageButton) return
      const fullPage = viewer.isFullPage()
      setButtonIcons(fullPageButton, fullPage ? 'exitfullpage' : 'fullpage')
      fullPageButton.element.title = fullPage ? 'Exit full screen' : 'Full screen'
    }
    viewer.addHandler('full-page', (event) => {
      // Fires on both enter and exit; count only entering full screen.
      if (event.fullPage) emitToolbarAction('full_screen')
      syncFullPageIcon()
      setNavControlsHidden(event.fullPage)
      setFullPage(event.fullPage)
      applyFullPagePresentation(event.fullPage)
      // Full-page entry abandons an open marker draft/edit (the form isn't
      // dirty-tracked, unlike canvas annotations); exit closes Playback.
      if (event.fullPage) playbackCtl.current.cancelEdit()
      else playbackCtl.current.close()
      syncMarkerButton()
    })
    // Run once now: a setFullPage(true) from the fullscreen handoff path can
    // fire 'full-page' before this handler is registered.
    syncFullPageIcon()
    setNavControlsHidden(viewer.isFullPage())
    setFullPage(viewer.isFullPage())
    applyFullPagePresentation(viewer.isFullPage())
    syncMarkerButtonRef.current = syncMarkerButton
    syncMarkerButton()
    viewer.addHandler('resize', () => {
      pendingHomeResize = homeViewportAtLastSettledStateRef.current
    })
    viewer.addHandler('viewport-change', () => {
      const refitHome = pendingHomeResize
      pendingHomeResize = null
      if (refitHome) {
        viewer.viewport.fitBounds(viewer.viewport.getHomeBounds(), true)
        emitViewport()
      }
      homeViewportAtLastSettledStateRef.current = isViewportAtHome(viewer)
    })

    // Any user-driven pan/zoom or canvas key closes the open callout card.
    // These canvas-* events only fire from gesture/keyboard input — the
    // programmatic navigateToMarker animation raises pan/zoom instead, so an
    // opening click never closes its own card (#2068). The OSD zoom/home
    // toolbar buttons close via the document outside-press handler.
    const closeOpenCard = () => {
      setOpenCardId(null)
      setSuspendedCardId(null)
      // A user pan/zoom gesture also pauses Marker Playback, bar kept (#2069).
      playbackCtl.current.pause()
    }
    // Navigator gestures (minimap click/drag/scroll) and double-click /
    // touch double-tap zoom are user gestures too. canvas-key ignores the
    // keys handled as toolbar shortcuts — [, ], Space and the L/I
    // presentation toggles — while real navigation keys still close.
    const closesOnGesture = (eventName: string, event: unknown) => {
      if (eventName !== 'canvas-key') return true
      const key = (event as { originalEvent?: { key?: string } }).originalEvent?.key
      return key == null || ![' ', '[', ']', 'l', 'L', 'i', 'I'].includes(key)
    }
    for (const eventName of [
      'canvas-drag',
      'canvas-scroll',
      'canvas-pinch',
      'canvas-key',
      'canvas-double-click',
      'navigator-click',
      'navigator-drag',
      'navigator-scroll',
    ] as const)
      viewer.addHandler(eventName, (event) => {
        if (closesOnGesture(eventName, event)) closeOpenCard()
      })

    const pinchRotationTracker = createPinchRotationTracker()

    // Damp the touch pinch-rotate gesture. OpenSeadragon rotates the viewport
    // 1:1 with finger movement, which is hard to control on mobile. Require a
    // clear rotation before activating, then apply a scaled-down delta.
    viewer.addHandler('canvas-pinch', (event) => {
      const points = event.gesturePoints
      if (!points || points.length < 2) return
      event.preventDefaultRotateAction = true
      const timestamp = event.originalEvent?.timeStamp ?? performance.now()
      const { rotationDelta, suppressZoom } = pinchRotationTracker.update(
        points[0].lastPos,
        points[1].lastPos,
        points[0].currentPos,
        points[1].currentPos,
        event.lastDistance,
        event.distance,
        timestamp,
      )
      event.preventDefaultZoomAction = suppressZoom
      if (rotationDelta === 0) return
      const pivot = viewer.viewport.pointFromPixel(event.center, true)
      viewer.viewport.rotateTo(viewer.viewport.getRotation(true) + rotationDelta, pivot, true)
    })

    viewer.addHandler('animation-finish', () => {
      if (pendingHomeResize == null) {
        homeViewportAtLastSettledStateRef.current = isViewportAtHome(viewer)
      }
      emitViewport()
    })

    return () => {
      const dwellMs = viewStartTimeRef.current
        ? Math.round(performance.now() - viewStartTimeRef.current)
        : undefined
      emitEventNow({
        event: 'image.view.ended',
        action: 'view',
        outcome: 'success',
        duration_ms: dwellMs,
        image_id: imageIdRef.current,
        category_id: categoryIdRef.current,
      })
      selectionModeRef.current = false
      dragRef.current = null
      overlaysRef.current = []
      labelPairs.length = 0
      setCountSelections([])
      setSelectionDrawing(false)
      canvasEditModeRef.current = false
      setCanvasEditMode(false)
      setViewerInstance(null)
      setPanelHost(null)
      presentationTool = null
      pendingPresentationTool = null
      if (presentationRaf != null) {
        window.cancelAnimationFrame(presentationRaf)
        presentationRaf = null
      }
      if (inkWakeTimer != null) {
        window.clearTimeout(inkWakeTimer)
        inkWakeTimer = null
      }
      clearInk()
      trailPoints.length = 0
      presentationUi.svg.remove()
      setPresentationLayer(null)
      viewer.canvas.style.cursor = ''
      syncMouseNavRef.current = null
      notifyCanvasEditExitedRef.current = null
      if (renewalTimerRef.current != null) {
        window.clearTimeout(renewalTimerRef.current)
        renewalTimerRef.current = null
      }
      selectionTracker.destroy()
      document.removeEventListener('keydown', handleToolbarKey)
      document.removeEventListener('keydown', cancelMarkerPlacement, true)
      mountedViewerElements.delete(viewer.element)
      topRightControl.removeEventListener('focusin', keepControlsEnabled)
      topRightControl.removeEventListener('focusout', releaseControls)
      const registeredControl = viewer.controls?.find((c) => c.element === topRightControl)
      if (registeredControl) viewer.removeControl(registeredControl)
      setControlWrapper(null)
      if (topLeftControl) {
        topLeftControl.removeEventListener('focusin', keepControlsEnabled)
        topLeftControl.removeEventListener('focusout', releaseControls)
        const control = viewer.controls?.find((c) => c.element === topLeftControl)
        if (control) viewer.removeControl(control)
      }
      setLeftControlWrapper(null)
      onViewerReadyRef.current?.(null)
      if (handleFullscreenChange) {
        document.removeEventListener(OpenSeadragon.fullScreenEventName, handleFullscreenChange)
      }
      const cleanupHandoffKey = fullScreenHandoffKeyRef.current
      if (viewer.isFullPage()) {
        viewer.setFullPage(false)
        // Native fullscreen in any form (standard or prefixed) takes this path;
        // only full-page without browser fullscreen is the fallback below.
        if (OpenSeadragon.isFullScreen()) {
          if (cleanupHandoffKey == null) {
            OpenSeadragon.exitFullScreen()
          } else {
            pendingFullScreenHandoff = cleanupHandoffKey
            pendingHandoffIsFallback = false
            window.setTimeout(() => {
              if (pendingFullScreenHandoff !== cleanupHandoffKey) return
              pendingFullScreenHandoff = null
              if (OpenSeadragon.isFullScreen()) OpenSeadragon.exitFullScreen()
            }, 0)
          }
        } else if (cleanupHandoffKey != null) {
          // OSD's full-page fallback (no browser fullscreen): hand it to the
          // keyed replacement too, or stepping a sequence drops out of it (#1841).
          pendingFullScreenHandoff = cleanupHandoffKey
          pendingHandoffIsFallback = true
          window.setTimeout(() => {
            if (pendingFullScreenHandoff !== cleanupHandoffKey) return
            pendingFullScreenHandoff = null
            pendingHandoffIsFallback = false
          }, 0)
        }
      }
      viewer.destroy()
      viewerRef.current = null
    }
  }, [
    markersEnabled,
    viewerPanel,
    imageId,
    hasViewportLeftControl,
    initialViewport,
    initialOverlays,
    emitViewport,
    updateMeasurementLabels,
    emitToolbarAction,
    scheduleTileSourceRenewal,
    viewerMountReady,
  ])

  useEffect(() => {
    const viewer = viewerRef.current
    if (!viewer || tileSourceKey(tileSourcesRef.current) === tileSourceKey(tileSources)) return

    // A same-image refresh re-opens the pyramid — keep the live viewport
    // and overlays across the reopen (same trick as the token-renewal
    // path) so a save/refetch can't reset the user's position (#1567).
    const sameImage = openSourcesImageIdRef.current === imageId
    openSourcesImageIdRef.current = imageId
    if (sameImage) {
      pendingRenewalViewportRef.current = currentViewportState()
      viewer.addOnceHandler('open', restorePendingRenewalViewport)
    }
    tileSourcesRef.current = tileSources
    const previousPreserveOverlays = viewer.preserveOverlays
    viewer.preserveOverlays = sameImage
    try {
      viewer.open(tileSources as unknown as OpenSeadragon.TileSourceSpecifier)
    } finally {
      viewer.preserveOverlays = previousPreserveOverlays
    }
  }, [tileSourceKey, tileSources, imageId, currentViewportState, restorePendingRenewalViewport])

  // Reactively update lock/clear button UI when overlaysLocked prop changes
  useEffect(() => {
    updateLockUiRef.current?.()
  }, [overlaysLocked])

  // Handle canvas edit mode toggle from the CanvasOverlay (e.g. "Done" button)
  const handleCanvasEditModeChange = useCallback((mode: boolean) => {
    canvasEditModeRef.current = mode
    setCanvasEditMode(mode)
    syncMouseNavRef.current?.()
    updateCanvasEditUiRef.current?.(mode)
    onCanvasEditModeChangeRef.current?.(mode)
    // Arm a presentation tool that waited on this exit (#1876).
    if (!mode) notifyCanvasEditExitedRef.current?.()
  }, [])

  return (
    <Box
      sx={{
        position: 'relative',
        width: '100%',
        height,
        borderRadius: 2,
        overflow: 'hidden',
        bgcolor: 'grey.900',
      }}
    >
      <Box
        ref={containerRef}
        sx={{
          width: '100%',
          height: '100%',
        }}
      />
      {viewerInstance && (
        <CanvasOverlay
          viewer={viewerInstance}
          annotations={canvasAnnotations ?? []}
          onAnnotationsChange={onCanvasAnnotationsChange ?? (() => {})}
          canEdit={canEditContent}
          editMode={canvasEditMode}
          onEditModeChange={handleCanvasEditModeChange}
          onSaveAnnotations={onSaveCanvasAnnotations}
          isDirty={canvasDraftDirty}
          registerCancelHandler={registerCanvasCancel}
        />
      )}
      {/* Portalled into the viewer so it stays visible in OSD full-page mode. */}
      {viewerInstance &&
        createPortal(
          <Snackbar
            data-hriv-canvas-ui
            open={savedToast != null}
            autoHideDuration={6000}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            onClose={(_, reason) => {
              if (reason !== 'clickaway') setSavedToast(null)
            }}
            message={
              savedToast &&
              `Saved to ${savedToast.names.length === 1 ? savedToast.names[0] : `${savedToast.names.length} Boards`}`
            }
            action={
              <Button
                color="inherit"
                size="small"
                onClick={() => {
                  const marker = savedToast?.marker
                  setSavedToast(null)
                  if (marker) beginMarkerEdit(marker)
                }}
              >
                Change
              </Button>
            }
          />,
          viewerInstance.container,
        )}
      {viewerInstance &&
        createPortal(
          <Snackbar
            data-hriv-canvas-ui
            open={markerOrderSaved != null}
            autoHideDuration={6000}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
            onClose={(_, reason) => {
              if (reason !== 'clickaway') setMarkerOrderSaved(null)
            }}
            message="Order saved"
            action={
              markerOrderSaved?.undo ? (
                <Button color="inherit" size="small" onClick={undoMarkerReorder}>
                  Undo
                </Button>
              ) : undefined
            }
          />,
          viewerInstance.container,
        )}
      <Snackbar
        open={shareCopied}
        autoHideDuration={3000}
        onClose={() => setShareCopied(false)}
        message="Link copied to clipboard"
      />
      {viewerInstance &&
        imageId != null &&
        (markersEnabled || panelEnabled || hasViewportLeftControl) && (
          <>
            {leftControlWrapper &&
              createPortal(
                <>
                  {viewportControlLeft}
                  {markersEnabled && !viewerPanel && (
                    <ImageMarkersTrigger
                      open={markersDrawerOpen}
                      count={markers.items.length}
                      badged={markersBadge}
                      hiddenActive={markersHiddenActive}
                      starredOnly={starredOnly}
                      disabled={canvasEditMode}
                      drawerId={drawerId}
                      triggerRef={markersTriggerRef}
                      pinned={drawerState.pinned}
                      onOpenChange={setMarkersDrawerOpen}
                      tooltipContainer={viewerInstance.container}
                    />
                  )}
                </>,
                leftControlWrapper,
              )}
            {panelEnabled && panelHost
              ? createPortal(
                  <ViewerSidePanel
                    open={panelOpen}
                    topInset={viewportTopInset}
                    tab={panelState.tab}
                    markersTab={markersEnabled}
                    markersBadged={markersBadge}
                    markersHiddenActive={markersHiddenActive}
                    disabled={canvasEditMode}
                    onTabChange={(tab) => {
                      if (tab === 'markers') setBadgeFor(null)
                      panelState.setTab(tab)
                    }}
                    onClose={() => {
                      panelState.setOpen(false)
                      // preventScroll: the remnant is still translated over
                      // the container's right edge mid-exit — a default
                      // focus scrolls .openseadragon-container right and
                      // leaves the whole control dock visibly offset.
                      requestAnimationFrame(() =>
                        markersTriggerRef.current?.focus({ preventScroll: true }),
                      )
                    }}
                    panelId={drawerId}
                    fullPage={fullPage}
                    details={sidePanelDetails}
                    detailsActions={sidePanelDetailsActions}
                    onEditDetails={onSidePanelEditDetails}
                    linksActions={sidePanelLinks}
                    linksHint={sidePanelLinksHint}
                    linksMembership={sidePanelLinksMembership}
                    onShareView={
                      onShareView ??
                      (() => {
                        const viewport = viewerInstance.viewport
                        const center = viewport.getCenter()
                        const url = new URL(window.location.pathname, window.location.origin)
                        url.searchParams.set('image', String(imageId))
                        url.searchParams.set('zoom', viewport.getZoom().toFixed(4))
                        url.searchParams.set('x', center.x.toFixed(6))
                        url.searchParams.set('y', center.y.toFixed(6))
                        url.searchParams.set('rotation', viewport.getRotation().toFixed(1))
                        shareOverlaysRef.current
                          .slice(0, MAX_SHARE_OVERLAYS)
                          .forEach((rect, index) => {
                            url.searchParams.set(
                              `ov${index}`,
                              [rect.x, rect.y, rect.w, rect.h]
                                .map((n) => n.toPrecision(8))
                                .join(','),
                            )
                          })
                        copyViewLink(url.href, () => setShareCopied(true), imageId, categoryId)
                      })
                    }
                    markers={
                      <ImageMarkersList
                        key={drawerIdentity}
                        fullPage={fullPage}
                        drawerId={drawerId + '-list'}
                        open={panelOpen}
                        items={drawerItems}
                        allItems={markers.items}
                        boards={markers.boards ?? undefined}
                        currentUser={auth?.currentUser ?? null}
                        draftTitle={markerDraft?.imageId === imageId ? draftTitle : undefined}
                        prefs={visibilityPrefs}
                        starredOnly={starredOnly}
                        onStarredOnlyChange={setStarredOnly}
                        starredCount={starredCount}
                        selectedId={selectedMarkerId}
                        focusId={focusMarkerId}
                        error={markers.error ?? markerOrderError}
                        onOpenBoard={handleOpenBoard}
                        onReorder={handleReorderMarkers}
                        onSelect={(item) => {
                          if (editingMarker) return
                          navigateToMarker(viewerInstance, item)
                          selectMarker(item, { reveal: false })
                          setOpenCardId(item.id)
                        }}
                        onEdit={(item) => {
                          beginMarkerEdit(item)
                        }}
                        onDelete={(item) => {
                          beginMarkerDelete(item)
                        }}
                      />
                    }
                  />,
                  panelHost,
                )
              : markersEnabled
                ? createPortal(
                    <ImageMarkersDrawer
                      key={drawerIdentity}
                      fullPage={fullPage}
                      bottomInset={
                        playback.open && fullPage && playbackBarInset.aboveDrawer
                          ? // Bar lift (bottom > 56) stacks on top of its
                            // height — the drawer scroll area ends at 56.
                            playbackBarInset.bottom - 56 + playbackBarInset.height + 8
                          : 0
                      }
                      items={drawerItems}
                      allItems={markers.items}
                      boards={markers.boards ?? undefined}
                      currentUser={auth?.currentUser ?? null}
                      draftTitle={markerDraft?.imageId === imageId ? draftTitle : undefined}
                      open={markersDrawerOpen}
                      pinned={drawerState.pinned}
                      onPinnedChange={(pinned) => {
                        drawerState.setPinned(pinned)
                        setDrawerFor(drawerIdentity)
                      }}
                      onOpenChange={setMarkersDrawerOpen}
                      triggerRef={markersTriggerRef}
                      drawerId={drawerId}
                      prefs={visibilityPrefs}
                      starredOnly={starredOnly}
                      onStarredOnlyChange={setStarredOnly}
                      starredCount={starredCount}
                      selectedId={selectedMarkerId}
                      focusId={focusMarkerId}
                      error={markers.error ?? markerOrderError}
                      onOpenBoard={handleOpenBoard}
                      onReorder={handleReorderMarkers}
                      onSelect={(item) => {
                        if (editingMarker) return
                        navigateToMarker(viewerInstance, item)
                        selectMarker(item, { reveal: false })
                        setOpenCardId(item.id)
                      }}
                      onEdit={(item) => {
                        beginMarkerEdit(item)
                      }}
                      onDelete={(item) => {
                        beginMarkerDelete(item)
                      }}
                    />,
                    viewerInstance.container,
                  )
                : null}
            {markersEnabled && (
              <>
                <MarkersLayer
                  viewer={viewerInstance}
                  items={[
                    ...visibleItems.map((item) => ({
                      ...item,
                      ...visibilityPrefs.visibilityFor(item),
                    })),
                    ...(markerDraft?.imageId === imageId
                      ? [{ ...markerDraft.view, id: -1, title: draftTitle || 'New Marker' }]
                      : []),
                  ]}
                  selectedId={selectedMarkerId}
                  onSelect={(marker) => {
                    if (editingMarker) return
                    const item = displayItems.find((value) => value.id === marker.id)
                    if (!item) return
                    // A click on the pin whose card is open toggles it
                    // closed — no navigation, selection untouched (#2068).
                    if (openCardId === item.id) {
                      setOpenCardId(null)
                      return
                    }
                    setSelectedMarkerId(item.id)
                    setFocusMarkerId(null)
                    setOpenCardId(item.id)
                    setMarkerDraft(null)
                    setEditingMarker(null)
                  }}
                  openCardId={openCardId}
                  fullPage={fullPage}
                  onEdit={(marker) => {
                    const item = displayItems.find((value) => value.id === marker.id)
                    if (item) beginMarkerEdit(item)
                  }}
                  onToggleFavourite={(marker) => {
                    const item = displayItems.find((value) => value.id === marker.id)
                    if (item) toggleMarkerFavourite(item)
                  }}
                  favouriteBusyId={favouriteBusyId}
                  favouriteDisabledId={editingMarker?.id ?? null}
                  cardsHidden={canvasEditMode}
                />
                {editingMarker && (
                  <MarkerEditDock
                    key={editingMarker.id}
                    item={editingMarker}
                    container={viewerInstance.container}
                    userId={auth?.currentUser?.id}
                    onOpenBoard={handleOpenBoard}
                    onChanged={markers.reload}
                    onCancelEdit={() => setEditingMarker(null)}
                    onClose={() => {
                      setSelectedMarkerId(null)
                      setFocusMarkerId(null)
                      setOpenCardId(null)
                      setEditingMarker(null)
                    }}
                  />
                )}
                {markerDraft?.imageId === imageId && (
                  <MarkerFormDialog
                    key="new"
                    imageId={imageId}
                    view={markerDraft.view}
                    userId={auth?.currentUser?.id}
                    placement
                    onTitleChange={setDraftTitle}
                    container={viewerInstance.container}
                    onSaved={(marker, names) => setSavedToast({ marker, names })}
                    onChanged={async (created) => {
                      await markers.reload()
                      if (!created) return
                      // Labels default on: a new Marker carries no override and
                      // follows its group preference like any other Marker.
                      navigateToMarker(viewerInstance, created)
                      setSelectedMarkerId(created.id)
                      setFocusMarkerId(created.id)
                      setOpenCardId(created.id)
                      // Never auto-open the markers surface; the badge marks the
                      // new row until the list is seen. A visible list needs no
                      // dot — its row focus effect already draws the eye.
                      if (!markersListVisible) setBadgeFor(drawerIdentity)
                    }}
                    onClose={() => {
                      setEditingMarker(null)
                      setMarkerDraft(null)
                    }}
                  />
                )}
                {(markers.error ?? markerOrderError ?? favouriteError) &&
                  createPortal(
                    <Alert
                      severity="error"
                      data-hriv-canvas-ui
                      sx={{ position: 'absolute', bottom: 64, left: 8, zIndex: 25 }}
                    >
                      {markers.error ?? markerOrderError ?? favouriteError}
                    </Alert>,
                    viewerInstance.container,
                  )}
                {deletingMarker && (
                  <MarkerDeleteDialog
                    title={deletingMarker.title}
                    container={viewerInstance.container}
                    busy={deleteBusy}
                    confirmDisabled={deleteConflict}
                    error={
                      deleteError ? (
                        <Alert
                          severity="error"
                          action={
                            deleteConflict ? (
                              <Button
                                size="small"
                                color="inherit"
                                onClick={() => {
                                  void markers.reload()
                                  clearDelete()
                                }}
                              >
                                Reload list
                              </Button>
                            ) : undefined
                          }
                        >
                          {deleteError}
                        </Alert>
                      ) : undefined
                    }
                    onCancel={clearDelete}
                    onConfirm={() => void confirmMarkerDelete()}
                  />
                )}
              </>
            )}
          </>
        )}
      {/* Like CanvasOverlay, portal into viewer.container so the overlay
          survives OSD full-page reparenting; positioned children anchor to
          the position:relative container. */}
      {viewerInstance && viewportOverlay
        ? createPortal(viewportOverlay, viewerInstance.container)
        : null}
      {/* Object counting UI (epic #1661): also portaled into the OSD
          container so buttons/dialogs survive full-page mode. Hidden in
          canvas edit mode and while a rectangle is being drawn — mounting
          it unconditionally would cancel in-flight jobs via the hook's
          unmount cleanup. */}
      {viewerInstance && imageId != null
        ? createPortal(
            <SelectionCountLayer
              viewer={viewerInstance}
              imageId={imageId}
              selections={countSelections}
              clearedToken={clearedToken}
              hidden={canvasEditMode || selectionDrawing}
            />,
            viewerInstance.container,
          )
        : null}
      {/* Marker Playback bar (#2069): portaled into the OSD container so it
          rides along through full-page mode; full-page only. */}
      {viewerInstance && playback.open && fullPage
        ? createPortal(
            <MarkerPlaybackBar
              count={playbackQueue.length}
              index={playback.index}
              title={playbackStop?.title ?? null}
              source={playbackStop?.source}
              playing={playback.playing}
              settled={playback.settled}
              left={playbackBarInset.left}
              bottom={playbackBarInset.bottom}
              zIndex={playbackBarInset.aboveDrawer ? 31 : 26}
              opacity={playback.playing || barHasFocus ? 1 : toolbarOpacity}
              onMouseEnter={() => viewerInstance.setControlsEnabled(true)}
              onFocus={() => {
                setBarHasFocus(true)
                viewerInstance.setControlsEnabled(true)
              }}
              onMouseLeave={() => {
                if (!viewerInstance.container.matches(':hover'))
                  viewerInstance.setControlsEnabled(false)
              }}
              onBlur={(event) => {
                const next = event.relatedTarget
                if (next instanceof Node && event.currentTarget.contains(next)) return
                setBarHasFocus(false)
                if (viewerInstance.container.matches(':hover')) return
                viewerInstance.setControlsEnabled(false)
              }}
              onFirst={playbackBarActions.first}
              onPrev={playbackBarActions.prev}
              onPlayPause={playbackBarActions.playPause}
              onNext={playbackBarActions.next}
            />,
            viewerInstance.container,
          )
        : null}
      {controlWrapper && panelEnabled
        ? createPortal(
            // Always mounted — the container shrink carries this control
            // to the drawer's left edge, so translateX(+256) pins it back
            // at the frame's top-right corner where the open paper covers
            // it. All three transitions run in lockstep: the icon stays
            // put while the drawer slides over it, and on close the
            // retracting paper reveals it in place (never off-screen).
            // `hidden` keeps the covered copy out of the a11y tree and
            // tab order until the panel lets it show again.
            <ViewerPanelToggle
              open={false}
              badged={markersBadge}
              hiddenActive={markersHiddenActive}
              starredOnly={starredOnly}
              panelId={drawerId}
              triggerRef={markersTriggerRef}
              disabled={canvasEditMode}
              hidden={panelOpen}
              onToggle={() => {
                if (panelState.tab === 'markers') setBadgeFor(null)
                panelState.setOpen(true)
              }}
              tooltipContainer={viewerInstance?.container ?? null}
              sx={(t) => ({
                transform: `translateX(${panelOpen && !mobilePanel ? 256 : 0}px)`,
                transition: t.transitions.create('transform', {
                  easing: t.transitions.easing.sharp,
                  duration: panelOpen
                    ? t.transitions.duration.enteringScreen
                    : t.transitions.duration.leavingScreen,
                }),
              })}
            />,
            controlWrapper,
          )
        : controlWrapper && viewportControl
          ? createPortal(viewportControl, controlWrapper)
          : null}
    </Box>
  )
}
