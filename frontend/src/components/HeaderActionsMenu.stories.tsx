import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import CreateNewFolderIcon from '@mui/icons-material/CreateNewFolder'
import LinkIcon from '@mui/icons-material/Link'
import PlaylistAddIcon from '@mui/icons-material/PlaylistAdd'
import HeaderActionsMenu from './HeaderActionsMenu'

const meta = {
  title: 'Components/HeaderActionsMenu',
  component: HeaderActionsMenu,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'The page-header overflow pattern (#2139): secondary verbs collapse into a right-edge ⋮ menu on Browse, the image view and the collection detail. A single surviving item renders as the outlined button it replaces instead of a one-item menu.',
      },
    },
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
  args: {
    label: 'More actions',
    onSelect: fn(),
  },
} satisfies Meta<typeof HeaderActionsMenu>

export default meta

type Story = StoryObj<typeof meta>

const twoItems = [
  {
    key: 'add',
    label: 'Add to Collection',
    icon: <PlaylistAddIcon fontSize="small" />,
    tooltip: 'Add this image to a collection',
  },
  {
    key: 'share',
    label: 'Share View',
    icon: <LinkIcon fontSize="small" />,
    tooltip: 'Copy shareable link to clipboard',
  },
]

/** Two or more items render behind the ⋮ trigger. */
export const Basic: Story = {
  args: { items: twoItems },
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'More actions' }))
    const menu = await body.findByRole('menu')
    await waitFor(() =>
      expect(within(menu).getByRole('menuitem', { name: 'Share View' })).toBeVisible(),
    )
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Add to Collection' }))
    await expect(args.onSelect).toHaveBeenCalledWith('add')
  },
}

/** Divider plus a disabled item in menu mode. */
export const WithDividerAndDisabled: Story = {
  args: {
    items: [
      ...twoItems,
      { key: 'convert', label: 'Convert to collection', dividerBefore: true },
      { key: 'manage', label: 'Manage', disabled: true },
    ],
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'More actions' }))
    const menu = await body.findByRole('menu')
    await waitFor(() =>
      expect(within(menu).getByRole('menuitem', { name: 'Convert to collection' })).toBeVisible(),
    )
    await expect(within(menu).getByRole('menuitem', { name: 'Manage' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
  },
}

/** A single item collapses back into its outlined button — no ⋮. */
export const SingleItemCollapses: Story = {
  args: {
    items: [
      {
        key: 'add-category',
        label: 'Add Category',
        icon: <CreateNewFolderIcon fontSize="small" />,
      },
    ],
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: 'More actions' })).not.toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Add Category' }))
    await expect(args.onSelect).toHaveBeenCalledWith('add-category')
  },
}
