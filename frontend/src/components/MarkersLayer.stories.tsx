import { useRef } from 'react'
import OpenSeadragon from 'openseadragon'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, within, waitFor } from 'storybook/test'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ImageViewer from './ImageViewer'
import { useMarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'
import type { ApiMarker } from '../types'
import { BOARD_FIXTURE, MARKER_FIXTURE } from './markerFixtures'

const items: ApiMarker[] = [
  MARKER_FIXTURE,
  {
    ...MARKER_FIXTURE,
    id: 8,
    x: 0.6,
    y: 0.38,
    title: 'Stone columns',
    source: 'instructor',
    permissions: { can_edit: false, can_delete: false },
  },
  {
    ...MARKER_FIXTURE,
    id: 9,
    x: 0.4,
    y: 0.5,
    title: 'Vaulted ceiling',
    source: 'public',
    permissions: { can_edit: false, can_delete: false },
  },
]
const tileSource = { type: 'image', url: '/hriv-splash2.jpg', width: 1024, height: 1024 }
function MarkerViewer() {
  const viewer = useRef<OpenSeadragon.Viewer | null>(null)
  const prefs = useMarkerVisibilityPrefs()
  return (
    <Box sx={{ p: 2, maxWidth: 1000 }}>
      <Box sx={{ display: 'flex', gap: 1, mb: 1 }}>
        <Button
          onClick={() => {
            viewer.current?.viewport.setRotation(45)
            viewer.current?.viewport.zoomTo(2)
            viewer.current?.viewport.panTo(new OpenSeadragon.Point(0.52, 0.34))
          }}
        >
          Rotate and zoom
        </Button>
        <Button
          onClick={() => {
            for (const item of items) {
              prefs.setItem(item, 'markerVisible', true)
            }
            prefs.setBoardLabels([BOARD_FIXTURE.id], true)
          }}
        >
          Reset visibility
        </Button>
      </Box>
      <ImageViewer
        imageId={42}
        markersEnabled
        height={560}
        tileSources={tileSource}
        onViewerReady={(value) => {
          viewer.current = value
        }}
      />
    </Box>
  )
}
const meta = {
  title: 'Components/MarkersLayer',
  component: MarkerViewer,
  parameters: { layout: 'fullscreen' },
  beforeEach: () => {
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      const path = new URL(url, window.location.href).pathname
      if (path === '/api/images/42/markers') return Response.json(items)
      if (path === '/api/boards/1') return Response.json(BOARD_FIXTURE)
      if (path === '/api/boards') return Response.json([BOARD_FIXTURE])
      return original(input, init)
    }
    return () => {
      globalThis.fetch = original
    }
  },
} satisfies Meta<typeof MarkerViewer>
export default meta
type Story = StoryObj<typeof meta>
export const Basic: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Reset visibility' }))
    await expect(
      await within(canvasElement).findByRole('button', { name: 'View Marker: Rose window' }),
    ).toBeInTheDocument()
  },
}
export const IndependentVisibility: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Reset visibility' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    const drawer = within(canvas.getByRole('complementary'))
    // Others' Markers sit in the collapsed "Public & Shared" group (#1942).
    // Opting their pins in is per-image and lives in the viewer's own
    // transient layer (#2068) — a shared prefs instance can't reach it, so
    // the story goes through the section eye like a user would.
    await userEvent.click(drawer.getByRole('button', { name: 'Public & Shared' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Public & Shared markers' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Rose window options' }))
    await userEvent.click(canvas.getByRole('menuitemcheckbox', { name: 'Rose window marker' }))
    // Labels are a per-Board preference now (#2067) — the Board group's
    // label toggle turns every label under it off at once.
    await userEvent.click(drawer.getByRole('button', { name: 'Architecture inspiration labels' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Close viewer panel' }))
    // The paper stays mounted but goes visibility:hidden at the exit's
    // end — the default role query filters it once the slide completes.
    await waitFor(() => expect(canvas.queryByRole('complementary')).not.toBeInTheDocument())
    await expect(
      canvas.queryByRole('button', { name: 'View Marker: Rose window' }),
    ).not.toBeInTheDocument()
    // A hidden marker always hides its label (docs/markers-and-boards.md).
    // The panel stays mounted under visibility:hidden and still carries the
    // row text, so assert no *visible* copy remains rather than absence.
    await waitFor(() =>
      canvas.queryAllByText('Rose window').forEach((el) => expect(el).not.toBeVisible()),
    )
    await expect(canvas.getByRole('button', { name: 'View Marker: Stone columns' })).toBeVisible()
    canvas.queryAllByText('Stone columns').forEach((el) => expect(el).not.toBeVisible())
    canvas.queryAllByText('Vaulted ceiling').forEach((el) => expect(el).not.toBeVisible())
  },
}
/** All three provenances on one canvas: mine (blue), instructor (amber),
 *  public (slate) — #2067. */
export const Provenance: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Reset visibility' }))
    // The public pin is a per-image opt-in owned by the viewer's transient
    // layer (#2068) — reach it through the panel's Public & Shared eye.
    await userEvent.click(await canvas.findByRole('button', { name: 'Open viewer panel' }))
    const drawer = within(canvas.getByRole('complementary'))
    await userEvent.click(drawer.getByRole('button', { name: 'Public & Shared' }))
    await userEvent.click(drawer.getByRole('button', { name: 'Public & Shared markers' }))
    await userEvent.click(canvas.getByRole('button', { name: 'Close viewer panel' }))
    await waitFor(() => expect(canvas.queryByRole('complementary')).not.toBeInTheDocument())
    for (const title of ['Rose window', 'Stone columns', 'Vaulted ceiling']) {
      await expect(
        await canvas.findByRole('button', { name: `View Marker: ${title}` }),
      ).toBeVisible()
    }
  },
}
export const Placement: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Reset visibility' }))
    await canvas.findByRole('button', { name: 'View Marker: Rose window' })
    const tool = canvasElement.querySelector<HTMLElement>('[title="Add Marker"]')
    const surface = canvasElement.querySelector<HTMLElement>('.openseadragon-canvas')
    if (!tool || !surface) throw new Error('Viewer controls are not mounted')
    await userEvent.click(tool)
    await userEvent.click(canvas.getByRole('button', { name: 'Open viewer panel' }))
    const frame = surface.closest('[data-viewer-image-area]')!.parentElement!
    await waitFor(() =>
      expect(surface.getBoundingClientRect().width).toBeCloseTo(frame.clientWidth - 256, 0),
    )
    await waitFor(() =>
      expect(surface.querySelector('canvas')?.width).toBeCloseTo(
        surface.clientWidth * window.devicePixelRatio,
        0,
      ),
    )
    const bounds = surface.getBoundingClientRect()
    const placementX = bounds.x + bounds.width / 4
    const placementY = bounds.y + 220
    await userEvent.pointer({
      target: surface,
      keys: '[MouseLeft]',
      coords: {
        clientX: placementX,
        clientY: placementY,
        pageX: placementX,
        pageY: placementY,
      },
    })
    const page = within(canvasElement.ownerDocument.body)
    await expect(canvas.getByRole('button', { name: 'Close viewer panel' })).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await expect(await page.findByRole('heading', { name: 'Add Marker' })).toBeInTheDocument()
    await expect(
      within(canvas.getByRole('region', { name: 'Markers list' })).getByText('New Marker'),
    ).toBeVisible()
    const draft = canvasElement.querySelector('[data-marker-id="-1"]')!.getBoundingClientRect()
    await expect(draft.x).toBeCloseTo(placementX, 0)
    await expect(draft.y).toBeCloseTo(placementY, 0)
    await userEvent.keyboard('A closer look')
    await expect(page.getByRole('textbox', { name: /^Title/ })).toHaveValue('A closer look')
    // Description field is always visible, no collapsed More options (#1952).
    await expect(page.queryByRole('button', { name: 'More options' })).not.toBeInTheDocument()
  },
}
export const CalloutCard: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Reset visibility' }))
    await userEvent.click(await canvas.findByRole('button', { name: 'View Marker: Rose window' }))
    // The callout card beside the pin: title + description, Edit pencil and
    // Favourite star (multiple markers share the fixture description, so
    // scope queries to the Rose window card itself). Cards open only on
    // intent — here, the pin click (#2068).
    const card = canvasElement.querySelector<HTMLElement>('[data-callout-id="7"]')!
    // The card fades in over 150ms — wait for the transition to finish or
    // jest-dom still treats opacity:0 as hidden.
    await waitFor(() => expect(getComputedStyle(card).opacity).toBe('1'))
    await expect(within(card).getByText('Rose window')).toBeVisible()
    await expect(within(card).getByText('Look closely at the tracery.')).toBeVisible()
    await expect(within(card).getByRole('button', { name: 'Edit Rose window' })).toBeVisible()
    await expect(within(card).getByRole('button', { name: 'Favourite' })).toBeVisible()
    await expect(canvas.queryByRole('dialog')).not.toBeInTheDocument()
  },
}
