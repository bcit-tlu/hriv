import { createContext, useContext, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import type { CollectionRef } from '../api'
import type { ImageItem, ImageSourceInfo } from '../types'
import type { MeasurementConfig } from './imageViewerUtils'
import { useImageSourceInfo } from '../useImageSourceInfo'
import { usePinnedDrawerState } from '../usePinnedDrawerState'
import { AuthContext } from '../authContextValue'
import ViewerImageDetails from './ViewerImageDetails'
import ImageDetailsDrawer, { ImageDetailsTrigger } from './ImageDetailsDrawer'

/** Resolved program/group display names for one collection member. */
export interface MemberInfoNames {
  programNames: string[]
  groupNames: string[]
}

interface CollectionImageDetailsContextValue {
  open: boolean
  setOpen: (open: boolean) => void
  disabled: boolean
  triggerRef: RefObject<HTMLButtonElement | null>
  image: ImageItem
  programNames: string[]
  groupNames: string[]
  measurement?: MeasurementConfig | null
  sourceInfo: ImageSourceInfo | null
  /** Epic #2091 homes flag — gates the Location/Also in rows (#2101). */
  collectionHomesEnabled: boolean
  /** Other caller-visible collections linking the member (home excluded). */
  alsoIn?: CollectionRef[]
  /** In-app navigation for the Also in links. */
  onOpenCollection?: (id: number) => void
  /** Unique drawer id — synchronized panes can have two drawers open at once. */
  drawerId: string
  /**
   * Member label (name + id) qualifying the landmark names so open panes'
   * drawers are distinguishable even when two members share a name.
   */
  drawerLabel: string
}

const CollectionImageDetailsContext = createContext<CollectionImageDetailsContextValue | null>(null)

export interface CollectionImageDetailsProps {
  image: ImageItem
  programNames: string[]
  groupNames: string[]
  measurement?: MeasurementConfig | null
  /** Epic #2091 homes flag — gates the Location/Also in rows (#2101). */
  collectionHomesEnabled?: boolean
  /** Other caller-visible collections linking the member (home excluded). */
  alsoIn?: CollectionRef[]
  /** In-app navigation for the Also in links. */
  onOpenCollection?: (id: number) => void
  /** Disables the trigger (e.g. canvas edit mode, #1863) and forces the drawer closed. */
  disabled?: boolean
  /** localStorage namespace for the drawer's open state — persists across
   *  reloads when set (synchronized panes pass a per-pane name so their
   *  drawers stay independent). */
  drawerName?: string
  children: ReactNode
}

/**
 * Shared open state for the image-details affordance inside a collection
 * viewer (#1862). The trigger and drawer mount in *different* ImageViewer
 * slots — `viewportControl` and `viewportOverlay` — so a context carries the
 * state between them; wrap each pane's `ImageViewer` in this provider and
 * place `<CollectionImageDetailsTrigger/>` / `<CollectionImageDetailsDrawer/>`
 * into the slots. Per-pane providers keep synchronized panes independent.
 */
export function CollectionImageDetails({
  image,
  programNames,
  groupNames,
  measurement,
  collectionHomesEnabled = false,
  alsoIn,
  onOpenCollection,
  disabled = false,
  drawerName,
  children,
}: CollectionImageDetailsProps) {
  const auth = useContext(AuthContext)
  const [sessionOpen, setSessionOpen] = useState(false)
  const persisted = usePinnedDrawerState(
    auth?.currentUser?.id != null ? String(auth.currentUser.id) : 'anonymous',
    drawerName ?? 'collection-details-drawer',
    drawerName != null,
  )
  const open = drawerName != null ? persisted.open : sessionOpen
  const setOpen = drawerName != null ? persisted.setOpen : setSessionOpen
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const drawerId = `collection-details-${useId()}`
  // The id suffix keeps landmark names unique when two members share a
  // name — image names are not constrained unique.
  const drawerLabel = `${image.name} (${image.id})`
  const sourceInfo = useImageSourceInfo(image.id, image.version, open)

  // A canvas-edit session (or any future `disabled` cause) closes the
  // drawer — same contract as the App's onCanvasEditModeChange handler.
  // State adjusted during render so the lint rule on effect setState is
  // satisfied; the drawer stays closed when `disabled` lifts.
  const [wasDisabled, setWasDisabled] = useState(disabled)
  if (disabled !== wasDisabled) {
    setWasDisabled(disabled)
    if (disabled && open) setOpen(false)
  }

  const value = useMemo<CollectionImageDetailsContextValue>(
    () => ({
      open,
      setOpen,
      disabled,
      triggerRef,
      image,
      programNames,
      groupNames,
      measurement,
      sourceInfo,
      collectionHomesEnabled,
      alsoIn,
      onOpenCollection,
      drawerId,
      drawerLabel,
    }),
    [
      open,
      setOpen,
      disabled,
      image,
      programNames,
      groupNames,
      measurement,
      sourceInfo,
      collectionHomesEnabled,
      alsoIn,
      onOpenCollection,
      drawerId,
      drawerLabel,
    ],
  )
  return (
    <CollectionImageDetailsContext.Provider value={value}>
      {children}
    </CollectionImageDetailsContext.Provider>
  )
}

/** `ImageDetailsTrigger` bound to the enclosing `CollectionImageDetails`. */
export function CollectionImageDetailsTrigger() {
  const ctx = useContext(CollectionImageDetailsContext)
  if (!ctx) return null
  return (
    <ImageDetailsTrigger
      open={ctx.open}
      onOpenChange={ctx.setOpen}
      disabled={ctx.disabled}
      triggerRef={ctx.triggerRef}
      drawerId={ctx.drawerId}
    />
  )
}

/** `ImageDetailsDrawer` bound to the enclosing `CollectionImageDetails`. */
export function CollectionImageDetailsDrawer() {
  const ctx = useContext(CollectionImageDetailsContext)
  if (!ctx) return null
  return (
    <ImageDetailsDrawer
      image={ctx.image}
      programNames={ctx.programNames}
      groupNames={ctx.groupNames}
      measurement={ctx.measurement}
      sourceInfo={ctx.sourceInfo}
      collectionHomesEnabled={ctx.collectionHomesEnabled}
      alsoIn={ctx.alsoIn}
      onOpenCollection={ctx.onOpenCollection}
      open={ctx.open}
      onOpenChange={ctx.setOpen}
      triggerRef={ctx.triggerRef}
      drawerId={ctx.drawerId}
      drawerLabel={ctx.drawerLabel}
    />
  )
}

export function CollectionImageDetailsPanel() {
  const ctx = useContext(CollectionImageDetailsContext)
  if (!ctx) return null
  return (
    <ViewerImageDetails
      image={ctx.image}
      programNames={ctx.programNames}
      groupNames={ctx.groupNames}
      measurement={ctx.measurement}
      collectionHomesEnabled={ctx.collectionHomesEnabled}
      alsoIn={ctx.alsoIn}
      onOpenCollection={ctx.onOpenCollection}
    />
  )
}
