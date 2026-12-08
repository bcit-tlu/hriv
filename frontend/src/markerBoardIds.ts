import type { ApiMarker } from './types'

/** Every Board a Marker appears under: its own Boards plus the saved-Board
 *  pointers that reference it. Leaf module (no runtime imports) so preference
 *  hooks can use it without pulling in the API client (#2067). */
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
