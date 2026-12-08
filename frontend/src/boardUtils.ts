import type { ApiBoard, ApiBoardSummary, ApiMarker, CollectionOwner, User } from './types'
import { apiCollectionOwnerToOwner, describeCollectionOwners } from './collectionUtils'

export function ownsBoard(board: ApiBoardSummary, user: User | null): boolean {
  return (
    user != null &&
    (board.owners.some((owner) => owner.user_id === user.id) ||
      (board.owner_program_id != null && user.program_ids.includes(board.owner_program_id)))
  )
}

export function markerBoardIds(item: Pick<ApiMarker, 'board_ids' | 'pointer_board_ids'>): number[] {
  return item.pointer_board_ids?.length
    ? [...new Set([...item.board_ids, ...item.pointer_board_ids])]
    : item.board_ids
}

export function markerOnBoard(
  item: Pick<ApiMarker, 'board_ids' | 'pointer_board_ids'>,
  boardId: number,
): boolean {
  return item.board_ids.includes(boardId) || (item.pointer_board_ids?.includes(boardId) ?? false)
}

/**
 * True when this Board reaches the caller only through the admin opt-in
 * (#1985): it is Private and the caller isn't an owner. Follow-up requests
 * on it — detail, markers, writes — must keep `admin_access=true` or the
 * server 404s them; elevated rows must also stay out of pickers that fetch
 * unelevated data.
 */
export function boardNeedsAdminAccess(board: ApiBoardSummary, user: User | null): boolean {
  return board.visibility === 'private' && !ownsBoard(board, user)
}

/** The board's owners as `CollectionOwner`s — the program owner when the
 *  board is program-owned, else the user co-owners. The JSX counterpart of
 *  `boardOwnersText` (`OwnerNames`) consumes this. */
export function boardOwners(board: ApiBoardSummary): CollectionOwner[] {
  const owners = board.owners.flatMap((owner) => {
    const mapped = apiCollectionOwnerToOwner(owner)
    return mapped ? [mapped] : []
  })
  const programOwner = owners.find((owner) => owner.kind === 'program')
  return programOwner ? [programOwner] : owners
}

/** Owner names without the "Managed by" prefix — the All Boards Owners column (#1978).
 *  `describeCollectionOwners` emits the same `name (program)` suffix `OwnerNames`
 *  renders, so the column's sort key matches the text in its cells. */
export function boardOwnersText(board: ApiBoardSummary) {
  const owners = boardOwners(board)
  return owners.length ? describeCollectionOwners(owners) : null
}

export function boardManagerText(board: ApiBoardSummary) {
  const owners = boardOwnersText(board)
  return owners ? `Managed by ${owners}` : 'No owner'
}

export function moveBoardMember(board: ApiBoard, id: number, index: number) {
  const ids = board.markers.filter((item) => item.id !== id).map((item) => item.id)
  ids.splice(Math.max(0, Math.min(index, ids.length)), 0, id)
  return ids.map((marker_id) => ({ marker_id }))
}

export function markerViewParams(item: ApiMarker): Record<string, string> {
  return {
    image: String(item.image_id),
    marker: String(item.id),
    x: String(item.x),
    y: String(item.y),
    zoom: String(item.zoom),
    rotation: String(item.rotation),
  }
}

export function parseBoardLocation(search: string) {
  const params = new URLSearchParams(search)
  const id = (key: string) => {
    const value = Number(params.get(key))
    return Number.isSafeInteger(value) && value > 0 ? value : null
  }
  const boardId = params.get('page') === 'boards' ? id('board') : null
  return { boardId }
}
