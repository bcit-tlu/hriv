import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { AuthContext } from '../authContextValue'
import BoardsPage from './BoardsPage'
import {
  BOARD_AUTH,
  BOARD_DISCOVERY_FIXTURES,
  BOARDS_FIXTURES,
  BOARD_GROUPS,
  BOARD_PROGRAMS,
  BOARD_USER,
  installBoardsFetch,
} from './boardsFixtures'

const writes = fn()
// Opens the All Boards dialog's Show facet, toggles the option, and dismisses
// the menu (facet popovers render inside the dialog — disablePortal).
const showFacet = async (dialog: HTMLElement, option: string) => {
  const bar = within(dialog).getByRole('region', { name: 'Filter All Boards' })
  await userEvent.click(within(bar).getByRole('button', { name: 'Show' }))
  await userEvent.click(within(dialog).getByRole('menuitemcheckbox', { name: option }))
  await userEvent.keyboard('{Escape}')
}
function Example({
  initialBoardId = null,
  state = 'ready',
  role = BOARD_USER.role,
}: {
  initialBoardId?: number | null
  state?: 'ready' | 'empty' | 'error'
  readOnlyOwned?: boolean
  role?: typeof BOARD_USER.role
  discoveryFixtures?: boolean
}) {
  const [selection, setSelection] = useState<{ boardId: number | null }>({
    boardId: initialBoardId,
  })
  const currentUser = { ...BOARD_USER, role }
  return (
    <AuthContext.Provider value={{ ...BOARD_AUTH, currentUser }}>
      <BoardsPage
        key={state}
        enabled
        currentUser={currentUser}
        programs={BOARD_PROGRAMS}
        groups={BOARD_GROUPS}
        {...selection}
        onSelectBoard={(boardId) => setSelection({ boardId })}
        onOpenMarker={fn()}
      />
    </AuthContext.Provider>
  )
}
const meta = {
  title: 'Components/BoardsPage',
  component: Example,
  parameters: {
    layout: 'fullscreen',
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  beforeEach: ({ args }) => {
    writes.mockClear()
    return installBoardsFetch(
      args.state,
      writes,
      args.readOnlyOwned
        ? [
            BOARDS_FIXTURES[0],
            {
              ...BOARDS_FIXTURES[1],
              owners: [],
              owner_program_id: 1,
              sort_order: 1,
              permissions: { ...BOARDS_FIXTURES[1].permissions, can_edit: false },
            },
            { ...BOARDS_FIXTURES[0], id: 4, name: 'Another editable Board', sort_order: 2 },
          ]
        : args.discoveryFixtures
          ? BOARD_DISCOVERY_FIXTURES.filter(
              (board) =>
                args.role !== 'student' ||
                board.visibility !== 'private' ||
                board.owners.some((owner) => owner.user_id === BOARD_USER.id),
            )
          : BOARDS_FIXTURES,
    )
  },
} satisfies Meta<typeof Example>
export default meta
type Story = StoryObj<typeof meta>
export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      await canvas.findByRole('heading', { name: 'Boards and Markers', level: 1 }),
    ).toBeVisible()
    await expect(
      await canvas.findByRole('button', { name: 'Open Board: Architecture inspiration' }),
    ).toBeVisible()
    // The virtual Favourites tile matches the Board tiles' outer Card
    // dimensions exactly (operator ruling 2026-12-08, #2066).
    const favouritesCard = canvas.getByTestId('favourites-board-card')
    const boardCardEl = canvas
      .getByRole('group', { name: 'Architecture inspiration' })
      .querySelector<HTMLElement>('.MuiCard-root')!
    const favouritesRect = favouritesCard.getBoundingClientRect()
    const boardRect = boardCardEl.getBoundingClientRect()
    await expect(Math.abs(favouritesRect.width - boardRect.width)).toBeLessThanOrEqual(1)
    await expect(Math.abs(favouritesRect.height - boardRect.height)).toBeLessThanOrEqual(1)
    await expect(
      await canvas.findByRole('button', { name: 'Open Marker: Rose window' }),
    ).toBeVisible()
    const card = canvas
      .getByRole('button', { name: 'Open Marker: Rose window' })
      .closest<HTMLElement>('[data-testid="marker-card"]')!
    await expect(card.getBoundingClientRect().width).toBe(234)
    await expect(
      within(card).getByRole('button', { name: 'Favourite Rose window' }).querySelector('svg'),
    ).toHaveStyle({ color: 'rgb(21, 101, 192)' })
    await expect(card.querySelector('img')!.getBoundingClientRect().height).toBe(96)
    await expect(
      canvas
        .getAllByRole('button', { name: /^Open Marker:/ })
        .map((el) => el.getAttribute('aria-label')?.replace('Open Marker: ', '')),
    ).toEqual([
      'Rose window',
      'Stone columns',
      'Tracery details',
      'The arcade',
      'A study in geometry',
      'Light through glass',
      // Starred markers surface in My markers even when someone else owns
      // them (#2066) — Morgan's favourited shared view.
      'Morgan’s shared view',
    ])
  },
}
export const Table: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Open Marker: Rose window' })
    await userEvent.click(canvas.getByRole('button', { name: 'Table view' }))
    await expect(canvas.getByRole('table', { name: 'Markers' })).toBeVisible()
    await expect(
      canvas.getByRole('button', { name: 'Favourite Rose window' }).querySelector('svg'),
    ).toHaveStyle({ color: 'rgb(21, 101, 192)' })
    await expect(canvas.getByRole('columnheader', { name: 'Boards' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Choose columns' })).toBeVisible()
  },
}
export const SelectedBoard: Story = {
  args: { initialBoardId: 1 },
  beforeEach: () =>
    installBoardsFetch(
      'ready',
      undefined,
      BOARDS_FIXTURES.map((row) =>
        row.id === 1 ? { ...row, permissions: { ...row.permissions, can_transfer: true } } : row,
      ),
    ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const dialog = await canvas.findByRole('dialog', { name: 'Architecture inspiration Board' })
    await waitFor(() => expect(dialog).toBeVisible())
    const metadata = within(dialog).getByRole('group', { name: 'Board scope and owners' })
    await expect(within(metadata).getByTestId('access-cue')).toHaveTextContent('Private')
    await expect(within(metadata).getByText(/Managed by/)).toHaveTextContent('Managed by Alex')
    await expect(within(metadata).getByRole('button', { name: 'Manage owners' })).toBeVisible()
    await expect(
      within(dialog).queryByRole('button', { name: 'Board options' }),
    ).not.toBeInTheDocument()
    await expect(within(dialog).getByRole('button', { name: 'Create Collection' })).toHaveClass(
      'MuiButton-outlined',
    )
    const title = within(dialog).getByRole('heading', { name: 'Architecture inspiration Board' })
    const count = within(dialog).getByText('(6 markers)')
    await expect(parseFloat(getComputedStyle(title).fontSize)).toBeGreaterThan(
      parseFloat(getComputedStyle(count).fontSize),
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Marker: Rose window' }),
      ).toBeVisible(),
    )
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Marker: Light through glass' }),
      ).toBeVisible(),
    )
  },
}
export const SelectedBoardEdit: Story = {
  ...SelectedBoard,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const board = await canvas.findByRole('dialog', { name: 'Architecture inspiration Board' })
    await userEvent.click(within(board).getByRole('button', { name: 'Edit Board' }))
    const edit = await canvas.findByRole('dialog', { name: 'Edit Board' })
    await waitFor(() =>
      expect(within(edit).getByRole('button', { name: 'Delete Board' })).toBeVisible(),
    )
    await expect(within(edit).getByRole('button', { name: 'Save Board' })).toBeVisible()
  },
}
export const NewlyCreatedBoard: Story = {
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByRole('button', { name: 'New Board' }))
    await userEvent.type(canvas.getByRole('textbox', { name: 'Name' }), 'Fresh study')
    await userEvent.click(canvas.getByRole('button', { name: 'Save Board' }))
    const dialog = await canvas.findByRole('dialog', { name: 'Fresh study Board' })
    await expect(
      within(dialog).getByRole('group', { name: 'Board scope and owners' }),
    ).toHaveTextContent('Managed by Alex')
    await expect(within(dialog).getByRole('button', { name: 'Create Collection' })).toBeDisabled()
  },
}
export const Favourites: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Open Marker: Rose window' })
    await userEvent.click(canvas.getByRole('button', { name: 'Filter' }))
    const filters = canvas.getByRole('region', { name: 'Filter Boards and Markers' })
    await userEvent.click(within(filters).getByRole('button', { name: 'Favourite' }))
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('menuitemradio', { name: 'Favourites only' }))
    await expect(within(filters).getByText('Favourites')).toBeVisible()
    await expect(
      canvas.queryByRole('button', { name: 'Open Marker: Stone columns' }),
    ).not.toBeInTheDocument()
  },
}
export const ScopeFilter: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('button', { name: 'Open Board: Architecture inspiration' })
    await userEvent.click(canvas.getByRole('button', { name: 'Filter' }))
    const filters = canvas.getByRole('region', { name: 'Filter Boards and Markers' })
    await userEvent.click(within(filters).getByRole('button', { name: 'Scope' }))
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('menuitemcheckbox', { name: 'Private' }))
    await expect(within(filters).getByText('Private')).toBeVisible()
    await expect(
      canvas.queryByRole('button', { name: 'Open Board: Shared discoveries' }),
    ).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Open Marker: Rose window' })).toBeVisible()
  },
}
export const PublicSharedBoards: Story = {
  args: { role: 'admin', discoveryFixtures: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(
      canvas.queryByRole('button', { name: 'Public & shared Boards' }),
    ).not.toBeInTheDocument()
    await userEvent.click(await canvas.findByRole('button', { name: 'All Boards' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'All Boards',
    })
    await showFacet(dialog, 'Public & Shared')
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Board: Shared discoveries' }),
      ).toBeVisible(),
    )
    // Category/Collection-style Board cards (#1978): count + scope chip, no owner line.
    await expect(within(dialog).getByTestId('all-boards-grid')).toBeVisible()
    await expect(within(dialog).queryByText(/^Managed by/)).not.toBeInTheDocument()
    await expect(
      within(dialog).queryByRole('button', { name: 'Open Board: Morgan’s private studies' }),
    ).not.toBeInTheDocument()
  },
}
export const StudentDiscovery: Story = {
  args: { role: 'student', discoveryFixtures: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Epic #1975 §7: All Boards is a discovery surface for every role —
    // the server withholds what the student may not see (the fetch mock
    // drops Morgan's private Board).
    await userEvent.click(await canvas.findByRole('button', { name: 'All Boards' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'All Boards',
    })
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Board: Studio reference library' }),
      ).toBeVisible(),
    )
    await expect(
      within(dialog).queryByRole('button', { name: 'Open Board: Morgan’s private studies' }),
    ).not.toBeInTheDocument()
    await expect(within(dialog).getAllByRole('button', { name: /^Open Board:/ })).toHaveLength(4)
    // Students see the cue only on Boards they own (#1979): the two
    // Alex-owned Private Boards carry it; Morgan's public Board and the
    // program-owned restricted one do not.
    await expect(within(dialog).getAllByTestId('access-cue')).toHaveLength(2)
    const tile = (name: string) =>
      within(within(dialog).getByRole('button', { name: `Open Board: ${name}` }))
    await expect(tile('Architecture inspiration').getByTestId('access-cue')).toHaveAttribute(
      'data-access-level',
      'private',
    )
    await expect(tile('Next studio project').getByTestId('access-cue')).toHaveAttribute(
      'data-access-level',
      'private',
    )
    await expect(tile('Shared discoveries').queryByTestId('access-cue')).not.toBeInTheDocument()
    await expect(
      tile('Studio reference library').queryByTestId('access-cue'),
    ).not.toBeInTheDocument()
  },
}
export const AllBoards: Story = {
  args: { role: 'admin', discoveryFixtures: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'All Boards' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'All Boards',
    })
    const bar = within(dialog).getByRole('region', { name: 'Filter All Boards' })
    await userEvent.click(within(bar).getByRole('button', { name: 'Show' }))
    await expect(
      within(dialog).getByRole('menuitemcheckbox', { name: 'Public & Shared' }),
    ).toHaveAttribute('aria-checked', 'false')
    await expect(
      within(dialog).getByRole('menuitemcheckbox', { name: 'Instructor Boards' }),
    ).toHaveAttribute('aria-checked', 'false')
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Board: Morgan’s private studies' }),
      ).toBeVisible(),
    )
    await expect(within(dialog).getAllByRole('button', { name: /^Open Board:/ })).toHaveLength(
      BOARD_DISCOVERY_FIXTURES.length,
    )
    await expect(within(dialog).getAllByTestId('board-card')).toHaveLength(
      BOARD_DISCOVERY_FIXTURES.length,
    )
  },
}
// #1978: All Boards' Table view — sortable columns like My Markers.
export const AllBoardsTable: Story = {
  args: { role: 'admin', discoveryFixtures: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'All Boards' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'All Boards',
    })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Table view' }))
    const table = await within(dialog).findByRole('table', { name: 'All Boards' })
    await waitFor(() => expect(table).toBeVisible())
    await expect(within(table).getAllByRole('row', { name: /^Open Board:/ })).toHaveLength(
      BOARD_DISCOVERY_FIXTURES.length,
    )
    await expect(within(dialog).getByRole('button', { name: 'Choose columns' })).toBeVisible()
  },
}
export const Empty: Story = { args: { state: 'empty' } }
export const ErrorState: Story = { args: { state: 'error' } }

async function expectHorizontalBoardChips(row: HTMLElement) {
  await waitFor(async () => {
    const chips = within(row).getAllByRole('group')
    // [New Board, FavouritesBoardCard?] lead the sortable chip groups (#2066).
    await expect(Array.from(row.children).slice(-chips.length)).toEqual(chips)
    const bounds = chips.map((chip) => chip.getBoundingClientRect())
    await expect(bounds[0].height).toBeGreaterThan(0)
    for (let i = 1; i < bounds.length; i++) {
      await expect(Math.abs(bounds[i].top - bounds[0].top)).toBeLessThan(1)
      await expect(Math.abs(bounds[i].height - bounds[0].height)).toBeLessThan(1)
      await expect(bounds[i].left).toBeGreaterThanOrEqual(bounds[i - 1].right)
    }
  })
}

export const KeyboardReorder: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const handle = await canvas.findByRole('group', { name: 'Architecture inspiration' })
    handle.focus()
    await userEvent.keyboard('[Space][ArrowRight][Space]')
    await waitFor(() =>
      expect(writes.mock.calls.some((call) => call[0] === '/api/boards/order')).toBe(true),
    )
    await waitFor(() =>
      // [0] is the virtual Favourites card; the first real chip follows it.
      expect(canvas.getAllByRole('button', { name: /^Open Board:/ })[1]).toHaveAccessibleName(
        'Open Board: Next studio project',
      ),
    )
    await expectHorizontalBoardChips(canvas.getByRole('region', { name: 'Boards' }))
  },
}
export const ReadOnlyOwnedBoard: Story = {
  args: { readOnlyOwned: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const handle = await canvas.findByRole('group', { name: 'Architecture inspiration' })
    await expect(
      canvas.queryByRole('button', { name: 'Open Board: Next studio project' }),
    ).not.toBeInTheDocument()
    await expect(
      canvas.queryByRole('button', { name: 'Reorder Next studio project' }),
    ).not.toBeInTheDocument()
    const readOnly = canvas.getByRole('region', { name: 'Boards' })
    await expect(
      within(readOnly).queryByRole('region', { name: 'Save to Next studio project' }),
    ).not.toBeInTheDocument()
    handle.focus()
    await userEvent.keyboard('[Space][ArrowRight][Space]')
    await waitFor(() =>
      expect(writes).toHaveBeenCalledWith('/api/boards/order', {
        items: [
          { board_id: 4, version: BOARDS_FIXTURES[0].version },
          { board_id: 1, version: BOARDS_FIXTURES[0].version },
        ],
      }),
    )
    await waitFor(() =>
      expect(
        within(canvas.getByRole('region', { name: 'Boards' })).getAllByRole('button', {
          name: /^Open Board:/,
        })[1],
      ).toHaveAccessibleName('Open Board: Another editable Board'),
    )
    await expect(within(readOnly).getAllByRole('button', { name: /^Open Board:/ })).toHaveLength(3)
    await expectHorizontalBoardChips(readOnly)
    await userEvent.click(canvas.getByRole('button', { name: 'All Boards' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', {
      name: 'All Boards',
    })
    await showFacet(dialog, 'Public & Shared')
    await waitFor(() =>
      expect(
        within(dialog).getByRole('button', { name: 'Open Board: Next studio project' }),
      ).toBeVisible(),
    )
  },
}

function rejectedDrop(
  name: string,
  message: string,
  blockedCaption?: string,
): NonNullable<Story['play']> {
  return async ({ canvasElement, userEvent: user }) => {
    const canvas = within(canvasElement)
    const source = (
      await canvas.findByRole('button', { name: 'Open Marker: Rose window' })
    ).closest('[data-testid="marker-card"]')!.parentElement!
    const target = canvas.getByRole('region', { name: `Save to ${name}` })
    const s = source.getBoundingClientRect()
    const t = target.getBoundingClientRect()
    const start = { clientX: s.x + s.width / 2, clientY: s.y + s.height / 2 }
    await user.pointer({ keys: '[MouseLeft>]', target: source, coords: start })
    await user.pointer({ target: source, coords: { ...start, clientX: start.clientX + 12 } })
    await waitFor(() => expect(source).toHaveStyle({ opacity: '0.5' }))
    const end = { clientX: t.x + t.width / 2, clientY: t.y + t.height / 2 }
    await user.pointer({ target, coords: end })
    await expect(target).not.toHaveStyle({ outlineStyle: 'solid' })
    if (blockedCaption) await expect(await within(target).findByText(blockedCaption)).toBeVisible()
    await user.pointer({ keys: '[/MouseLeft]', target, coords: end })
    await waitFor(() =>
      expect(within(canvasElement.ownerDocument.body).getByText(message)).toBeVisible(),
    )
    await waitFor(() => expect(source).toHaveStyle({ opacity: '1' }))
    await expect(within(canvasElement.ownerDocument.body).getByRole('alert')).toHaveClass(
      'MuiAlert-filledInfo',
    )
    await expect(writes).not.toHaveBeenCalled()
  }
}
export const AlreadyLinkedDrop: Story = {
  play: rejectedDrop(
    'Architecture inspiration',
    'Already in Architecture inspiration',
    'Already saved',
  ),
}

export const CollectionSelection: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      await canvas.findByRole('button', { name: 'Open Board: Architecture inspiration' }),
    )
    const dialog = await canvas.findByRole('dialog', { name: 'Architecture inspiration Board' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Multi-select' }))
    const checkboxes = await within(dialog).findAllByRole('checkbox', { name: /^Select / })
    await userEvent.click(checkboxes[0])
    await userEvent.click(checkboxes[1])
    const toolbar = within(dialog).getByRole('toolbar', { name: 'Selected Markers' })
    await expect(within(toolbar).getByRole('button', { name: 'Create Collection' })).toBeEnabled()
    await expect(within(toolbar).getByRole('button', { name: 'Add to Collection' })).toBeEnabled()
  },
}

export const SaveToBoard: Story = {
  play: async ({ canvasElement }) => {
    const user = userEvent.setup()
    const canvas = within(canvasElement)
    const handle = (
      await canvas.findByRole('button', { name: 'Open Marker: Rose window' })
    ).closest('[data-testid="marker-card"]')!.parentElement!
    const target = canvas.getByRole('region', { name: 'Save to Next studio project' })
    const sourceRect = handle.getBoundingClientRect()
    const targetRect = target.getBoundingClientRect()
    const sourcePoint = {
      clientX: sourceRect.x + sourceRect.width / 2,
      clientY: sourceRect.y + sourceRect.height / 2,
    }
    const targetPoint = {
      clientX: targetRect.x + targetRect.width / 2,
      clientY: targetRect.y + targetRect.height / 2,
    }
    await user.pointer({ keys: '[MouseLeft>]', target: handle, coords: sourcePoint })
    await user.pointer({
      target: handle,
      coords: { ...sourcePoint, clientX: sourcePoint.clientX + 12 },
    })
    await waitFor(() => expect(handle).toHaveStyle({ opacity: '0.5' }))
    await user.pointer({ target, coords: targetPoint })
    await waitFor(() => expect(target).toHaveStyle({ outlineWidth: '3px' }))
    await user.pointer({ keys: '[/MouseLeft]', target, coords: targetPoint })
    await waitFor(() =>
      expect(
        writes,
        within(canvasElement.ownerDocument.body).queryByRole('alert')?.textContent ??
          'No page error',
      ).toHaveBeenCalledWith('/api/markers/7', {
        version: 3,
        board_assignments: [{ board_id: 1, sort_order: 0 }, { board_id: 3 }],
      }),
    )
    await waitFor(() =>
      expect(
        within(canvasElement.ownerDocument.body).getByText('Saved to Next studio project'),
      ).toBeVisible(),
    )
    await waitFor(() => expect(handle).toHaveStyle({ opacity: '1' }))
  },
}
// #1978: the page's Board cards sit behind an open Board. Their `save:` drop
// areas must not catch a member drag meant as a reorder inside that Board,
// and a member drag that ends over the row behind must cancel, never save.
export const ReorderInsideOpenBoard: Story = {
  args: { initialBoardId: 1 },
  play: async ({ canvasElement }) => {
    const user = userEvent.setup()
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Architecture inspiration Board' })
    await waitFor(() => expect(dialog).toBeVisible())
    const card = (title: string) =>
      within(dialog)
        .getByRole('button', { name: `Open Marker: ${title}` })
        .closest('[data-testid="marker-card"]')!.parentElement!
    await within(dialog).findByRole('button', { name: 'Open Marker: Light through glass' })
    const handle = card('Light through glass')
    const target = card('Stone columns')
    const t = target.getBoundingClientRect()
    const end = { clientX: t.x + t.width / 2, clientY: t.y + t.height / 4 }
    const s = handle.getBoundingClientRect()
    const start = { clientX: s.x + s.width / 2, clientY: s.y + s.height / 2 }
    await user.pointer({ keys: '[MouseLeft>]', target: handle, coords: start })
    await user.pointer({ target: handle, coords: { ...start, clientX: start.clientX + 12 } })
    await waitFor(() => expect(handle).toHaveStyle({ opacity: '0.5' }))
    await user.pointer({ target, coords: { ...end, clientY: end.clientY + 20 } })
    await user.pointer({ target, coords: end })
    await user.pointer({ keys: '[/MouseLeft]', target, coords: end })
    await waitFor(() =>
      expect(writes.mock.calls.map((call) => call[0])).toContain('/api/boards/1/markers/order'),
    )
    await expect(
      writes.mock.calls.some((call) => String(call[0]).startsWith('/api/markers/')),
    ).toBe(false)
    await waitFor(() => expect(body.getByText('Order saved')).toBeVisible())
    await waitFor(() => expect(card('Light through glass')).toHaveStyle({ opacity: '1' }))

    // The compact tiles no longer reach the dialog's member grid, so a member
    // drag can only end over the page's Board row on the dialog chrome — it
    // may reorder to the reflowed position, but must never hit the hidden
    // `save:` zone.
    const behind = body.getByRole('region', { name: 'Save to Next studio project', hidden: true })
    const b = behind.getBoundingClientRect()
    const cancel = { clientX: b.x + b.width / 2, clientY: b.y + b.height / 2 }
    // The drop point really is over a page Board card behind the dialog.
    await expect(cancel.clientY).toBeLessThan(b.bottom)
    await expect(cancel.clientX).toBeGreaterThan(b.left)
    await expect(cancel.clientX).toBeLessThan(b.right)
    const handle2 = card('Tracery details')
    const s2 = handle2.getBoundingClientRect()
    const start2 = { clientX: s2.x + s2.width / 2, clientY: s2.y + s2.height / 2 }
    await user.pointer({ keys: '[MouseLeft>]', target: handle2, coords: start2 })
    await user.pointer({ target: handle2, coords: { ...start2, clientX: start2.clientX + 12 } })
    await waitFor(() => expect(handle2).toHaveStyle({ opacity: '0.5' }))
    await user.pointer({ target, coords: cancel })
    await user.pointer({ keys: '[/MouseLeft]', target, coords: cancel })
    await waitFor(() => expect(handle2).toHaveStyle({ opacity: '1' }))
    expect(writes.mock.calls.some((call) => String(call[0]).startsWith('/api/markers/'))).toBe(
      false,
    )
  },
}
