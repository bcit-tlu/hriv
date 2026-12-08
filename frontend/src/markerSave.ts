import {
  addBoardMarker,
  fetchBoard,
  fetchMarker,
  removeBoardMarker,
  reorderBoardMarkers,
  updateBoard,
  updateMarker,
} from './api'
import type { ApiMarker, BoardAssignment } from './types'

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
  /** Source member order and cover state captured before the link dropped,
   *  so Undo restores the row's position and cover pin — a bare re-add would
   *  append at the end and lose the pinned cover. */
  removedOrder: number[] | null
  removedWasCover: boolean
  adminAccess?: boolean
}

export type MarkerSaveUndo =
  ({ kind: 'assignments' } & MarkerAssignmentUndo) | ({ kind: 'pointer' } & PointerUndo)

/** A read-only starred Marker can still join a Board the caller owns as a
 *  saved-Board pointer (#2066): no marker write, just the Board link. */
export const isPointerSave = (item: ApiMarker) => !item.permissions.can_edit && item.favourite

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
  let removedOrder: number[] | null = null
  let removedWasCover = false
  if (removed != null) {
    const source = await fetchBoard(removed, undefined, adminAccess)
    removedOrder = source.markers.map((member) => member.id)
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
      removedOrder,
      removedWasCover,
      adminAccess,
    },
  }
}

export async function undoPointerSave(undo: PointerUndo): Promise<void> {
  const dropped = await removeBoardMarker(
    undo.added,
    undo.markerId,
    undo.addedVersion,
    undo.adminAccess,
  )
  if (undo.removed != null && undo.removedVersion != null) {
    // The version chain continues from the response each call returns — the
    // first leg's version stands only when it hit the same Board.
    let board = await addBoardMarker(
      undo.removed,
      undo.markerId,
      dropped.id === undo.removed ? dropped.version : undo.removedVersion,
      undo.adminAccess,
    )
    if (undo.removedOrder) {
      board = await reorderBoardMarkers(
        undo.removed,
        {
          version: board.version,
          items: undo.removedOrder.map((marker_id) => ({ marker_id })),
        },
        undo.adminAccess,
      )
    }
    if (undo.removedWasCover) {
      await updateBoard(
        undo.removed,
        { cover_marker_id: undo.markerId, version: board.version },
        undo.adminAccess,
      )
    }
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
