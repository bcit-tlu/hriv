import { useCallback, useEffect, useId, useRef, useState } from 'react'
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Checkbox,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Snackbar,
  Stack,
  Tooltip,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material'
import Close from '@mui/icons-material/Close'
import DeleteIcon from '@mui/icons-material/Delete'
import DriveFileMove from '@mui/icons-material/DriveFileMove'
import Edit from '@mui/icons-material/Edit'
import Room from '@mui/icons-material/Room'
import SelectAll from '@mui/icons-material/SelectAll'
import Star from '@mui/icons-material/Star'
import StarBorder from '@mui/icons-material/StarBorder'
import SwapHoriz from '@mui/icons-material/SwapHoriz'
import Visibility from '@mui/icons-material/Visibility'
import VisibilityOff from '@mui/icons-material/VisibilityOff'
import { alpha, getContrastRatio } from '@mui/material/styles'
import { markerAccentColor, markerFavouriteButtonSx } from '../theme'
import { DragDropProvider } from '@dnd-kit/react'
import type { DragEndEvent } from '@dnd-kit/react'
import { isSortable } from '@dnd-kit/react/sortable'
import { SortableFrame } from './boardDnd'
import { useBoardDndSensors } from './boardDndUtils'
import type { NoticeUndo } from './boardDndUtils'
import {
  ApiError,
  deleteMarker,
  fetchBoard,
  fetchBoards,
  fetchMarker,
  reorderBoardMarkers,
  setMarkerFavourite,
  updateBoard,
  userMessage,
} from '../api'
import {
  canMoveFromSource,
  captureFavouriteUndo,
  isPointerSave,
  saveMarkersToBoard,
  undoFavouriteRemoval,
} from '../markerSave'
import type { ApiBoard, ApiBoardSummary, ApiMarker, Group, Program, User } from '../types'
import { boardNeedsAdminAccess, boardOwners, markerOnBoard, moveBoardMember } from '../boardUtils'
import AccessCue from './AccessCue'
import BoardEditDialog from './BoardEditDialog'
import BoardOwnersDialog from './BoardOwnersDialog'
import MarkerFormDialog from './MarkerFormDialog'
import MarkerSaveToDialog from './MarkerSaveToDialog'
import RenewingThumbnail from './RenewingThumbnail'
import ShowItemConfirmDialog from './ShowItemConfirmDialog'
import { OwnerNames } from './UserName'

export interface BoardDialogProps {
  /** Board to show; `null` keeps the dialog closed. */
  boardId: number | null
  currentUser: User | null
  programs?: Program[]
  groups?: Group[]
  /** Portal host — the opening viewer's container keeps the dialog
   * visible in full-page mode; defaults to the body portal. */
  container?: HTMLElement | null
  /** Admin view-all opt-in for this Board (Private Boards need it even
   *  when the caller's session flag is off). Inherited by nested stacks. */
  adminAccess?: boolean
  onClose: () => void
  /** Navigates to the marker's saved view — the parent closes this dialog. */
  onOpenMarker: (item: ApiMarker) => void
  /** Opens the Boards & Markers page on this Board. */
  onManage?: (boardId: number) => void
  /** Board or Marker data changed — lets the mounted viewer refresh its rows. */
  onChanged?: () => void
}

/**
 * In-place Board view used from the image viewer's Markers drawer: the Board
 * opens over the current image instead of navigating to Boards & Markers.
 * Marker tiles still navigate to their saved views, members reorder with the
 * same drag-and-drop contract as the Boards & Markers page (#2040), and Board
 * details/owners stay editable; the heavier management flows (drop-to-save,
 * Collections) remain on the Boards & Markers page via `onManage`.
 */
export default function BoardDialog({
  boardId,
  currentUser,
  programs,
  groups,
  container,
  adminAccess = false,
  onClose,
  onOpenMarker,
  onManage,
  onChanged,
}: BoardDialogProps) {
  const theme = useTheme()
  const titleId = useId()
  const mobile = useMediaQuery(theme.breakpoints.down('sm'))
  const generation = useRef(0)
  const [state, setState] = useState<{
    id: number
    board: ApiBoard | null
    error: string | null
  } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [conflict, setConflict] = useState(false)
  const [edit, setEdit] = useState(false)
  const [owners, setOwners] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [editingItem, setEditingItem] = useState<ApiMarker | null>(null)
  // Saved-to Board links stack a nested BoardDialog above the open
  // editor — mounted after it, so MUI layers it on top. The current
  // Board's own name stays plain (selfBoardId) rather than duplicating.
  const [nestedBoardId, setNestedBoardId] = useState<number | null>(null)
  const [selecting, setSelecting] = useState(false)
  const [selection, setSelection] = useState<number[]>([])
  const [bulkSave, setBulkSave] = useState<ApiMarker[] | null>(null)
  const [bulkDelete, setBulkDelete] = useState<ApiMarker[] | null>(null)
  const [destBoards, setDestBoards] = useState<ApiBoardSummary[] | null>(null)
  const [createBoard, setCreateBoard] = useState(false)
  const [notice, setNotice] = useState<{
    message: string
    severity: 'success' | 'info' | 'warning'
    undo?: NoticeUndo
  } | null>(null)
  const notify = (
    message: string,
    severity: 'success' | 'info' | 'warning' = 'warning',
    undo?: NoticeUndo,
  ) => setNotice({ message, severity, undo })
  const sensors = useBoardDndSensors()

  const load = useCallback(async () => {
    const token = ++generation.current
    if (boardId == null) return false
    try {
      const board = await fetchBoard(boardId, undefined, adminAccess)
      if (token === generation.current) setState({ id: boardId, board, error: null })
      return true
    } catch (err) {
      if (token === generation.current)
        setState((previous) => ({
          id: boardId,
          board: previous?.id === boardId ? previous.board : null,
          error: userMessage(err, 'Unable to load Board.'),
        }))
      return false
    }
  }, [boardId, adminAccess])
  useEffect(() => {
    const counter = generation
    void load()
    return () => {
      counter.current++
    }
  }, [load])
  // Reload-latest recovery: only a successful fetch clears the 409 block.
  const reloadLatest = async () => {
    if (await load()) {
      setError(null)
      setConflict(false)
    }
  }

  // Reset sub-dialog state when a different Board is targeted.
  const [appliedBoardId, setAppliedBoardId] = useState(boardId)
  if (appliedBoardId !== boardId) {
    setAppliedBoardId(boardId)
    setEdit(false)
    setOwners(false)
    setShowConfirm(false)
    setEditingItem(null)
    setSelecting(false)
    setSelection([])
    setBulkSave(null)
    setBulkDelete(null)
    setDestBoards(null)
    setBusy(false)
    setError(null)
    setConflict(false)
  }

  const board = state?.id === boardId ? state.board : null
  const boardError = state?.id === boardId ? state.error : null
  const loading = boardId != null && state?.id !== boardId

  // Bulk-move destinations load lazily — only while the picker is open.
  useEffect(() => {
    let active = true
    if (bulkSave != null)
      void fetchBoards({ admin_access: adminAccess || undefined }).then(
        (rows) => {
          // Elevated Boards can't be drop targets — their rows would
          // 404 unelevated reads inside the picker (same rule as
          // Boards & Markers, #1985).
          if (active)
            setDestBoards(
              rows.filter((row) => !(adminAccess && boardNeedsAdminAccess(row, currentUser))),
            )
        },
        () => {
          if (active) setDestBoards([])
        },
      )
    return () => {
      active = false
    }
  }, [bulkSave, adminAccess, currentUser])

  const toggleSelected = (id: number) =>
    setSelection((ids) => (ids.includes(id) ? ids.filter((key) => key !== id) : [...ids, id]))
  const selectedItems = (board?.markers ?? []).filter((item) => selection.includes(item.id))
  // Board saves cover editable Markers and read-only starred pointers (#2066).
  const selectedMovable = selectedItems.filter(
    (item) => item.permissions.can_edit || isPointerSave(item),
  )
  const selectedDeletable = selectedItems.filter((item) => item.permissions.can_delete)
  // Starred state is per-user and open to every role (#2066): the bulk
  // toggle covers all selected Markers, not just the editable ones.
  const allFavourited = selectedItems.length > 0 && selectedItems.every((item) => item.favourite)

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError(null)
    setConflict(false)
    try {
      await action()
      await load()
      onChanged?.()
      return true
    } catch (err) {
      setConflict(err instanceof ApiError && err.status === 409)
      setError(userMessage(err, 'Unable to save changes.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  const canEdit = !!board?.permissions.can_edit
  // Elevated Boards stay out of destination pickers (unelevated rows
  // 404), but an existing membership still shows under Saved to.
  const boardIsElevated = useCallback(
    (row: ApiBoardSummary) => adminAccess && boardNeedsAdminAccess(row, currentUser),
    [adminAccess, currentUser],
  )
  // Undo replays the prior member order pinned to the Board version the
  // reorder itself returned — the Boards & Markers contract (#2040).
  const undoNotice = (undo: NoticeUndo) => {
    if (undo.kind === 'favourite') {
      void run(() => undoFavouriteRemoval(undo)).then((ok) => {
        if (ok) setNotice(null)
      })
      return
    }
    if (undo.kind !== 'members') return
    void run(() =>
      reorderBoardMarkers(
        undo.boardId,
        {
          version: undo.version,
          items: undo.ids.map((marker_id) => ({ marker_id })),
        },
        adminAccess,
      ),
    ).then((ok) => {
      if (ok) setNotice(null)
    })
  }
  // In-Board member reorder — the board-member branch of the Boards &
  // Markers dragEnd, minus the drop-to-save and overview-list branches.
  const dragEnd = (event: DragEndEvent) => {
    const { source, target } = event.operation
    if (event.canceled || !source) return
    if (source.type !== 'board-member' || !board) return
    if (!canEdit || selecting || busy || conflict) {
      if (target)
        notify(
          conflict
            ? 'Reload latest changes before reordering Markers.'
            : busy || selecting
              ? 'Wait for the current change to finish.'
              : `You can't reorder Markers in ${board.name}`,
        )
      return
    }
    const item = board.markers.find((row) => `item:${row.id}` === source.id)
    if (!item) {
      notify('This Marker is no longer available. Reload before saving.')
      return
    }
    const targetItem = target
      ? board.markers.find((row) => `item:${row.id}` === target.id)
      : undefined
    if (target && !targetItem) {
      notify('This drop target is no longer available. Reload before reordering.')
      return
    }
    const index = isSortable(source)
      ? source.index
      : targetItem
        ? board.markers.indexOf(targetItem)
        : undefined
    // A same-slot drop writes nothing — a request would still bump versions
    // and, server-side, append members whose images the caller cannot see.
    if (index === undefined || index === board.markers.indexOf(item)) return
    const previous = board.markers.map((row) => row.id)
    let undo: NoticeUndo | undefined
    void run(async () => {
      const saved = await reorderBoardMarkers(
        board.id,
        {
          version: board.version,
          items: moveBoardMember(board, item.id, index),
        },
        adminAccess,
      )
      undo = { kind: 'members', boardId: saved.id, version: saved.version, ids: previous }
    }).then((ok) => {
      if (ok) notify('Order saved', 'success', undo)
    })
  }

  // Hide stays one-click; Show names the audience it restores before it
  // commits (epic #1975 §4, #1982) — the dialog keeps the picks greyed but
  // kept, so the show lands on the stored audience verbatim.
  const toggleHidden = () => {
    if (!board) return
    if (board.hidden) setShowConfirm(true)
    else
      void run(() => updateBoard(board.id, { hidden: true, version: board.version }, adminAccess))
  }
  const confirmShow = () => {
    if (!board) return
    setShowConfirm(false)
    void run(() => updateBoard(board.id, { hidden: false, version: board.version }, adminAccess))
  }

  // The star is a per-user toggle open to every role (#2066): the
  // PUT/DELETE favourite endpoints need no edit permission and no OCC.
  const favouriteAction = (item: ApiMarker) => {
    return (
      <Tooltip title="Favourite">
        <IconButton
          size="small"
          aria-label={`Favourite ${item.title}`}
          aria-pressed={item.favourite}
          // Only a favourited star carries data-favourite-star: the overlay
          // cluster's disc rule then leaves it alone so the shared face
          // (grey disc + marker-blue star) shows; an unfavourited star gets
          // the cluster's standard white-outline disc (#2043, #2068).
          data-favourite-star={item.favourite || undefined}
          sx={markerFavouriteButtonSx(item.favourite)}
          disabled={busy || conflict}
          onClick={(event) => {
            event.stopPropagation()
            // Same "Favourite removed" + Undo contract as Boards &
            // Markers: a non-owner unstar prunes the caller's saved-Board
            // pointers and cover pins — capture them first.
            void (async () => {
              const boards =
                destBoards ??
                (await fetchBoards({ admin_access: adminAccess || undefined }).catch(() => []))
              const undo = captureFavouriteUndo(item, boards, currentUser, adminAccess)
              const ok = await run(() => setMarkerFavourite(item, !item.favourite, adminAccess))
              if (ok && undo) notify('Favourite removed', 'info', undo)
            })()
          }}
        >
          {item.favourite ? <Star fontSize="small" /> : <StarBorder fontSize="small" />}
        </IconButton>
      </Tooltip>
    )
  }

  const markerCard = (item: ApiMarker, index: number) => (
    <SortableFrame
      key={item.id}
      id={`item:${item.id}`}
      index={index}
      type="board-member"
      group="members"
      hideHandle
      disabled={selecting || busy || conflict || !canEdit}
      label={item.title}
    >
      <Card
        elevation={2}
        data-testid="marker-card"
        sx={{
          position: 'relative',
          height: '100%',
          outline: selecting && selection.includes(item.id) ? '3px solid' : 'none',
          outlineColor: markerAccentColor,
        }}
      >
        {/* Whole-face action area like ImageTile/CollectionCard: hovering
          anywhere on the tile lights the entire card, not just the
          thumbnail strip. */}
        <CardActionArea
          component="div"
          role="button"
          tabIndex={0}
          onClick={() => (selecting ? toggleSelected(item.id) : onOpenMarker(item))}
          aria-label={selecting ? `Select ${item.title}` : `Open Marker: ${item.title}`}
          sx={{ display: 'flex', flexDirection: 'column', height: '100%', alignItems: 'stretch' }}
        >
          {item.thumb ? (
            <RenewingThumbnail
              image={{ id: item.id, thumb: item.thumb }}
              renewThumb={fetchMarker}
              alt=""
              sx={{ width: '100%', height: 96, display: 'block', objectFit: 'cover' }}
            />
          ) : (
            <Box
              sx={{
                height: 96,
                display: 'grid',
                placeItems: 'center',
                bgcolor: 'primary.main',
                color: 'primary.contrastText',
              }}
            >
              <Room sx={{ fontSize: 48 }} />
            </Box>
          )}
          <CardContent sx={{ p: 1.5, '&:last-child': { pb: 1.5 } }}>
            <Stack direction="row" alignItems="flex-start" gap={0.5}>
              <Room sx={{ fontSize: 24, flexShrink: 0, color: markerAccentColor }} />
              <Typography
                component="h3"
                variant="body2"
                title={item.title}
                sx={{
                  flex: 1,
                  minWidth: 0,
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  overflowWrap: 'anywhere',
                }}
              >
                {item.title}
              </Typography>
            </Stack>
            <Typography
              variant="body2"
              color="text.secondary"
              noWrap
              title={item.category_name ?? 'Uncategorized'}
            >
              {item.category_name ?? 'Uncategorized'}
            </Typography>
          </CardContent>
        </CardActionArea>
        {selecting && (
          // Same top-left select indicator as the Boards & Markers tiles: an
          // opaque white fill inside the outline so it reads over any thumbnail.
          <Checkbox
            size="small"
            checked={selection.includes(item.id)}
            onChange={() => toggleSelected(item.id)}
            inputProps={{ 'aria-label': `Select ${item.title}` }}
            sx={(theme) => ({
              position: 'absolute',
              top: 6,
              left: 6,
              zIndex: 1,
              p: 0.5,
              borderRadius: '50%',
              color: 'grey.700',
              bgcolor: alpha(theme.palette.common.white, 0.92),
              boxShadow: theme.shadows[2],
              '&:hover': { bgcolor: theme.palette.common.white },
              '&.Mui-checked': { color: markerAccentColor(theme) },
            })}
          />
        )}
        <Box
          sx={(theme) => ({
            position: 'absolute',
            top: 4,
            right: 4,
            display: 'flex',
            gap: 0.5,
            '& .MuiIconButton-root:not([data-favourite-star])': {
              color: theme.palette.common.white,
              bgcolor: alpha(theme.palette.common.black, 0.55),
              '&:hover': { bgcolor: alpha(theme.palette.common.black, 0.75) },
            },
          })}
        >
          {favouriteAction(item)}
          {(item.permissions.can_edit || board?.permissions.can_edit) && (
            <Tooltip title="Edit Marker">
              <IconButton
                size="small"
                aria-label={`Edit Marker: ${item.title}`}
                disabled={busy || conflict}
                onClick={() => {
                  setError(null)
                  setEditingItem(item)
                }}
              >
                <Edit fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      </Card>
    </SortableFrame>
  )

  return (
    <>
      <Dialog
        open={boardId != null}
        onClose={onClose}
        container={container ?? undefined}
        fullScreen={mobile}
        fullWidth
        maxWidth="lg"
        aria-labelledby={titleId}
        slotProps={{ paper: { sx: { height: { xs: '100%', sm: '85vh' } } } }}
      >
        <DialogTitle
          id="board-heading"
          component="div"
          sx={{ borderBottom: 1, borderColor: 'divider' }}
        >
          <Stack direction="row" alignItems="center" spacing={1}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flex: 1, minWidth: 0 }}>
              <Typography
                id={titleId}
                component="h2"
                variant="h6"
                sx={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {board ? `${board.name} Board` : 'Board'}
              </Typography>
              {board && (
                <Typography
                  component="span"
                  variant="body2"
                  color="text.secondary"
                  sx={{ ml: 0.5 }}
                >
                  ({board.marker_count} {board.marker_count === 1 ? 'marker' : 'markers'})
                </Typography>
              )}
              {board?.permissions.can_edit && (
                <IconButton
                  size="small"
                  aria-label="Edit Board"
                  disabled={busy || conflict}
                  onClick={() => setEdit(true)}
                >
                  <Edit sx={{ fontSize: 16 }} />
                </IconButton>
              )}
            </Box>
            {/* A Private Board is never hidden — the API rejects the flag,
                so the affordance stays off Private entirely. */}
            {board?.permissions.can_hide && board.visibility !== 'private' && (
              <Button
                variant="text"
                size="small"
                startIcon={board.hidden ? <VisibilityOff /> : <Visibility />}
                disabled={busy || conflict}
                onClick={toggleHidden}
                sx={board.hidden ? { color: 'text.secondary' } : undefined}
              >
                {board.hidden ? 'Show Board' : 'Hide Board'}
              </Button>
            )}
            {board && board.markers.length > 0 && (
              <Button
                variant="outlined"
                size="small"
                startIcon={selecting ? <Close /> : <SelectAll />}
                sx={{ whiteSpace: 'nowrap' }}
                onClick={() => {
                  setSelecting(!selecting)
                  setSelection([])
                }}
              >
                {selecting ? 'Cancel selection' : 'Multi-select'}
              </Button>
            )}
            {onManage && (
              <Button variant="outlined" size="small" onClick={() => onManage(boardId!)}>
                Open Boards &amp; Markers
              </Button>
            )}
            <IconButton aria-label="Close Board" onClick={onClose}>
              <Close />
            </IconButton>
          </Stack>
          {board && (
            <>
              <Box
                role="group"
                aria-label="Board scope and owners"
                sx={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  gap: 1,
                  mb: 1,
                  mt: 1,
                }}
              >
                {/* Students see the cue only on Boards they own (a user
                    owner-row, never program ownership); the level rides the
                    server `access_level` when present (#1979, #1982). */}
                <AccessCue
                  visibility={board.visibility}
                  hidden={board.hidden}
                  accessLevel={board.access_level}
                  viewer={currentUser}
                  owned={board.owners.some((o) => o.user_id === currentUser?.id)}
                />
                <Box sx={{ flex: '1 1 240px', minWidth: 0, display: 'flex', alignItems: 'center' }}>
                  <Typography variant="body2" color="text.secondary">
                    {boardOwners(board).length ? (
                      <>
                        Managed by <OwnerNames owners={boardOwners(board)} />
                      </>
                    ) : (
                      'No owner'
                    )}
                  </Typography>
                  {board.permissions.can_transfer && (
                    <Tooltip title="Manage owners">
                      <IconButton
                        size="small"
                        aria-label="Manage owners"
                        disabled={busy || conflict}
                        sx={{ ml: 0.25, p: 0.25 }}
                        onClick={() => setOwners(true)}
                      >
                        <SwapHoriz fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  )}
                </Box>
              </Box>
              {board.description && (
                <Typography
                  variant="body2"
                  color="text.secondary"
                  sx={{ mb: 1, maxHeight: 72, overflowY: 'auto' }}
                >
                  {board.description}
                </Typography>
              )}
              {/* Same selection chrome as the Boards & Markers Board dialog:
                  a right-aligned row under the header with a live hint, the
                  count and the bulk actions once Markers are picked. */}
              {selecting && (
                <Box
                  sx={{
                    display: 'flex',
                    justifyContent: 'flex-end',
                    alignItems: 'center',
                    gap: 1.5,
                    flexWrap: 'wrap',
                    mt: 1,
                  }}
                >
                  <Typography role="status" variant="body2">
                    {selection.length === 0 && 'Select Markers to act on'}
                  </Typography>
                  {selection.length > 0 && (
                    <Box
                      role="toolbar"
                      aria-label="Selected Markers"
                      sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}
                    >
                      <Typography variant="body2" sx={{ whiteSpace: 'nowrap' }}>
                        {selection.length} selected
                      </Typography>
                      <Button
                        variant="outlined"
                        size="small"
                        startIcon={allFavourited ? <Star /> : <StarBorder />}
                        disabled={selectedItems.length === 0 || busy || conflict}
                        onClick={() => {
                          const value = !allFavourited
                          void run(() =>
                            Promise.all(
                              selectedItems.map((item) =>
                                setMarkerFavourite(item, value, adminAccess),
                              ),
                            ),
                          )
                        }}
                      >
                        {allFavourited ? 'Unfavourite' : 'Favourite'}
                      </Button>
                      <Button
                        variant="outlined"
                        size="small"
                        startIcon={<DriveFileMove />}
                        disabled={selectedMovable.length === 0 || busy || conflict}
                        onClick={() => setBulkSave(selectedMovable)}
                      >
                        Move to Board
                      </Button>
                      <Button
                        variant="outlined"
                        size="small"
                        startIcon={<DeleteIcon />}
                        disabled={selectedDeletable.length === 0 || busy || conflict}
                        onClick={() => setBulkDelete(selectedDeletable)}
                        sx={{ color: 'primary.main' }}
                      >
                        Delete
                      </Button>
                    </Box>
                  )}
                </Box>
              )}
            </>
          )}
        </DialogTitle>
        <DialogContent sx={{ pt: '16px !important' }}>
          {(error || boardError) && (
            <Alert
              severity="error"
              action={
                <Button size="small" onClick={() => void reloadLatest()}>
                  Reload latest
                </Button>
              }
            >
              {error || boardError}
            </Alert>
          )}
          {loading && <CircularProgress aria-label="Loading Board" size={24} />}
          {board && (
            <>
              <DragDropProvider sensors={sensors} onDragEnd={dragEnd}>
                <Box
                  sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, 234px)', gap: 2 }}
                >
                  {board.markers.map((item, index) => markerCard(item, index))}
                </Box>
              </DragDropProvider>
              {!board.markers.length && (
                <Typography color="text.secondary">
                  No Markers yet. Markers save specific points of interest on images. Add a marker
                  from an image.
                </Typography>
              )}
            </>
          )}
        </DialogContent>
        {/* The Dialog itself portals into the viewer container, so mounting
            the snackbar inside it keeps the toast visible in full-page mode
            AND inside the dialog's focus trap — Undo stays keyboard-reachable. */}
        <Snackbar
          open={!!notice}
          autoHideDuration={5000}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
          sx={{ zIndex: 1500 }}
          onClose={(_event, reason) => {
            if (reason !== 'clickaway') setNotice(null)
          }}
        >
          <Alert
            variant="filled"
            severity={notice?.severity ?? 'info'}
            sx={(theme) => {
              const colors = theme.palette[notice?.severity ?? 'info']
              const background = theme.palette.mode === 'dark' ? colors.dark : colors.main
              return {
                color:
                  getContrastRatio(background, theme.palette.common.white) >= 4.5
                    ? theme.palette.common.white
                    : theme.palette.common.black,
              }
            }}
            action={
              notice?.undo ? (
                <Button
                  variant="outlined"
                  color="inherit"
                  size="small"
                  onClick={() => {
                    if (notice.undo) undoNotice(notice.undo)
                  }}
                >
                  Undo
                </Button>
              ) : undefined
            }
            onClose={() => setNotice(null)}
          >
            {notice?.message}
          </Alert>
        </Snackbar>
      </Dialog>
      {edit && board && (
        <BoardEditDialog
          board={board}
          programs={programs}
          groups={groups}
          adminAccess={adminAccess}
          onClose={() => setEdit(false)}
          onSaved={() => {
            setEdit(false)
            void load()
            onChanged?.()
          }}
          onDeleted={() => {
            onChanged?.()
            onClose()
          }}
        />
      )}
      {createBoard && (
        <BoardEditDialog
          board={null}
          programs={programs}
          groups={groups}
          container={container}
          adminAccess={adminAccess}
          onClose={() => setCreateBoard(false)}
          onSaved={(saved) => {
            setCreateBoard(false)
            // The open picker's destination list gains the new Board — its
            // own auto-select makes it the target.
            setDestBoards((rows) =>
              rows && !rows.some((row) => row.id === saved.id) ? [...rows, saved] : rows,
            )
            void load()
            onChanged?.()
          }}
        />
      )}
      {owners && board && (
        <BoardOwnersDialog
          board={board}
          programs={programs}
          adminAccess={adminAccess}
          onClose={() => setOwners(false)}
          onSaved={() => {
            void load()
            onChanged?.()
          }}
        />
      )}
      {board && (
        <ShowItemConfirmDialog
          open={showConfirm}
          item="board"
          visibility={board.visibility}
          programIds={board.program_ids}
          groupIds={board.group_ids}
          programs={programs ?? []}
          groups={groups ?? []}
          busy={busy}
          onConfirm={confirmShow}
          onCancel={() => setShowConfirm(false)}
        />
      )}
      {editingItem && (
        <MarkerFormDialog
          item={editingItem}
          imageId={editingItem.image_id}
          view={editingItem}
          container={container}
          userId={currentUser?.id}
          adminAccess={adminAccess}
          boardIsElevated={boardIsElevated}
          onClose={() => setEditingItem(null)}
          onChanged={() => {
            void load()
            onChanged?.()
          }}
          onOpenBoard={setNestedBoardId}
          selfBoardId={board?.id}
        />
      )}
      {/* Nested stacked Board dialog for the editor's Saved to links —
          opens another Board without leaving the in-flight edit. Mount
          gated on nestedBoardId: an always-mounted child BoardDialog
          would recurse infinitely. */}
      {nestedBoardId !== null && (
        <BoardDialog
          boardId={nestedBoardId}
          currentUser={currentUser}
          programs={programs}
          groups={groups}
          container={container}
          adminAccess={adminAccess}
          onClose={() => setNestedBoardId(null)}
          onChanged={() => {
            void load()
            onChanged?.()
          }}
          // Navigating away unwinds the whole stack: close the nested
          // dialog first so it can't linger over the destination.
          onOpenMarker={(item) => {
            setNestedBoardId(null)
            onOpenMarker(item)
          }}
          onManage={
            onManage &&
            ((id) => {
              setNestedBoardId(null)
              onManage(id)
            })
          }
        />
      )}
      {bulkSave && board && (
        <MarkerSaveToDialog
          items={bulkSave}
          boards={destBoards ?? []}
          container={container}
          currentUser={currentUser}
          canMove={bulkSave.every((item) => canMoveFromSource(item, board.id))}
          source={board}
          busy={busy}
          conflict={conflict}
          onReload={() => void reloadLatest()}
          error={error}
          onCreateBoard={() => setCreateBoard(true)}
          onClose={() => {
            setBulkSave(null)
            setDestBoards(null)
          }}
          onSave={(targetId, move) => {
            const items = bulkSave.filter((item) => !markerOnBoard(item, targetId))
            void run(() =>
              saveMarkersToBoard(items, targetId, move ? board.id : null, adminAccess),
            ).then((ok) => {
              if (!ok) return
              setBulkSave(null)
              setDestBoards(null)
              setSelection((ids) => ids.filter((id) => !items.some((m) => m.id === id)))
            })
          }}
        />
      )}
      {bulkDelete && (
        <Dialog
          open
          container={container ?? undefined}
          onClose={busy ? undefined : () => setBulkDelete(null)}
        >
          <DialogTitle>
            Delete {bulkDelete.length === 1 ? 'Marker' : `${bulkDelete.length} Markers`}?
          </DialogTitle>
          <DialogContent>
            {error && <Alert severity="error">{error}</Alert>}
            {bulkDelete.length === 1
              ? `“${bulkDelete[0].title}” will be`
              : `The ${bulkDelete.length} selected Markers will be`}{' '}
            permanently deleted from all their Boards. This cannot be undone.
          </DialogContent>
          <DialogActions>
            <Button size="small" onClick={() => setBulkDelete(null)} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="small"
              color="error"
              variant="contained"
              disabled={busy || conflict}
              onClick={() => {
                const items = bulkDelete
                void run(() =>
                  Promise.all(
                    items.map((item) => deleteMarker(item.id, item.version, adminAccess)),
                  ),
                ).then((ok) => {
                  if (!ok) return
                  setBulkDelete(null)
                  setSelection((ids) => ids.filter((id) => !items.some((m) => m.id === id)))
                })
              }}
            >
              Delete
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  )
}
