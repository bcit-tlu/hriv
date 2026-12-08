import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../src/components/markerFixtures'

vi.mock('../src/api', () => ({
  addBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  fetchBoard: vi.fn(async () => BOARD_FIXTURE),
  fetchMarker: vi.fn(async () => MARKER_FIXTURE),
  removeBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  reorderBoardMarkers: vi.fn(async () => BOARD_FIXTURE),
  updateBoard: vi.fn(async () => BOARD_FIXTURE),
  updateMarker: vi.fn(async () => MARKER_FIXTURE),
}))
import * as api from '../src/api'
import {
  isPointerSave,
  saveMarkerOrPointer,
  saveMarkersToBoard,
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
// Read-only starred but linked to Board 2 AUTHORITATIVELY — a Move must not
// unlink someone else's membership (#2066).
const authoritativeStarred: ApiMarker = {
  ...readOnlyStarred,
  board_ids: [2],
  pointer_board_ids: [],
}

beforeEach(() => {
  vi.clearAllMocks()
  // clearAllMocks clears calls, not implementations — restore the defaults
  // so per-test mockImplementations don't leak between cases.
  vi.mocked(api.fetchBoard).mockImplementation(async () => BOARD_FIXTURE)
  vi.mocked(api.addBoardMarker).mockImplementation(async () => BOARD_FIXTURE)
  vi.mocked(api.removeBoardMarker).mockImplementation(async () => BOARD_FIXTURE)
  vi.mocked(api.reorderBoardMarkers).mockImplementation(async () => BOARD_FIXTURE)
  vi.mocked(api.updateBoard).mockImplementation(async () => BOARD_FIXTURE)
})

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
    expect(undo).toEqual({
      markerId: 7,
      added: 1,
      addedVersion: 5,
      removed: null,
      removedVersion: null,
      removedOrder: null,
      removedWasCover: false,
      adminAccess: undefined,
    })
  })
  it('a Move removes the POINTER link from the source Board and captures order/cover', async () => {
    const source = {
      ...BOARD_FIXTURE,
      id: 2,
      version: 8,
      cover_marker_id: 7,
      markers: [{ ...MARKER_FIXTURE, id: 4 }, MARKER_FIXTURE, { ...MARKER_FIXTURE, id: 9 }],
    }
    vi.mocked(api.fetchBoard).mockImplementation(async (id) => (id === 2 ? source : BOARD_FIXTURE))
    vi.mocked(api.removeBoardMarker).mockResolvedValueOnce({ ...source, version: 9 })
    const { undo } = await savePointerToBoard(readOnlyStarred, 1, 2)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.fetchBoard).toHaveBeenCalledWith(2, undefined, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 8, undefined)
    expect(undo).toEqual({
      markerId: 7,
      added: 1,
      addedVersion: 5,
      removed: 2,
      removedVersion: 9,
      removedOrder: [4, 7, 9],
      removedWasCover: true,
      adminAccess: undefined,
    })
  })
  it('skips the source removal for an AUTHORITATIVE membership on the open Board', async () => {
    const { undo } = await savePointerToBoard(authoritativeStarred, 1, 2)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).not.toHaveBeenCalled()
    expect(undo.removed).toBeNull()
  })
  it('skips the source removal when the Marker is not on that Board', async () => {
    const { undo } = await savePointerToBoard(readOnlyStarred, 1, 3)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).not.toHaveBeenCalled()
    expect(undo.removed).toBeNull()
  })
})

describe('undoPointerSave', () => {
  it('replays the captured version for an add — no refetch', async () => {
    await undoPointerSave({
      markerId: 7,
      added: 1,
      addedVersion: 5,
      removed: null,
      removedVersion: null,
      removedOrder: null,
      removedWasCover: false,
    })
    expect(api.fetchBoard).not.toHaveBeenCalled()
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.addBoardMarker).not.toHaveBeenCalled()
  })
  it('re-adds the removed pointer then restores order and cover, chaining versions', async () => {
    vi.mocked(api.removeBoardMarker).mockResolvedValueOnce({
      ...BOARD_FIXTURE,
      id: 1,
      version: 11,
    })
    vi.mocked(api.addBoardMarker).mockResolvedValueOnce({ ...BOARD_FIXTURE, id: 2, version: 20 })
    vi.mocked(api.reorderBoardMarkers).mockResolvedValueOnce({
      ...BOARD_FIXTURE,
      id: 2,
      version: 21,
    })
    await undoPointerSave({
      markerId: 7,
      added: 1,
      addedVersion: 5,
      removed: 2,
      removedVersion: 9,
      removedOrder: [4, 7, 9],
      removedWasCover: true,
    })
    expect(api.fetchBoard).not.toHaveBeenCalled()
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 9, undefined)
    expect(api.reorderBoardMarkers).toHaveBeenCalledWith(
      2,
      {
        version: 20,
        items: [{ marker_id: 4 }, { marker_id: 7 }, { marker_id: 9 }],
      },
      undefined,
    )
    expect(api.updateBoard).toHaveBeenCalledWith(2, { cover_marker_id: 7, version: 21 }, undefined)
  })
  it('reuses the first leg’s returned version only when it hit the same Board', async () => {
    // Same-Board move undo: the removal response IS the source's version.
    vi.mocked(api.removeBoardMarker).mockResolvedValueOnce({
      ...BOARD_FIXTURE,
      id: 2,
      version: 12,
    })
    vi.mocked(api.addBoardMarker).mockResolvedValueOnce({ ...BOARD_FIXTURE, id: 2, version: 13 })
    await undoPointerSave({
      markerId: 7,
      added: 2,
      addedVersion: 5,
      removed: 2,
      removedVersion: 9,
      removedOrder: [4, 7, 9],
      removedWasCover: false,
    })
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 5, undefined)
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 12, undefined)
    expect(api.reorderBoardMarkers).toHaveBeenCalledWith(
      2,
      { version: 13, items: [{ marker_id: 4 }, { marker_id: 7 }, { marker_id: 9 }] },
      undefined,
    )
    expect(api.updateBoard).not.toHaveBeenCalled()
  })
  it('a 409 mid-chain surfaces instead of being swallowed', async () => {
    vi.mocked(api.reorderBoardMarkers).mockRejectedValueOnce(new Error('Board changed'))
    await expect(
      undoPointerSave({
        markerId: 7,
        added: 1,
        addedVersion: 5,
        removed: 2,
        removedVersion: 9,
        removedOrder: [4, 7, 9],
        removedWasCover: true,
      }),
    ).rejects.toThrow('Board changed')
    expect(api.updateBoard).not.toHaveBeenCalled()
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
    expect(undo).toMatchObject({ kind: 'pointer', markerId: 7, added: 1, removed: 2 })
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 5, undefined)
    expect(api.updateMarker).not.toHaveBeenCalled()
  })
})

describe('saveMarkersToBoard', () => {
  it('saves sequentially so each pointer add re-reads the target version', async () => {
    let version = 5
    vi.mocked(api.fetchBoard).mockImplementation(async () => ({
      ...BOARD_FIXTURE,
      version: version++,
    }))
    const second = { ...readOnlyStarred, id: 55 }
    const undos = await saveMarkersToBoard([readOnlyStarred, second], 1, null)
    expect(api.addBoardMarker).toHaveBeenNthCalledWith(1, 1, 7, 5, undefined)
    expect(api.addBoardMarker).toHaveBeenNthCalledWith(2, 1, 55, 6, undefined)
    expect(undos).toHaveLength(2)
    expect(undos.every((undo) => undo.kind === 'pointer')).toBe(true)
  })
})
