import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import ConvertToCollectionDialog from './ConvertToCollectionDialog'

const meta = {
  title: 'Components/ConvertToCollectionDialog',
  component: ConvertToCollectionDialog,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Confirms converting a leaf category into a sequence collection (#2096). Shared by the Manage structure row menu and the Browse header overflow menu (#2139).',
      },
    },
    chromatic: {
      pauseAnimationAtEnd: true,
      delay: 300,
    },
  },
  args: {
    open: true,
    categoryLabel: 'Epithelium',
    onConfirm: fn(),
    onCancel: fn(),
  },
} satisfies Meta<typeof ConvertToCollectionDialog>

export default meta

type Story = StoryObj<typeof meta>

/** Names the category and states what the conversion carries. */
export const Basic: Story = {
  play: async ({ canvasElement, args }) => {
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Convert to collection' })
    await waitFor(() => expect(within(dialog).getByText('Epithelium')).toBeVisible())
    await userEvent.click(within(dialog).getByRole('button', { name: 'Convert' }))
    await expect(args.onConfirm).toHaveBeenCalled()
  },
}
