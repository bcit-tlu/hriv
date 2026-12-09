import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  Link,
  MenuItem,
  Stack,
  Switch,
  TextField,
} from '@mui/material'
import { fetchBoard, userMessage } from '../api'
import { markerOnBoard, userOwnsBoard } from '../boardUtils'
import { isSubmitKey } from '../formKeys'
import { isPointerSave } from '../markerSave'
import type { ApiBoard, ApiBoardSummary, ApiMarker, User } from '../types'

/** "Save … to Board" destination picker for one or more Markers. Multi-Marker
 *  saves skip targets every selected Marker already sits on; the caller loops
 *  `onSave(targetId, move)` over the items that still need the link. */
export default function MarkerSaveToDialog({
  items,
  boards,
  source,
  mode = 'move',
  currentUser,
  canMove = true,
  onClose,
  onSave,
  error,
  busy,
  conflict,
  onReload,
  container,
  onCreateBoard,
}: {
  items: ApiMarker[]
  boards: ApiBoardSummary[]
  source: ApiBoard | null
  onClose: () => void
  onSave: (targetId: number, move: boolean) => void
  error: string | null
  busy: boolean
  conflict: boolean
  onReload: () => void
  /** 'add' drops the Move switch and relabels the dialog — the source link
   *  is never touched (#2066). */
  mode?: 'move' | 'add'
  /** Pointer saves (read-only starred Markers) may only target Boards the
   *  caller user-owns directly — program-owned Boards are excluded (#2066). */
  currentUser?: User | null
  /** Whether a Move may drop source links — false when any selected item
   *  can't leave the source (an authoritative link stays) (#2066). */
  canMove?: boolean
  /** Portal host — forwarded so a Board dialog opened inside a fullscreen
   *  viewer keeps this picker inside it too. */
  container?: HTMLElement | null
  /** Turns the empty-state "Create a Board" copy into a link that opens the
   *  New Board dialog above this one (operator ruling, 2026-12-08). */
  onCreateBoard?: () => void
}) {
  // The direct-ownership gate applies per destination, and only to pointer
  // candidates not already on it — re-saving a pointer to a Board it sits on
  // never needs ownership (#2066).
  const options = boards.filter(
    (board) =>
      board.permissions.can_edit &&
      !items.every((item) => markerOnBoard(item, board.id)) &&
      items.every(
        (item) =>
          !isPointerSave(item) ||
          markerOnBoard(item, board.id) ||
          userOwnsBoard(board, currentUser ?? null),
      ),
  )
  // Destinations can arrive after mount (BoardDialog loads them on demand), so
  // the target derives: the explicit pick wins while still eligible, else the
  // first option — a one-shot useState initializer would stay stuck at 0.
  const [picked, setPicked] = useState<number | null>(null)
  // A Board created from this dialog's empty state becomes the target —
  // track the option ids so a newly eligible Board wins the pick.
  const [seenOptionIds, setSeenOptionIds] = useState<number[]>(() =>
    options.map((board) => board.id),
  )
  const optionIds = options.map((board) => board.id)
  if (
    optionIds.some((id) => !seenOptionIds.includes(id)) ||
    seenOptionIds.some((id) => !optionIds.includes(id))
  ) {
    const added = optionIds.filter((id) => !seenOptionIds.includes(id))
    setSeenOptionIds(optionIds)
    if (picked == null && added.length === 1) setPicked(added[0])
  }
  const targetId =
    picked != null && options.some((board) => board.id === picked) ? picked : (options[0]?.id ?? 0)
  const [target, setTarget] = useState<ApiBoard | null>(null)
  const [move, setMove] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    if (targetId)
      void fetchBoard(targetId).then(
        (board) => {
          if (active) {
            setTarget(board)
            setLoadError(null)
          }
        },
        (err) => {
          if (active) setLoadError(userMessage(err, 'Unable to load destination.'))
        },
      )
    return () => {
      active = false
    }
  }, [targetId, retry])
  const ready = target?.id === targetId && !loadError
  const title =
    mode === 'add'
      ? items.length === 1
        ? `Add “${items[0].title}” to Board…`
        : `Add ${items.length} Markers to Board…`
      : items.length === 1
        ? `Save “${items[0].title}” to…`
        : `Save ${items.length} Markers to…`
  return (
    <Dialog
      open
      onClose={busy ? undefined : onClose}
      maxWidth="sm"
      fullWidth
      container={container ?? undefined}
    >
      <DialogTitle>{title}</DialogTitle>
      <DialogContent
        // Capture phase: the Destination Select consumes Enter (opening its
        // menu) before a bubbling handler sees it; plain Enter still opens it.
        onKeyDownCapture={(event) => {
          if (!(event.ctrlKey || event.metaKey) || !isSubmitKey(event)) return
          if (busy || conflict || !ready || !options.length) return
          event.preventDefault()
          event.stopPropagation()
          onSave(targetId, move)
        }}
      >
        <Stack spacing={2} sx={{ pt: 1 }}>
          {(error || loadError) && (
            <Alert
              severity="error"
              action={
                conflict ? (
                  <Button size="small" onClick={onReload}>
                    Reload latest
                  </Button>
                ) : loadError ? (
                  <Button size="small" onClick={() => setRetry((value) => value + 1)}>
                    Retry
                  </Button>
                ) : undefined
              }
            >
              {error || loadError}
            </Alert>
          )}
          {!options.length ? (
            <Alert severity="info">
              {mode === 'add'
                ? 'No Boards you own can take this Marker. '
                : 'No other editable Boards. '}
              {onCreateBoard ? (
                <Link
                  component="button"
                  type="button"
                  color="inherit"
                  sx={{ verticalAlign: 'baseline' }}
                  onClick={onCreateBoard}
                >
                  Create a Board
                </Link>
              ) : (
                'Create a Board'
              )}
              {' first.'}
            </Alert>
          ) : (
            <>
              <TextField
                select
                label="Destination Board"
                value={targetId}
                onChange={(e) => {
                  setPicked(Number(e.target.value))
                }}
                disabled={busy}
              >
                {options.map((board) => (
                  <MenuItem key={board.id} value={board.id}>
                    {board.name}
                  </MenuItem>
                ))}
              </TextField>
              {mode === 'move' && canMove && source?.permissions.can_edit && (
                <FormControlLabel
                  control={
                    <Switch
                      checked={move}
                      onChange={(e) => setMove(e.target.checked)}
                      disabled={busy}
                    />
                  }
                  label="Move: also remove from this Board"
                />
              )}
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button size="small" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          size="small"
          variant="contained"
          disabled={busy || conflict || !ready || !options.length}
          onClick={() => onSave(targetId, mode === 'move' && move)}
        >
          {mode === 'add' ? 'Add' : 'Save'}
        </Button>
      </DialogActions>
    </Dialog>
  )
}
