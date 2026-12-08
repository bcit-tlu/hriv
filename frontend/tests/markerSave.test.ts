import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../src/components/markerFixtures'

vi.mock('../src/api', () => ({
  addBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  fetchBoard: vi.fn(async () => BOARD_FIXTURE),
  fetchMarker: vi.fn(async () => MARKER_FIXTURE),
  removeBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  updateMarker: vi.fn(async () => MARKER_FIXTURE),
}))
import * as api from '../src/api'
import {
  isPointerSave,
  saveMarkerOrPointer,
  savePointerToBoard,
  undoPointerSave,
} from '../src/markerSave'
import type { ApiMarker } from '../src/types'

const editable: ApiMarker = { ...MARKER_FIXTURE }
const readOnlyStarred: ApiMarker = {
  ...MARKER_FIXTURE,
  favourite: true,
  board_ids: [],
  pointer_board_ids: [2],
  permissions: { can_edit: false, can_delete: false },
}
const readOnlyPlain: ApiMarker = { ...readOnlyStarred, favourite: false }

beforeEach(() => vi.clearAllMocks())

describe('isPointerSave', () => {
  it.each([
    ['editable unstarred', editable, false],
    ['read-only starred', readOnlyStarred, true],
    ['read-only unstarred', readOnlyPlain, false],
  ])('%s → %s', (_name, item, expected) => {
    expect(isPointerSave(item)).toBe(expected)
  })
})

describe('savePointerToBoard', () => {
  it('links the Marker via the Board version without touching it', async () => {
    const { undo } = await savePointerToBoard(readOnlyStarred, 1, null)
    expect(api.fetchBoard).toHaveBeenCalledWith(1, undefined, undefined)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).not.toHaveBeenCalled()
    expect(undo).toEqual({ markerId: 7, added: 1, removed: null, adminAccess: undefined })
  })
  it('a Move also removes the link from the source Board', async () => {
    await savePointerToBoard(readOnlyStarred, 1, 2)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.fetchBoard).toHaveBeenCalledWith(2, undefined, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 5, undefined)
  })
  it('skips the source removal when the Marker is not on that Board', async () => {
    const { undo } = await savePointerToBoard(readOnlyStarred, 1, 3)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).not.toHaveBeenCalled()
    expect(undo.removed).toBeNull()
  })
})

describe('undoPointerSave', () => {
  it('removes the added link and re-adds the removed one', async () => {
    await undoPointerSave({ markerId: 7, added: 1, removed: 2 })
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 5, undefined)
  })
  it('only removes the added link for an add', async () => {
    await undoPointerSave({ markerId: 7, added: 1, removed: null })
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.addBoardMarker).not.toHaveBeenCalled()
  })
})

describe('saveMarkerOrPointer', () => {
  it('editable Markers take the assignment undo', async () => {
    const undo = await saveMarkerOrPointer(editable, 1, null)
    expect(undo.kind).toBe('assignments')
    expect(api.updateMarker).toHaveBeenCalled()
    expect(api.addBoardMarker).not.toHaveBeenCalled()
  })
  it('read-only starred Markers take the pointer undo', async () => {
    const undo = await saveMarkerOrPointer(readOnlyStarred, 1, 2)
    expect(undo).toEqual({ kind: 'pointer', markerId: 7, added: 1, removed: 2 })
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 5, undefined)
    expect(api.updateMarker).not.toHaveBeenCalled()
  })
})
