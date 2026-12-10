import { useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Typography from '@mui/material/Typography'
import HubIcon from '@mui/icons-material/Hub'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import ViewerSidePanel, { ViewerPanelToggle } from './ViewerSidePanel'
import { ImageMarkersList } from './ImageMarkersDrawer'
import { ImageDetailsContent } from './ImageDetailsDrawer'
import { BOARD_FIXTURE, MARKER_FIXTURE } from './markerFixtures'
import { BOARD_USER } from './boardsFixtures'
import { useMarkerVisibilityPrefs } from '../useMarkerVisibilityPrefs'
import type { ViewerPanelTab } from '../useViewerPanelState'

const copyView = fn()

function Example({
  initialOpen = false,
  initialTab = 'markers',
  saved = false,
  badged = false,
  hiddenActive = false,
  starredOnly = false,
  markersTab = true,
  linksActions,
  linksHint,
}: {
  initialOpen?: boolean
  initialTab?: ViewerPanelTab
  saved?: boolean
  badged?: boolean
  hiddenActive?: boolean
  starredOnly?: boolean
  markersTab?: boolean
  linksActions?: React.ReactNode
  linksHint?: React.ReactNode
}) {
  const [open, setOpen] = useState(initialOpen)
  const [tab, setTab] = useState<ViewerPanelTab>(initialTab)
  const prefs = useMarkerVisibilityPrefs()
  const items = saved
    ? [MARKER_FIXTURE, { ...MARKER_FIXTURE, id: 8, title: 'New saved view' }]
    : [MARKER_FIXTURE]
  return (
    <Box
      sx={{ height: 560, position: 'relative', overflow: 'hidden', bgcolor: 'background.default' }}
    >
      <Box
        component="img"
        alt="Example image"
        src="/hriv-splash2.jpg"
        sx={{
          height: '100%',
          objectFit: 'cover',
          width: { xs: '100%', sm: open ? 'calc(100% - 256px)' : '100%' },
        }}
      />
      {!open && (
        <Box sx={{ position: 'absolute', top: 0, right: 0 }}>
          <ViewerPanelToggle
            open={false}
            badged={badged}
            hiddenActive={hiddenActive}
            starredOnly={starredOnly}
            onToggle={() => setOpen(true)}
            panelId="example-panel"
          />
        </Box>
      )}
      <ViewerSidePanel
        open={open}
        tab={tab}
        markersTab={markersTab}
        markersBadged={badged}
        markersHiddenActive={hiddenActive}
        onTabChange={setTab}
        onClose={() => setOpen(false)}
        panelId="example-panel"
        onShareView={copyView}
        linksActions={linksActions}
        linksHint={linksHint}
        markers={
          <ImageMarkersList
            items={items}
            boards={[BOARD_FIXTURE]}
            currentUser={BOARD_USER}
            selectedId={saved ? 8 : null}
            focusId={saved ? 8 : null}
            drawerId="example-list"
            prefs={prefs}
            onSelect={() => {}}
            onEdit={() => {}}
            onOpenBoard={fn()}
          />
        }
        details={
          <ImageDetailsContent
            dense
            image={{ copyright: 'Educational specimen', width: 4820, height: 3210 }}
            programNames={['Histology']}
            groupNames={[]}
          />
        }
      />
    </Box>
  )
}
const meta = {
  title: 'Components/ViewerSidePanel',
  component: Example,
  parameters: { layout: 'fullscreen' },
} satisfies Meta<typeof Example>
export default meta
type Story = StoryObj<typeof meta>
export const Basic: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('button', { name: 'Open viewer panel' })).toHaveAttribute(
      'aria-expanded',
      'false',
    )
  },
}
export const Markers: Story = {
  args: { initialOpen: true },
  parameters: {
    chromatic: {
      modes: {
        light: { theme: 'light' },
        dark: { theme: 'dark' },
        mobile: { theme: 'light', viewport: { width: 390, height: 844 } },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Rose window options' }))
    await userEvent.keyboard('{Escape}')
    await userEvent.click(canvas.getByRole('img', { name: 'Example image' }))
    await expect(canvas.getByRole('complementary', { name: 'Viewer panel' })).toBeVisible()
  },
}
export const Details: Story = {
  args: { initialOpen: true, initialTab: 'details' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Show image details' }))
    await expect(canvas.getByText('Dimensions:').parentElement).toHaveTextContent('4820 × 3210')
    await expect(canvas.getByRole('button', { name: 'Show image details' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}
/** The Links heading band and a Markers Board-heading band render at the
 *  same height (the shared band style pins minHeight), and the selected
 *  tab takes the band colour. */
export const FolderTabs: Story = {
  args: { initialOpen: true, initialTab: 'links' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const linksBand = canvas.getByRole('heading', { name: 'Links' }).parentElement!
    const linksHeight = linksBand.getBoundingClientRect().height
    await userEvent.click(canvas.getByRole('button', { name: 'Show Markers' }))
    const boardHeading = await canvas.findByRole('button', { name: /^Open Board: / })
    const boardBand = boardHeading.parentElement!
    const boardHeight = boardBand.getBoundingClientRect().height
    await expect(Math.abs(boardHeight - linksHeight)).toBeLessThanOrEqual(1)
    // The selected Markers tab merges into the band below it.
    const tab = canvas.getByRole('button', { name: 'Show Markers' })
    await expect(tab).toHaveAttribute('aria-pressed', 'true')
    await expect(tab).toHaveStyle({ backgroundColor: '#ECECEC' })
  },
}
export const Links: Story = {
  args: { initialOpen: true, initialTab: 'links' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Share View' }))
    await expect(copyView).toHaveBeenCalled()
    await expect(canvas.getByRole('button', { name: 'Show Links' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
  },
}
/** The sequence viewer's panel — no Markers tab (the feature is off); the
 *  Links tab also carries the collection's Graph View action. */
export const SequencePanel: Story = {
  args: {
    initialOpen: true,
    initialTab: 'links',
    markersTab: false,
    linksActions: (
      <Button size="small" variant="outlined" startIcon={<HubIcon />}>
        Graph View
      </Button>
    ),
    linksHint: (
      <Typography variant="caption" component="p" color="text.secondary">
        Graph View opens a navigable map of this collection&apos;s images and related collections.
      </Typography>
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('button', { name: 'Show Markers' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Graph View' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Show image details' }))
    await expect(canvas.getByText('Dimensions:').parentElement).toHaveTextContent('4820 × 3210')
  },
}
/** A saved Marker never auto-opens the panel — the toggle shows an amber
 *  attention dot until the Markers list is seen (open on another tab, the
 *  dot moves onto the Markers tab itself). */
export const SavedBadge: Story = {
  args: { saved: true, badged: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toggle = canvas.getByRole('button', { name: 'Open viewer panel (new marker)' })
    await expect(toggle).toBeVisible()
    await userEvent.click(toggle)
    await expect(canvas.getByRole('button', { name: 'View Marker: New saved view' })).toBeVisible()
  },
}
/** A hidden pin/label reddens the dot — the amber "new marker" badge wins
 *  while it's active, then the red cue shows (#2068). */
export const FiltersActive: Story = {
  args: { hiddenActive: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toggle = canvas.getByRole('button', {
      name: 'Open viewer panel (some markers or labels hidden)',
    })
    await expect(toggle).toBeVisible()
    await userEvent.click(toggle)
    await expect(
      canvas.getByRole('button', { name: 'Show Markers (some markers or labels hidden)' }),
    ).toBeVisible()
  },
}
/** Starred only alone reads marker blue — but only on the closed opener;
 *  the Markers tab inside the open panel never carries it (#2068). */
export const StarredOnlyBadge: Story = {
  args: { starredOnly: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const toggle = canvas.getByRole('button', {
      name: 'Open viewer panel (showing starred markers only)',
    })
    await expect(toggle).toBeVisible()
    await userEvent.click(toggle)
    await expect(canvas.getByRole('button', { name: 'Show Markers' })).toBeVisible()
  },
}
export const NewlySaved: Story = {
  args: { initialOpen: true, saved: true },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const row = canvas.getByRole('button', { name: 'View Marker: New saved view' })
    await expect(row).toHaveFocus()
    await expect(row).toHaveAttribute('aria-pressed', 'true')
    await expect(canvas.getByRole('button', { name: 'View Marker: Rose window' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
  },
}
