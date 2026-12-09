import { describe, expect, it } from 'vitest'
import { buildDrawerGroups, buildPlaybackQueue } from '../src/markerDrawerGroups'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../src/components/markerFixtures'
import type { ApiBoardSummary, ApiMarker, User } from '../src/types'

const viewer: User = {
  id: 9,
  name: 'Alex',
  email: 'alex@bcit.ca',
  role: 'student',
  program_ids: [],
  program_names: [],
  group_ids: [],
  group_names: [],
}

const instructorOwner = { user_id: 3, program_id: null, name: 'Prof', role: 'instructor' as const }
const classmateOwner = { user_id: 11, program_id: null, name: 'Sam', role: 'student' as const }

const instructorBoard: ApiBoardSummary = {
  ...BOARD_FIXTURE,
  id: 2,
  name: 'Lecture pins',
  owners: [instructorOwner],
}
const sharedBoard: ApiBoardSummary = {
  ...BOARD_FIXTURE,
  id: 3,
  name: 'Class board',
  owners: [classmateOwner],
}

const marker = (overrides: Partial<ApiMarker>): ApiMarker => ({
  ...MARKER_FIXTURE,
  ...overrides,
})

describe('buildDrawerGroups', () => {
  it('orders own Boards, then instructor Boards, then shared Boards, then Other', () => {
    const own = marker({ id: 1, board_ids: [1], source: 'mine' })
    const inst = marker({ id: 2, board_ids: [2], source: 'instructor', owners: [instructorOwner] })
    const shared = marker({ id: 3, board_ids: [3], source: 'public', owners: [classmateOwner] })
    const unboarded = marker({ id: 4, board_ids: [], source: 'mine' })
    const groups = buildDrawerGroups(
      [own, inst, shared, unboarded],
      [sharedBoard, instructorBoard, BOARD_FIXTURE],
      viewer,
    )
    expect(groups.prominent.map((g) => g.key)).toEqual(['board:1', 'board:2'])
    expect(groups.shared.map((g) => g.key)).toEqual(['board:3'])
    expect(groups.other?.rows.map((m) => m.id)).toEqual([4])
    expect(groups.prominent[0].source).toBe('mine')
    expect(groups.prominent[1].source).toBe('instructor')
    expect(groups.shared[0].source).toBe('public')
  })

  it('drops Boards with no rows but keeps every shared Board in sharedBoards', () => {
    const groups = buildDrawerGroups(
      [marker({ id: 1, board_ids: [1] })],
      [BOARD_FIXTURE, sharedBoard],
      viewer,
    )
    expect(groups.shared).toEqual([])
    expect(groups.sharedBoards.map((b) => b.id)).toEqual([3])
  })

  it('treats program-owned Boards as instructor', () => {
    const programBoard: ApiBoardSummary = {
      ...BOARD_FIXTURE,
      id: 4,
      name: 'Program board',
      owner_program_id: 2,
      owners: [classmateOwner],
    }
    const groups = buildDrawerGroups([marker({ id: 1, board_ids: [4] })], [programBoard], viewer)
    expect(groups.prominent[0]?.source).toBe('instructor')
  })

  it('has no Other group when boards are still loading or every marker is boarded', () => {
    expect(
      buildDrawerGroups([marker({ id: 1, board_ids: [] })], undefined, viewer).other,
    ).toBeNull()
    expect(
      buildDrawerGroups([marker({ id: 1, board_ids: [1] })], [BOARD_FIXTURE], viewer).other,
    ).toBeNull()
  })

  it('puts a marker on an unknown Board id into Other', () => {
    const groups = buildDrawerGroups([marker({ id: 1, board_ids: [77] })], [BOARD_FIXTURE], viewer)
    expect(groups.other?.rows.map((m) => m.id)).toEqual([1])
  })
})

describe('buildPlaybackQueue', () => {
  const groupsFor = () =>
    buildDrawerGroups(
      [
        marker({ id: 1, board_ids: [1], source: 'mine' }),
        marker({ id: 2, board_ids: [1, 3], source: 'mine' }),
        marker({ id: 3, board_ids: [3], source: 'public', owners: [classmateOwner] }),
        marker({ id: 4, board_ids: [], source: 'mine' }),
      ],
      [BOARD_FIXTURE, sharedBoard],
      viewer,
    )

  it('walks prominent, shared, then Other in drawer order', () => {
    const stops = buildPlaybackQueue(groupsFor(), () => true)
    expect(stops.map((s) => s.key)).toEqual([
      'board:1:1',
      'board:1:2',
      'board:3:2',
      'board:3:3',
      'other:4',
    ])
    expect(stops[4].title).toBe('Other')
    expect(stops[2].source).toBe('public')
  })

  it('keeps the same marker under several Boards as separate stops', () => {
    const stops = buildPlaybackQueue(groupsFor(), () => true)
    const dup = stops.filter((s) => s.marker.id === 2)
    expect(dup.map((s) => s.groupKey)).toEqual(['board:1', 'board:3'])
    expect(new Set(dup.map((s) => s.key)).size).toBe(2)
  })

  it('excludes invisible markers and carries group provenance', () => {
    const stops = buildPlaybackQueue(groupsFor(), (m) => m.id !== 3 && m.id !== 4)
    expect(stops.map((s) => s.key)).toEqual(['board:1:1', 'board:1:2', 'board:3:2'])
    expect(stops[1].title).toBe('Architecture inspiration')
  })

  it('honours a pre-filtered (e.g. starred) item list', () => {
    const groups = buildDrawerGroups(
      [marker({ id: 1, board_ids: [1], favourite: true })],
      [BOARD_FIXTURE],
      viewer,
    )
    const stops = buildPlaybackQueue(groups, () => true)
    expect(stops.map((s) => s.marker.id)).toEqual([1])
  })
})
