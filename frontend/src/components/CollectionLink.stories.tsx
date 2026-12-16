import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import CollectionLink from './CollectionLink'

const meta = {
  title: 'Components/CollectionLink',
  component: CollectionLink,
  args: { id: 5, name: 'Histology review', onOpenCollection: fn() },
} satisfies Meta<typeof CollectionLink>

export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement, args }) => {
    const link = within(canvasElement).getByRole('link', { name: args.name })
    await userEvent.click(link)
    await expect(args.onOpenCollection).toHaveBeenCalledWith(args.id)
  },
}

export const LinkedCollections: Story = {
  render: (args) => (
    <div style={{ width: 180 }}>
      <CollectionLink {...args} underline="always" />,{' '}
      <CollectionLink {...args} id={6} name="Lab practical" underline="always" />
    </div>
  ),
}
