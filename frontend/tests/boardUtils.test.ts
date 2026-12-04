import { describe, expect, it } from 'vitest'
import {
  boardManagerText,
  boardOwnersText,
  markerViewParams,
  moveBoardMember,
  ownsBoard,
  parseBoardLocation,
} from '../src/boardUtils'
import { BOARDS_FIXTURES, BOARD_ITEMS, BOARD_USER } from '../src/components/boardsFixtures'

describe('Board navigation and membership order', () => {
  it('reorders the flat membership list without losing or duplicating members', () => {
    const result = moveBoardMember(BOARDS_FIXTURES[0], 7, 2)
    expect(result.map((row) => row.marker_id)).toEqual([8, 9, 7, 10, 11, 12])
    expect(new Set(result.map((row) => row.marker_id)).size).toBe(6)
  })

  it.each([
    '',
    '?page=boards',
    '?page=boards&board=no&section=12',
    '?page=boards&board=-1',
    '?page=boards&board=1.5',
    '?board=1',
  ])('rejects absent and invalid Board ids: %s', (search) =>
    expect(parseBoardLocation(search)).toEqual({ boardId: null }),
  )
  it('ignores obsolete grouping parameters on Board deep links', () =>
    expect(parseBoardLocation('?page=boards&board=1&section=11')).toEqual({
      boardId: 1,
    }))
  it('recognizes both user and program ownership, not edit permission alone', () => {
    expect(ownsBoard(BOARDS_FIXTURES[0], BOARD_USER)).toBe(true)
    expect(ownsBoard({ ...BOARDS_FIXTURES[0], owners: [], owner_program_id: 1 }, BOARD_USER)).toBe(
      true,
    )
    expect(ownsBoard(BOARDS_FIXTURES[2], BOARD_USER)).toBe(false)
    expect(ownsBoard(BOARDS_FIXTURES[0], null)).toBe(false)
  })
  it('serializes the saved-view URL parameters including zero, rotation and marker', () =>
    expect(markerViewParams({ ...BOARD_ITEMS[0], x: 0, rotation: 90 })).toEqual({
      image: '42',
      marker: '7',
      x: '0',
      y: '0.29',
      zoom: '2.5',
      rotation: '90',
    }))
})

describe('Board owner text (#1978)', () => {
  const board = BOARDS_FIXTURES[0]
  const morgan = { user_id: 77, program_id: null, name: 'Morgan', role: 'instructor' as const }
  const alex = { user_id: 9, program_id: null, name: 'Alex', role: 'instructor' as const }
  const design = { user_id: null, program_id: 1, name: 'Design', role: null }

  it('names user owners, with and without the Managed by prefix', () => {
    const row = { ...board, owners: [morgan, alex] }
    expect(boardOwnersText(row)).toBe('Morgan, Alex')
    expect(boardManagerText(row)).toBe('Managed by Morgan, Alex')
  })

  it('prefers the owning program', () => {
    const row = { ...board, owners: [design, morgan] }
    // The "(program)" suffix matches what OwnerNames renders in the cell,
    // so the column's sort key compares the text the user sees.
    expect(boardOwnersText(row)).toBe('Design (program)')
    expect(boardManagerText(row)).toBe('Managed by Design (program)')
  })

  it('has no owner text for an orphaned Board', () => {
    const row = { ...board, owners: [] }
    expect(boardOwnersText(row)).toBeNull()
    expect(boardManagerText(row)).toBe('No owner')
  })
})
