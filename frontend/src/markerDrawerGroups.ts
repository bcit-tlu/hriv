import { markerBoardIds, markerOnBoard, ownsBoard } from './boardUtils'
import type { ApiBoardSummary, ApiMarker, MarkerSource, User } from './types'

export interface DrawerGroup {
  key: string
  title: string
  boardId: number | null
  rows: ApiMarker[]
  draft?: boolean
  /** Provenance tier colouring the heading pin icon (#2067). */
  source?: MarkerSource
}

/** The drawer's group construction (#2069): own Boards first, then
 *  instructor-owned ("prominent"), then shared Boards, then an Other group
 *  for markers on no known Board. The Unsaved draft group is the drawer's
 *  own and is added by the caller. */
export function buildDrawerGroups(
  items: ApiMarker[],
  boards: ApiBoardSummary[] | undefined,
  currentUser: User | null,
): {
  prominent: DrawerGroup[]
  shared: DrawerGroup[]
  other: DrawerGroup | null
  /** Every shared Board (unfiltered) — the drawer's Public & Shared header
   *  needs Boards whose markers are all filtered out too. */
  sharedBoards: ApiBoardSummary[]
} {
  const knownIds = new Set((boards ?? []).map((board) => board.id))
  const instructorOwned = (board: ApiBoardSummary) =>
    board.owner_program_id != null ||
    board.owners.some((owner) => owner.role === 'admin' || owner.role === 'instructor')
  const ownBoards = (boards ?? []).filter((board) => ownsBoard(board, currentUser))
  const instructorBoards = (boards ?? []).filter(
    (board) => !ownsBoard(board, currentUser) && instructorOwned(board),
  )
  const sharedBoards = (boards ?? []).filter(
    (board) => !ownsBoard(board, currentUser) && !instructorOwned(board),
  )
  const boardGroup = (board: ApiBoardSummary, source: MarkerSource): DrawerGroup => ({
    key: `board:${board.id}`,
    title: board.name,
    boardId: board.id,
    rows: items.filter((item) => markerOnBoard(item, board.id)),
    source,
  })
  const prominent = [
    ...ownBoards.map((board) => boardGroup(board, 'mine')),
    ...instructorBoards.map((board) => boardGroup(board, 'instructor')),
  ].filter((group) => group.rows.length > 0)
  const shared = sharedBoards
    .map((board) => boardGroup(board, 'public'))
    .filter((group) => group.rows.length > 0)
  const other =
    boards !== undefined &&
    items.some((item) => !markerBoardIds(item).some((id) => knownIds.has(id)))
      ? {
          key: 'other',
          title: 'Other',
          boardId: null,
          rows: items.filter((item) => !markerBoardIds(item).some((id) => knownIds.has(id))),
        }
      : null
  return { prominent, shared, other, sharedBoards }
}

export interface PlaybackStop {
  /** `${groupKey}:${marker.id}` — the same Marker under two Boards is two
   *  stops, never de-duplicated (#2069). */
  key: string
  groupKey: string
  title: string
  source?: MarkerSource
  marker: ApiMarker
}

/** Marker Playback order (#2069): the visible drawer order — prominent,
 *  then shared (included even while the section stays collapsed), then
 *  Other. Hidden pins are skipped; labels-off pins stay in the queue and
 *  simply carry no card at their stop. */
export function buildPlaybackQueue(
  groups: {
    prominent: DrawerGroup[]
    shared: DrawerGroup[]
    other: DrawerGroup | null
  },
  isVisible: (marker: ApiMarker) => boolean,
): PlaybackStop[] {
  const stops: PlaybackStop[] = []
  const ordered = [...groups.prominent, ...groups.shared, ...(groups.other ? [groups.other] : [])]
  for (const group of ordered)
    for (const marker of group.rows)
      if (isVisible(marker))
        stops.push({
          key: `${group.key}:${marker.id}`,
          groupKey: group.key,
          title: group.title,
          source: group.source,
          marker,
        })
  return stops
}
