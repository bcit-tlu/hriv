import { fetchBoard, fetchMarker, updateMarker } from './api'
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
