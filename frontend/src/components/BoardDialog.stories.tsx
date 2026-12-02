import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, waitFor, within } from 'storybook/test'
import { AuthContext } from '../authContextValue'
import BoardDialog from './BoardDialog'
import {
  BOARD_AUTH,
  BOARD_GROUPS,
  BOARD_PROGRAMS,
  BOARD_USER,
  installBoardsFetch,
} from './boardsFixtures'

const meta = {
  title: 'Components/BoardDialog',
  component: BoardDialog,
  parameters: {
    layout: 'fullscreen',
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  args: {
    currentUser: BOARD_USER,
    programs: BOARD_PROGRAMS,
    groups: BOARD_GROUPS,
    onClose: fn(),
    onOpenMarker: fn(),
    onManage: fn(),
  },
  beforeEach: () => installBoardsFetch(),
} satisfies Meta<typeof BoardDialog>
export default meta
type Story = StoryObj<typeof meta>

function Wrapper(props: React.ComponentProps<typeof BoardDialog>) {
  return (
    <AuthContext.Provider value={BOARD_AUTH}>
      <BoardDialog {...props} />
    </AuthContext.Provider>
  )
}

/** An editable Board with marker tiles, favourites and owner management. */
export const Basic: Story = {
  args: { boardId: 1 },
  render: (args) => <Wrapper {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const dialog = await canvas.findByRole('dialog', { name: 'Architecture inspiration Board' })
    const page = within(dialog)
    const marker = await page.findByRole('button', { name: 'Open Marker: Rose window' })
    await waitFor(() => expect(marker).toBeVisible())
    await waitFor(() =>
      expect(page.getByRole('button', { name: 'Open Boards & Markers' })).toBeVisible(),
    )
    await waitFor(() => expect(page.getByRole('button', { name: 'Edit Board' })).toBeVisible())
  },
}

/** A public Board the viewer cannot edit: no Edit/owners affordances. */
export const ReadOnly: Story = {
  args: { boardId: 2 },
  render: (args) => <Wrapper {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const dialog = await canvas.findByRole('dialog', { name: 'Shared discoveries Board' })
    const page = within(dialog)
    const marker = await page.findByRole('button', {
      name: 'Open Marker: Morgan’s shared view',
    })
    await waitFor(() => expect(marker).toBeVisible())
    await waitFor(() => expect(page.queryByRole('button', { name: 'Edit Board' })).toBeNull())
    await waitFor(() => expect(page.queryByRole('button', { name: 'Manage owners' })).toBeNull())
  },
}

/** Multi-select: checkbox overlays and the bulk-action toolbar. */
export const Selecting: Story = {
  args: { boardId: 1 },
  render: (args) => <Wrapper {...args} />,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const dialog = await canvas.findByRole('dialog', { name: 'Architecture inspiration Board' })
    const page = within(dialog)
    await userEvent.click(await page.findByRole('button', { name: 'Multi-select' }))
    const checks = await page.findAllByRole('checkbox', { name: /^Select / })
    await userEvent.click(checks[0])
    await userEvent.click(checks[2])
    const toolbar = await page.findByRole('toolbar', { name: 'Selected Markers' })
    await waitFor(() => expect(toolbar).toHaveTextContent('2 selected'))
    await waitFor(() =>
      expect(within(toolbar).getByRole('button', { name: 'Move to Board' })).toBeVisible(),
    )
  },
}

/** A Board with no markers yet. */
export const Empty: Story = {
  args: { boardId: 3 },
  render: (args) => <Wrapper {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement.ownerDocument.body)
    const dialog = await canvas.findByRole('dialog', { name: 'Next studio project Board' })
    await waitFor(() =>
      expect(
        within(dialog).getByText(
          'No Markers yet. Markers save specific points of interest on images. Add a marker from an image.',
        ),
      ).toBeVisible(),
    )
  },
}
