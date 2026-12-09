import { useMemo } from 'react'
import { KeyboardSensor, PointerSensor } from '@dnd-kit/react'
import { PointerActivationConstraints } from '@dnd-kit/dom'
import type { BoardAssignment } from '../types'
import type { PointerUndo } from '../markerSave'

/**
 * Fixed footprint of a Board tile in the Boards row (#2066). Shared so the
 * non-sortable FavouritesBoardCard wrapper could take the same width
 * without becoming a drop target — it now deliberately runs narrower
 * (operator ruling 2026-12-09).
 */
export const boardCardFrameSx = { flex: '0 0 auto', width: 300 } as const

/** The virtual Favourites tile's narrower footprint (operator ruling
 *  2026-12-09) — same height as the 300px Board tiles, no drop target. */
export const favouritesCardFrameSx = { flex: '0 0 auto', width: 235 } as const

export type NoticeUndo =
  | {
      kind: 'assignments'
      markerId: number
      version: number
      assignments: BoardAssignment[]
      adminAccess?: boolean
    }
  | { kind: 'boards'; items: { board_id: number; version: number }[]; adminAccess?: boolean }
  | { kind: 'markers'; items: { marker_id: number; version: number }[]; adminAccess?: boolean }
  | ({ kind: 'pointer' } & PointerUndo)
  | {
      kind: 'members'
      boardId: number
      version: number
      ids: number[]
      adminAccess?: boolean
    }
  | {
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

/** Pairs the pre-reorder ids with the versions the reorder returned; `null`
 *  (no Undo offered) when the response doesn't cover every id. */
export function undoItems<T>(
  previous: number[],
  saved: { id: number; version: number }[],
  item: (id: number, version: number) => T,
): T[] | null {
  const versions = new Map(saved.map((row) => [row.id, row.version]))
  if (previous.some((id) => !versions.has(id))) return null
  return previous.map((id) => item(id, versions.get(id)!))
}

/** Board/Marker reorder sensors — pointer distance (8px) for mice and a
 *  250ms press for touch, plus keyboard moves on the handle. Shared by the
 *  Boards & Markers surfaces and the viewer's Board dialog (#2040). */
export function useBoardDndSensors() {
  return useMemo(
    () => [
      PointerSensor.configure({
        activationConstraints: (event: PointerEvent) =>
          event.pointerType === 'touch'
            ? [new PointerActivationConstraints.Delay({ value: 250, tolerance: 5 })]
            : [new PointerActivationConstraints.Distance({ value: 8 })],
      }),
      KeyboardSensor,
    ],
    [],
  )
}
