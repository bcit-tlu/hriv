import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/api'
import AllBoardsDialog from '../../src/components/AllBoardsDialog'
import { BOARD_GROUPS, BOARD_PROGRAMS, BOARD_USER } from '../../src/components/boardsFixtures'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../../src/components/markerFixtures'
import type { ApiBoardSummary } from '../../src/types'

vi.mock('../../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchBoard: vi.fn(),
  fetchMarker: vi.fn(),
  fetchMarkers: vi.fn(),
}))

const me = { user_id: BOARD_USER.id, program_id: null, name: 'Me', role: 'instructor' as const }
const morgan = { user_id: 77, program_id: null, name: 'Morgan', role: 'instructor' as const }
const board = (overrides: Partial<ApiBoardSummary>): ApiBoardSummary => ({
  ...BOARD_FIXTURE,
  owners: [morgan],
  ...overrides,
})
const BOARDS = [
  board({ id: 1, name: 'Histology week 3', visibility: 'public', marker_count: 12 }),
  board({ id: 2, name: 'Blood smear study', visibility: 'restricted', marker_count: 3 }),
  board({ id: 3, name: 'My own notes', visibility: 'private', marker_count: 7, owners: [me] }),
]

function renderDialog(overrides: Partial<Parameters<typeof AllBoardsDialog>[0]> = {}) {
  const props = {
    open: true,
    onClose: vi.fn(),
    boards: BOARDS,
    recent: [],
    loading: false,
    error: null,
    currentUser: BOARD_USER,
    onOpenBoard: vi.fn(),
    ...overrides,
  }
  render(<AllBoardsDialog {...props} />)
  return { props, dialog: screen.getByRole('dialog', { name: 'All Boards' }) }
}
const cards = (dialog: HTMLElement) => within(dialog).queryAllByTestId('board-card')
const filterBar = (dialog: HTMLElement) =>
  within(dialog).getByRole('region', { name: 'Filter All Boards' })
// Opens the facet popover, toggles the option, and dismisses the menu.
const facet = (
  dialog: HTMLElement,
  button: string,
  option: string,
  role: 'menuitemcheckbox' | 'menuitemradio' = 'menuitemcheckbox',
) => {
  fireEvent.click(within(filterBar(dialog)).getByRole('button', { name: button }))
  fireEvent.click(screen.getByRole(role, { name: option }))
  fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
}

describe('AllBoardsDialog (#1978)', () => {
  beforeEach(() => {
    vi.mocked(api.fetchMarkers).mockReset().mockResolvedValue([])
    localStorage.clear()
  })

  it('opens in Cards view with every Board as a card', () => {
    const { dialog } = renderDialog()
    expect(within(dialog).getByRole('button', { name: 'Cards view' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(cards(dialog)).toHaveLength(3)
    expect(within(dialog).queryByRole('table')).not.toBeInTheDocument()
  })

  it('filters by scope, owner and favourites, and clears them all', () => {
    const { dialog } = renderDialog({
      recent: [{ ...MARKER_FIXTURE, favourite: true, board_ids: [2] }],
    })
    facet(dialog, 'Scope', 'Public')
    expect(cards(dialog)).toHaveLength(1)
    expect(within(dialog).getByRole('heading', { name: 'Histology week 3' })).toBeVisible()
    facet(dialog, 'Scope', 'Public')

    facet(dialog, 'Favourite', 'Favourites only', 'menuitemradio')
    expect(cards(dialog)).toHaveLength(1)
    expect(within(dialog).getByRole('heading', { name: 'Blood smear study' })).toBeVisible()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear filters' }))
    expect(cards(dialog)).toHaveLength(3)
  })

  it('filters by title and shows "No matching Boards." when nothing matches', () => {
    const { dialog } = renderDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: /^Title/ }))
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter All Boards by title' }), {
      target: { value: 'smear' },
    })
    expect(cards(dialog)).toHaveLength(1)
    fireEvent.change(screen.getByRole('textbox', { name: 'Filter All Boards by title' }), {
      target: { value: 'zebrafish' },
    })
    expect(within(dialog).getByText('No matching Boards.')).toBeVisible()
  })

  it('opens a Board from a card and closes the dialog', () => {
    const { dialog, props } = renderDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Board: Blood smear study' }))
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onOpenBoard).toHaveBeenCalledWith(2)
  })

  it('switches to a sortable table with owners and opens a Board from its row', () => {
    const { dialog, props } = renderDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    const table = within(dialog).getByRole('table', { name: 'All Boards' })
    expect(cards(dialog)).toHaveLength(0)
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Name', 'Markers', 'Scope', 'Owners', 'Type', 'Updated'])
    const names = () =>
      within(table)
        .getAllByRole('row', { name: /^Open Board:/ })
        .map((el) => el.getAttribute('aria-label')!.replace('Open Board: ', ''))
    // Default sort: name ascending.
    expect(names()).toEqual(['Blood smear study', 'Histology week 3', 'My own notes'])
    fireEvent.click(within(table).getByRole('button', { name: 'Markers' }))
    expect(names()).toEqual(['Blood smear study', 'My own notes', 'Histology week 3'])
    fireEvent.click(within(table).getByRole('button', { name: 'Markers' }))
    expect(names()).toEqual(['Histology week 3', 'My own notes', 'Blood smear study'])
    expect(within(table).getAllByText('Morgan')).toHaveLength(2)

    // Plain-text name cell; the row opens the Board (product-decisions table convention).
    fireEvent.click(within(table).getByText('My own notes'))
    expect(props.onOpenBoard).toHaveBeenCalledWith(3)
  })

  it('renders scope text and a Type column, with opt-in metadata columns', async () => {
    const scoped = board({
      id: 4,
      name: 'Anatomy lab',
      visibility: 'restricted',
      description: 'Head & neck',
      program_ids: [1],
      group_ids: [1],
      owners: [{ user_id: 88, program_id: null, name: 'Pat', role: 'student' }, morgan],
    })
    const programOwned = board({
      id: 5,
      name: 'Course deck',
      owner_program_id: 2,
      owners: [{ user_id: null, program_id: 2, name: 'Engineering', role: null }],
    })
    const { dialog } = renderDialog({
      boards: [...BOARDS, scoped, programOwned],
      programs: BOARD_PROGRAMS,
      groups: BOARD_GROUPS,
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    const table = within(dialog).getByRole('table', { name: 'All Boards' })
    const row = (name: string) => within(table).getByRole('row', { name: `Open Board: ${name}` })

    // Scope renders the level text beside the cue icon.
    expect(within(row('Histology week 3')).getByText('Public')).toBeVisible()
    expect(within(row('Anatomy lab')).getByText('Restricted')).toBeVisible()
    expect(within(row('My own notes')).getByText('Private')).toBeVisible()
    // Type is on by default: strongest user-owner role; program-owned → Program.
    expect(within(row('Anatomy lab')).getByText('Instructor')).toBeVisible()
    expect(within(row('Course deck')).getByText('Program')).toBeVisible()

    // Description, programs, groups and created are opt-in via Choose columns.
    expect(within(table).queryByText('Head & neck')).not.toBeInTheDocument()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose columns' }))
    const picker = await screen.findByRole('dialog', { name: 'Choose columns' })
    for (const name of ['Description', 'Programs', 'Groups']) {
      fireEvent.click(within(picker).getByRole('checkbox', { name }))
    }
    fireEvent.click(within(picker).getByRole('button', { name: 'Done' }))
    const tableAfter = await within(dialog).findByRole('table', { name: 'All Boards' })
    const rowAfter = (name: string) =>
      within(tableAfter).getByRole('row', { name: `Open Board: ${name}` })
    expect(within(rowAfter('Anatomy lab')).getByText('Head & neck')).toBeVisible()
    expect(within(rowAfter('Anatomy lab')).getByText('Design')).toBeVisible()
    expect(within(rowAfter('Anatomy lab')).getByText('Studio A')).toBeVisible()
    expect(within(rowAfter('Histology week 3')).getAllByText('—')).not.toHaveLength(0)
  })

  it('tells Hidden Boards apart from Public ones in cues, the Hidden filter and Scope sort', () => {
    // A migrated formerly-Private curator Board: audience `public`, hide flag set.
    const answerKey = board({
      id: 4,
      name: 'Answer key',
      visibility: 'public',
      hidden: true,
      access_level: 'hidden',
    })
    const { dialog } = renderDialog({ boards: [...BOARDS, answerKey] })
    const answerCard = cards(dialog).find((el) => within(el).queryByText('Answer key'))!
    expect(within(answerCard).getByTestId('access-cue')).toHaveTextContent('Hidden')

    // Scope reads the stored audience; Hidden is its own filter (product-decisions).
    facet(dialog, 'Scope', 'Public')
    expect(cards(dialog)).toHaveLength(2)
    fireEvent.click(within(filterBar(dialog)).getByRole('button', { name: 'Hidden' }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Shown only' }))
    expect(cards(dialog)).toHaveLength(1)
    expect(within(dialog).getByRole('heading', { name: 'Histology week 3' })).toBeVisible()
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Hidden only' }))
    expect(cards(dialog)).toHaveLength(1)
    expect(within(dialog).getByRole('heading', { name: 'Answer key' })).toBeVisible()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear filters' }))

    // Scope sorts by the derived level: Private, Hidden, Restricted, Public.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    const table = within(dialog).getByRole('table', { name: 'All Boards' })
    fireEvent.click(within(table).getByRole('button', { name: 'Scope' }))
    expect(
      within(table)
        .getAllByRole('row', { name: /^Open Board:/ })
        .map((el) => el.getAttribute('aria-label')!.replace('Open Board: ', '')),
    ).toEqual(['My own notes', 'Answer key', 'Blood smear study', 'Histology week 3'])
    expect(within(table).getByRole('img', { name: 'Hidden' })).toBeInTheDocument()
  })

  it('applies the Hidden filter from the keyboard without closing the dialog', async () => {
    const user = userEvent.setup()
    const { dialog } = renderDialog({
      boards: [...BOARDS, board({ id: 4, name: 'Answer key', visibility: 'public', hidden: true })],
    })
    within(dialog).getByRole('button', { name: 'Hidden' }).focus()
    await user.keyboard('{Enter}')
    const option = await screen.findByRole('menuitemradio', { name: 'Hidden only' })
    await waitFor(() => expect(option).toHaveFocus())
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('menuitemradio', { name: 'Shown only' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(cards(dialog)).toHaveLength(3)
    await user.keyboard('{Escape}')
    expect(within(dialog).getByRole('button', { name: 'Hidden' })).toHaveFocus()
    expect(screen.getByRole('dialog', { name: 'All Boards' })).toBeInTheDocument()
  })

  it('passes the view-all opt-in to cover lookups only for elevated Boards (#1985)', async () => {
    renderDialog({ boardIsElevated: (row) => row.id === 1 })
    await waitFor(() => expect(api.fetchMarkers).toHaveBeenCalledTimes(BOARDS.length))
    const optIn = Object.fromEntries(
      vi
        .mocked(api.fetchMarkers)
        .mock.calls.map(([filters]) => [filters?.board_id, filters?.admin_access ?? false]),
    )
    expect(optIn).toEqual({ 1: true, 2: false, 3: false })
  })

  it('still opens a Board from the keyboard with the Name column hidden', async () => {
    const { dialog, props } = renderDialog()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Choose columns' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Name' }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    // The column dialog fades out before the table is reachable again.
    const table = await within(dialog).findByRole('table', { name: 'All Boards' })
    expect(within(table).queryByRole('columnheader', { name: 'Name' })).not.toBeInTheDocument()
    const row = within(table).getByRole('row', { name: 'Open Board: Blood smear study' })
    fireEvent.keyDown(row, { key: 'Enter' })
    expect(props.onOpenBoard).toHaveBeenCalledWith(2)
  })

  it('returns to the first page when a filter changes', () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      board({
        id: 100 + i,
        name: `Board ${String(i).padStart(2, '0')}`,
        visibility: i % 2 ? 'private' : 'public',
      }),
    )
    const { dialog } = renderDialog({ boards: many })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Go to next page' }))
    expect(within(dialog).getByText('26–50 of 60')).toBeVisible()
    // 30 public Boards still span two pages; the filtered list starts at its first.
    facet(dialog, 'Scope', 'Public')
    expect(within(dialog).getByText('1–25 of 30')).toBeVisible()
  })

  it('offers Choose columns only in Table view', () => {
    const { dialog } = renderDialog()
    // Kept in the bar (hidden) so its height doesn't change between views.
    const choose = within(dialog).getByText('Choose columns').closest('button')
    expect(choose).toHaveAttribute('aria-hidden', 'true')
    expect(choose).toHaveAttribute('tabindex', '-1')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    expect(within(dialog).getByRole('button', { name: 'Choose columns' })).toBeVisible()
  })

  it('shows the loading state', () => {
    const { dialog } = renderDialog({ loading: true })
    expect(within(dialog).getByRole('progressbar', { name: 'Loading all Boards' })).toBeVisible()
  })

  it('shows a read error instead of an empty list', () => {
    const { dialog } = renderDialog({ error: 'Boards are unavailable' })
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Boards are unavailable')
    expect(within(dialog).queryByText('No Boards available.')).not.toBeInTheDocument()
  })
})
