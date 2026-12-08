import { memberKey } from '../collectionMembers'
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
} from 'react'
import { createPortal } from 'react-dom'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Collapse from '@mui/material/Collapse'
import IconButton from '@mui/material/IconButton'
import Link from '@mui/material/Link'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import HubIcon from '@mui/icons-material/Hub'
import LaunchIcon from '@mui/icons-material/Launch'
import type OpenSeadragon from 'openseadragon'

import { fetchImageCollections, type ApiCollectionSummary, type ApiImage } from '../api'
import type { Collection, ImageItem } from '../types'
import { AuthContext } from '../authContextValue'
import { useCanvasAnnotations } from '../useCanvasAnnotations'
import type { CanvasDraftHandle } from '../useCanvasAnnotations'
import { useOverlayPersistence } from '../useOverlayPersistence'
import { usePinnedDrawerState } from '../usePinnedDrawerState'
import { copyViewLink } from '../useShareableImageState'
import ImageViewer from './ImageViewer'
import SequenceInfoDrawer from './SequenceInfoDrawer'
import SequenceThumbnailStrip from './SequenceThumbnailStrip'
import {
  CollectionImageDetails,
  CollectionImageDetailsPanel,
  type MemberInfoNames,
} from './CollectionImageDetails'
import {
  canvasAnnotationsFromMetadata,
  lockedOverlaysFromMetadata,
  measurementFromMetadata,
  useStableJson,
  viewportStateFromSaved,
} from './imageViewerUtils'

export interface SequenceCollectionViewerProps {
  markersEnabled?: boolean
  collection: Collection
  /** `?item={image_id}` — desired current image; falls back to the first visible image. */
  itemId: number | null
  slotId?: number | null
  onSelectItem: (imageId: number, slotId?: number) => void
  /** "Open image" → the regular `?image={id}` view where annotations can be edited. */
  onOpenImage: (image: ImageItem) => void
  /** Pencil beside the panel's "Image details" heading → the image's edit
   *  details dialog. Only passed for users with image edit capability —
   *  the pencil is absent otherwise. */
  onEditImage?: (image: ImageItem) => void
  /** Opens the collection graph dialog — surfaced as Graph View in the
   *  panel's Links tab. */
  onOpenGraph?: () => void
  /** Opens a different collection detail (SPA navigation) — backs the Links
   *  tab's "also in these collections" membership links. */
  onOpenCollection?: (id: number) => void
  /** Refresh a member's tokenized URLs after the viewer's tile-token renewal. */
  onImageRenewed: (image: ApiImage) => void
  /** Opens the Board dialog for a drawer group heading; carries the
   * viewer's container so the dialog stays visible in full-page mode. */
  onOpenBoard?: (boardId: number, container?: HTMLElement | null) => void
  /** Bumped when the in-place Board dialog mutates Marker/Board data. */
  markersReloadSignal?: number
  onError: (message: string) => void
  /**
   * Program/group display names per member image id for the details drawer
   * (#1862), resolved by the parent from the category tree. Members with no
   * entry (unfiled, or a category the user cannot see) omit those rows.
   */
  memberInfoNames?: ReadonlyMap<number, MemberInfoNames>
  /**
   * Hidden collections desaturate the filmstrip (#1566) — the thumbnails are
   * the collection's "tiles", matching how hidden categories grey theirs.
   * The viewport imagery keeps its color, like the hidden image view.
   */
  hidden?: boolean
  /** Header toggle persists this per user; the full-page strip always
   *  shows regardless. */
  thumbnailsVisible?: boolean
  /**
   * Admin/instructor gate resolved by the parent from `canEditContent`
   * (#1863) — unlocks annotation editing and overlay lock/clear on the
   * active member. Annotations live on the image, so edits here are
   * visible everywhere the image appears. Orthogonal to
   * `collection.permissions.canEdit` (curation).
   */
  canEditContent?: boolean
  /**
   * Shared draft handle (#1863): the viewer registers dirty/saving state +
   * discard so the App-level navigation guards (discard dialog, popstate,
   * beforeunload) cover item switches and collection close.
   */
  canvasDraftRef?: React.MutableRefObject<CanvasDraftHandle | null>
  /** Admin "view all" opt-in (#1985) — rides member-thumbnail renews on
   *  elevated private collections. */
  adminAccess?: boolean
}

// How long edge nav stays after the last pointer event — mirrors OSD's
// autoHideControls fade delay so the buttons behave like the viewer toolbar.
const NAV_HIDE_DELAY_MS = 2000

const navEdgeButton = {
  position: 'absolute',
  top: '50%',
  transform: 'translateY(-50%)',
  zIndex: 30,
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.55),
  '&:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.75) },
  '&.Mui-disabled': {
    color: (theme: Theme) => alpha(theme.palette.common.white, 0.4),
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.35),
  },
} as const

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"], [role="textbox"]'),
  )
}

export default function SequenceCollectionViewer({
  markersEnabled = false,
  collection,
  itemId,
  slotId = null,
  onSelectItem,
  onEditImage,
  onOpenImage,
  onOpenGraph,
  onOpenCollection,
  onImageRenewed,
  onOpenBoard,
  markersReloadSignal,
  onError,
  memberInfoNames,
  hidden = false,
  thumbnailsVisible = true,
  canEditContent = false,
  canvasDraftRef,
  adminAccess = false,
}: SequenceCollectionViewerProps) {
  const auth = useContext(AuthContext)
  const images = collection.images
  // Images whose tiles failed mid-session (deleted / access lost / expired
  // renewal) are skipped by navigation and dimmed in the strip.
  const [failedIds, setFailedIds] = useState<ReadonlySet<number>>(() => new Set())
  // Lightbox-style edge nav (#1561): Previous/Next overlay the viewport's
  // left/right edges and fade in on pointer activity like the OSD toolbar,
  // fading back out after a short idle. The buttons stay mounted (opacity +
  // pointer-events only) so keyboard focus can reveal them.
  const [navVisible, setNavVisible] = useState(false)
  const [markersDrawerOpen, setMarkersDrawerOpen] = useState(false)
  const navShown = navVisible && !markersDrawerOpen
  const navHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Focus inside the nav holds it open regardless of pointer idle/leave.
  const navFocusedRef = useRef(false)
  const cancelNavHide = useCallback(() => {
    if (navHideTimer.current) clearTimeout(navHideTimer.current)
    navHideTimer.current = null
  }, [])
  const scheduleNavHide = useCallback(() => {
    cancelNavHide()
    navHideTimer.current = setTimeout(() => setNavVisible(false), NAV_HIDE_DELAY_MS)
  }, [cancelNavHide])
  const showNav = useCallback(() => {
    setNavVisible(true)
    // Pointer idle only fades the nav when no button holds keyboard focus.
    if (!navFocusedRef.current) scheduleNavHide()
  }, [scheduleNavHide])
  const hideNav = useCallback(() => {
    if (navFocusedRef.current) return
    cancelNavHide()
    setNavVisible(false)
  }, [cancelNavHide])
  // Keyboard focus holds the nav open without a hide clock; focus moving
  // between the two edge buttons must not start one either.
  const holdNavForFocus = useCallback(() => {
    navFocusedRef.current = true
    cancelNavHide()
    setNavVisible(true)
  }, [cancelNavHide])
  const releaseNavForBlur = useCallback(
    (event: FocusEvent<HTMLElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
        navFocusedRef.current = false
        scheduleNavHide()
      }
    },
    [scheduleNavHide],
  )
  useEffect(
    () => () => {
      if (navHideTimer.current) clearTimeout(navHideTimer.current)
    },
    [],
  )
  // OSD full-page mode reparents the viewer out of the frame (#1841), leaving
  // the edge nav and the frame's pointer handlers behind. Track it so the nav
  // can be portaled into the viewer while full-page, and reveal it on pointer
  // activity over the viewer itself.
  const [fullPage, setFullPage] = useState(false)
  // The full-page filmstrip bands the frame's top edge — it portals into
  // viewer.element (the fullscreen ancestor, not the image container) so it
  // spans the screen edge-to-edge, and the viewer insets its own top edge
  // below it (`viewportTopInset`).
  const [viewerElement, setViewerElement] = useState<HTMLElement | null>(null)
  const [stripInset, setStripInset] = useState(0)
  // Ref callback, not an effect: stepping the sequence remounts the viewer,
  // the strip portal moves to the new element, and `fullPage` can commit
  // true→true through the swap — an effect keyed on it would never
  // re-measure and the inset would stick at 0 (#2051 fullscreen nav).
  const stripObserverRef = useRef<ResizeObserver | null>(null)
  const stripOverlayRef = useCallback((el: HTMLDivElement | null) => {
    stripObserverRef.current?.disconnect()
    stripObserverRef.current = null
    if (!el) {
      setStripInset(0)
      return
    }
    const measure = () => setStripInset(el.offsetHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    stripObserverRef.current = new ResizeObserver(measure)
    stripObserverRef.current.observe(el)
  }, [])
  const handleViewerReady = useCallback(
    (viewer: OpenSeadragon.Viewer | null) => {
      if (!viewer) {
        setFullPage(false)
        setViewerElement(null)
        return
      }
      setViewerElement(viewer.element)
      // The previous image's chevrons unmounted with its viewer, so a focused
      // one never sent a blur — release its hold and let the nav fade. This
      // happens on every remount (member step or full-page swap alike).
      navFocusedRef.current = false
      scheduleNavHide()
      // The full-screen handoff enters full-page before this callback runs.
      setFullPage(viewer.isFullPage())
      viewer.addHandler('full-page', (event) => setFullPage(event.fullPage))
      viewer.container.addEventListener('pointermove', showNav)
      viewer.container.addEventListener('pointerdown', showNav)
    },
    [showNav, scheduleNavHide],
  )
  // The title/description card mirrors the right drawer — same per-user
  // persistence (open until intentionally closed), opposite anchor and icon.
  const infoDrawerId = useId()
  const infoTriggerRef = useRef<HTMLButtonElement>(null)
  const infoDrawer = usePinnedDrawerState(
    auth?.currentUser?.id != null ? String(auth.currentUser.id) : 'anonymous',
    'sequence-info-drawer',
    true,
    true,
  )
  const [shareCopied, setShareCopied] = useState(false)
  useEffect(() => {
    if (!shareCopied) return
    const timer = setTimeout(() => setShareCopied(false), 3000)
    return () => clearTimeout(timer)
  }, [shareCopied])
  const regionRef = useRef<HTMLDivElement | null>(null)
  const focusedForCollection = useRef<number | null>(null)
  // Failed ids belong to this collection only — a different collection opened
  // without an unmount must not inherit them.
  const collectionId = collection.id
  const previousCollectionId = useRef(collectionId)
  useEffect(() => {
    if (previousCollectionId.current === collectionId) return
    previousCollectionId.current = collectionId
    setFailedIds(new Set())
  }, [collectionId])

  const available = useMemo(
    () => images.filter((img) => !failedIds.has(memberKey(img))),
    [images, failedIds],
  )

  const currentIndex = useMemo(() => {
    if (available.length === 0) return 0
    let idx =
      markersEnabled && slotId != null ? available.findIndex((img) => img.slot?.id === slotId) : -1
    if (idx < 0 && itemId != null) idx = available.findIndex((img) => img.id === itemId)
    return idx >= 0 ? idx : 0
  }, [available, itemId, slotId, markersEnabled])
  const selectMember = useCallback(
    (image: Collection['images'][number]) => {
      if (markersEnabled && image.slot) onSelectItem(image.id, image.slot.id)
      else onSelectItem(image.id)
    },
    [markersEnabled, onSelectItem],
  )
  const current = available[currentIndex] ?? null
  // Links tab membership list: collections the current member belongs to,
  // server-filtered to caller-visible ones (#1586). The result is tagged
  // with the image id so a late response for a stepped-past member renders
  // nothing rather than the previous member's rows.
  const [memberCollections, setMemberCollections] = useState<{
    imageId: number
    rows: ApiCollectionSummary[]
  } | null>(null)
  useEffect(() => {
    const imageId = current?.id
    if (imageId == null || onOpenCollection == null) return
    let cancelled = false
    void fetchImageCollections(imageId)
      .then((rows) => {
        if (!cancelled) setMemberCollections({ imageId, rows })
      })
      .catch(() => {
        // Hidden on failure rather than claiming "no collections" — the
        // next member change refetches.
        if (!cancelled) setMemberCollections(null)
      })
    return () => {
      cancelled = true
    }
  }, [current?.id, onOpenCollection])
  const initialSlotViewport = useStableJson(
    JSON.stringify(markersEnabled ? current?.slot?.viewport_state : null),
    () => viewportStateFromSaved(markersEnabled ? current?.slot?.viewport_state : undefined),
  )
  const currentImageId = (current ? memberKey(current) : null) ?? null

  // Autofocus the region when a collection opens (#1564) so ←/→ step the
  // sequence immediately — no click needed first. Ref-guarded so switching
  // images does not steal focus, and a different collection re-focuses.
  useEffect(() => {
    if (current == null || focusedForCollection.current === collectionId) return
    focusedForCollection.current = collectionId
    // preventScroll: focusing must not scroll the collection header off the
    // top of the page before the user has seen it.
    regionRef.current?.focus({ preventScroll: true })
  }, [collectionId, current])

  // Stable across unrelated collection updates (e.g. tile-token renewal swaps
  // the member record): fresh identities would re-run ImageViewer's mount
  // effect (it depends on `initialOverlays`) and destroy the OSD viewer.
  const currentMetadata = current?.metadataExtra
  const lockedOverlays = useStableJson(
    JSON.stringify(currentMetadata?.locked_overlays ?? null),
    () => lockedOverlaysFromMetadata(currentMetadata),
  )
  // `initialOverlays` is an ImageViewer mount dependency — keep it stable
  // for the member's whole lifetime (id-keyed, like useShareableImageState
  // does for the regular viewer). A content-keyed value would change on
  // every lock/clear save and the mount effect would destroy the OSD
  // viewer, resetting zoom/pan mid-edit. Live overlay changes arrive
  // through the lock callbacks, not this prop; `lockedOverlays` above
  // still seeds the auto-engaged lock.
  const initialLockedOverlays = useMemo(
    () => lockedOverlaysFromMetadata(currentMetadata),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentionally keyed on the member id only
    [currentImageId],
  )
  const canvasAnnotations = useStableJson(
    JSON.stringify(currentMetadata?.canvas_annotations ?? null),
    () => canvasAnnotationsFromMetadata(currentMetadata),
  )
  const measurement = useStableJson(
    JSON.stringify([currentMetadata?.measurement_scale, currentMetadata?.measurement_unit]),
    () => measurementFromMetadata(currentMetadata),
  )

  // --- Canvas annotation + overlay editing (#1863) -------------------------
  // The same hooks the image viewer uses; `onImageSaved` swaps the saved
  // image into the collection's member list (renewCollectionImage) so the
  // version/metadata stay current for optimistic-concurrency saves.
  const setEditError = useCallback<React.Dispatch<React.SetStateAction<string | null>>>(
    (value) => {
      const message = typeof value === 'function' ? value(null) : value
      if (message) onError(message)
    },
    [onError],
  )
  const {
    localCanvasAnnotations,
    handleCanvasAnnotationsChange,
    saveCanvasAnnotations,
    discardCanvasAnnotations,
    canvasDraftDirty,
    canvasSaving,
    latestVersionRef,
    latestMetadataRef,
  } = useCanvasAnnotations({
    selectedImage: current,
    onImageSaved: onImageRenewed,
    setErrorSnack: setEditError,
  })
  const [lockEngaged, setLockEngaged] = useState(false)
  const { handleLockOverlays, handleUnlockOverlays, handleClearOverlays } = useOverlayPersistence({
    selectedImage: current,
    latestVersionRef,
    latestMetadataRef,
    onImageSaved: onImageRenewed,
    setLockEngaged,
    setErrorSnack: setEditError,
  })

  // Auto-engage the overlay lock when the active member has stored
  // `locked_overlays` (the image viewer's behavior); resets per member.
  const hasLockedOverlays = lockedOverlays != null && lockedOverlays.length > 0
  const [prevLockSeed, setPrevLockSeed] = useState<{
    id: number | null
    has: boolean
  } | null>(null)
  if (
    prevLockSeed == null ||
    prevLockSeed.id !== currentImageId ||
    prevLockSeed.has !== hasLockedOverlays
  ) {
    setPrevLockSeed({ id: currentImageId, has: hasLockedOverlays })
    setLockEngaged(hasLockedOverlays)
  }

  // Canvas edit mode: viewport furniture (marker callouts, panel trigger) is
  // disabled while annotations are being edited; switching members always
  // ends the session.
  const [canvasEditActive, setCanvasEditActive] = useState(false)
  const [prevEditMemberId, setPrevEditMemberId] = useState(currentImageId)
  if (prevEditMemberId !== currentImageId) {
    setPrevEditMemberId(currentImageId)
    setCanvasEditActive(false)
  }

  // Refs mirror App's synchronous draft flags so the navigation guards see
  // a dirty/saving transition in the same event that caused it.
  const draftDirtyRef = useRef(false)
  const draftSavingRef = useRef(false)
  useEffect(() => {
    draftDirtyRef.current = canvasDraftDirty
  }, [canvasDraftDirty])
  useEffect(() => {
    draftSavingRef.current = canvasSaving
  }, [canvasSaving])
  const handleAnnotationsChange = useCallback(
    (annotations: Parameters<typeof handleCanvasAnnotationsChange>[0]) => {
      draftDirtyRef.current = handleCanvasAnnotationsChange(annotations)
    },
    [handleCanvasAnnotationsChange],
  )
  const handleSaveAnnotations = useCallback(
    async (annotations: Parameters<typeof saveCanvasAnnotations>[0]) => {
      draftSavingRef.current = true
      try {
        return await saveCanvasAnnotations(annotations)
      } finally {
        draftSavingRef.current = false
      }
    },
    [saveCanvasAnnotations],
  )

  // Register the draft handle for App's guards; the getters read the live
  // refs so a synchronous change/save is guarded before effects flush.
  useEffect(() => {
    if (!canvasDraftRef) return
    canvasDraftRef.current = {
      get dirty() {
        return draftDirtyRef.current
      },
      get saving() {
        return draftSavingRef.current
      },
      discard: () => {
        draftDirtyRef.current = false
        discardCanvasAnnotations()
      },
    }
    return () => {
      canvasDraftRef.current = null
    }
  }, [canvasDraftRef, discardCanvasAnnotations])

  const goTo = useCallback(
    (index: number) => {
      const target = available[index]
      if (target && memberKey(target) !== (current ? memberKey(current) : null))
        selectMember(target)
    },
    [available, current, selectMember],
  )

  const handleViewerError = useCallback(
    (message: string) => {
      onError(message)
      if (current == null) return
      setFailedIds((prev) => {
        if (prev.has(memberKey(current))) return prev
        return new Set(prev).add(memberKey(current))
      })
      // Skip to the nearest still-available image, preferring the next one.
      const nextIds = new Set(failedIds)
      nextIds.add(memberKey(current))
      const idx = images.findIndex((img) => memberKey(img) === memberKey(current))
      const after = images.slice(idx + 1).find((img) => !nextIds.has(memberKey(img)))
      const before = [...images.slice(0, idx)].reverse().find((img) => !nextIds.has(memberKey(img)))
      const next = after ?? before
      if (next) selectMember(next)
    },
    [current, failedIds, images, onError, selectMember],
  )

  // Arrow keys step the sequence from anywhere on the page (#1567): a
  // document-level capture listener means focus placement is irrelevant —
  // a dialog returning focus to a header trigger, or a chevron/thumbnail
  // click, can no longer strand ←/→. Editable targets and open dialogs or
  // menus keep their own arrow semantics, and capture still outruns
  // OpenSeadragon's keyboard panning (docs/collections.md).
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (isEditableTarget(event.target)) return
      const target = event.target
      if (
        // Roving-focus widgets (tablists, trees, radio groups, sliders)
        // own ←/→ while focused — e.g. the AppShell nav tabs (#1567).
        (target instanceof Element &&
          target.closest(
            '.MuiModal-root, [role="dialog"], [role="menu"], [role="listbox"], [role="tablist"], [role="tree"], [role="radiogroup"], [role="slider"], [role="spinbutton"]',
          )) ||
        // Any open overlay owns the page's keys wherever focus sits.
        document.querySelector('.MuiModal-root, [role="dialog"], [role="menu"], [role="listbox"]')
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      goTo(currentIndex + (event.key === 'ArrowRight' ? 1 : -1))
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [currentIndex, goTo])

  // Edge nav: always portaled into the viewer container (#1841) — the
  // container already shrinks for the side panel, so `right: 0` rides the
  // drawer's edge in lockstep as it opens and closes (no snapping).
  const navOverlay = (
    <Box
      data-testid="sequence-nav-overlay"
      data-hriv-canvas-ui
      style={{ opacity: navShown ? 1 : 0 }}
      onFocusCapture={holdNavForFocus}
      onBlurCapture={releaseNavForBlur}
      sx={{
        position: 'absolute',
        inset: 0,
        pointerEvents: 'none',
        transition: 'opacity 0.25s ease',
      }}
    >
      <IconButton
        onClick={() => goTo(currentIndex - 1)}
        disabled={currentIndex <= 0}
        aria-label="Previous image"
        tabIndex={markersDrawerOpen ? -1 : 0}
        style={{ pointerEvents: navShown ? 'auto' : 'none' }}
        sx={{ ...navEdgeButton, left: 8 }}
      >
        <ChevronLeftIcon sx={{ fontSize: 52.5 }} />
      </IconButton>
      <IconButton
        onClick={() => goTo(currentIndex + 1)}
        disabled={currentIndex >= available.length - 1}
        aria-label="Next image"
        tabIndex={markersDrawerOpen ? -1 : 0}
        style={{ pointerEvents: navShown ? 'auto' : 'none' }}
        sx={{ ...navEdgeButton, right: 8 }}
      >
        <ChevronRightIcon sx={{ fontSize: 52.5 }} />
      </IconButton>
    </Box>
  )

  // Graph View normally lives in the viewer panel's Links tab — these
  // early returns mount no panel, so the alerts carry the action to keep
  // the graph reachable when nothing can be displayed.
  const graphAction = onOpenGraph ? (
    <Button
      size="small"
      variant="outlined"
      startIcon={<HubIcon />}
      onClick={onOpenGraph}
      data-testid="collection-graph-open"
    >
      Graph View
    </Button>
  ) : undefined

  if (images.length === 0) {
    return (
      <Alert
        severity="info"
        sx={{ mt: 3 }}
        data-testid="sequence-viewer-empty"
        action={graphAction}
      >
        {collection.memberCount > 0
          ? 'All images in this collection are currently restricted.'
          : collection.permissions.canEdit
            ? 'This collection has no images. Use "Manage Images" to add some.'
            : 'This collection has no images.'}
      </Alert>
    )
  }

  if (current == null) {
    return (
      <Alert
        severity="error"
        sx={{ mt: 3 }}
        data-testid="sequence-viewer-unavailable"
        action={graphAction}
      >
        None of the images in this collection could be loaded. They may have been removed or you may
        no longer have access to them.
      </Alert>
    )
  }

  // Position is over the full member list — the strip still shows every
  // member (failed ones dimmed), so numbering must not renumber on failure.
  const position = `${images.indexOf(current) + 1} of ${images.length}`
  const infoTitle = markersEnabled ? current.slot?.label || current.name : current.name

  // "Also in" means OTHER collections — the endpoint returns the open one
  // too, and its link would reset the sequence to the first slide.
  const otherMemberships =
    memberCollections?.imageId === current.id
      ? memberCollections.rows.filter((c) => c.id !== collectionId)
      : []

  // Two independent instances when the full-page overlay shows — the
  // overlay strip scrolls and measures itself separately from the page one.
  const thumbnailStrip = (overlay = false) => (
    <SequenceThumbnailStrip
      collectionId={collectionId}
      images={images}
      current={current}
      failedIds={failedIds}
      markersEnabled={markersEnabled}
      hidden={hidden}
      onSelect={selectMember}
      onImageRenewed={onImageRenewed}
      adminAccess={adminAccess}
      position={position}
      overlay={overlay}
    />
  )

  return (
    <Box
      data-testid="sequence-collection-viewer"
      // Focusing the region (incl. the open-time autofocus) briefly reveals
      // the edge chevrons — the cue that ←/→ control the viewer (#1564).
      onFocus={showNav}
      ref={regionRef}
      tabIndex={-1}
      role="region"
      aria-label={`${collection.name} — sequence viewer`}
      sx={{
        display: { md: 'flex' },
        flexDirection: { md: 'column' },
        flex: { md: '1 1 0' },
        '&:focus': { outline: 'none' },
      }}
    >
      {/* The filmstrip sits above the viewer (#1564); the header's
          Show/Hide thumbnails toggle can remove it here — the full-page
          overlay strip below always shows. */}
      <Collapse in={thumbnailsVisible} mountOnEnter unmountOnExit timeout={200}>
        <Box sx={{ mt: 1, flexShrink: 0 }}>{thumbnailStrip()}</Box>
      </Collapse>

      <Paper
        elevation={3}
        data-testid="sequence-viewer-frame"
        sx={{
          borderRadius: 2,
          overflow: 'hidden',
          position: 'relative',
          display: { md: 'flex' },
          flexDirection: { md: 'column' },
          flex: { md: '1 1 0' },
          minHeight: { md: 260 },
        }}
        onPointerEnter={showNav}
        onPointerMove={showNav}
        onPointerDown={showNav}
        onPointerLeave={hideNav}
      >
        {/* Details provider keyed like the viewer — the panel's details tab
            reads the member's names/measurement from it. */}
        <CollectionImageDetails
          key={memberKey(current)}
          image={current}
          programNames={memberInfoNames?.get(current.id)?.programNames ?? []}
          groupNames={memberInfoNames?.get(current.id)?.groupNames ?? []}
          measurement={measurement}
          disabled={canvasEditActive}
        >
          <ImageViewer
            markersEnabled={markersEnabled}
            onOpenBoard={onOpenBoard}
            markersReloadSignal={markersReloadSignal}
            onMarkersDrawerOpenChange={setMarkersDrawerOpen}
            sidePanelEnabled
            panelDrawerName="sequence-viewer-panel"
            sidePanelDetails={<CollectionImageDetailsPanel />}
            sidePanelDetailsActions={
              <Button
                size="small"
                variant="text"
                endIcon={<LaunchIcon />}
                onClick={() => onOpenImage(current)}
              >
                Open
              </Button>
            }
            onSidePanelEditDetails={
              canEditContent && onEditImage ? () => onEditImage(current) : undefined
            }
            sidePanelLinks={
              onOpenGraph ? (
                <Button
                  size="small"
                  variant="outlined"
                  startIcon={<HubIcon />}
                  onClick={onOpenGraph}
                  data-testid="collection-graph-open"
                >
                  Graph View
                </Button>
              ) : undefined
            }
            sidePanelLinksHint={
              onOpenGraph ? (
                <Typography variant="caption" component="p" color="text.secondary">
                  Graph View opens a navigable map of this collection&apos;s images and related
                  collections.
                </Typography>
              ) : undefined
            }
            sidePanelLinksMembership={
              onOpenCollection != null && otherMemberships.length > 0 ? (
                <Box>
                  <Typography component="p" variant="body2" sx={{ fontWeight: 'medium' }}>
                    This image is also in these collections:
                  </Typography>
                  <Box component="ul" sx={{ m: 0, mt: 0.5, pl: 2.5 }}>
                    {otherMemberships.map((c) => (
                      <Box component="li" key={c.id}>
                        <Link
                          href={`${window.location.pathname}?collection=${c.id}`}
                          underline="hover"
                          variant="body2"
                          onClick={(e) => {
                            // Modifier/middle clicks follow the real href
                            // (new tab); a plain click navigates in-app.
                            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                            e.preventDefault()
                            onOpenCollection(c.id)
                          }}
                        >
                          {c.name}
                        </Link>
                      </Box>
                    ))}
                  </Box>
                </Box>
              ) : undefined
            }
            onShareView={() =>
              copyViewLink(
                window.location.href,
                () => setShareCopied(true),
                current.id,
                current.categoryId ?? undefined,
              )
            }
            key={memberKey(current)}
            fullScreenHandoffKey={`sequence:${collectionId}`}
            initialViewport={initialSlotViewport}
            tileSources={current.tileSources}
            imageId={current.id}
            categoryId={current.categoryId ?? undefined}
            height={{ xs: '60vh', md: '100%' }}
            initialOverlays={initialLockedOverlays}
            overlaysLocked={lockEngaged}
            onLockOverlays={canEditContent ? handleLockOverlays : undefined}
            onUnlockOverlays={canEditContent ? handleUnlockOverlays : undefined}
            onClearOverlays={canEditContent ? handleClearOverlays : undefined}
            canvasAnnotations={localCanvasAnnotations ?? canvasAnnotations}
            canEditContent={canEditContent}
            onCanvasAnnotationsChange={canEditContent ? handleAnnotationsChange : undefined}
            onSaveCanvasAnnotations={canEditContent ? handleSaveAnnotations : undefined}
            canvasDraftDirty={canvasDraftDirty}
            onCanvasEditModeChange={
              canEditContent
                ? (active) => {
                    setCanvasEditActive(active)
                    if (active) infoDrawer.setOpen(false)
                  }
                : undefined
            }
            measurement={measurement}
            onTileSourceRenewed={onImageRenewed}
            onError={handleViewerError}
            viewportControlLeft={
              /* Inside the OSD control — the [card][icon] unit abuts the
                 viewport's left edge and fades with the toolbar. */
              <SequenceInfoDrawer
                title={infoTitle}
                active={current.active}
                description={current.description}
                open={infoDrawer.open}
                onOpenChange={infoDrawer.setOpen}
                triggerRef={infoTriggerRef}
                drawerId={infoDrawerId}
                disabled={canvasEditActive}
              />
            }
            viewportTopInset={stripInset}
            onViewerReady={handleViewerReady}
            viewportOverlay={
              <>
                {navOverlay}
                {/* Inline (non-portal) toast keeps the feedback inside
                    viewer.container so it stays visible in OSD full-page
                    mode — same pattern as the markers error alert. */}
                {shareCopied && (
                  <Alert
                    severity="info"
                    data-hriv-canvas-ui
                    onClose={() => setShareCopied(false)}
                    sx={{
                      position: 'absolute',
                      bottom: 64,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      zIndex: 40,
                    }}
                  >
                    Link copied to clipboard
                  </Alert>
                )}
              </>
            }
          />
        </CollectionImageDetails>
      </Paper>

      {/* In OSD full-page the filmstrip bands the frame's top edge — it
          portals into viewer.element (the fullscreen ancestor) rather than
          the image container, so it spans edge-to-edge even while the open
          side panel shrinks the image area. Always shows here — the header
          toggle only governs the normal-layout strip above. */}
      {fullPage &&
        viewerElement != null &&
        createPortal(
          <Box
            ref={stripOverlayRef}
            data-testid="sequence-strip-overlay"
            data-hriv-canvas-ui
            sx={{ position: 'absolute', top: 0, left: 0, right: 0, zIndex: 30 }}
          >
            {thumbnailStrip(true)}
          </Box>,
          viewerElement,
        )}
    </Box>
  )
}
