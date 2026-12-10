import { useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Paper from '@mui/material/Paper'
import Typography from '@mui/material/Typography'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import { useViewerEdgeNav } from './ViewerEdgeNav'

interface ExampleProps {
  canPrev?: boolean
  canNext?: boolean
}

function ViewerEdgeNavExample({ canPrev = true, canNext = true }: ExampleProps) {
  const [position, setPosition] = useState(canPrev ? 2 : 1)
  const edgeNav = useViewerEdgeNav({
    canPrev,
    canNext,
    onPrev: () => setPosition((previous) => Math.max(1, previous - 1)),
    onNext: () => setPosition((previous) => previous + 1),
  })
  const onFocus = edgeNav.onFocus

  useEffect(() => {
    onFocus()
  }, [onFocus])

  return (
    <Paper
      elevation={3}
      data-testid="viewer-edge-nav-frame"
      onFocus={edgeNav.onFocus}
      {...edgeNav.frameHandlers}
      sx={{
        position: 'relative',
        display: 'grid',
        placeItems: 'center',
        width: 720,
        maxWidth: '90vw',
        height: 380,
        overflow: 'hidden',
        color: 'common.white',
        background:
          'radial-gradient(ellipse at center, rgba(97, 124, 145, 0.85), rgba(24, 35, 44, 0.98))',
      }}
    >
      <Box sx={{ textAlign: 'center' }}>
        <Typography variant="overline">Image viewer</Typography>
        <Typography variant="h5">Image {position}</Typography>
        <Typography variant="body2" sx={{ mt: 1, opacity: 0.75 }}>
          Move the pointer or focus a chevron to reveal navigation.
        </Typography>
      </Box>
      {edgeNav.overlay}
    </Paper>
  )
}

const meta = {
  title: 'Components/ViewerEdgeNav',
  component: ViewerEdgeNavExample,
  parameters: {
    layout: 'centered',
    docs: {
      description: {
        component:
          'Provides the Previous/Next overlay, keyboard capture, focus handling, and pointer-based visibility for image viewers.',
      },
    },
  },
  args: {
    canPrev: true,
    canNext: true,
  },
} satisfies Meta<typeof ViewerEdgeNavExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Image 2')).toBeInTheDocument()
    await userEvent.hover(canvas.getByTestId('viewer-edge-nav-frame'))
    await userEvent.click(canvas.getByRole('button', { name: 'Next image' }))
    await expect(canvas.getByText('Image 3')).toBeInTheDocument()
  },
}

export const DisabledAtStart: Story = {
  args: {
    canPrev: false,
    canNext: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Previous image' })).toBeDisabled()
    await expect(canvas.getByRole('button', { name: 'Next image' })).toBeEnabled()
    await userEvent.tab()
    await expect(canvas.getByRole('button', { name: 'Next image' })).toHaveFocus()
  },
}
