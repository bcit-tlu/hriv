import { draftMembersFromMarkers, memberKey, renewSlotThumbnail } from '../collectionMembers'
import { useBoardsData } from '../useBoardsData'
import TextField from '@mui/material/TextField'
import MenuItem from '@mui/material/MenuItem'
import Alert from '@mui/material/Alert'
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Checkbox from '@mui/material/Checkbox'
import FormControlLabel from '@mui/material/FormControlLabel'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import ListItemIcon from '@mui/material/ListItemIcon'
import ListItemText from '@mui/material/ListItemText'
import Menu from '@mui/material/Menu'
import Switch from '@mui/material/Switch'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import CloseIcon from '@mui/icons-material/Close'
import DeleteIcon from '@mui/icons-material/Delete'
import DriveFileMoveIcon from '@mui/icons-material/DriveFileMove'
import MoreVertIcon from '@mui/icons-material/MoreVert'
import SelectAllIcon from '@mui/icons-material/SelectAll'
import SearchIcon from '@mui/icons-material/Search'
import {
  DragDropProvider,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
} from '@dnd-kit/react'
import { useSortable } from '@dnd-kit/react/sortable'
import { move } from '@dnd-kit/helpers'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/react'

import {
  ApiError,
  fetchImage,
  updateImage,
  userMessage,
  type ApiImage,
  type CollectionRef,
  type LinkedOriginalMove,
} from '../api'
import { AuthContext } from '../authContextValue'
import { fitsCollectionCapacity } from '../useAddToCollection'
import { apiImageToItem } from '../collectionUtils'
import { isCategoryHiddenInTree } from '../treeUtils'
import type { Category, Collection, CollectionMember as ImageItem, Group, Program } from '../types'
import HiddenImageBadge, { HIDDEN_IMAGE_BADGE_LABEL } from './HiddenImageBadge'
import RenewingThumbnail from './RenewingThumbnail'
import LinkedMemberBadge from './LinkedMemberBadge'
import PositionChip from './PositionChip'
import MoveImageDialog from './MoveImageDialog'
import MoveOriginalsDialog, { type OriginalRow } from './MoveOriginalsDialog'
import type { PickerDestination } from './categoryOptionUtils'

/**
 * Member-management surface for a collection (#1566) — a miniature Browse:
 * the full member list as square-thumb tiles (120×120) that reorder
 * by drag-and-drop, a per-tile remove control, and a Multi-select mode that
 * picks members for a staged bulk remove (#1567). "Search for images" opens
 * the global search modal so picked images join through the standard add flow.
 *
 * All membership edits are **staged** (#1567): reorders, removals and search
 * additions mutate a local draft only — the detail page and filmstrip behind
 * the dialog do not change until **Done** commits the staged list through
 * `onSaveMembers` (a single whole-replace `PUT …/images` in the data hook,
 * so optimistic-concurrency `version` handling stays uniform). Closing
 * without Done discards the draft.
 *
 * Synchronized collections (#1614) render a **position map** instead — the
 * members laid out in the same 2-column slots the synchronized viewer uses
 * (side-by-side for two, 2×2 for three or four), each numbered by position.
 * Dropping a tile onto another swaps the two positions.
 */

/** Outcome of staging search picks into the draft (#1567). */
export type ManageStageResult =
  { status: 'added'; addedCount: number } | { status: 'already' } | { status: 'full' }

/** Stage search picks into the dialog's draft member list. */
export type StageAddImages = (images: ImageItem[]) => ManageStageResult

export interface CollectionManageDialogProps {
  markersEnabled?: boolean
  open: boolean
  onClose: () => void
  /** Detail record — `null` renders an empty dialog (kept mounted for DnD). */
  collection: Collection | null
  /**
   * Commit the staged member list — fired once by Done. Receives the full
   * ordered id list (reorder + removals + additions in one shot).
   */
  onSaveMembers: (imageIds: number[], members?: ImageItem[]) => Promise<unknown>
  /**
   * "Search for images" opens the global search modal; the dialog hands over
   * its staging channel so picks land in the draft instead of persisting
   * immediately.
   */
  onAddImages?: (stageAdd: StageAddImages) => void
  /** Refresh a member's tokenized URLs after the thumb's renewal. */
  onImageRenewed: (image: ApiImage) => void
  /**
   * Re-fetch the open collection and push it into the `collection` prop,
   * resolving with it. The hide toggle uses it after a version conflict to
   * learn whether the image is still a member and adopt its current fields.
   */
  onReloadCollection?: () => Promise<Collection>
  onError: (message: string) => void
  /** Admin "view all" opt-in (#1985) — rides member-thumbnail renews on
   *  elevated private collections. */
  adminAccess?: boolean
  /** Collection homes (epic #2091, #2101) — linked-member badges,
   *  homed-member Move/Delete, the upload affordance and the counts line.
   *  Off: the dialog behaves exactly as before. */
  collectionHomesEnabled?: boolean
  /** "Upload images" — opens the upload modal with this collection pre-set
   *  as the destination. Passed only when the collection can be a home and
   *  the caller may edit it. */
  onUploadImages?: () => void
  /** Return refreshed detail when available so the next visibility edit uses the new version. */
  onMoveOriginals?: (moves: LinkedOriginalMove[]) => Promise<Collection | undefined>
  /**
   * Homed-member Move (#2101): writes immediately through the destination
   *  picker — never a staged membership edit. Rejects with an ApiError to
   *  surface the message; the dialog stays open so the pick can be retried.
   *  Resolves with the moved image, whose bumped version the draft adopts.
   */
  onMoveImage?: (
    image: ImageItem,
    destination: PickerDestination,
    keepLink: boolean,
  ) => Promise<ApiImage>
  /** Homed-member Delete — writes immediately; the image is binned. */
  onDeleteImage?: (image: ImageItem) => Promise<unknown>
  /**
   * Preflight for the delete confirmation: the other collections linking
   *  the image (caller-visible names plus a count of the rest) — null when
   *  the image is linked nowhere else. */
  fetchImageLinks?: (
    image: ImageItem,
  ) => Promise<{ collections: CollectionRef[]; hiddenCount: number } | null>
  /** Picker plumbing for the embedded Move dialog (homed-member Move). */
  categories?: Category[]
  programs?: Program[]
  groups?: Group[]
  onAddCategory?: (
    label: string,
    parentId: number | null,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<number | void>
  onEditCategory?: (
    categoryId: number,
    newLabel: string,
    programIds?: number[],
    groupIds?: number[],
  ) => Promise<void>
  onToggleVisibility?: (categoryId: number) => Promise<void>
}

/** Tooltip home label for a linked member (#2101): the home collection's
 *  name, else the category path, else the Browse root. */
function linkedHomeLabel(image: ImageItem): string | null {
  const location = image.location
  if (location?.homeCollectionName != null) return location.homeCollectionName
  if (location?.categoryPath != null) return location.categoryPath
  if (image.homeCollectionId == null && (image.categoryId ?? null) == null) return 'Browse root'
  return null
}

const ITEM_PREFIX = 'cmi-'
const itemIdFor = (imageId: number) => `${ITEM_PREFIX}${imageId}`
const imageIdFor = (id: string) => Number(id.slice(ITEM_PREFIX.length))
const SLOT_PREFIX = 'cms-'
const slotIdFor = (imageId: number) => `${SLOT_PREFIX}${imageId}`
const POSITION_ITEM_TYPE = 'collection-manage-position'

/** Position-map slot thumb (#1614) — up to 200×130, letterboxed like a viewer pane. */
const SLOT_WIDTH = 200
const SLOT_THUMB_HEIGHT = 130

/** Screen-reader suffix for a hidden member — the tile face's aria-label
    masks the badge's own name. */
const hiddenSuffix = (image: ImageItem) =>
  image.active ? '' : ` (${HIDDEN_IMAGE_BADGE_LABEL.toLowerCase()})`

/** Shared chrome for the corner remove badge — the sortable tile renders it
    as a real IconButton, the drag overlay as a decorative copy. */
/** Corner chrome on a tile's thumb — inside its top-right. */
const slotCornerSx = {
  position: 'absolute',
  top: 6,
  right: 6,
  zIndex: 1,
} as const

/** 28px corner chip. The outline keeps
    the disc visible on a position slot's near-black letterbox, not just on
    a photo. */
const removeBadgeSx = {
  ...slotCornerSx,
  bgcolor: 'background.paper',
  border: 1,
  borderColor: 'divider',
  boxShadow: 1,
  width: 28,
  height: 28,
  '& svg': { fontSize: 18 },
} as const

/** The corner ✕ on a Manage tile — one component so the sequence grid and
    the synchronized position map always draw the same badge. */
function RemoveBadge({
  name,
  tooltip,
  disabled,
  onClick,
}: {
  name: string
  tooltip: string
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Tooltip title={tooltip}>
      <IconButton
        size="small"
        aria-label={`Remove ${name} from collection`}
        disabled={disabled}
        onClick={onClick}
        sx={{
          ...removeBadgeSx,
          '&:hover': { bgcolor: 'error.light', color: 'error.contrastText' },
        }}
      >
        <CloseIcon />
      </IconButton>
    </Tooltip>
  )
}

/** Sequence-grid thumb edge; the tile is exactly this wide so corner chrome
    sits on the thumb. */
const MEMBER_THUMB_SIZE = 120

/** Thumb + caption shared by the sortable tile and the drag overlay replica. */
function MemberTileFace({
  image,
  collectionId,
  position,
  adminAccess = false,
  onImageRenewed,
}: {
  image: ImageItem
  collectionId?: number
  /** 1-based place in the sequence. */
  position: number
  adminAccess?: boolean
  onImageRenewed: (image: ApiImage) => void
}) {
  return (
    <>
      <Box sx={{ position: 'relative', width: MEMBER_THUMB_SIZE }}>
        <RenewingThumbnail
          image={{ ...image, thumb: image.slot?.thumb || image.thumb }}
          renewThumb={
            image.slot?.thumb && collectionId != null
              ? () => renewSlotThumbnail(collectionId, image, adminAccess)
              : undefined
          }
          // Presentational — the caption below and the tile's aria-label
          // already carry the name (image-redundant-alt).
          alt=""
          onImageRenewed={onImageRenewed}
          draggable={false}
          sx={{
            width: MEMBER_THUMB_SIZE,
            height: MEMBER_THUMB_SIZE,
            objectFit: 'cover',
            borderRadius: 1,
            display: 'block',
            ...(image.active ? {} : { filter: 'grayscale(100%)' }),
          }}
        />
        <PositionChip position={position} sx={{ right: 6, bottom: 6, zIndex: 1 }} />
        {!image.active && <HiddenImageBadge size={40} sx={{ zIndex: 1 }} />}
      </Box>
      <Typography
        variant="caption"
        color="text.secondary"
        align="center"
        noWrap
        sx={{ display: 'block', mt: 0.5 }}
      >
        {image.slot?.label || image.name}
      </Typography>
    </>
  )
}

/** Thumb + caption for a position-map slot, shared with the drag overlay. */
function PositionTileFace({
  image,
  collectionId,
  position,
  adminAccess = false,
  onImageRenewed,
}: {
  image: ImageItem
  collectionId?: number
  position: number
  adminAccess?: boolean
  onImageRenewed: (image: ApiImage) => void
}) {
  return (
    <>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          aspectRatio: `${SLOT_WIDTH} / ${SLOT_THUMB_HEIGHT}`,
          borderRadius: 1,
          overflow: 'hidden',
          bgcolor: 'grey.900',
        }}
      >
        <RenewingThumbnail
          image={{ ...image, thumb: image.slot?.thumb || image.thumb }}
          renewThumb={
            image.slot?.thumb && collectionId != null
              ? () => renewSlotThumbnail(collectionId, image, adminAccess)
              : undefined
          }
          alt=""
          onImageRenewed={onImageRenewed}
          draggable={false}
          sx={{
            width: '100%',
            height: '100%',
            objectFit: 'contain',
            display: 'block',
            ...(image.active ? {} : { filter: 'grayscale(100%)' }),
          }}
        />
        <PositionChip position={position} sx={{ right: 6, bottom: 6, zIndex: 1 }} />
        {!image.active && <HiddenImageBadge size={40} sx={{ zIndex: 1 }} />}
      </Box>
      <Typography
        variant="caption"
        color="text.secondary"
        noWrap
        sx={{ display: 'block', mt: 0.5 }}
      >
        {image.slot?.label || image.name}
      </Typography>
    </>
  )
}

/** Per-image hide/show control (admins and instructors). Unlike the rest of
    the dialog it saves immediately: `active` is an image field, not part of
    the staged member list. */
interface HideToggleState {
  /** Image sits in a hidden category — showing it here would change nothing. */
  categoryHidden: boolean
  /** A hide/show request for this image is in flight. */
  pending: boolean
  onToggle: (image: ImageItem) => void
}

/** "Visible" switch under a tile's caption — outside the thumb and always
    shown, so it needs no hover, and its label is part of the tap target on
    touch. On = visible to students. A locked image (hidden category) is off
    and disabled. */
function HideToggleSwitch({
  image,
  state,
  disabled,
}: {
  image: ImageItem
  state: HideToggleState
  disabled: boolean
}) {
  const name = image.slot?.label || image.name
  const hidden = !image.active
  const locked = state.categoryHidden
  const label = hidden || locked ? 'Hidden' : 'Visible'
  return (
    <Tooltip
      title={locked ? 'Hidden by Category' : hidden ? 'Show to students' : 'Hide from students'}
    >
      {/* A disabled switch fires no events, so the tooltip needs a host. */}
      <Box component="span" sx={{ display: 'flex' }}>
        <FormControlLabel
          label={label}
          control={
            <Switch
              size="small"
              checked={!hidden && !locked}
              disabled={locked || disabled || state.pending}
              onChange={() => state.onToggle(image)}
              data-testid={`hide-toggle-${memberKey(image)}`}
              slotProps={{
                input: {
                  // Starts with the visible label (label-in-name).
                  'aria-label': locked ? `Hidden by category: ${name}` : `${label}: ${name}`,
                },
              }}
            />
          }
          slotProps={{ typography: { variant: 'caption', color: 'text.secondary' } }}
          sx={{ m: 0, ml: -0.75 }}
        />
      </Box>
    </Tooltip>
  )
}

interface PositionSlotTileProps {
  image: ImageItem
  collectionId?: number
  adminAccess?: boolean
  /** 1-based pane position in the synchronized viewer. */
  position: number
  disabled: boolean
  selecting: boolean
  selected: boolean
  onRemove: (image: ImageItem) => void
  onToggleSelect: (image: ImageItem) => void
  onImageRenewed: (image: ApiImage) => void
  /** Present only for callers with hide authority. */
  hideToggle?: HideToggleState
}

/** One synchronized-viewer position (#1614). The slot is both a draggable
    (the face is the activator) and a droppable — dropping another member on
    it swaps the two positions, so the rest of the map never shifts. */
function PositionSlotTile({
  image,
  collectionId,
  position,
  adminAccess = false,
  disabled,
  selecting,
  selected,
  onRemove,
  onToggleSelect,
  onImageRenewed,
  hideToggle,
}: PositionSlotTileProps) {
  const { ref, handleRef, isDragSource } = useDraggable({
    id: itemIdFor(memberKey(image)),
    type: POSITION_ITEM_TYPE,
    disabled: disabled || selecting,
  })
  const { ref: dropRef, isDropTarget } = useDroppable({
    id: slotIdFor(memberKey(image)),
    accept: POSITION_ITEM_TYPE,
    disabled: disabled || selecting,
  })
  const toggleSelect = useCallback(() => onToggleSelect(image), [image, onToggleSelect])
  const handleSelectKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        toggleSelect()
      }
    },
    [toggleSelect],
  )
  return (
    <Box
      ref={dropRef}
      data-testid={`manage-slot-${position}`}
      sx={{
        minWidth: 0,
        borderRadius: 1.5,
        outline: '2px dashed',
        outlineColor: isDropTarget && !isDragSource ? 'primary.main' : 'transparent',
        outlineOffset: 4,
        transition: 'outline-color 0.15s',
      }}
    >
      <Box
        ref={ref}
        data-testid={`manage-tile-${memberKey(image)}`}
        onClick={selecting ? toggleSelect : undefined}
        sx={{
          position: 'relative',
          width: '100%',
          opacity: isDragSource ? 0.4 : disabled ? 0.6 : 1,
          borderRadius: 1,
          outline: selecting && selected ? '2px solid' : 'none',
          outlineColor: 'primary.main',
          outlineOffset: 2,
        }}
      >
        <Box
          ref={handleRef}
          tabIndex={0}
          role={selecting ? 'checkbox' : 'button'}
          aria-checked={selecting ? selected : undefined}
          aria-label={
            selecting
              ? `Select ${image.slot?.label || image.name}${hiddenSuffix(image)}`
              : `Drag to swap position ${position}, ${image.slot?.label || image.name}${hiddenSuffix(image)}`
          }
          onKeyDown={selecting ? handleSelectKeyDown : undefined}
          sx={{
            cursor: selecting
              ? 'pointer'
              : disabled
                ? 'default'
                : isDragSource
                  ? 'grabbing'
                  : 'grab',
            '&:focus-visible': { outline: '2px solid', outlineColor: 'info.main' },
          }}
        >
          <PositionTileFace
            collectionId={collectionId}
            adminAccess={adminAccess}
            image={image}
            position={position}
            onImageRenewed={onImageRenewed}
          />
        </Box>
        {selecting ? (
          <Checkbox
            checked={selected}
            tabIndex={-1}
            inputProps={{ 'aria-hidden': true }}
            data-testid={`select-indicator-${memberKey(image)}`}
            sx={{
              ...slotCornerSx,
              p: 0,
              pointerEvents: 'none',
              // Native-checkbox look: opaque white inside the outline.
              // Checked flips the inner fill so the text.primary tick reads
              // in both themes (dark box/white tick light, inverse dark).
              color: 'grey.700',
              '&.Mui-checked': {
                color: 'text.primary',
                '&::before': { bgcolor: 'background.paper' },
              },
              '&::before': {
                content: '""',
                position: 'absolute',
                inset: 3,
                bgcolor: 'common.white',
                borderRadius: '2px',
              },
              '& .MuiSvgIcon-root': { position: 'relative', zIndex: 1 },
            }}
          />
        ) : (
          <RemoveBadge
            name={image.slot?.label || image.name}
            tooltip="Remove image"
            disabled={disabled}
            onClick={() => onRemove(image)}
          />
        )}
        {hideToggle && !selecting && (
          <HideToggleSwitch image={image} state={hideToggle} disabled={disabled} />
        )}
      </Box>
    </Box>
  )
}

/** Unfilled viewer position (#1614) — shown only where the viewer itself
    leaves a gap (the 2×2 grid's fourth cell, or the second of a pair). */
function EmptyPositionSlot({ position }: { position: number }) {
  return (
    <Box data-testid={`manage-slot-${position}`} aria-hidden sx={{ minWidth: 0 }}>
      <Box
        sx={{
          position: 'relative',
          width: '100%',
          aspectRatio: `${SLOT_WIDTH} / ${SLOT_THUMB_HEIGHT}`,
          borderRadius: 1,
          border: '2px dashed',
          borderColor: 'divider',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Typography variant="caption" color="text.secondary">
          Empty
        </Typography>
        <PositionChip position={position} sx={{ right: 6, bottom: 6, zIndex: 1 }} />
      </Box>
    </Box>
  )
}

interface SortableMemberTileProps {
  image: ImageItem
  collectionId?: number
  adminAccess?: boolean
  index: number
  disabled: boolean
  /** Selection mode (#1567): tiles toggle a removal set instead of dragging. */
  selecting: boolean
  selected: boolean
  onRemove: (image: ImageItem) => void
  onToggleSelect: (image: ImageItem) => void
  onImageRenewed: (image: ApiImage) => void
  /** Present only for callers with hide authority. */
  hideToggle?: HideToggleState
  /** Collection homes (#2101) — drives the linked badge and the
   *  homed-member Move/Delete corner menu. */
  homesEnabled?: boolean
  /** The image's home is this collection — no Remove; Move/Delete instead. */
  homedHere?: boolean
  /** Homed-member corner-menu actions (wired only when homes are on). */
  onMoveClick?: (image: ImageItem) => void
  onMoveHere?: (image: ImageItem) => void
  onDeleteClick?: (image: ImageItem) => void
}

/** One member tile — a square thumb over a one-line caption, like a
    miniature Browse tile. The sortable `ref` rides the outer wrapper so the
    drag transform moves the corner remove badge with the tile; `handleRef`
    scopes the activator (role/tabindex/listeners) to the tile face only, so
    the badge inside the transformed wrapper stays outside the activator —
    no nested-interactive axe violation and no accidental drag pickup. */
function SortableMemberTile({
  image,
  collectionId,
  index,
  adminAccess = false,
  disabled,
  selecting,
  selected,
  onRemove,
  onToggleSelect,
  onImageRenewed,
  hideToggle,
  homesEnabled = false,
  homedHere = false,
  onMoveClick,
  onMoveHere,
  onDeleteClick,
}: SortableMemberTileProps) {
  // Selecting disables the sortable entirely (#1567): a click toggles the
  // tile into the removal set instead of arming a drag — pointer AND
  // keyboard (the sensor returns early on `source.disabled`).
  const { ref, handleRef, isDragSource } = useSortable({
    id: itemIdFor(memberKey(image)),
    index,
    type: 'collection-manage-item',
    disabled: disabled || selecting,
  })
  const toggleSelect = useCallback(() => onToggleSelect(image), [image, onToggleSelect])
  // Homed members leave only by Move Image (epic #2091 decision 8) — they
  // never join the staged removal set, so selection mode skips them (#2101).
  const selectable = selecting && !(homesEnabled && homedHere)
  // role=checkbox needs an explicit Space/Enter handler — native checks get
  // it free; this face is a div so keyboard parity lives here.
  const handleSelectKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (event.key === ' ' || event.key === 'Enter') {
        event.preventDefault()
        toggleSelect()
      }
    },
    [toggleSelect],
  )
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null)
  const closeMenu = useCallback(() => setMenuAnchor(null), [])
  const imageLabel = image.slot?.label || image.name
  const showHomedMenu = homesEnabled && homedHere && (onMoveClick != null || onDeleteClick != null)
  return (
    <Box
      ref={ref}
      data-testid={`manage-tile-${memberKey(image)}`}
      onClick={selectable ? toggleSelect : undefined}
      sx={{
        position: 'relative',
        width: MEMBER_THUMB_SIZE,
        // The whole source dims mid-drag — face and corner badge together.
        opacity: isDragSource ? 0.4 : disabled ? 0.6 : 1,
        borderRadius: 1,
        outline: selectable && selected ? '2px solid' : 'none',
        outlineColor: 'primary.main',
        // Air between the selection outline and the caption (#1567).
        p: selecting ? 0.5 : 0,
        boxSizing: 'content-box',
      }}
    >
      <Box
        ref={handleRef}
        // Focusable so the dnd-kit KeyboardSensor can pick the tile up —
        // declared explicitly rather than left to the a11y plugin's deferred
        // attribute injection (#1567). In selection mode the same element is
        // the toggle target, so its role/label swap to checkbox semantics.
        tabIndex={0}
        role={selectable ? 'checkbox' : 'button'}
        aria-checked={selectable ? selected : undefined}
        aria-label={
          selectable
            ? `Select ${imageLabel}${hiddenSuffix(image)}`
            : `Drag to reorder ${imageLabel}${hiddenSuffix(image)}`
        }
        onKeyDown={selectable ? handleSelectKeyDown : undefined}
        sx={{
          cursor: selecting
            ? selectable
              ? 'pointer'
              : 'default'
            : disabled
              ? 'default'
              : isDragSource
                ? 'grabbing'
                : 'grab',
          '&:focus-visible': { outline: '2px solid', outlineColor: 'info.main' },
        }}
      >
        <MemberTileFace
          collectionId={collectionId}
          image={image}
          position={index + 1}
          adminAccess={adminAccess}
          onImageRenewed={onImageRenewed}
        />
      </Box>
      {homesEnabled && !homedHere && (
        <LinkedMemberBadge
          homeLabel={linkedHomeLabel(image)}
          sx={{ top: -8, left: 0 }}
          moveLabel={imageLabel}
          onMove={onMoveHere && !selecting && !disabled ? () => onMoveHere(image) : undefined}
        />
      )}
      {selecting ? (
        selectable ? (
          <Checkbox
            checked={selected}
            tabIndex={-1}
            inputProps={{ 'aria-hidden': true }}
            data-testid={`select-indicator-${memberKey(image)}`}
            sx={{
              ...slotCornerSx,
              top: 10,
              right: 10,
              p: 0,
              pointerEvents: 'none',
              // Native-checkbox look: opaque white inside the outline.
              // Checked flips the inner fill so the text.primary tick reads
              // in both themes (dark box/white tick light, inverse dark).
              color: 'grey.700',
              '&.Mui-checked': {
                color: 'text.primary',
                '&::before': { bgcolor: 'background.paper' },
              },
              '&::before': {
                content: '""',
                position: 'absolute',
                inset: 3,
                bgcolor: 'common.white',
                borderRadius: '2px',
              },
              '& .MuiSvgIcon-root': { position: 'relative', zIndex: 1 },
            }}
          />
        ) : null
      ) : showHomedMenu ? (
        // Homed member (#2101): no Remove — the corner control is a menu
        // offering Move (destination picker) and Delete instead.
        <>
          <Tooltip title="Image actions">
            <IconButton
              size="small"
              aria-label={`Actions for ${imageLabel}`}
              disabled={disabled}
              onClick={(e) => setMenuAnchor(e.currentTarget)}
              sx={removeBadgeSx}
              data-testid={`manage-tile-actions-${memberKey(image)}`}
            >
              <MoreVertIcon />
            </IconButton>
          </Tooltip>
          <Menu
            open={menuAnchor != null}
            anchorEl={menuAnchor}
            onClose={closeMenu}
            anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
            transformOrigin={{ vertical: 'top', horizontal: 'right' }}
          >
            {onMoveClick != null && (
              <MenuItem
                onClick={() => {
                  closeMenu()
                  onMoveClick(image)
                }}
              >
                <ListItemIcon>
                  <DriveFileMoveIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Move image…</ListItemText>
              </MenuItem>
            )}
            {onDeleteClick != null && (
              <MenuItem
                onClick={() => {
                  closeMenu()
                  onDeleteClick(image)
                }}
              >
                <ListItemIcon>
                  <DeleteIcon fontSize="small" />
                </ListItemIcon>
                <ListItemText>Delete image…</ListItemText>
              </MenuItem>
            )}
          </Menu>
        </>
      ) : homesEnabled && homedHere ? null : (
        <RemoveBadge
          name={imageLabel}
          tooltip={
            homesEnabled
              ? // Linked member (#2101): removal is collection-local only.
                'Remove from this collection — the image stays where it lives'
              : 'Remove image'
          }
          disabled={disabled}
          onClick={() => onRemove(image)}
        />
      )}
      {hideToggle && !selecting && (
        <HideToggleSwitch image={image} state={hideToggle} disabled={disabled} />
      )}
    </Box>
  )
}

export default function CollectionManageDialog({
  open,
  onClose,
  collection,
  onSaveMembers,
  markersEnabled = false,
  onAddImages,
  onImageRenewed,
  onReloadCollection,
  onError,
  adminAccess = false,
  collectionHomesEnabled = false,
  onUploadImages,
  onMoveOriginals,
  onMoveImage,
  onDeleteImage,
  fetchImageLinks,
  categories = [],
  programs,
  groups,
  onAddCategory,
  onEditCategory,
  onToggleVisibility,
}: CollectionManageDialogProps) {
  const auth = useContext(AuthContext)
  const currentUser = auth?.currentUser ?? null
  // Hide authority = admin/instructor, the same rule the image PATCH enforces.
  const canHide = auth?.canEditContent ?? false
  // Draft member list — seeded from the collection per open session and
  // committed once by Done (#1567). `draftRef` is the synchronous mirror so
  // the stage-add channel (invoked by App while the modal is open) always
  // reads the latest draft without waiting for a render.
  const [draft, setDraft] = useState<ImageItem[]>(collection?.images ?? [])
  const nextDraftKey = useRef(-1)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerBoardId, setPickerBoardId] = useState<number | null>(null)
  const [pickerBusy, setPickerBusy] = useState(false)
  const pickerData = useBoardsData(pickerBoardId, false, pickerOpen && markersEnabled)
  const draftRef = useRef<ImageItem[]>(draft)
  const seededFor = useRef<number | null>(null)
  // The member list as it stood when the draft was seeded — the Done diff
  // baseline. Kept separate from the live `collection.images` prop so an
  // external change landing mid-edit can't silently become part of the
  // commit (or make an untouched draft look dirty). (#1567)
  const [baselineIds, setBaselineIds] = useState<number[]>(() =>
    (collection?.images ?? []).map((img) => memberKey(img)),
  )
  const updateDraft = useCallback((next: ImageItem[]) => {
    draftRef.current = next
    setDraft(next)
  }, [])
  // Selection mode (#1567): a header toggle switches tiles from drag-order
  // controls into a multi-pick removal set — mouse, touch and keyboard all
  // share the same path (click/Space/Enter toggles, Remove stages once).
  const [selecting, setSelecting] = useState(false)
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(new Set())
  // Homed-member actions (#2101) — immediate writes, never staged edits.
  const [movingImage, setMovingImage] = useState<ImageItem | null>(null)
  const [review, setReview] = useState<{ collectionId: number; rows: OriginalRow[] } | null>(null)
  const [deletingImage, setDeletingImage] = useState<ImageItem | null>(null)
  const [deleteLinks, setDeleteLinks] = useState<
    'loading' | 'failed' | { collections: CollectionRef[]; hiddenCount: number } | null
  >(null)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const isHomedHere = useCallback(
    (img: ImageItem) =>
      collection != null && img.homeCollectionId != null && img.homeCollectionId === collection.id,
    [collection],
  )
  // Live homed/linked split of the draft for the header counts line — the
  // staged list is what Done produces, so the counts react as edits stage.
  const { draftHomedCount, linkedCount } = useMemo(() => {
    const homed = new Set<number>()
    const linked = new Set<number>()
    for (const image of draft) {
      if (isHomedHere(image)) homed.add(image.id)
      else linked.add(image.id)
    }
    return { draftHomedCount: homed.size, linkedCount: linked.size }
  }, [draft, isHomedHere])
  // Render-phase adjustments (CollectionGraphDialog pattern): closing the
  // dialog resets selection state for the next open, and a new collection
  // in an open dialog reseeds the draft/baseline for that session.
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (!open) {
      // A fresh open always starts outside selection mode with an empty set.
      setSelecting(false)
      setSelectedIds(new Set())
      setReview(null)
    }
  }
  // Synchronous mirror of `baselineIds` — the merge effect below reads it in
  // the same commit the seed effect writes the state, before the re-render.
  const baselineKeysRef = useRef<number[]>(baselineIds)
  useEffect(() => {
    if (!open) {
      seededFor.current = null
      return
    }
    if (collection != null && seededFor.current !== collection.id) {
      seededFor.current = collection.id
      const keys = collection.images.map((img) => memberKey(img))
      baselineKeysRef.current = keys
      setBaselineIds(keys)
      updateDraft(collection.images)
    }
  }, [open, collection, updateDraft])

  const [saving, setSaving] = useState(false)
  // Merge a mid-edit reload of the member list into the draft (#2101): an
  // upload homed here finishes processing while the dialog is open, or the
  // detail reloads after a Move/Delete, and the prop's member list changes.
  // Staged edits survive — keys absent from the old baseline are staged
  // additions (kept), staged removals stay out even though the baseline
  // still lists them — while genuinely new members append at the end and
  // externally deleted members drop out.
  useEffect(() => {
    if (!open || collection == null || seededFor.current !== collection.id) return
    // While a Done save is in flight the prop may reflect the optimistic
    // publish (and its rollback on rejection) rather than the authoritative
    // member list — reconciling against either would corrupt staged edits.
    if (saving) return
    const newKeys = collection.images.map((img) => memberKey(img))
    const prevKeys = baselineKeysRef.current
    if (newKeys.length === prevKeys.length && newKeys.every((k, i) => k === prevKeys[i])) return
    const prevSet = new Set(prevKeys)
    const newSet = new Set(newKeys)
    baselineKeysRef.current = newKeys
    setBaselineIds(newKeys)
    // With Markers a staged whole-image pick carries a draft key, so when a
    // co-owner saves the same image here (e.g. moves it in) it arrives under
    // a real slot id the key checks below can't match. Swap the pick for the
    // saved slot in place so Done can't save the image twice; saved views
    // and Board views of the same image stay distinct.
    const isWholeImage = (img: ImageItem) =>
      img.markerId == null && img.slot?.viewport_state == null && img.slot?.label == null
    const arrivedWhole = new Map(
      collection.images
        .filter((img) => !prevSet.has(memberKey(img)) && isWholeImage(img))
        .map((img) => [img.id, img]),
    )
    const draftNow = draftRef.current.map((img) => {
      const k = memberKey(img)
      const stagedPick = !prevSet.has(k) && !newSet.has(k) && isWholeImage(img)
      return (stagedPick && arrivedWhole.get(img.id)) || img
    })
    const draftKeys = draftNow.map((img) => memberKey(img))
    const draftSet = new Set(draftKeys)
    const stagedAdds = draftNow.filter((img) => !prevSet.has(memberKey(img)))
    // "Order untouched" = surviving members still in baseline order with
    // additions trailing — the user never reordered. Then adopt the server's
    // fresh order for the survivors: keeping the stale order would make the
    // draft look dirty and a later Done would clobber a co-owner's reorder.
    const untouchedOrder = [
      ...prevKeys.filter((k) => draftSet.has(k)),
      ...stagedAdds.map((img) => memberKey(img)),
    ]
    const orderUntouched =
      untouchedOrder.length === draftKeys.length &&
      untouchedOrder.every((k, i) => k === draftKeys[i])
    updateDraft(
      orderUntouched
        ? [
            // Survivors AND genuinely new members, in server order; staged
            // additions keep their trailing position — unless the refreshed
            // list already carries the same key (a co-owner linked the very
            // image the user staged), where the server copy wins so Done
            // never sends duplicate ids.
            ...collection.images.filter((img) => {
              const k = memberKey(img)
              return draftSet.has(k) || !prevSet.has(k)
            }),
            ...stagedAdds.filter((img) => !newSet.has(memberKey(img))),
          ]
        : [
            ...draftNow.filter((img) => !prevSet.has(memberKey(img)) || newSet.has(memberKey(img))),
            ...collection.images.filter(
              (img) => !prevSet.has(memberKey(img)) && !draftSet.has(memberKey(img)),
            ),
          ],
    )
  }, [open, collection, saving, updateDraft])

  const itemIds = useMemo(() => draft.map((img) => itemIdFor(memberKey(img))), [draft])
  // Synchronized members map 1:1 onto viewer panes (#1614).
  const positional = collection?.type === 'synchronized'
  // The homed/linked split pins bottom-left in DialogActions — sequence
  // collections only; synchronized collections never hold images.
  const showHomedLinkedCounts = collectionHomesEnabled && !positional && draft.length > 0
  // The viewer lays panes in two columns — a pair side by side, three or
  // four as a 2×2 grid — so a lone or odd member leaves one empty cell.
  const slotCount = draft.length + (draft.length % 2)
  const [activeImage, setActiveImage] = useState<ImageItem | null>(null)
  // Rendered width of the dragged slot, so the overlay matches it when the
  // position map has shrunk on a narrow screen.
  const [activeWidth, setActiveWidth] = useState<number | null>(null)

  const toggleSelectMode = useCallback(() => {
    setSelecting((s) => !s)
    // Entering or leaving always starts from a clean set.
    setSelectedIds(new Set())
  }, [])
  const toggleSelectImage = useCallback((image: ImageItem) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(memberKey(image))) next.delete(memberKey(image))
      else next.add(memberKey(image))
      return next
    })
  }, [])
  // Count against the live draft so an id removed some other way can't
  // inflate the button label or the removal set.
  const selectedCount = useMemo(
    () => draft.reduce((n, img) => (selectedIds.has(memberKey(img)) ? n + 1 : n), 0),
    [draft, selectedIds],
  )
  const removeSelected = useCallback(() => {
    updateDraft(draftRef.current.filter((img) => !selectedIds.has(memberKey(img))))
    setSelectedIds(new Set())
  }, [selectedIds, updateDraft])

  /** The staged list differs from the seed-time member list (order or set). */
  const dirty = useMemo(
    () =>
      draft.length !== baselineIds.length ||
      draft.some((img, i) => memberKey(img) !== baselineIds[i]),
    [draft, baselineIds],
  )

  const canMoveHere = collectionHomesEnabled && !positional && onMoveOriginals != null
  const reviewOriginals = (images: ImageItem[]) => {
    if (!collection || dirty || saving) return
    // A selection is slot-based, but moving any view moves the one original.
    const originals = new Map(images.filter((img) => !isHomedHere(img)).map((img) => [img.id, img]))
    if (originals.size)
      setReview({
        collectionId: collection.id,
        rows: [...originals.values()].map((image) => ({ image, destinations: [collection] })),
      })
  }

  // Hidden-member count comes from the loaded record, not the draft — staged
  // removes of visible members don't change how many are restricted away.
  const hiddenRestrictedCount = Math.max(
    0,
    (collection?.memberCount ?? 0) - (collection?.images.length ?? 0),
  )

  // Same sensor policy as SortableTileGrid (#1533): 8px pointer distance so
  // clicks still reach the corner control, 250ms touch delay, and no
  // activation on IconButton targets.
  const sensors = useMemo(
    () => [
      PointerSensor.configure({
        activationConstraints: (event: PointerEvent) => {
          if (event.pointerType === 'touch') {
            return [new PointerActivationConstraints.Delay({ value: 250, tolerance: 8 })]
          }
          return [new PointerActivationConstraints.Distance({ value: 8 })]
        },
        preventActivation: (event: PointerEvent) => {
          const target = event.target
          if (!(target instanceof Element)) return false
          return Boolean(target.closest('.MuiIconButton-root'))
        },
      }),
      KeyboardSensor,
    ],
    [],
  )

  /**
   * Search picks arrive here (App routes them when this dialog opened the
   * modal). Dedupes against the draft and enforces the caller's image cap —
   * the same checks `addImagesToCollection` applies at persist time (#1567).
   */
  const stageAdd = useCallback<StageAddImages>(
    (images) => {
      const prev = draftRef.current
      const seen = new Set(prev.map((img) => img.id))
      const fresh = images
        .filter((img) => {
          const alreadyPresent = seen.has(img.id)
          seen.add(img.id)
          return img.markerId != null || !alreadyPresent
        })
        .map((img) => {
          if (!markersEnabled || (img.slot && img.slot.id > 0)) return img
          const key = nextDraftKey.current--
          return { ...img, draftKey: key, ...(img.slot ? { slot: { ...img.slot, id: key } } : {}) }
        })
      if (fresh.length === 0) return { status: 'already' }
      if (
        collection != null &&
        !fitsCollectionCapacity(
          collection,
          // Hidden restricted members still occupy capacity server-side —
          // reserve their slots so an accepted pick can't 422 on Done.
          prev.length + hiddenRestrictedCount,
          fresh.map((img) => memberKey(img)),
          currentUser?.role,
        )
      ) {
        return { status: 'full' }
      }
      updateDraft([...prev, ...fresh])
      return { status: 'added', addedCount: fresh.length }
    },
    [collection, currentUser?.role, hiddenRestrictedCount, updateDraft, markersEnabled],
  )

  const remove = useCallback(
    (imageId: number) => {
      updateDraft(draftRef.current.filter((img) => memberKey(img) !== imageId))
    },
    [updateDraft],
  )

  // Image ids with a hide/show request in flight.
  const [pendingHideIds, setPendingHideIds] = useState<ReadonlySet<number>>(new Set())
  /** Apply `patch` to every draft member backed by `imageId` (Board views
      of one image share its `active` flag). */
  const patchImageInDraft = useCallback(
    (imageId: number, patch: Partial<ImageItem>) => {
      updateDraft(draftRef.current.map((img) => (img.id === imageId ? { ...img, ...patch } : img)))
    },
    [updateDraft],
  )
  const toggleHidden = useCallback(
    async (image: ImageItem) => {
      const nextActive = !image.active
      setPendingHideIds((prev) => new Set(prev).add(image.id))
      patchImageInDraft(image.id, { active: nextActive })
      try {
        const updated = await updateImage(image.id, { active: nextActive }, image.version)
        const fresh = apiImageToItem(updated)
        patchImageInDraft(image.id, { active: fresh.active, version: fresh.version })
        // Refreshes the open collection's members behind the dialog.
        onImageRenewed(updated)
      } catch (err) {
        patchImageInDraft(image.id, { active: image.active })
        // The 409 carries no current image and the draft's version is now
        // stale. Reload the collection, not just the image: a move out of
        // this collection also bumps the version, and its tile must go (the
        // member merge drops it) rather than adopt the new version and let a
        // retry hide the image at its new home; a move in bumps the
        // collection's version, which Done needs. Only an unsaved addition
        // the collection still lacks is re-fetched on its own.
        const stagedAdd = !baselineKeysRef.current.includes(memberKey(image))
        if (
          err instanceof ApiError &&
          err.status === 409 &&
          (onReloadCollection != null || stagedAdd)
        ) {
          try {
            let member =
              onReloadCollection != null
                ? (await onReloadCollection()).images.find((img) => img.id === image.id)
                : undefined
            if (member == null && stagedAdd) member = apiImageToItem(await fetchImage(image.id))
            if (member == null) {
              onError('This image was moved out of this collection by someone else.')
            } else {
              patchImageInDraft(image.id, {
                active: member.active,
                version: member.version,
                categoryId: member.categoryId,
              })
              onError('This image was changed by someone else. It now shows its latest state.')
            }
          } catch (refreshErr) {
            onError(userMessage(refreshErr, 'Failed to reload the image.'))
          }
        } else {
          onError(userMessage(err, `Failed to ${nextActive ? 'show' : 'hide'} the image.`))
        }
      } finally {
        setPendingHideIds((prev) => {
          const next = new Set(prev)
          next.delete(image.id)
          return next
        })
      }
    },
    [patchImageInDraft, onImageRenewed, onReloadCollection, onError],
  )
  const hideToggleFor = (image: ImageItem): HideToggleState | undefined =>
    canHide
      ? {
          categoryHidden: isCategoryHiddenInTree(categories, image.categoryId),
          pending: pendingHideIds.has(image.id),
          onToggle: (img) => void toggleHidden(img),
        }
      : undefined

  const handleDragStart = useCallback((event: DragStartEvent) => {
    const sourceId = String(event.operation.source?.id)
    if (!sourceId.startsWith(ITEM_PREFIX)) return
    setActiveImage(draftRef.current.find((img) => itemIdFor(memberKey(img)) === sourceId) ?? null)
    setActiveWidth(event.operation.source?.element?.getBoundingClientRect().width ?? null)
  }, [])

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      setActiveImage(null)
      const { operation } = event
      if (operation.canceled) return
      const sourceId = operation.source?.id
      if (sourceId == null) return
      if (positional) {
        // Position map (#1614): a drop on another member swaps the pair.
        const targetId = operation.target?.id
        if (targetId == null) return
        const target = String(targetId)
        if (!target.startsWith(SLOT_PREFIX)) return
        const current = draftRef.current
        const from = current.findIndex((img) => itemIdFor(memberKey(img)) === String(sourceId))
        const to = current.findIndex((img) => slotIdFor(memberKey(img)) === target)
        if (from < 0 || to < 0 || from === to) return
        const next = [...current]
        ;[next[from], next[to]] = [next[to], next[from]]
        updateDraft(next)
        return
      }
      const reordered = move(itemIds, event)
      if (reordered.length !== itemIds.length) return
      const byId = new Map(draftRef.current.map((img) => [memberKey(img), img] as const))
      const next = reordered
        .map((id) => byId.get(imageIdFor(id)))
        .filter((img): img is ImageItem => img != null)
      if (
        next.every(
          (img, i) =>
            memberKey(img) === (draftRef.current[i] ? memberKey(draftRef.current[i]) : undefined),
        )
      )
        return
      updateDraft(next)
    },
    [itemIds, positional, updateDraft],
  )

  /** Done commits the staged list once; a clean dialog just closes (#1567). */
  const handleDone = useCallback(async () => {
    if (collection == null || !dirty) {
      onClose()
      return
    }
    setSaving(true)
    try {
      // Membership can change under an open dialog (e.g. a queued Browse add
      // lands mid-edit): merge those external changes instead of letting the
      // stale draft clobber them — drop baseline members removed elsewhere,
      // keep members added elsewhere (appended, matching the add semantics).
      const baselineSet = new Set(baselineIds)
      const liveIds = new Set(collection.images.map((img) => memberKey(img)))
      const externalAdds = collection.images.filter((img) => !baselineSet.has(memberKey(img)))
      const externalRemoves = new Set(baselineIds.filter((id) => !liveIds.has(id)))
      const draftIds = new Set(draftRef.current.map((img) => memberKey(img)))
      const merged = [
        ...draftRef.current.filter((img) => !externalRemoves.has(memberKey(img))),
        ...externalAdds.filter((img) => !draftIds.has(memberKey(img))),
      ]
      if (markersEnabled) await onSaveMembers(merged.map(memberKey), merged)
      else await onSaveMembers(merged.map(memberKey))
      onClose()
    } catch (err) {
      // Keep the dialog open with the draft intact so nothing is lost.
      onError(userMessage(err, 'Failed to save the collection members.'))
    } finally {
      setSaving(false)
    }
  }, [collection, dirty, baselineIds, onSaveMembers, onClose, onError, markersEnabled])

  /** Esc/backdrop discard the draft — guarded when edits are staged. */
  const handleRequestClose = useCallback(() => {
    if (saving) return
    if (dirty && !window.confirm('Discard unsaved changes to this collection?')) return
    onClose()
  }, [dirty, saving, onClose])

  // Preflight for the homed-member delete confirmation (#2101): which other
  // collections link the image. Disabled-confirm-while-loading and the
  // count-free failure fallback mirror the #2123 destructive-confirm pattern.
  useEffect(() => {
    if (deletingImage == null || fetchImageLinks == null) return
    let live = true
    setDeleteLinks('loading') // eslint-disable-line react-hooks/set-state-in-effect -- preflight fetch trigger
    fetchImageLinks(deletingImage)
      .then((result) => {
        if (live) setDeleteLinks(result ?? { collections: [], hiddenCount: 0 })
      })
      .catch(() => {
        if (live) setDeleteLinks('failed')
      })
    return () => {
      live = false
    }
  }, [deletingImage, fetchImageLinks])

  const handleMoveConfirm = useCallback(
    async (destination: PickerDestination, keepLink: boolean) => {
      if (movingImage == null || onMoveImage == null || collection == null) return
      // Confirming the unchanged home is a server no-op — the draft must
      // not drop the tile.
      const unchangedHome =
        destination.kind === 'collection' &&
        destination.collectionId === collection.id &&
        movingImage.homeCollectionId === collection.id
      let moved: ApiImage
      try {
        moved = await onMoveImage(movingImage, destination, keepLink)
      } catch (err) {
        // Keep the picker open so the destination can be retried.
        onError(userMessage(err, 'Failed to move the image.'))
        return
      }
      if (unchangedHome) {
        setMovingImage(null)
        return
      }
      // Reflect the write in the draft, keyed on the IMAGE rather than the
      // clicked slot — a move acts on every slot the image occupies. With
      // keep-link the image stays as an ordinary linked member (the badge
      // appears) and takes the move's category and bumped version: the reload
      // merge skips unchanged keys, so the eye would miss a hidden destination
      // category and a later If-Match hide would 409. Otherwise it leaves.
      updateDraft(
        keepLink
          ? draftRef.current.map((img) =>
              img.id === movingImage.id
                ? {
                    ...img,
                    homeCollectionId: null,
                    categoryId: moved.category_id,
                    version: moved.version,
                  }
                : img,
            )
          : draftRef.current.filter((img) => img.id !== movingImage.id),
      )
      setMovingImage(null)
    },
    [movingImage, onMoveImage, onError, updateDraft, collection],
  )

  const handleDeleteConfirm = useCallback(async () => {
    if (deletingImage == null || onDeleteImage == null) return
    setDeleteBusy(true)
    try {
      await onDeleteImage(deletingImage)
    } catch (err) {
      onError(userMessage(err, 'Failed to delete the image.'))
      setDeleteBusy(false)
      return
    }
    // Deleting bins the image itself — every slot it occupied leaves.
    updateDraft(draftRef.current.filter((img) => img.id !== deletingImage.id))
    setDeletingImage(null)
    setDeleteBusy(false)
  }, [deletingImage, onDeleteImage, onError, updateDraft])

  return (
    <>
      <Dialog
        open={open}
        onClose={handleRequestClose}
        // The position map is at most two 200px slots wide — a narrower
        // dialog keeps it from floating in whitespace (#1614).
        maxWidth={positional ? 'sm' : 'lg'}
        fullWidth
        data-testid="collection-manage"
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 1,
            flexWrap: 'wrap',
          }}
        >
          Manage Collection Images{collection ? ` — ${collection.name}` : ''}
          {/* ml:auto keeps the actions right-aligned when the narrow
            synchronized dialog wraps them under the title (#1614). */}
          <Box
            sx={{
              display: 'flex',
              alignItems: 'center',
              gap: 1,
              ml: 'auto',
              flexWrap: 'wrap',
              justifyContent: 'flex-end',
              width: { xs: '100%', sm: 'auto' },
              '& > button': { width: { xs: '100%', sm: 'auto' } },
            }}
          >
            {/* Selection mode toggle (#1567): switches tiles into a multi-pick
              removal set — drag-order is suspended while it's on. Stays
              visible while selecting even if the draft empties, so the mode
              is never stranded without its exit. */}
            {(draft.length > 0 || selecting) && (
              <Button
                size="small"
                variant={selecting ? 'contained' : 'outlined'}
                startIcon={<SelectAllIcon />}
                onClick={toggleSelectMode}
                aria-pressed={selecting}
                disabled={saving}
                data-testid="collection-manage-select-toggle"
              >
                Multi-select
              </Button>
            )}
            {markersEnabled && (
              <Button
                size="small"
                variant="outlined"
                disabled={saving}
                onClick={() => setPickerOpen(true)}
              >
                Add from Board
              </Button>
            )}
            {/* Upload straight into the collection (#2101) — the modal opens
                with the destination pre-set; new files land as homed members. */}
            {onUploadImages && (
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddPhotoAlternateIcon />}
                onClick={onUploadImages}
                disabled={saving}
                data-testid="collection-manage-upload"
              >
                Upload Images
              </Button>
            )}
            {onAddImages && (
              /* The primary intake action — contained, rightmost (#2150
                 follow-up). Labeled with the intake icon family (#1567). */
              <Button
                size="small"
                variant="contained"
                startIcon={<SearchIcon />}
                onClick={() => onAddImages(stageAdd)}
                disabled={saving}
                data-testid="collection-manage-add"
              >
                Search for images
              </Button>
            )}
          </Box>
        </DialogTitle>
        <DialogContent sx={{ position: 'relative', minHeight: 220 }}>
          {draft.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {selecting
                ? canMoveHere
                  ? 'Select linked images to move their originals here or remove their links.'
                  : 'Click thumbnails to select them, then use the button below to stage the ' +
                    'removal. Choose Multi-select again to go back to reordering.'
                : (positional
                    ? 'Drag an image over another to swap positions. Use X to remove a link. Choose Done to apply changes.'
                    : 'Drag thumbnails to reorder. Use X to remove a link without deleting the image. Choose Done to apply changes.') +
                  (canHide
                    ? ' Use the Visible switch under an image to hide or show it for students ' +
                      'everywhere; it saves right away.'
                    : '')}
            </Typography>
          )}
          {/* Homed/linked counts render bottom-left in DialogActions
              (#2101) — see `showHomedLinkedCounts` below. */}
          {hiddenRestrictedCount > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1, fontStyle: 'italic' }}>
              {hiddenRestrictedCount} restricted {hiddenRestrictedCount === 1 ? 'image' : 'images'}{' '}
              not shown.
            </Typography>
          )}
          <DragDropProvider
            sensors={sensors}
            onDragStart={handleDragStart}
            onDragEnd={handleDragEnd}
          >
            <>
              {draft.length === 0 ? (
                <Typography variant="body2" color="text.secondary" data-testid="manage-empty">
                  No images in this collection yet — use Search for images to pick some.
                </Typography>
              ) : positional ? (
                <Box
                  data-testid="manage-position-map"
                  sx={{
                    display: 'grid',
                    // Shrinks below 200px on narrow screens so both columns stay visible.
                    gridTemplateColumns: `repeat(2, minmax(0, ${SLOT_WIDTH}px))`,
                    justifyContent: 'center',
                    columnGap: 2,
                    rowGap: 2,
                    py: 1,
                  }}
                >
                  {Array.from({ length: slotCount }, (_, index) => {
                    const img = draft[index]
                    return img ? (
                      <PositionSlotTile
                        key={memberKey(img)}
                        collectionId={collection?.id}
                        adminAccess={adminAccess}
                        image={img}
                        position={index + 1}
                        disabled={saving}
                        selecting={selecting}
                        selected={selectedIds.has(memberKey(img))}
                        onRemove={(image) => remove(memberKey(image))}
                        onToggleSelect={toggleSelectImage}
                        onImageRenewed={onImageRenewed}
                        hideToggle={hideToggleFor(img)}
                      />
                    ) : (
                      <EmptyPositionSlot key={`empty-${index}`} position={index + 1} />
                    )
                  })}
                </Box>
              ) : (
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 2 }}>
                  {draft.map((img, index) => (
                    <SortableMemberTile
                      collectionId={collection?.id}
                      adminAccess={adminAccess}
                      key={memberKey(img)}
                      image={img}
                      index={index}
                      disabled={saving}
                      selecting={selecting}
                      selected={selectedIds.has(memberKey(img))}
                      onRemove={(image) => remove(memberKey(image))}
                      onToggleSelect={toggleSelectImage}
                      onImageRenewed={onImageRenewed}
                      hideToggle={hideToggleFor(img)}
                      homesEnabled={collectionHomesEnabled}
                      homedHere={isHomedHere(img)}
                      onMoveHere={
                        canMoveHere && !dirty ? (image) => reviewOriginals([image]) : undefined
                      }
                      onMoveClick={onMoveImage != null ? setMovingImage : undefined}
                      onDeleteClick={onDeleteImage != null ? setDeletingImage : undefined}
                    />
                  ))}
                </Box>
              )}
              {/* Overlay replica keeps the tile (and its corner badge) together
                under the pointer while the source stays dimmed in place —
                the same DragOverlay pattern as the Browse grid (#1567). */}
              <DragOverlay dropAnimation={null}>
                {activeImage && positional ? (
                  <Box
                    aria-hidden
                    sx={{
                      width: activeWidth ?? SLOT_WIDTH,
                      pointerEvents: 'none',
                      cursor: 'grabbing',
                      position: 'relative',
                      // Opaque card so the caption doesn't blend into the
                      // caption of the slot underneath.
                      bgcolor: 'background.paper',
                      borderRadius: 1,
                      boxShadow: 6,
                      pb: 0.5,
                    }}
                  >
                    <PositionTileFace
                      collectionId={collection?.id}
                      adminAccess={adminAccess}
                      image={activeImage}
                      position={
                        draft.findIndex((img) => memberKey(img) === memberKey(activeImage)) + 1
                      }
                      onImageRenewed={onImageRenewed}
                    />
                  </Box>
                ) : activeImage ? (
                  <Box
                    aria-hidden
                    sx={{
                      width: MEMBER_THUMB_SIZE,
                      opacity: 0.9,
                      pointerEvents: 'none',
                      cursor: 'grabbing',
                      position: 'relative',
                    }}
                  >
                    <MemberTileFace
                      collectionId={collection?.id}
                      adminAccess={adminAccess}
                      image={activeImage}
                      position={
                        draft.findIndex((img) => memberKey(img) === memberKey(activeImage)) + 1
                      }
                      onImageRenewed={onImageRenewed}
                    />
                    <Box
                      component="span"
                      sx={{
                        ...removeBadgeSx,
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '50%',
                      }}
                    >
                      <CloseIcon />
                    </Box>
                  </Box>
                ) : null}
              </DragOverlay>
            </>
          </DragDropProvider>
        </DialogContent>
        {/* Bulk remove — a dialog-spanning error button pinned above the
          actions, matching the Edit Image dialog's delete style (#1567).
          Staged removal needs no confirm step: Discard/Cancel restores. */}
        {selecting && (
          <Box sx={{ px: 3, pb: 1 }}>
            <Divider sx={{ mb: 2 }} />
            <Button
              size="small"
              color="error"
              variant="outlined"
              fullWidth
              onClick={removeSelected}
              disabled={selectedCount === 0 || saving}
              data-testid="collection-manage-remove-selected"
            >
              Remove {selectedCount > 0 ? `${selectedCount} ` : ''}Selected{' '}
              {selectedCount === 1 ? 'Image' : 'Images'}
            </Button>
          </Box>
        )}
        <DialogActions sx={{ flexWrap: 'wrap', rowGap: 1 }}>
          {(showHomedLinkedCounts || dirty) && (
            <Box
              sx={{
                mr: 'auto',
                flexBasis: { xs: '100%', sm: 'auto' },
                pl: 2,
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'flex-start',
              }}
            >
              {/* Homed/linked split (#2101) — pinned bottom-left so the tile
                  area stays uncluttered; the counts follow the staged draft. */}
              {showHomedLinkedCounts && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  data-testid="manage-homed-linked-counts"
                >
                  {draftHomedCount} {draftHomedCount === 1 ? 'original' : 'originals'} here ·{' '}
                  {linkedCount} linked from elsewhere
                </Typography>
              )}
              {canMoveHere && linkedCount > 0 && (
                <Button
                  size="small"
                  startIcon={<DriveFileMoveIcon />}
                  disabled={saving || dirty || (selecting && !selectedCount)}
                  onClick={() =>
                    reviewOriginals(
                      selecting ? draft.filter((img) => selectedIds.has(memberKey(img))) : draft,
                    )
                  }
                >
                  {selecting ? 'Move selected originals here' : 'Move all linked originals here'}
                </Button>
              )}
              {dirty && (
                <Typography variant="caption" color="text.secondary">
                  Unsaved changes — apply with Done.
                </Typography>
              )}
            </Box>
          )}
          <Button
            size="small"
            onClick={handleRequestClose}
            disabled={saving}
            data-testid="manage-cancel"
          >
            Cancel
          </Button>
          <Button
            size="small"
            variant="contained"
            onClick={() => void handleDone()}
            disabled={saving}
            data-testid="manage-done"
          >
            Done
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog
        open={pickerOpen && open && markersEnabled}
        onClose={() => !pickerBusy && setPickerOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle>Add from Board</DialogTitle>
        <DialogContent>
          {pickerData.error && (
            <Alert
              severity="error"
              action={
                <Button size="small" onClick={() => void pickerData.reload()}>
                  Retry
                </Button>
              }
            >
              {pickerData.error}
            </Alert>
          )}
          <TextField
            select
            fullWidth
            margin="normal"
            label="Board"
            disabled={pickerBusy}
            value={pickerBoardId ?? ''}
            onChange={(e) => {
              setPickerBoardId(Number(e.target.value))
            }}
          >
            {pickerData.boards.map((board) => (
              <MenuItem key={board.id} value={board.id}>
                {board.name}
              </MenuItem>
            ))}
          </TextField>
          {!pickerData.loading && !pickerData.boards.length && (
            <Typography>No visible Boards.</Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" disabled={pickerBusy} onClick={() => setPickerOpen(false)}>
            Cancel
          </Button>
          <Button
            size="small"
            disabled={pickerBusy || pickerData.loading || !pickerData.board?.markers.length}
            onClick={async () => {
              const items = pickerData.board?.markers ?? []
              setPickerBusy(true)
              try {
                const result = stageAdd(await draftMembersFromMarkers(items))
                if (result.status === 'full')
                  throw new Error('These saved views exceed the collection capacity.')
                setPickerOpen(false)
              } catch (err) {
                onError(userMessage(err, 'Unable to stage saved views.'))
              } finally {
                setPickerBusy(false)
              }
            }}
          >
            Stage saved views
          </Button>
        </DialogActions>
      </Dialog>

      {open && review && collection && review.collectionId === collection.id && onMoveOriginals && (
        <MoveOriginalsDialog
          rows={review.rows}
          categories={categories}
          programs={programs}
          groups={groups}
          onCancel={() => setReview(null)}
          onMove={async (moves) => {
            const refreshed = await onMoveOriginals(moves)
            const moved = new Set(moves.map((m) => m.image_id))
            if (seededFor.current === collection.id) {
              // A move preserves slot keys, so the membership merge skips these rows.
              const fresh = new Map(
                refreshed?.id === collection.id
                  ? refreshed.images.map((img) => [memberKey(img), img])
                  : [],
              )
              updateDraft(
                draftRef.current.map((img) =>
                  moved.has(img.id)
                    ? (fresh.get(memberKey(img)) ?? {
                        ...img,
                        categoryId: null,
                        homeCollectionId: collection.id,
                        location: {
                          categoryPath: null,
                          homeCollectionId: collection.id,
                          homeCollectionName: collection.name,
                        },
                      })
                    : img,
                ),
              )
              setSelectedIds(new Set())
              setSelecting(false)
              setReview(null)
            }
          }}
        />
      )}

      {/* Homed-member Move (#2101) — the shared destination picker; the
          write lands immediately (never a staged edit). */}
      <MoveImageDialog
        open={movingImage != null}
        onClose={() => setMovingImage(null)}
        image={
          movingImage != null
            ? {
                name: movingImage.name,
                category_id: movingImage.categoryId ?? null,
                home_collection_id: movingImage.homeCollectionId ?? null,
                location:
                  movingImage.location != null
                    ? {
                        category_path: movingImage.location.categoryPath,
                        home_collection_id: movingImage.location.homeCollectionId,
                        home_collection_name: movingImage.location.homeCollectionName,
                      }
                    : null,
              }
            : null
        }
        categories={categories}
        collectionHomesEnabled={collectionHomesEnabled}
        programs={programs}
        groups={groups}
        onAddCategory={onAddCategory}
        onEditCategory={onEditCategory}
        onToggleVisibility={onToggleVisibility}
        onMove={handleMoveConfirm}
      />

      {/* Homed-member Delete (#2101) — names the other collections linking
          the image before the point of no return. Confirm stays disabled
          while the preflight is in flight; a failed preflight degrades to
          a count-free warning rather than implying zero impact. */}
      <Dialog
        open={deletingImage != null}
        onClose={() => {
          if (!deleteBusy) setDeletingImage(null)
        }}
        maxWidth="xs"
        fullWidth
        data-testid="manage-delete-confirm"
      >
        <DialogTitle>Delete image?</DialogTitle>
        <DialogContent>
          <DialogContentText>
            &ldquo;{deletingImage?.name}&rdquo; lives in this collection — deleting it removes the
            image everywhere, not just here.
          </DialogContentText>
          {deleteLinks != null &&
            deleteLinks !== 'loading' &&
            deleteLinks !== 'failed' &&
            (deleteLinks.collections.length > 0 || deleteLinks.hiddenCount > 0) && (
              <DialogContentText sx={{ mt: 1 }}>
                It is also linked in {deleteLinks.collections.map((c) => `“${c.name}”`).join(', ')}
                {deleteLinks.hiddenCount > 0 &&
                  `${deleteLinks.collections.length > 0 ? ' and' : ''} ${deleteLinks.hiddenCount} other${deleteLinks.hiddenCount === 1 ? '' : 's'}`}{' '}
                — it disappears there too.
              </DialogContentText>
            )}
          {deleteLinks === 'failed' && (
            <DialogContentText sx={{ mt: 1 }}>
              Whether other collections link this image could not be checked — they lose it too.
            </DialogContentText>
          )}
        </DialogContent>
        <DialogActions>
          <Button size="small" disabled={deleteBusy} onClick={() => setDeletingImage(null)}>
            Cancel
          </Button>
          <Button
            size="small"
            variant="contained"
            color="error"
            disabled={deleteBusy || deleteLinks === 'loading'}
            onClick={() => void handleDeleteConfirm()}
            data-testid="manage-delete-confirm-button"
          >
            {deleteBusy ? 'Deleting…' : 'Delete'}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  )
}
