import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import SequenceInfoDrawer from './SequenceInfoDrawer'
import { ViewerPanelToggle } from './ViewerSidePanel'

interface StoryArgs {
  title: string
  active?: boolean
  description?: string | null
  initialOpen: boolean
}

function SequenceInfoDrawerExample(args: StoryArgs) {
  const [open, setOpen] = useState(args.initialOpen)
  const triggerRef = useRef<HTMLButtonElement>(null)

  return (
    // Stands in for the OSD container the drawer is portaled into; the
    // mirrored panel toggle is positioned here because OSD's top-left dock
    // is absent.
    <Box
      sx={{
        position: 'relative',
        width: 720,
        height: 420,
        bgcolor: 'grey.900',
      }}
    >
      <Box sx={{ position: 'absolute', top: 8, left: 8, lineHeight: 0 }}>
        <ViewerPanelToggle
          open={open}
          hidden={open}
          side="left"
          label={open ? 'Close image info' : 'Open image info'}
          onToggle={() => setOpen(true)}
          panelId="story-info-drawer"
          triggerRef={triggerRef}
        />
      </Box>
      <SequenceInfoDrawer
        title={args.title}
        active={args.active}
        description={args.description}
        open={open}
        onOpenChange={setOpen}
        triggerRef={triggerRef}
        drawerId="story-info-drawer"
      />
    </Box>
  )
}

const meta = {
  title: 'Components/SequenceInfoDrawer',
  component: SequenceInfoDrawerExample,
  args: {
    title: 'Skull — lateral',
    description:
      'Follow-up scan after the cast was removed.\nCallus forming along the medial edge.\nHealing consistent with week six.',
    initialOpen: false,
  },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
      },
    },
  },
} satisfies Meta<typeof SequenceInfoDrawerExample>

export default meta

type Story = StoryObj<typeof meta>

export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const trigger = canvas.getByRole('button', { name: 'Open image info' })
    await userEvent.click(trigger)
    await expect(await canvas.findByRole('heading', { name: 'Skull — lateral' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Close image info' }))
    await expect(canvas.getByRole('button', { name: 'Open image info' })).toBeVisible()
  },
}

export const Open: Story = {
  args: { initialOpen: true },
}

export const NoDescription: Story = {
  name: 'No Description',
  args: { initialOpen: true, description: null, active: false, title: 'Skull — frontal' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Skull — frontal (inactive)' })).toBeVisible()
  },
}
