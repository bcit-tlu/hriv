import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import MarkerSaveToDialog from './MarkerSaveToDialog'
import { BOARD_ITEMS, BOARD_USER, BOARDS_FIXTURES, installBoardsFetch } from './boardsFixtures'

const meta = {
  title: 'Components/MarkerSaveToDialog',
  component: MarkerSaveToDialog,
  args: {
    items: [BOARD_ITEMS[0]],
    boards: [],
    source: BOARDS_FIXTURES[0],
    currentUser: BOARD_USER,
    error: null,
    busy: false,
    conflict: false,
    onClose: fn(),
    onSave: fn(),
    onReload: fn(),
  },
  beforeEach: () => installBoardsFetch(),
} satisfies Meta<typeof MarkerSaveToDialog>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  // "Next studio project" is editable and doesn't already hold this Marker;
  // the public read-only Board never qualifies.
  args: { boards: [BOARDS_FIXTURES[1], BOARDS_FIXTURES[2]] },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(page.getByRole('combobox')).toHaveTextContent('Next studio project'))
    // The MUI Switch input is visually hidden — assert the label text instead.
    await expect(page.getByText('Move: also remove from this Board')).toBeInTheDocument()
  },
}

export const Empty: Story = {
  // The Create a Board link appears only while onCreateBoard is wired —
  // BoardsPage and BoardDialog open the New Board dialog over this one
  // (operator ruling, 2026-12-08).
  args: { boards: [], onCreateBoard: fn() },
  play: async ({ canvasElement, args }) => {
    const page = within(canvasElement.ownerDocument.body)
    const link = await page.findByRole('button', { name: 'Create a Board' })
    await waitFor(() =>
      expect(page.getByText(/No other editable Boards\./)).toBeVisible(),
    )
    await userEvent.click(link)
    await expect(args.onCreateBoard).toHaveBeenCalledTimes(1)
  },
}

export const EmptyAdd: Story = {
  args: { mode: 'add', boards: [], onCreateBoard: fn() },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement.ownerDocument.body)
    await waitFor(() =>
      expect(page.getByText(/No Boards you own can take this Marker\./)).toBeVisible(),
    )
    await expect(page.getByRole('button', { name: 'Create a Board' })).toBeInTheDocument()
  },
}
