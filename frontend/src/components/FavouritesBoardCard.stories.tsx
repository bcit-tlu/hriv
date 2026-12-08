import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import FavouritesBoardCard from './FavouritesBoardCard'

const meta = {
  title: 'Components/FavouritesBoardCard',
  component: FavouritesBoardCard,
  parameters: {
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  args: { count: 12, onOpen: fn() },
  decorators: [
    (Story) => (
      <Box sx={{ width: 300, p: 1 }}>
        <Story />
      </Box>
    ),
  ],
} satisfies Meta<typeof FavouritesBoardCard>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('12 Markers')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Open Board: Favourites' }))
    await expect(args.onOpen).toHaveBeenCalledOnce()
  },
}

export const Singular: Story = {
  args: { count: 1 },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('1 Marker')).toBeVisible()
  },
}
