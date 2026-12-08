import { addBoardMarker, fetchBoard, fetchMarker, removeBoardMarker, updateMarker } from './api'
import { markerOnBoard } from './markerBoardIds'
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
  removed: number | null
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
  await addBoardMarker(targetId, item.id, target.version, adminAccess)
  // Only remove a source link the Marker actually carries — an overview card
  // behind an open Board would otherwise 404 after the add already landed.
  const removed = sourceId != null && markerOnBoard(item, sourceId) ? sourceId : null
  if (removed != null) {
    const source = await fetchBoard(removed, undefined, adminAccess)
    await removeBoardMarker(removed, item.id, source.version, adminAccess)
  }
  return {
    undo: { markerId: item.id, added: targetId, removed, adminAccess },
  }
}

export async function undoPointerSave(undo: PointerUndo): Promise<void> {
  const added = await fetchBoard(undo.added, undefined, undo.adminAccess)
  await removeBoardMarker(undo.added, undo.markerId, added.version, undo.adminAccess)
  if (undo.removed != null) {
    const removed = await fetchBoard(undo.removed, undefined, undo.adminAccess)
    await addBoardMarker(undo.removed, undo.markerId, removed.version, undo.adminAccess)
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
