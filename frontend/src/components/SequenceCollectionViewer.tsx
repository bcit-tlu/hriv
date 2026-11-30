import { memberKey, renewSlotThumbnail } from '../collectionMembers'
import { useCallback, useEffect, useMemo, useRef, useState, type FocusEvent } from 'react'
import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import IconButton from '@mui/material/IconButton'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import ImageIcon from '@mui/icons-material/Image'
import type OpenSeadragon from 'openseadragon'

import { type ApiImage } from '../api'
import type { Collection, ImageItem } from '../types'
import { useCanvasAnnotations } from '../useCanvasAnnotations'
import type { CanvasDraftHandle } from '../useCanvasAnnotations'
import { useOverlayPersistence } from '../useOverlayPersistence'
import ImageViewer from './ImageViewer'
import RenewingThumbnail from './RenewingThumbnail'
import ImageCaptionRow from './ImageCaptionRow'
import ViewportDialog from './ViewportDialog'
import {
  CollectionImageDetails,
  CollectionImageDetailsDrawer,
  CollectionImageDetailsPanel,
  CollectionImageDetailsTrigger,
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

/**
 * Selection ring drawn *inside* the thumbnail box via a negative
 * `outline-offset`. An outward `outline` sits outside the border box and gets
 * clipped asymmetrically by the strip's `overflow-x: auto` scroll port
 * (top/left/right edges have no padding), which cropped the active-image
 * highlight (#1561).
 */
const stripThumbRing = (isCurrent: boolean) =>
  ({
    outline: isCurrent ? '4px solid' : '1px solid',
    outlineColor: isCurrent ? 'primary.main' : 'divider',
    outlineOffset: isCurrent ? -4 : -1,
    // Keyboard focus needs its own cue — the selection outline overrides the
    // UA focus ring, so focus-visible swaps to a distinct info ring (the
    // selection cue returns on blur).
    '&:focus-visible': {
      outline: '4px solid',
      outlineColor: 'info.main',
      outlineOffset: -4,
    },
  }) as const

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

const stripArrow = {
  position: 'absolute',
  // Centred on the 72px thumbnails, not the strip, so a visible scrollbar
  // below them doesn't shift the arrows.
  top: 36,
  transform: 'translateY(-50%)',
  zIndex: 1,
  bgcolor: 'background.paper',
  border: 1,
  borderColor: 'divider',
  boxShadow: 2,
  '&:hover': { bgcolor: 'background.paper', boxShadow: 4 },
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
  onOpenImage,
  onImageRenewed,
  onOpenBoard,
  markersReloadSignal,
  onError,
  memberInfoNames,
  hidden = false,
  canEditContent = false,
  canvasDraftRef,
  adminAccess = false,
}: SequenceCollectionViewerProps) {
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
  const [viewerPanelWidth, setViewerPanelWidth] = useState(0)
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
  // Filmstrip edge arrows hint that the strip scrolls sideways where the OS
  // hides scrollbars (macOS, iOS); each shows only while more thumbnails lie
  // that way.
  const [stripEl, setStripEl] = useState<HTMLDivElement | null>(null)
  const [stripMore, setStripMore] = useState({ left: false, right: false })
  const measureStrip = useCallback(() => {
    if (!stripEl) return
    const left = stripEl.scrollLeft > 1
    const right = stripEl.scrollLeft + stripEl.clientWidth < stripEl.scrollWidth - 1
    setStripMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }))
  }, [stripEl])
  // A new observer reports once on observe, so this measures on mount and
  // whenever the member count changes, as well as on strip resizes.
  useEffect(() => {
    if (!stripEl || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measureStrip)
    ro.observe(stripEl)
    return () => ro.disconnect()
  }, [stripEl, measureStrip, images.length])
  const scrollStrip = (direction: -1 | 1) =>
    stripEl?.scrollBy({ left: direction * stripEl.clientWidth * 0.8, behavior: 'smooth' })
  // OSD full-page mode reparents the viewer out of the frame (#1841), leaving
  // the edge nav and the frame's pointer handlers behind. Track it so the nav
  // can be portaled into the viewer while full-page, and reveal it on pointer
  // activity over the viewer itself.
  const [fullPage, setFullPage] = useState(false)
  const handleViewerReady = useCallback(
    (viewer: OpenSeadragon.Viewer | null) => {
      if (!viewer) {
        setFullPage(false)
        return
      }
      // The full-screen handoff enters full-page before this callback runs.
      setFullPage(viewer.isFullPage())
      if (viewer.isFullPage()) {
        // The previous image's chevrons were unmounted with its viewer, so a
        // focused one never sent a blur — release its hold and let the nav fade.
        navFocusedRef.current = false
        scheduleNavHide()
      }
      viewer.addHandler('full-page', (event) => setFullPage(event.fullPage))
      viewer.container.addEventListener('pointermove', showNav)
      viewer.container.addEventListener('pointerdown', showNav)
    },
    [showNav, scheduleNavHide],
  )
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
  const initialSlotViewport = useStableJson(
    JSON.stringify(markersEnabled ? current?.slot?.viewport_state : null),
    () => viewportStateFromSaved(markersEnabled ? current?.slot?.viewport_state : undefined),
  )
  // Description dialog open state; closed on every image change (same
  // adjust-during-render pattern as the App's image-details drawer).
  const [noteDialogOpen, setNoteDialogOpen] = useState(false)
  const [noteDialogImageId, setNoteDialogImageId] = useState<number | null>(null)
  const currentImageId = (current ? memberKey(current) : null) ?? null
  if (currentImageId !== noteDialogImageId) {
    setNoteDialogImageId(currentImageId)
    setNoteDialogOpen(false)
  }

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

  // Canvas edit mode: disables the details trigger/drawer and closes the
  // note dialog on entry; switching members always ends the session.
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

  // Edge nav: in the frame normally, portaled into the viewer while full-page
  // (#1841). There the viewer container already shrinks for the side panel.
  const navOverlay = (
    <Box
      data-testid="sequence-nav-overlay"
      style={{ opacity: navShown ? 1 : 0 }}
      onFocusCapture={holdNavForFocus}
      onBlurCapture={releaseNavForBlur}
      sx={{
        position: 'absolute',
        inset: 0,
        right: fullPage ? 0 : viewerPanelWidth,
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

  if (images.length === 0) {
    return (
      <Alert severity="info" sx={{ mt: 3 }} data-testid="sequence-viewer-empty">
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
      <Alert severity="error" sx={{ mt: 3 }} data-testid="sequence-viewer-unavailable">
        None of the images in this collection could be loaded. They may have been removed or you may
        no longer have access to them.
      </Alert>
    )
  }

  // Position is over the full member list — the strip still shows every
  // member (failed ones dimmed), so numbering must not renumber on failure.
  const position = `${images.indexOf(current) + 1} of ${images.length}`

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
      {/* The filmstrip sits above the viewer (#1564). Member management —
          reorder/add/remove — lives in the Manage dialog (#1566), so the
          strip is pure navigation. */}
      <Box sx={{ position: 'relative', mt: 1, flexShrink: 0 }}>
        <Box
          data-testid="sequence-thumbnail-strip"
          ref={setStripEl}
          onScroll={measureStrip}
          sx={{
            display: 'flex',
            gap: 1,
            pb: 1,
            overflowX: 'auto',
            // Where scrollbars always show (Windows), keep the bar slim so it
            // adds little height under the thumbnails.
            scrollbarWidth: 'thin',
            filter: hidden ? 'grayscale(100%)' : 'none',
          }}
        >
          {images.map((img) => {
            const isCurrent = memberKey(img) === memberKey(current)
            const isFailed = failedIds.has(memberKey(img))
            return (
              <Box
                key={memberKey(img)}
                component="button"
                type="button"
                onClick={() => selectMember(img)}
                disabled={isFailed}
                aria-label={`Go to ${markersEnabled ? img.slot?.label || img.name : img.name}`}
                aria-current={isCurrent ? 'true' : undefined}
                sx={{
                  ...stripThumbRing(isCurrent),
                  flex: '0 0 auto',
                  p: 0,
                  border: 'none',
                  bgcolor: 'transparent',
                  opacity: isFailed ? 0.35 : 1,
                  cursor: isFailed ? 'default' : 'pointer',
                  borderRadius: 1,
                  lineHeight: 0,
                }}
              >
                <RenewingThumbnail
                  image={{
                    ...img,
                    thumb: markersEnabled ? img.slot?.thumb || img.thumb : img.thumb,
                  }}
                  renewThumb={
                    markersEnabled && img.slot?.thumb
                      ? () => renewSlotThumbnail(collection.id, img, adminAccess)
                      : undefined
                  }
                  alt={markersEnabled && img.slot?.label ? '' : img.name}
                  onImageRenewed={onImageRenewed}
                  draggable={false}
                  sx={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 1 }}
                />
              </Box>
            )
          })}
        </Box>
        {/* Pointer-only shortcuts: keyboard users Tab through the thumbnails,
          which scrolls the strip to each one. */}
        {stripMore.left && (
          <IconButton
            size="small"
            tabIndex={-1}
            aria-label="Scroll thumbnails left"
            onClick={() => scrollStrip(-1)}
            sx={{ ...stripArrow, left: 4 }}
          >
            <ChevronLeftIcon fontSize="small" />
          </IconButton>
        )}
        {stripMore.right && (
          <IconButton
            size="small"
            tabIndex={-1}
            aria-label="Scroll thumbnails right"
            onClick={() => scrollStrip(1)}
            sx={{ ...stripArrow, right: 4 }}
          >
            <ChevronRightIcon fontSize="small" />
          </IconButton>
        )}
      </Box>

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
        {/* Details provider keyed like the viewer — a new member resets the
            drawer closed (the note dialog resets the same way above). */}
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
            onViewerPanelWidthChange={setViewerPanelWidth}
            sidePanelDetails={<CollectionImageDetailsPanel />}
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
                    if (active) setNoteDialogOpen(false)
                  }
                : undefined
            }
            measurement={measurement}
            onTileSourceRenewed={onImageRenewed}
            onError={handleViewerError}
            viewportControl={markersEnabled ? null : <CollectionImageDetailsTrigger />}
            onViewerReady={handleViewerReady}
            viewportOverlay={
              <>
                {fullPage && navOverlay}
                {!markersEnabled && <CollectionImageDetailsDrawer />}
                <ViewportDialog
                  open={noteDialogOpen}
                  title="Description"
                  onClose={() => setNoteDialogOpen(false)}
                >
                  {/* Over the shared viewport, so never the instructor note. */}
                  <Box
                    sx={{ typography: 'body2', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {current.description}
                  </Box>
                </ViewportDialog>
              </>
            }
          />
        </CollectionImageDetails>
        {!fullPage && navOverlay}
      </Paper>
      {/* Caption row mirrors the synchronized pane captions (#1564): the
          member name + note left, the position readout + Open image right. */}
      <ImageCaptionRow
        key={`caption-${memberKey(current)}`}
        name={markersEnabled ? current.slot?.label || current.name : current.name}
        active={current.active}
        description={current.description}
        noteDialogOpen={noteDialogOpen}
        onShowNote={() => setNoteDialogOpen(true)}
        end={
          <>
            <Typography
              variant="body2"
              color="text.secondary"
              aria-live="polite"
              data-testid="sequence-position"
              sx={{ flexShrink: 0 }}
            >
              {position}
            </Typography>
            <Button
              size="small"
              variant="text"
              endIcon={<ImageIcon />}
              onClick={() => onOpenImage(current)}
              sx={{ flexShrink: 0 }}
            >
              Open image
            </Button>
          </>
        }
      />
    </Box>
  )
}
