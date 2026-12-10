import {
  addBoardMarker,
  ApiError,
  favouriteMarker,
  fetchBoard,
  fetchMarker,
  removeBoardMarker,
  updateBoard,
  updateMarker,
} from './api'
import { userOwnsBoard } from './boardUtils'
import { markerOnBoard } from './markerBoardIds'
import type { ApiBoardSummary, ApiMarker, BoardAssignment, User } from './types'

export interface MarkerAssignmentUndo {
  markerId: number
  version: number
  assignments: BoardAssignment[]
  adminAccess?: boolean
}

/** Saves a Marker onto a target Board (optionally removing a source Board),
 *  preserving the sort_order of its other editable memberships, and returns
 *  the pre-save assignments so callers can offer Undo. */
export async function saveMarkerToBoard(
  item: ApiMarker,
  targetId: number,
  sourceId: number | null,
  adminAccess?: boolean,
): Promise<{ saved: ApiMarker; undo: MarkerAssignmentUndo }> {
  const fresh = await fetchMarker(item.id, undefined, adminAccess)
  const boards = await Promise.all(
    fresh.board_ids.map((fetchBoardId) => fetchBoard(fetchBoardId, undefined, adminAccess)),
  )
  const previous: BoardAssignment[] = []
  const assignments: BoardAssignment[] = []
  for (const board of boards) {
    if (!board.permissions.can_edit) continue
    const link = board.markers.find((member) => member.id === fresh.id)
    if (!link) throw new Error('Board membership changed. Reload before saving.')
    const assignment = { board_id: board.id, sort_order: link.sort_order }
    previous.push(assignment)
    if (board.id !== sourceId && board.id !== targetId) assignments.push(assignment)
  }
  assignments.push({ board_id: targetId })
  const saved = await updateMarker(
    fresh.id,
    {
      version: fresh.version,
      board_assignments: assignments,
    },
    adminAccess,
  )
  return {
    saved,
    undo: {
      markerId: saved.id,
      version: saved.version,
      assignments: previous,
      adminAccess,
    },
  }
}

export interface PointerUndo {
  markerId: number
  added: number
  /** Board versions captured at mutation time — Undo replays them verbatim
   *  (no refetch), so a Board changed in between 409s through the existing
   *  conflict UI like every other Undo (#2066). */
  addedVersion: number
  removed: number | null
  removedVersion: number | null
  /** Whether the removed link was the source's pinned cover — Undo restores
   *  it. The member order is NOT captured: `reorderBoardMarkers` with the
   *  caller's filtered view would push unseen members to the end and change
   *  other viewers' order, so the re-added link appends at the end (#2066). */
  removedWasCover: boolean
  adminAccess?: boolean
}

export type MarkerSaveUndo =
  ({ kind: 'assignments' } & MarkerAssignmentUndo) | ({ kind: 'pointer' } & PointerUndo)

/** A read-only starred Marker can still join a Board the caller owns as a
 *  saved-Board pointer (#2066): no marker write, just the Board link. */
export const isPointerSave = (item: ApiMarker) => !item.permissions.can_edit && item.favourite

/** Whether a save from `sourceId` may drop the source link (#2066): editable
 *  Markers always can (their assignments are rewritten wholesale), pointers
 *  only when the source link is itself a pointer — an authoritative
 *  membership belongs to the Marker's own save. */
export const canMoveFromSource = (item: ApiMarker, sourceId: number): boolean =>
  item.permissions.can_edit || (item.pointer_board_ids?.includes(sourceId) ?? false)

/** Pointer variant of `saveMarkerToBoard` (#2066): links the Marker onto the
 *  target Board via `POST /boards/{id}/markers` — the caller owns the
 *  destination and the Marker stays favourited — then optionally removes the
 *  link from the source Board (a Move). Returns the ids needed to undo. */
export async function savePointerToBoard(
  item: ApiMarker,
  targetId: number,
  sourceId: number | null,
  adminAccess?: boolean,
): Promise<{ undo: PointerUndo }> {
  const target = await fetchBoard(targetId, undefined, adminAccess)
  const added = await addBoardMarker(targetId, item.id, target.version, adminAccess)
  // A Move removes only a POINTER link — an authoritative membership
  // (`board_ids`) on an editable Board is the Marker's own save and must not
  // be unlinked here; a backdrop card behind an open Board would otherwise
  // 404 after the add already landed.
  const removed =
    sourceId != null && (item.pointer_board_ids?.includes(sourceId) ?? false) ? sourceId : null
  let removedVersion: number | null = null
  let removedWasCover = false
  if (removed != null) {
    const source = await fetchBoard(removed, undefined, adminAccess)
    removedWasCover = source.cover_marker_id === item.id
    const dropped = await removeBoardMarker(removed, item.id, source.version, adminAccess)
    removedVersion = dropped.version
  }
  return {
    undo: {
      markerId: item.id,
      added: targetId,
      addedVersion: added.version,
      removed,
      removedVersion,
      removedWasCover,
      adminAccess,
    },
  }
}

export async function undoPointerSave(undo: PointerUndo): Promise<void> {
  // Restore the SOURCE link first (#2066): a stale source 409s harmlessly
  // while the destination link is still intact — removing the destination
  // first could strand the Marker with no links at all.
  const restored =
    undo.removed != null && undo.removedVersion != null
      ? await addBoardMarker(undo.removed, undo.markerId, undo.removedVersion, undo.adminAccess)
      : null
  // The version chain continues from the response each call returns — the
  // restore's version stands only when it hit the same Board.
  const targetVersion =
    restored != null && restored.id === undo.added ? restored.version : undo.addedVersion
  const dropped = await removeBoardMarker(
    undo.added,
    undo.markerId,
    targetVersion,
    undo.adminAccess,
  )
  if (restored != null && undo.removedWasCover) {
    await updateBoard(
      undo.removed!,
      {
        cover_marker_id: undo.markerId,
        version: dropped.id === undo.removed ? dropped.version : restored.version,
      },
      undo.adminAccess,
    )
  }
}

/** Picks the assignment save (editable Marker) or the pointer save
 *  (read-only starred Marker) and returns a discriminated undo (#2066). */
export async function saveMarkerOrPointer(
  item: ApiMarker,
  targetId: number,
  sourceId: number | null,
  adminAccess?: boolean,
): Promise<MarkerSaveUndo> {
  if (isPointerSave(item)) {
    const { undo } = await savePointerToBoard(item, targetId, sourceId, adminAccess)
    return { kind: 'pointer', ...undo }
  }
  const { undo } = await saveMarkerToBoard(item, targetId, sourceId, adminAccess)
  return { kind: 'assignments', ...undo }
}

/** Bulk variant (#2066): saves run SEQUENTIALLY so each pointer add re-reads
 *  the target's version after the previous write — parallel saves would
 *  OCC-conflict against a stale version. */
export async function saveMarkersToBoard(
  items: ApiMarker[],
  targetId: number,
  sourceId: number | null,
  adminAccess?: boolean,
): Promise<MarkerSaveUndo[]> {
  const undos: MarkerSaveUndo[] = []
  for (const item of items) {
    undos.push(await saveMarkerOrPointer(item, targetId, sourceId, adminAccess))
  }
  return undos
}
export interface FavouriteRemovalUndo {
  kind: 'favourite'
  markerId: number
  /** Owned-Board pointer links the server prunes on unstar — restored
   *  (appended) by the Undo (2026-12-09 ruling). */
  pointerBoardIds: number[]
  /** Subset of `pointerBoardIds` that had this Marker pinned as cover —
   *  the Undo re-pins it after re-adding. */
  coverBoardIds: number[]
  adminAccess?: boolean
}

/** Captures what an unstar is about to lose, so the caller can offer the
 *  "Favourite removed" Undo (#2066). Null when nothing is lost: the Marker
 *  is still starred, the caller owns it (the links stay with their own
 *  copy), or the write is admin-elevated. */
export function captureFavouriteUndo(
  item: ApiMarker,
  boards: ApiBoardSummary[],
  currentUser: User | null,
  adminAccess?: boolean,
): FavouriteRemovalUndo | null {
  if (!item.favourite || adminAccess) return null
  if (item.owners.some((o) => o.user_id === currentUser?.id)) return null
  const ownedPointerBoards = boards.filter(
    (row) => (item.pointer_board_ids ?? []).includes(row.id) && userOwnsBoard(row, currentUser),
  )
  return {
    kind: 'favourite',
    markerId: item.id,
    pointerBoardIds: ownedPointerBoards.map((row) => row.id),
    coverBoardIds: ownedPointerBoards
      .filter((row) => row.cover_marker_id === item.id)
      .map((row) => row.id),
    adminAccess,
  }
}

/** Re-stars the Marker, restores the pointer links the server pruned (in
 *  order, tolerating 422 raced duplicates), then re-pins the covers. */
export async function undoFavouriteRemoval(undo: FavouriteRemovalUndo): Promise<void> {
  const marker = await favouriteMarker(undo.markerId, undo.adminAccess)
  // A link survives on a Board a co-owner still owns/stars the Marker on —
  // skip it. A raced duplicate still 422s; treat that as success and keep
  // the remaining restores going.
  for (const boardId of undo.pointerBoardIds) {
    if (markerOnBoard(marker, boardId)) continue
    try {
      const fresh = await fetchBoard(boardId, undefined, undo.adminAccess)
      const updated = await addBoardMarker(boardId, undo.markerId, fresh.version, undo.adminAccess)
      // Re-pin only if the server's prune left the cover empty — a
      // co-owner may have pinned a different cover since the unstar.
      if (undo.coverBoardIds.includes(boardId) && fresh.cover_marker_id == null)
        await updateBoard(
          boardId,
          { cover_marker_id: undo.markerId, version: updated.version },
          undo.adminAccess,
        )
    } catch (err) {
      if (!(err instanceof ApiError && err.status === 422)) throw err
    }
  }
}
