import { useState } from 'react'
import Box from '@mui/material/Box'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, within, waitFor } from 'storybook/test'
import MarkerEditDock from './MarkerEditDock'
import { BOARD_FIXTURE, MARKER_FIXTURE } from './markerFixtures'

function Dock() {
  const [container, setContainer] = useState<HTMLDivElement | null>(null)
  return (
    <Box
      ref={setContainer}
      sx={{ height: 560, position: 'relative', background: 'url(/hriv-splash2.jpg) center/cover' }}
    >
      {container && (
        <MarkerEditDock
          item={MARKER_FIXTURE}
          container={container}
          onClose={() => {}}
          onCancelEdit={() => {}}
        />
      )}
    </Box>
  )
}
const meta = {
  title: 'Components/MarkerEditDock',
  component: Dock,
  parameters: { layout: 'fullscreen' },
  beforeEach: () => {
    const original = globalThis.fetch
    let item = { ...MARKER_FIXTURE }
    globalThis.fetch = async (input, init) => {
      const path = String(input)
      if (path.includes('/api/boards/')) return Response.json(BOARD_FIXTURE)
      if (path.includes('/api/boards')) return Response.json([BOARD_FIXTURE])
      if (path.includes('/api/markers/')) {
        if (init?.method === 'PATCH') {
          const body = JSON.parse(String(init.body)) as { favourite: boolean }
          item = { ...item, favourite: body.favourite, version: item.version + 1 }
        }
        return Response.json(item)
      }
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  },
} satisfies Meta<typeof Dock>
export default meta
type Story = StoryObj<typeof meta>

/** The dock is just the shared inline Marker editor in the top-right panel —
 *  the read-only information card was retired by the pin callouts (#2068). */
export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Save' })).toBeEnabled())
    await expect(canvas.getByRole('textbox', { name: 'Title' })).toHaveValue('Rose window')
    await expect(canvas.getByRole('form', { name: 'Edit Marker' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Favourite' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}
