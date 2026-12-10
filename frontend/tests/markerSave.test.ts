import { beforeEach, describe, expect, it, vi } from 'vitest'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../src/components/markerFixtures'

vi.mock('../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/api')>()),
  addBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  favouriteMarker: vi.fn(async () => MARKER_FIXTURE),
  fetchBoard: vi.fn(async () => BOARD_FIXTURE),
  fetchMarker: vi.fn(async () => MARKER_FIXTURE),
  removeBoardMarker: vi.fn(async () => BOARD_FIXTURE),
  reorderBoardMarkers: vi.fn(async () => BOARD_FIXTURE),
  updateBoard: vi.fn(async () => BOARD_FIXTURE),
  updateMarker: vi.fn(async () => MARKER_FIXTURE),
}))
import * as api from '../src/api'
import {
  canMoveFromSource,
  captureFavouriteUndo,
  isPointerSave,
  saveMarkerOrPointer,
  saveMarkersToBoard,
  savePointerToBoard,
  undoFavouriteRemoval,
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

describe('canMoveFromSource', () => {
  it.each([
    ['editable Marker', editable, 2, true],
    ['pointer linked by pointer_board_ids', readOnlyStarred, 2, true],
    ['pointer linked authoritatively', authoritativeStarred, 2, false],
    ['pointer on another Board', readOnlyStarred, 3, false],
  ])('%s → %s', (_name, item, sourceId, expected) => {
    expect(canMoveFromSource(item, sourceId)).toBe(expected)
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
      removedWasCover: false,
      adminAccess: undefined,
    })
  })
  it('a Move removes the POINTER link from the source Board and captures the cover', async () => {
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
      removedWasCover: false,
    })
    expect(api.fetchBoard).not.toHaveBeenCalled()
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    expect(api.addBoardMarker).not.toHaveBeenCalled()
  })
  it('restores the SOURCE link before removing the destination, then re-pins the cover', async () => {
    vi.mocked(api.addBoardMarker).mockResolvedValueOnce({ ...BOARD_FIXTURE, id: 2, version: 20 })
    vi.mocked(api.removeBoardMarker).mockResolvedValueOnce({
      ...BOARD_FIXTURE,
      id: 1,
      version: 11,
    })
    await undoPointerSave({
      markerId: 7,
      added: 1,
      addedVersion: 5,
      removed: 2,
      removedVersion: 9,
      removedWasCover: true,
    })
    expect(api.fetchBoard).not.toHaveBeenCalled()
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 9, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(1, 7, 5, undefined)
    // Order matters: a stale source 409s harmlessly while the destination
    // link is still intact (#2066).
    expect(vi.mocked(api.addBoardMarker).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(api.removeBoardMarker).mock.invocationCallOrder[0],
    )
    // No order restore — a filtered reorder would push unseen members to the
    // end; the link returns at the end of the Board (#2066).
    expect(api.reorderBoardMarkers).not.toHaveBeenCalled()
    expect(api.updateBoard).toHaveBeenCalledWith(2, { cover_marker_id: 7, version: 20 }, undefined)
  })
  it('reuses the restore’s returned version only when it hit the same Board', async () => {
    // Same-Board edge: the restore response IS the destination's version,
    // and the removal's response bumps the version the cover re-pin needs.
    vi.mocked(api.addBoardMarker).mockResolvedValueOnce({ ...BOARD_FIXTURE, id: 2, version: 13 })
    vi.mocked(api.removeBoardMarker).mockResolvedValueOnce({
      ...BOARD_FIXTURE,
      id: 2,
      version: 14,
    })
    await undoPointerSave({
      markerId: 7,
      added: 2,
      addedVersion: 5,
      removed: 2,
      removedVersion: 9,
      removedWasCover: true,
    })
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 9, undefined)
    expect(api.removeBoardMarker).toHaveBeenCalledWith(2, 7, 13, undefined)
    expect(api.updateBoard).toHaveBeenCalledWith(2, { cover_marker_id: 7, version: 14 }, undefined)
  })
  it('a stale source 409s before the destination link is touched', async () => {
    vi.mocked(api.addBoardMarker).mockRejectedValueOnce(new Error('Board changed'))
    await expect(
      undoPointerSave({
        markerId: 7,
        added: 1,
        addedVersion: 5,
        removed: 2,
        removedVersion: 9,
        removedWasCover: false,
      }),
    ).rejects.toThrow('Board changed')
    expect(api.removeBoardMarker).not.toHaveBeenCalled()
  })
  it('a stale destination still surfaces after the source restore — the link sits on both Boards', async () => {
    vi.mocked(api.removeBoardMarker).mockRejectedValueOnce(new Error('Board changed'))
    await expect(
      undoPointerSave({
        markerId: 7,
        added: 1,
        addedVersion: 5,
        removed: 2,
        removedVersion: 9,
        removedWasCover: true,
      }),
    ).rejects.toThrow('Board changed')
    expect(api.addBoardMarker).toHaveBeenCalledWith(2, 7, 9, undefined)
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

describe('captureFavouriteUndo', () => {
  const alex = { id: 9 } as const
  const ownedBoard = { ...BOARD_FIXTURE, id: 1, cover_marker_id: 7 }
  const otherBoard = { ...BOARD_FIXTURE, id: 2, owners: [] }
  it('captures owned pointer links and cover pins for a non-owned unstar', () => {
    const item = {
      ...readOnlyStarred,
      owners: [{ user_id: 77, program_id: null, name: 'Morgan', role: 'instructor' as const }],
      pointer_board_ids: [1, 2],
    }
    const undo = captureFavouriteUndo(item, [ownedBoard, otherBoard], alex as never)
    expect(undo).toEqual({
      kind: 'favourite',
      markerId: 7,
      pointerBoardIds: [1],
      coverBoardIds: [1],
      adminAccess: undefined,
    })
  })
  it('returns null for owners, unstarred rows and elevated writes', () => {
    expect(captureFavouriteUndo(editable, [ownedBoard], alex as never)).toBeNull()
    expect(
      captureFavouriteUndo({ ...readOnlyStarred, favourite: false }, [ownedBoard], alex as never),
    ).toBeNull()
    expect(captureFavouriteUndo(readOnlyStarred, [ownedBoard], alex as never, true)).toBeNull()
  })
})

describe('undoFavouriteRemoval', () => {
  it('re-stars, restores missing links in order and re-pins covers', async () => {
    vi.mocked(api.favouriteMarker).mockResolvedValue({ ...readOnlyStarred, pointer_board_ids: [] })
    await undoFavouriteRemoval({
      kind: 'favourite',
      markerId: 7,
      pointerBoardIds: [1, 2],
      coverBoardIds: [1],
    })
    expect(api.favouriteMarker).toHaveBeenCalledWith(7, undefined)
    expect(api.addBoardMarker).toHaveBeenNthCalledWith(1, 1, 7, BOARD_FIXTURE.version, undefined)
    expect(api.addBoardMarker).toHaveBeenNthCalledWith(2, 2, 7, BOARD_FIXTURE.version, undefined)
    expect(api.updateBoard).toHaveBeenCalledWith(
      1,
      { cover_marker_id: 7, version: BOARD_FIXTURE.version },
      undefined,
    )
  })
  it('leaves a cover a co-owner pinned after the unstar', async () => {
    vi.mocked(api.favouriteMarker).mockResolvedValue({ ...readOnlyStarred, pointer_board_ids: [] })
    vi.mocked(api.fetchBoard).mockResolvedValue({ ...BOARD_FIXTURE, cover_marker_id: 42 })
    await undoFavouriteRemoval({
      kind: 'favourite',
      markerId: 7,
      pointerBoardIds: [1],
      coverBoardIds: [1],
    })
    // The link is restored but the newer cover is left alone.
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, BOARD_FIXTURE.version, undefined)
    expect(api.updateBoard).not.toHaveBeenCalled()
  })
  it('re-pins the cover when the prune left it empty', async () => {
    vi.mocked(api.favouriteMarker).mockResolvedValue({ ...readOnlyStarred, pointer_board_ids: [] })
    vi.mocked(api.fetchBoard).mockResolvedValue({ ...BOARD_FIXTURE, cover_marker_id: null })
    vi.mocked(api.addBoardMarker).mockResolvedValue({ ...BOARD_FIXTURE, version: 9 })
    await undoFavouriteRemoval({
      kind: 'favourite',
      markerId: 7,
      pointerBoardIds: [1],
      coverBoardIds: [1],
    })
    expect(api.updateBoard).toHaveBeenCalledWith(1, { cover_marker_id: 7, version: 9 }, undefined)
  })
  it('skips links a co-owner still holds and tolerates raced 422s', async () => {
    vi.mocked(api.favouriteMarker).mockResolvedValue(readOnlyStarred) // pointer_board_ids [2]
    vi.mocked(api.addBoardMarker)
      .mockReset()
      .mockRejectedValueOnce(new api.ApiError(422, 'dup'))
      .mockResolvedValue(BOARD_FIXTURE)
    await undoFavouriteRemoval({
      kind: 'favourite',
      markerId: 7,
      pointerBoardIds: [1, 2],
      coverBoardIds: [],
    })
    // Board 2's link survived (markerOnBoard) — only Board 1 is re-added.
    expect(api.addBoardMarker).toHaveBeenCalledTimes(1)
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 7, BOARD_FIXTURE.version, undefined)
  })
})
