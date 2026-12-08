import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import MarkerCalloutCard from './MarkerCalloutCard'
import { MARKER_FIXTURE } from './markerFixtures'

const meta = {
  title: 'Components/MarkerCalloutCard',
  component: MarkerCalloutCard,
  parameters: {
    chromatic: { modes: { light: { theme: 'light' }, dark: { theme: 'dark' } } },
  },
  args: {
    title: MARKER_FIXTURE.title,
    description: MARKER_FIXTURE.description,
    favourite: MARKER_FIXTURE.favourite,
    canEdit: true,
    onEdit: fn(),
    onToggleFavourite: fn(),
  },
  decorators: [
    (Story) => (
      <Box sx={{ width: 260, p: 2, background: 'url(/hriv-splash2.jpg) center/cover' }}>
        <Story />
      </Box>
    ),
  ],
} satisfies Meta<typeof MarkerCalloutCard>
export default meta
type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Rose window')).toBeVisible()
    await expect(canvas.getByText('Look closely at the tracery.')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Edit Rose window' }))
    await expect(args.onEdit).toHaveBeenCalledOnce()
    await userEvent.click(canvas.getByRole('button', { name: 'Favourite' }))
    await expect(args.onToggleFavourite).toHaveBeenCalledOnce()
  },
}

export const TitleOnly: Story = {
  args: { description: undefined, favourite: false },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('Rose window')).toBeVisible()
    await expect(within(canvasElement).getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  },
}

export const ReadOnly: Story = {
  args: { canEdit: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: 'Edit Rose window' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}

export const FullPage: Story = {
  args: { fullPage: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Presenter mode keeps the star but drops the Edit pencil (#2068).
    await expect(canvas.queryByRole('button', { name: 'Edit Rose window' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Favourite' })).toBeVisible()
  },
}

export const Starred: Story = {
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}
