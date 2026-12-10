import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/api'
import { ApiError } from '../../src/api'
import { AuthContext } from '../../src/authContextValue'
import BoardDialog from '../../src/components/BoardDialog'
import { BOARD_AUTH, BOARDS_FIXTURES, BOARD_USER } from '../../src/components/boardsFixtures'
import type { DragEndEvent, DragDropProvider } from '@dnd-kit/react'

const drag = vi.hoisted(() => ({ end: null as ((event: DragEndEvent) => void) | null }))
vi.mock('@dnd-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react')>()
  return {
    ...actual,
    DragDropProvider: (props: React.ComponentProps<typeof DragDropProvider>) => {
      drag.end = props.onDragEnd as (event: DragEndEvent) => void
      return <actual.DragDropProvider {...props} />
    },
  }
})

vi.mock('../../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchBoard: vi.fn(),
  fetchBoards: vi.fn(),
  fetchMarker: vi.fn(),
  fetchPrograms: vi.fn(),
  fetchGroups: vi.fn(),
  addBoardMarker: vi.fn(),
  favouriteMarker: vi.fn(),
  updateBoard: vi.fn(),
  removeBoardMarker: vi.fn(),
  setMarkerFavourite: vi.fn(),
  updateMarker: vi.fn(),
  deleteMarker: vi.fn(),
  reorderBoardMarkers: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.fetchBoard).mockImplementation(
    async (id) => BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0],
  )
  vi.mocked(api.fetchBoards).mockResolvedValue(BOARDS_FIXTURES)
  vi.mocked(api.fetchMarker).mockResolvedValue(BOARDS_FIXTURES[0].markers[0])
  vi.mocked(api.fetchPrograms).mockResolvedValue([])
  vi.mocked(api.fetchGroups).mockResolvedValue([])
  vi.mocked(api.setMarkerFavourite).mockResolvedValue(BOARDS_FIXTURES[0].markers[0])
  vi.mocked(api.favouriteMarker).mockResolvedValue(BOARDS_FIXTURES[0].markers[0])
  vi.mocked(api.addBoardMarker).mockResolvedValue(BOARDS_FIXTURES[0])
  vi.mocked(api.updateBoard).mockResolvedValue(BOARDS_FIXTURES[0])
  vi.mocked(api.updateMarker).mockResolvedValue(BOARDS_FIXTURES[0].markers[0])
  vi.mocked(api.deleteMarker).mockResolvedValue(undefined)
  vi.mocked(api.reorderBoardMarkers).mockResolvedValue(BOARDS_FIXTURES[0])
})

function setup(boardId: number | null = 1, props: Partial<Parameters<typeof BoardDialog>[0]> = {}) {
  const onOpenMarker = vi.fn()
  const onManage = vi.fn()
  const onClose = vi.fn()
  render(
    <AuthContext.Provider value={BOARD_AUTH}>
      <BoardDialog
        boardId={boardId}
        currentUser={BOARD_USER}
        onClose={onClose}
        onOpenMarker={onOpenMarker}
        onManage={onManage}
        {...props}
      />
    </AuthContext.Provider>,
  )
  return { onOpenMarker, onManage, onClose }
}

describe('BoardDialog', () => {
  it('shows the Board heading, scope, description and marker tiles', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    expect(screen.getByText('(6 markers)')).toBeInTheDocument()
    expect(
      screen.getByText('Details worth a second look — our studio inspiration board.'),
    ).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Board scope and owners' })).toHaveTextContent(
      'Managed by Alex',
    )
    expect(screen.getAllByRole('button', { name: /^Open Marker: / })).toHaveLength(6)
    expect(screen.getByRole('button', { name: 'Open Boards & Markers' })).toBeInTheDocument()
  })

  it('stays closed without a Board id', () => {
    setup(null)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(api.fetchBoard).not.toHaveBeenCalled()
  })

  it('reports marker picks through onOpenMarker', async () => {
    const { onOpenMarker } = setup()
    fireEvent.click(await screen.findByRole('button', { name: 'Open Marker: Stone columns' }))
    expect(onOpenMarker).toHaveBeenCalledWith(
      expect.objectContaining({ id: 8, title: 'Stone columns' }),
    )
  })

  it('routes the manage link to the Boards & Markers page', async () => {
    const { onManage } = setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Open Boards & Markers' }))
    expect(onManage).toHaveBeenCalledWith(2)
  })

  it('closes via the header button and hides management controls for read-only Boards', async () => {
    const { onClose } = setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    // A Board the user cannot edit hides Edit/owners affordances.
    expect(screen.queryByRole('button', { name: 'Edit Board' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Manage owners' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Close Board' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('opens the shared BoardEditDialog from the header pencil', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Board' }))
    expect(await screen.findByRole('dialog', { name: 'Edit Board' })).toBeInTheDocument()
  })

  it('opens the shared MarkerFormDialog from a marker pencil', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Marker: Rose window' }))
    expect(await screen.findByRole('dialog')).toBeInTheDocument()
    await waitFor(() => expect(api.fetchBoards).toHaveBeenCalled())
  })

  it('stacks a nested Board dialog from a Saved to link, while the current Board stays plain', async () => {
    // Rose window saved to Boards 1 and 3: its own Board (1) is the host
    // and stays plain; Board 3 links to a nested stacked dialog.
    vi.mocked(api.fetchBoard).mockImplementation(async (id) => {
      if (id === 1)
        return {
          ...BOARDS_FIXTURES[0],
          markers: BOARDS_FIXTURES[0].markers.map((m, i) =>
            i === 0 ? { ...m, board_ids: [1, 3] } : m,
          ),
        }
      return BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0]
    })
    vi.mocked(api.fetchMarker).mockResolvedValue({
      ...BOARDS_FIXTURES[0].markers[0],
      board_ids: [1, 3],
    })
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Marker: Rose window' }))
    const editor = await screen.findByRole('dialog', { name: 'Edit Marker' })
    const savedTo = within(editor).getByRole('region', { name: 'Saved to' })
    // The current Board's own name never renders as a link.
    expect(
      within(savedTo).queryByRole('button', { name: 'Open Board: Architecture inspiration' }),
    ).not.toBeInTheDocument()
    expect(within(savedTo).getByText('Architecture inspiration')).toBeInTheDocument()
    fireEvent.click(
      await within(savedTo).findByRole('button', { name: 'Open Board: Next studio project' }),
    )
    await screen.findByRole('heading', { name: 'Next studio project Board' })
    // The editor is still mounted underneath, and the stacked dialog
    // announces its own Board — not the host's (unique title ids).
    expect(editor).toBeInTheDocument()
    expect(screen.getByRole('dialog', { name: 'Next studio project Board' })).toBeInTheDocument()
  })

  it('unwinds the nested stack when a marker or Manage navigates away', async () => {
    vi.mocked(api.fetchBoard).mockImplementation(async (id) => {
      if (id === 1)
        return {
          ...BOARDS_FIXTURES[0],
          markers: BOARDS_FIXTURES[0].markers.map((m, i) =>
            i === 0 ? { ...m, board_ids: [1, 3] } : m,
          ),
        }
      if (id === 3)
        return {
          ...BOARDS_FIXTURES.find((b) => b.id === 3)!,
          markers: [BOARDS_FIXTURES[0].markers[1]],
          marker_count: 1,
        }
      return BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0]
    })
    vi.mocked(api.fetchMarker).mockResolvedValue({
      ...BOARDS_FIXTURES[0].markers[0],
      board_ids: [1, 3],
    })
    const { onOpenMarker, onManage } = setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Marker: Rose window' }))
    const editor = await screen.findByRole('dialog', { name: 'Edit Marker' })
    fireEvent.click(
      await within(within(editor).getByRole('region', { name: 'Saved to' })).findByRole('button', {
        name: 'Open Board: Next studio project',
      }),
    )
    const nested = await screen.findByRole('dialog', { name: 'Next studio project Board' })
    // Empty Board — Manage navigates away, closing the nested dialog.
    fireEvent.click(within(nested).getByRole('button', { name: 'Open Boards & Markers' }))
    expect(onManage).toHaveBeenCalledWith(3)
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Next studio project Board' }),
      ).not.toBeInTheDocument(),
    )
    // Re-open and pick a marker tile inside the nested Board — same unwind.
    fireEvent.click(
      await within(
        within(screen.getByRole('dialog', { name: 'Edit Marker' })).getByRole('region', {
          name: 'Saved to',
        }),
      ).findByRole('button', { name: 'Open Board: Next studio project' }),
    )
    const reopened = await screen.findByRole('dialog', { name: 'Next studio project Board' })
    fireEvent.click(within(reopened).getByRole('button', { name: 'Open Marker: Stone columns' }))
    expect(onOpenMarker).toHaveBeenCalledWith(expect.objectContaining({ title: 'Stone columns' }))
    await waitFor(() =>
      expect(
        screen.queryByRole('dialog', { name: 'Next studio project Board' }),
      ).not.toBeInTheDocument(),
    )
  })

  it('fetches with admin_access when elevated', async () => {
    setup(1, { adminAccess: true })
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    expect(api.fetchBoard).toHaveBeenCalledWith(1, undefined, true)
  })

  it('keeps elevated Boards out of the bulk-move picker and saves with admin access', async () => {
    // An opted-in admin sees a co-owned Private Board in fetchBoards, but
    // it must not be offered as a destination (#1985); the save itself
    // still carries admin_access for the source reads.
    const privateBoard = {
      ...BOARDS_FIXTURES[0],
      id: 8,
      name: 'Dean private studies',
      owners: [{ user_id: 77, program_id: null, name: 'Morgan', role: 'instructor' as const }],
    }
    vi.mocked(api.fetchBoards).mockResolvedValue([...BOARDS_FIXTURES, privateBoard])
    setup(1, { adminAccess: true })
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }))
    fireEvent.click(screen.getAllByRole('checkbox', { name: /^Select / })[0])
    const toolbar = screen.getByRole('toolbar', { name: 'Selected Markers' })
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Move to Board' }))
    const picker = await screen.findByRole('dialog', { name: 'Save “Rose window” to…' })
    const destination = await within(picker).findByRole('combobox', {
      name: 'Destination Board',
    })
    fireEvent.mouseDown(destination)
    const listbox = await screen.findByRole('listbox')
    expect(within(listbox).queryByText('Dean private studies')).not.toBeInTheDocument()
    fireEvent.keyDown(listbox, { key: 'Escape' })
    fireEvent.click(within(picker).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(api.updateMarker).toHaveBeenCalledWith(7, expect.anything(), true))
  })

  it('shows an existing Private membership but hides unrelated Private destinations for an admin', async () => {
    // boardIsElevated keeps an existing elevated membership visible under
    // Saved to while the destination picker skips other Private Boards.
    const privateMember = {
      ...BOARDS_FIXTURES[0],
      id: 8,
      name: 'Dean private studies',
      owners: [{ user_id: 77, program_id: null, name: 'Morgan', role: 'instructor' as const }],
    }
    const privateOther = {
      ...privateMember,
      id: 9,
      name: 'Provost private notes',
    }
    vi.mocked(api.fetchBoards).mockResolvedValue([...BOARDS_FIXTURES, privateMember, privateOther])
    const baseBoard = BOARDS_FIXTURES.find((b) => b.id === 1)!
    vi.mocked(api.fetchBoard).mockImplementation(async (id) => {
      if (id === 1)
        return {
          ...baseBoard,
          markers: baseBoard.markers.map((m, i) => (i === 0 ? { ...m, board_ids: [1, 8] } : m)),
        }
      if (id === 8) return privateMember
      return BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0]
    })
    vi.mocked(api.fetchMarker).mockResolvedValue({
      ...BOARDS_FIXTURES[0].markers[0],
      board_ids: [1, 8],
    })
    setup(1, { adminAccess: true })
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Edit Marker: Rose window' }))
    const editor = await screen.findByRole('dialog', { name: 'Edit Marker' })
    const savedTo = within(editor).getByRole('region', { name: 'Saved to' })
    // The existing Private membership still renders under Saved to.
    expect(await within(savedTo).findByText('Dean private studies')).toBeInTheDocument()
    fireEvent.click(within(savedTo).getByRole('button', { name: 'Save to another Board' }))
    const picker = await screen.findByRole('dialog', { name: 'Save to' })
    // The unrelated Private Board is not offered; an owned one is.
    expect(within(picker).queryByText('Provost private notes')).not.toBeInTheDocument()
    expect(within(picker).getByText('Next studio project')).toBeInTheDocument()
  })

  it('offers Favourite removed Undo that re-stars, re-links and re-covers', async () => {
    // Board 2's read-only marker, starred by Alex, with a pointer link on
    // Alex's own Board 1 that also pins it as cover.
    const sharedFixture = BOARDS_FIXTURES.find((b) => b.id === 2)!
    const item = {
      ...sharedFixture.markers[0],
      favourite: true,
      pointer_board_ids: [1],
    }
    vi.mocked(api.fetchBoard).mockImplementation(async (id) => {
      if (id === 2) return { ...sharedFixture, markers: [item] }
      return BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0]
    })
    vi.mocked(api.fetchBoards).mockResolvedValue([
      { ...BOARDS_FIXTURES[0], cover_marker_id: 90 },
      ...BOARDS_FIXTURES.slice(1),
    ])
    vi.mocked(api.setMarkerFavourite).mockResolvedValue({ ...item, favourite: false })
    // The re-starred Marker comes back with its pointer links pruned.
    vi.mocked(api.favouriteMarker).mockResolvedValue({ ...item, pointer_board_ids: [] })
    setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Favourite Morgan’s shared view' }))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Favourite removed')
    fireEvent.click(within(alert).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(api.favouriteMarker).toHaveBeenCalledWith(90, false))
    expect(api.addBoardMarker).toHaveBeenCalledWith(1, 90, expect.any(Number), false)
    expect(api.updateBoard).toHaveBeenCalledWith(
      1,
      { cover_marker_id: 90, version: expect.any(Number) },
      false,
    )
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
  })

  it('toggles a marker favourite, reloads the Board and reports the change', async () => {
    const onChanged = vi.fn()
    setup(1, { onChanged })
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Favourite Stone columns' }))
    await waitFor(() =>
      expect(api.setMarkerFavourite).toHaveBeenCalledWith(
        expect.objectContaining({ id: 8 }),
        true,
        false,
      ),
    )
    await waitFor(() => expect(api.fetchBoard).toHaveBeenCalledTimes(2))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('stars a read-only marker through the per-user favourite endpoint', async () => {
    setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Favourite Morgan’s shared view' }))
    await waitFor(() =>
      expect(api.setMarkerFavourite).toHaveBeenCalledWith(
        expect.objectContaining({ id: 90 }),
        false,
        false,
      ),
    )
    expect(api.updateMarker).not.toHaveBeenCalled()
  })

  it('clears a 409 block only after a successful reload', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    vi.mocked(api.setMarkerFavourite).mockRejectedValueOnce(new ApiError(409, 'version conflict'))
    fireEvent.click(screen.getByRole('button', { name: 'Favourite Stone columns' }))
    await screen.findByRole('alert')
    expect(screen.getByRole('button', { name: 'Favourite Stone columns' })).toBeDisabled()
    // A failed reload keeps the block in place.
    vi.mocked(api.fetchBoard).mockRejectedValueOnce(new Error('still offline'))
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
    await waitFor(() => expect(api.fetchBoard).toHaveBeenCalledTimes(2))
    expect(screen.getByRole('alert')).toBeInTheDocument()
    // A successful fetch clears the error and re-enables the actions.
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Favourite Stone columns' })).toBeEnabled()
  })

  it('surfaces load failures with a reload action', async () => {
    vi.mocked(api.fetchBoard).mockRejectedValue(new Error('offline'))
    setup()
    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load Board.')
    vi.mocked(api.fetchBoard).mockImplementation(
      async (id) => BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0],
    )
    fireEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
  })

  it('multi-selects markers for bulk favourite, move and delete', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }))
    const checks = screen.getAllByRole('checkbox', { name: /^Select / })
    expect(checks).toHaveLength(6)
    fireEvent.click(checks[0])
    fireEvent.click(checks[1])
    const toolbar = screen.getByRole('toolbar', { name: 'Selected Markers' })
    expect(toolbar).toHaveTextContent('2 selected')
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Favourite' }))
    await waitFor(() => expect(api.setMarkerFavourite).toHaveBeenCalledTimes(2))
    expect(api.setMarkerFavourite).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7 }),
      true,
      false,
    )
    // The bulk Move picker lazy-loads destination Boards.
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Move to Board' }))
    const picker = await screen.findByRole('dialog', { name: 'Save 2 Markers to…' })
    await waitFor(() => expect(api.fetchBoards).toHaveBeenCalled())
    // Destinations arrive after the picker mounts — the first eligible Board
    // still preselects, fetches its detail, and enables Save.
    await waitFor(() => expect(api.fetchBoard).toHaveBeenCalledWith(3))
    const destination = await within(picker).findByRole('combobox', {
      name: 'Destination Board',
    })
    expect(destination).toHaveTextContent('Next studio project')
    expect(within(picker).getByRole('button', { name: 'Save' })).toBeEnabled()
    fireEvent.click(within(picker).getByRole('button', { name: 'Cancel' }))
    // Delete asks before acting on the picked rows.
    fireEvent.click(within(toolbar).getByRole('button', { name: 'Delete' }))
    const confirm = await screen.findByRole('dialog', { name: 'Delete 2 Markers?' })
    fireEvent.click(within(confirm).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(api.deleteMarker).toHaveBeenCalledTimes(2))
    // Cancelling selection mode drops the picks (the confirm dialog's exit
    // transition briefly aria-hides the Board dialog — wait it out).
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel selection' }))
    await waitFor(() =>
      expect(screen.queryByRole('checkbox', { name: /^Select / })).not.toBeInTheDocument(),
    )
  })

  it('enables bulk star and pointer saves on a read-only starred marker', async () => {
    // The shared view is read-only but favourited (#2066): the per-user star
    // and a pointer save onto an owned Board are both available; Delete
    // still tracks marker permissions.
    setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    fireEvent.click(screen.getByRole('button', { name: 'Multi-select' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Morgan’s shared view' }))
    const toolbar = screen.getByRole('toolbar', { name: 'Selected Markers' })
    expect(within(toolbar).getByRole('button', { name: 'Unfavourite' })).toBeEnabled()
    expect(within(toolbar).getByRole('button', { name: 'Move to Board' })).toBeEnabled()
    expect(within(toolbar).getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('reorders members, shows Order saved, and undoes the reorder', async () => {
    const onChanged = vi.fn()
    vi.mocked(api.reorderBoardMarkers).mockResolvedValueOnce({
      ...BOARDS_FIXTURES[0],
      version: BOARDS_FIXTURES[0].version + 1,
    })
    setup(1, { onChanged })
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    drag.end?.({
      canceled: false,
      operation: {
        source: { id: 'item:7', type: 'board-member' },
        target: { id: 'item:9' },
      },
    } as unknown as DragEndEvent)
    await waitFor(() =>
      expect(api.reorderBoardMarkers).toHaveBeenCalledWith(
        1,
        {
          version: BOARDS_FIXTURES[0].version,
          items: [8, 9, 7, 10, 11, 12].map((marker_id) => ({ marker_id })),
        },
        false,
      ),
    )
    expect(await screen.findByText('Order saved')).toBeVisible()
    expect(onChanged).toHaveBeenCalled()
    // The snackbar portals outside the aria-modal dialog — match by text.
    fireEvent.click(screen.getByText('Undo'))
    await waitFor(() =>
      expect(api.reorderBoardMarkers).toHaveBeenCalledWith(
        1,
        {
          version: BOARDS_FIXTURES[0].version + 1,
          items: [7, 8, 9, 10, 11, 12].map((marker_id) => ({ marker_id })),
        },
        false,
      ),
    )
    await waitFor(() => expect(screen.queryByText('Order saved')).not.toBeInTheDocument())
  })

  it('explains rejected reorder in a read-only Board without writing', async () => {
    setup(2)
    await screen.findByRole('heading', { name: 'Shared discoveries Board' })
    drag.end?.({
      canceled: false,
      operation: {
        source: { id: 'item:90', type: 'board-member' },
        target: { id: 'item:91' },
      },
    } as unknown as DragEndEvent)
    expect(await screen.findByText("You can't reorder Markers in Shared discoveries")).toBeVisible()
    expect(api.reorderBoardMarkers).not.toHaveBeenCalled()
  })

  it('makes no request when a member drops back in its original slot', async () => {
    setup()
    await screen.findByRole('heading', { name: 'Architecture inspiration Board' })
    drag.end?.({
      canceled: false,
      operation: {
        source: { id: 'item:7', type: 'board-member' },
        target: { id: 'item:7' },
      },
    } as unknown as DragEndEvent)
    expect(api.reorderBoardMarkers).not.toHaveBeenCalled()
    expect(screen.queryByText('Order saved')).not.toBeInTheDocument()
  })

  it('renders an empty Board without markers', async () => {
    setup(3)
    await screen.findByRole('heading', { name: 'Next studio project Board' })
    expect(
      screen.getByText(
        'No Markers yet. Markers save specific points of interest on images. Add a marker from an image.',
      ),
    ).toBeInTheDocument()
    expect(screen.getByText('(0 markers)')).toBeInTheDocument()
  })
})
