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
import DialogTitle from '@mui/material/DialogTitle'
import Checkbox from '@mui/material/Checkbox'
import Divider from '@mui/material/Divider'
import IconButton from '@mui/material/IconButton'
import Tooltip from '@mui/material/Tooltip'
import { alpha, type SxProps, type Theme } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import AddPhotoAlternateIcon from '@mui/icons-material/AddPhotoAlternate'
import CloseIcon from '@mui/icons-material/Close'
import VisibilityIcon from '@mui/icons-material/Visibility'
import VisibilityOffIcon from '@mui/icons-material/VisibilityOff'
import SelectAllIcon from '@mui/icons-material/SelectAll'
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

import { updateImage, userMessage, type ApiImage } from '../api'
import { AuthContext } from '../authContextValue'
import { fitsCollectionCapacity } from '../useAddToCollection'
import { apiImageToItem } from '../collectionUtils'
import { isCategoryHiddenInTree } from '../treeUtils'
import type { Category, Collection, CollectionMember as ImageItem } from '../types'
import HiddenImageBadge, { HIDDEN_IMAGE_BADGE_LABEL } from './HiddenImageBadge'
import RenewingThumbnail from './RenewingThumbnail'

/**
 * Member-management surface for a collection (#1566) — a miniature Browse:
 * the full member list as filmstrip-size tiles (72×72 thumbs) that reorder
 * by drag-and-drop, a per-tile remove control, and a Multi-select mode that
 * picks members for a staged bulk remove (#1567). "Choose images" opens the
 * global search modal so picked images join through the standard add flow.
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
   * "Choose images" opens the global search modal; the dialog hands over
   * its staging channel so picks land in the draft instead of persisting
   * immediately.
   */
  onAddImages?: (stageAdd: StageAddImages) => void
  /** Refresh a member's tokenized URLs after the thumb's renewal. */
  onImageRenewed: (image: ApiImage) => void
  onError: (message: string) => void
  /** Admin "view all" opt-in (#1985) — rides member-thumbnail renews on
   *  elevated private collections. */
  adminAccess?: boolean
  /** Category tree — an image in a hidden category can't be shown from here. */
  categories?: Category[]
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
const removeBadgeSx = {
  position: 'absolute',
  top: -8,
  right: 0,
  bgcolor: 'background.paper',
  boxShadow: 1,
  width: 22,
  height: 22,
  '& svg': { fontSize: 14 },
} as const

/** Thumb + caption shared by the sortable tile and the drag overlay replica. */
function MemberTileFace({
  image,
  collectionId,
  adminAccess = false,
  onImageRenewed,
}: {
  image: ImageItem
  collectionId?: number
  adminAccess?: boolean
  onImageRenewed: (image: ApiImage) => void
}) {
  return (
    <>
      <Box sx={{ position: 'relative', width: 72, mx: 'auto' }}>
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
            width: 72,
            height: 72,
            objectFit: 'cover',
            borderRadius: 1,
            display: 'block',
            ...(image.active ? {} : { filter: 'grayscale(100%)' }),
          }}
        />
        {!image.active && <HiddenImageBadge sx={{ position: 'absolute', left: 3, bottom: 3 }} />}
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

/** Numbered pane-position badge on a position-map slot (#1614) — bottom-right,
    like the sequence filmstrip's position chip. */
function PositionBadge({ position }: { position: number }) {
  return (
    <Box
      component="span"
      aria-hidden
      sx={{
        position: 'absolute',
        right: 8,
        bottom: 8,
        zIndex: 1,
        width: 24,
        height: 24,
        borderRadius: '50%',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: 'primary.main',
        color: 'primary.contrastText',
        typography: 'caption',
        fontWeight: 600,
        boxShadow: 1,
      }}
    >
      {position}
    </Box>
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
        <PositionBadge position={position} />
        {!image.active && (
          <HiddenImageBadge size={28} sx={{ position: 'absolute', left: 8, top: 8, zIndex: 1 }} />
        )}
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

const hideToggleSx = {
  width: 22,
  height: 22,
  bgcolor: 'background.paper',
  boxShadow: 1,
  '& svg': { fontSize: 14 },
  '&:hover': { bgcolor: 'background.paper' },
} as const

/** `position` places the control on the tile (corner chrome). */
function HideToggle({
  image,
  state,
  disabled,
  position,
}: {
  image: ImageItem
  state: HideToggleState
  disabled: boolean
  position: SxProps<Theme>
}) {
  const name = image.slot?.label || image.name
  if (state.categoryHidden) {
    return (
      <Tooltip title="Hidden by Category">
        {/* A disabled button fires no events, so the tooltip needs a host. */}
        <Box
          component="span"
          sx={[{ display: 'inline-flex' }, ...(Array.isArray(position) ? position : [position])]}
        >
          <IconButton
            size="small"
            disabled
            aria-label={`${name} is hidden by its category`}
            sx={hideToggleSx}
          >
            <VisibilityOffIcon />
          </IconButton>
        </Box>
      </Tooltip>
    )
  }
  const hidden = !image.active
  return (
    <Tooltip title={hidden ? 'Show image' : 'Hide image'}>
      <IconButton
        size="small"
        aria-label={`${hidden ? 'Show' : 'Hide'} ${name}`}
        disabled={disabled || state.pending}
        onClick={() => state.onToggle(image)}
        data-testid={`hide-toggle-${memberKey(image)}`}
        sx={[hideToggleSx, ...(Array.isArray(position) ? position : [position])]}
      >
        {hidden ? <VisibilityOffIcon /> : <VisibilityIcon />}
      </IconButton>
    </Tooltip>
  )
}

const HIDE_OVERLAY_CLASS = 'hide-overlay'

/** Hover overlay on a position-map slot's thumb: a dark scrim with a big
    centred eye that hides or shows the image. The scrim lets pointer events
    through so the slot still drags; only the eye takes clicks. */
function HideOverlay({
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
  return (
    <Box
      className={HIDE_OVERLAY_CLASS}
      sx={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        aspectRatio: `${SLOT_WIDTH} / ${SLOT_THUMB_HEIGHT}`,
        borderRadius: 1,
        zIndex: 1,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.5),
        opacity: 0,
        transition: 'opacity 0.15s',
        pointerEvents: 'none',
      }}
    >
      <Tooltip title={locked ? 'Hidden by Category' : hidden ? 'Show image' : 'Hide image'}>
        {/* A disabled button fires no events, so the tooltip needs a host. */}
        <Box component="span" sx={{ display: 'inline-flex', pointerEvents: 'auto' }}>
          <IconButton
            aria-label={
              locked ? `${name} is hidden by its category` : `${hidden ? 'Show' : 'Hide'} ${name}`
            }
            disabled={locked || disabled || state.pending}
            onClick={() => state.onToggle(image)}
            data-testid={`hide-toggle-${memberKey(image)}`}
            sx={{
              color: 'common.white',
              '& svg': { fontSize: 48 },
              '&.Mui-disabled': { color: (theme: Theme) => alpha(theme.palette.common.white, 0.5) },
            }}
          >
            {hidden || locked ? <VisibilityOffIcon /> : <VisibilityIcon />}
          </IconButton>
        </Box>
      </Tooltip>
    </Box>
  )
}

/** Corner chrome on a position-map slot — inside the thumb's top-right. */
const slotCornerSx = {
  position: 'absolute',
  top: 6,
  right: 6,
  zIndex: 1,
} as const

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
          [`&:hover .${HIDE_OVERLAY_CLASS}, & .${HIDE_OVERLAY_CLASS}:focus-within`]: {
            opacity: 1,
          },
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
        {/* Out of the way mid-drag, so a drop target isn't dimmed. */}
        {hideToggle && !selecting && !isDragSource && !isDropTarget && (
          <HideOverlay image={image} state={hideToggle} disabled={disabled} />
        )}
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
          <Tooltip title="Remove image">
            <IconButton
              size="small"
              aria-label={`Remove ${image.slot?.label || image.name} from collection`}
              disabled={disabled}
              onClick={() => onRemove(image)}
              sx={{
                ...slotCornerSx,
                // Matches the 28px hidden badge in the opposite corner.
                width: 28,
                height: 28,
                bgcolor: 'background.paper',
                boxShadow: 1,
                '& svg': { fontSize: 18 },
                '&:hover': { bgcolor: 'error.light', color: 'error.contrastText' },
              }}
            >
              <CloseIcon />
            </IconButton>
          </Tooltip>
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
        <PositionBadge position={position} />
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
}

/** One member tile — a 72×72 thumb over a one-line caption, like a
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
  return (
    <Box
      ref={ref}
      data-testid={`manage-tile-${memberKey(image)}`}
      onClick={selecting ? toggleSelect : undefined}
      sx={{
        position: 'relative',
        width: 96,
        // The whole source dims mid-drag — face and corner badge together.
        opacity: isDragSource ? 0.4 : disabled ? 0.6 : 1,
        borderRadius: 1,
        outline: selecting && selected ? '2px solid' : 'none',
        outlineColor: 'primary.main',
        // Air between the selection outline and the caption (#1567).
        p: selecting ? 0.5 : 0,
      }}
    >
      <Box
        ref={handleRef}
        // Focusable so the dnd-kit KeyboardSensor can pick the tile up —
        // declared explicitly rather than left to the a11y plugin's deferred
        // attribute injection (#1567). In selection mode the same element is
        // the toggle target, so its role/label swap to checkbox semantics.
        tabIndex={0}
        role={selecting ? 'checkbox' : 'button'}
        aria-checked={selecting ? selected : undefined}
        aria-label={
          selecting
            ? `Select ${image.slot?.label || image.name}${hiddenSuffix(image)}`
            : `Drag to reorder ${image.slot?.label || image.name}${hiddenSuffix(image)}`
        }
        onKeyDown={selecting ? handleSelectKeyDown : undefined}
        sx={{
          cursor: selecting ? 'pointer' : disabled ? 'default' : isDragSource ? 'grabbing' : 'grab',
          '&:focus-visible': { outline: '2px solid', outlineColor: 'info.main' },
        }}
      >
        <MemberTileFace
          collectionId={collectionId}
          image={image}
          adminAccess={adminAccess}
          onImageRenewed={onImageRenewed}
        />
      </Box>
      {selecting ? (
        // A stock MUI checkbox as the visual state cue (#1567) — decorative:
        // the face carries the checkbox role, so this never needs to be
        // focusable or clickable itself. It sits ON the thumb's top-left
        // corner (inside the tile's click bounds — an overhanging checkbox
        // drops the clicks that land on its protruding half) and stays
        // medium-sized so the hit target reads as generous, not fiddly.
        <Checkbox
          checked={selected}
          tabIndex={-1}
          inputProps={{ 'aria-hidden': true }}
          data-testid={`select-indicator-${memberKey(image)}`}
          sx={{
            position: 'absolute',
            top: 4,
            left: 14,
            zIndex: 1,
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
        <Tooltip title="Remove image">
          <IconButton
            size="small"
            aria-label={`Remove ${image.slot?.label || image.name} from collection`}
            disabled={disabled}
            onClick={() => onRemove(image)}
            sx={{
              ...removeBadgeSx,
              '&:hover': { bgcolor: 'error.light', color: 'error.contrastText' },
            }}
          >
            <CloseIcon />
          </IconButton>
        </Tooltip>
      )}
      {!selecting && hideToggle && (
        // Mirrors the remove control on the opposite corner.
        <HideToggle
          image={image}
          state={hideToggle}
          disabled={disabled}
          position={{ position: 'absolute', top: -8, left: 0 }}
        />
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
  onError,
  adminAccess = false,
  categories = [],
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
    }
  }
  useEffect(() => {
    if (!open) {
      seededFor.current = null
      return
    }
    if (collection != null && seededFor.current !== collection.id) {
      seededFor.current = collection.id
      setBaselineIds(collection.images.map((img) => memberKey(img)))
      updateDraft(collection.images)
    }
  }, [open, collection, updateDraft])

  const itemIds = useMemo(() => draft.map((img) => itemIdFor(memberKey(img))), [draft])
  // Synchronized members map 1:1 onto viewer panes (#1614).
  const positional = collection?.type === 'synchronized'
  // The viewer lays panes in two columns — a pair side by side, three or
  // four as a 2×2 grid — so a lone or odd member leaves one empty cell.
  const slotCount = draft.length + (draft.length % 2)
  const [activeImage, setActiveImage] = useState<ImageItem | null>(null)
  // Rendered width of the dragged slot, so the overlay matches it when the
  // position map has shrunk on a narrow screen.
  const [activeWidth, setActiveWidth] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)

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
        onError(userMessage(err, `Failed to ${nextActive ? 'show' : 'hide'} the image.`))
      } finally {
        setPendingHideIds((prev) => {
          const next = new Set(prev)
          next.delete(image.id)
          return next
        })
      }
    },
    [patchImageInDraft, onImageRenewed, onError],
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
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, ml: 'auto' }}>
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
            {onAddImages && (
              /* Labeled button with the Browse toolbar's Add-Images icon (#1567). */
              <Button
                size="small"
                variant="outlined"
                startIcon={<AddPhotoAlternateIcon />}
                onClick={() => onAddImages(stageAdd)}
                disabled={saving}
                data-testid="collection-manage-add"
              >
                Choose images
              </Button>
            )}
          </Box>
        </DialogTitle>
        <DialogContent sx={{ position: 'relative', minHeight: 220 }}>
          {draft.length > 0 && (
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {selecting
                ? 'Click thumbnails to select them, then use the button below to stage the ' +
                  'removal. Choose Multi-select again to go back to reordering.'
                : (positional
                    ? 'Drag an image over another to swap positions. Remove images with the X. ' +
                      'Changes apply when you choose Done.'
                    : 'Drag thumbnails to reorder, or use a tile’s corner control to remove an ' +
                      'image from the collection. Changes apply when you choose Done.') +
                  (canHide
                    ? positional
                      ? ' Hover an image and choose the eye to hide or show it for students ' +
                        'everywhere; it saves right away.'
                      : ' The eye hides or shows an image for students everywhere, and saves ' +
                        'right away.'
                    : '')}
            </Typography>
          )}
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
                  No images in this collection yet — use Choose images to pick some.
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
                      width: 96,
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
        <DialogActions>
          {dirty && (
            <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto', pl: 2 }}>
              Unsaved changes — apply with Done.
            </Typography>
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
    </>
  )
}
