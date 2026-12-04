import { useRef, useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within } from 'storybook/test'
import Box from '@mui/material/Box'
import { alpha, type Theme } from '@mui/material/styles'
import SequenceInfoDrawer from './SequenceInfoDrawer'
import { ViewerPanelToggle } from './ViewerSidePanel'

// Keeps the trigger on the translucent-toolbar look while the card is
// open (the default open-state colors are meant for on-panel buttons).
const infoTriggerSx = {
  color: 'common.white',
  bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 1 / 3),
  '&:hover, &:focus-visible': {
    bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 7 / 15),
  },
  '&:active': { bgcolor: (theme: Theme) => alpha(theme.palette.common.black, 0.6) },
} as const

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
    // Stands in for the OSD container + top-left control the trigger and
    // drawer are portaled into — in the viewer OSD docks this pair at the
    // top-left corner so the card hangs directly under its toggle, flush
    // left. The container class is what the drawer measures itself against.
    <Box
      className="openseadragon-container"
      sx={{
        position: 'relative',
        width: 720,
        height: 420,
        bgcolor: 'grey.900',
      }}
    >
      <Box sx={{ position: 'absolute', top: 0, left: 0, lineHeight: 0 }}>
        <ViewerPanelToggle
          open={open}
          side="left"
          label={open ? 'Close image info' : 'Open image info'}
          onToggle={() => setOpen(!open)}
          panelId="story-info-drawer"
          triggerRef={triggerRef}
          sx={infoTriggerSx}
        />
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
    // Two 'Close image info' controls exist while open — the persistent
    // trigger and the card's own; click the card's.
    const card = canvas.getByRole('complementary')
    await userEvent.click(within(card).getByRole('button', { name: 'Close image info' }))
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
