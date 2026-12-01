import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/api'
import BoardCard from '../../src/components/BoardCard'
import { BOARD_USER } from '../../src/components/boardsFixtures'
import { BOARD_FIXTURE } from '../../src/components/markerFixtures'

// Instructor viewer: sees the access cue on every non-Public Board (#1979).
const STAFF = BOARD_USER

vi.mock('../../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchBoard: vi.fn(),
  fetchMarker: vi.fn(),
  fetchMarkers: vi.fn(),
}))

describe('BoardCard (#1978)', () => {
  beforeEach(() => {
    vi.mocked(api.fetchMarkers).mockReset().mockResolvedValue([])
  })

  it('shows the name, Marker count and access cue, and opens on click', async () => {
    const onOpen = vi.fn()
    const board = { ...BOARD_FIXTURE, name: 'Histology week 3', marker_count: 12 }
    render(<BoardCard board={board} currentUser={STAFF} onOpen={onOpen} />)

    expect(screen.getByRole('heading', { name: 'Histology week 3' })).toBeInTheDocument()
    expect(screen.getByText('12 Markers')).toBeInTheDocument()
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Private')

    fireEvent.click(screen.getByRole('button', { name: 'Open Board: Histology week 3' }))
    expect(onOpen).toHaveBeenCalledWith(board)
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalled())
  })

  it('uses the singular for one Marker', async () => {
    render(
      <BoardCard
        board={{ ...BOARD_FIXTURE, marker_count: 1 }}
        currentUser={STAFF}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByText('1 Marker')).toBeInTheDocument()
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalled())
  })

  it('shows the summary cover full width without fetching members', () => {
    const { container } = render(
      <BoardCard
        board={{ ...BOARD_FIXTURE, cover_thumb: '/thumb/cover.jpg' }}
        currentUser={STAFF}
        onOpen={vi.fn()}
      />,
    )
    expect(container.querySelector('img')).toHaveAttribute('src', '/thumb/cover.jpg')
    expect(api.fetchMarkers).not.toHaveBeenCalled()
  })

  it('falls back to the filled Boards icon on a brand cover when there is no cover', () => {
    const { container } = render(
      <BoardCard
        board={{ ...BOARD_FIXTURE, cover_blank: true }}
        currentUser={STAFF}
        onOpen={vi.fn()}
      />,
    )
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('[data-testid="SpaceDashboardIcon"]')).not.toBeNull()
    // The outlined icon sits beside the title, like CategoryTile's folder.
    expect(container.querySelector('[data-testid="SpaceDashboardOutlinedIcon"]')).not.toBeNull()
  })

  it('shows the Restricted cue', async () => {
    render(
      <BoardCard
        board={{ ...BOARD_FIXTURE, visibility: 'restricted' }}
        currentUser={STAFF}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.getByTestId('access-cue')).toHaveTextContent('Restricted')
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalled())
  })

  it('shows no cue on a Public Board, or to a student who does not own it', async () => {
    const student = { ...BOARD_USER, id: 77, role: 'student' as const }
    const { rerender } = render(
      <BoardCard
        board={{ ...BOARD_FIXTURE, visibility: 'public' }}
        currentUser={STAFF}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
    rerender(<BoardCard board={BOARD_FIXTURE} currentUser={student} onOpen={vi.fn()} />)
    expect(screen.queryByTestId('access-cue')).not.toBeInTheDocument()
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalled())
  })

  it('renders a cover action outside the open-Board button, at the chosen heading level', async () => {
    const onOpen = vi.fn()
    const onCover = vi.fn()
    render(
      <BoardCard
        board={BOARD_FIXTURE}
        currentUser={STAFF}
        onOpen={onOpen}
        titleHeadingLevel="h2"
        coverAction={<button onClick={onCover}>Set cover</button>}
      />,
    )
    const open = screen.getByRole('button', { name: `Open Board: ${BOARD_FIXTURE.name}` })
    const cover = screen.getByRole('button', { name: 'Set cover' })
    // Not nested inside the action area: no interactive-in-interactive.
    expect(open).not.toContainElement(cover)
    fireEvent.click(cover)
    expect(onCover).toHaveBeenCalled()
    expect(onOpen).not.toHaveBeenCalled()
    expect(screen.getByRole('heading', { level: 2, name: BOARD_FIXTURE.name })).toBeInTheDocument()
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalled())
  })
})
