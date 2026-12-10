import { useState } from 'react'
import { fireEvent, render, screen, within } from '@testing-library/react'
import { createTheme, ThemeProvider } from '@mui/material/styles'
import { expect, it, vi } from 'vitest'
import { buildTheme, markerAccentColor } from '../../src/theme'
import ViewerSidePanel, { ViewerPanelToggle } from '../../src/components/ViewerSidePanel'
import type { ViewerPanelTab } from '../../src/useViewerPanelState'

function Example({ error = false, onShareView }: { error?: boolean; onShareView?: () => void }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<ViewerPanelTab>('markers')
  return (
    <div>
      {!open && <ViewerPanelToggle open={false} onToggle={() => setOpen(true)} panelId="panel" />}
      <ViewerSidePanel
        panelId="panel"
        open={open}
        tab={tab}
        onTabChange={setTab}
        onClose={() => setOpen(false)}
        onShareView={onShareView}
        markers={
          error ? <div role="alert">Unable to load Markers.</div> : <p>No Markers on this image.</p>
        }
      />
    </div>
  )
}

it('badges the closed toggle in marker blue for Starred only — never the Markers tab (#2068)', () => {
  const { rerender } = render(
    <div>
      <ViewerPanelToggle open={false} starredOnly onToggle={() => {}} panelId="panel" />
      <ViewerSidePanel
        panelId="panel"
        open
        tab="links"
        onTabChange={() => {}}
        onClose={() => {}}
        markers={<p>No Markers on this image.</p>}
      />
    </div>,
  )
  const accent = markerAccentColor(createTheme())
  const toggleDot = screen
    .getByRole('button', { name: 'Open viewer panel (showing starred markers only)' })
    .querySelector('.MuiBadge-dot') as HTMLElement
  expect(toggleDot).not.toHaveClass('MuiBadge-colorPrimary')
  expect(toggleDot).toHaveStyle({ backgroundColor: accent })
  // The Markers tab never carries the blue cue — plain name, invisible dot.
  const tabDot = screen
    .getByRole('button', { name: 'Show Markers' })
    .querySelector('.MuiBadge-dot') as HTMLElement
  expect(tabDot).toHaveClass('MuiBadge-invisible')
  // The open panel's own toggle keeps it to itself too, while the tab still
  // carries the red hidden cue.
  rerender(
    <div>
      <ViewerPanelToggle open starredOnly onToggle={() => {}} panelId="panel" />
      <ViewerSidePanel
        panelId="panel"
        open
        tab="links"
        markersHiddenActive
        onTabChange={() => {}}
        onClose={() => {}}
        markers={<p>No Markers on this image.</p>}
      />
    </div>,
  )
  // Both open-state toggles (the standalone one and the panel's close
  // control) keep the blue cue to themselves.
  for (const toggle of screen.getAllByRole('button', { name: 'Close viewer panel' })) {
    expect(toggle.querySelector('.MuiBadge-dot')).toHaveClass('MuiBadge-invisible')
  }
  const redTab = screen
    .getByRole('button', { name: 'Show Markers (some markers or labels hidden)' })
    .querySelector('.MuiBadge-dot') as HTMLElement
  expect(redTab).toHaveClass('MuiBadge-colorPrimary')
})

it('drops below a top-band inset — the sequence filmstrip in full-page', () => {
  render(
    <ViewerSidePanel
      panelId="panel"
      open
      tab="links"
      onTabChange={() => {}}
      onClose={() => {}}
      topInset={88}
      markers={<p>No Markers on this image.</p>}
    />,
  )
  expect(screen.getByRole('complementary')).toHaveStyle({ top: '88px' })
})

it('toggles with accessible controls, retains a selected tab, and never closes on tab re-selection, outside press or Escape', () => {
  render(<Example />)
  const toggle = screen.getByRole('button', { name: 'Open viewer panel' })
  expect(toggle).toHaveAttribute('aria-expanded', 'false')
  expect(toggle).toHaveAttribute('aria-controls', 'panel')
  expect(screen.queryByRole('complementary')).toBeNull()
  fireEvent.click(toggle)
  expect(screen.queryByRole('heading', { name: /^Markers/ })).not.toBeInTheDocument()
  expect(screen.getByText('No Markers on this image.')).toBeVisible()
  expect(screen.getByRole('region', { name: 'About Markers' })).toHaveAttribute('tabindex', '0')
  expect(screen.getByRole('region', { name: 'About Markers' })).toHaveTextContent(
    'Markers save a location and zoom level',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
  expect(screen.getByRole('button', { name: 'Show image details' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(screen.getByText('No details available.')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Viewer controls' })).toBeVisible()
  expect(screen.getByRole('region', { name: 'Viewer controls' })).toHaveAttribute('tabindex', '0')
  expect(screen.getByRole('region', { name: 'Viewer controls' })).toHaveTextContent(
    'Scroll or tap to zoom',
  )
  fireEvent.pointerDown(document.body)
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(screen.getByRole('complementary')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Close viewer panel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
  expect(screen.getByRole('button', { name: 'Show image details' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

it('surfaces list loading errors without removing the panel controls', () => {
  render(<Example error />)
  fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
  expect(screen.getByRole('alert')).toHaveTextContent('Unable to load Markers.')
  expect(screen.getByRole('button', { name: 'Close viewer panel' })).toBeEnabled()
})
it('places Links between Markers and Details and invokes the existing copy action', () => {
  const copy = vi.fn()
  render(<Example onShareView={copy} />)
  fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
  expect(screen.getByRole('group', { name: 'Viewer panel content' }).textContent).toBeDefined()
  const tabs = screen
    .getByRole('group', { name: 'Viewer panel content' })
    .querySelectorAll('button')
  expect([...tabs].map((tab) => tab.getAttribute('aria-label'))).toEqual([
    'Show Markers',
    'Show Links',
    'Show image details',
  ])
  fireEvent.click(screen.getByRole('button', { name: 'Show Links' }))
  fireEvent.click(screen.getByRole('button', { name: 'Share View' }))
  expect(copy).toHaveBeenCalledTimes(1)
})
it('renders the details header row: pencil for editors, right-aligned actions', () => {
  const onEdit = vi.fn()
  render(
    <ViewerSidePanel
      panelId="panel"
      open
      tab="details"
      onTabChange={() => {}}
      onClose={() => {}}
      markers={<p>No Markers on this image.</p>}
      details={<p>Copyright: none</p>}
      onEditDetails={onEdit}
      detailsActions={<button type="button">Open</button>}
    />,
  )
  const heading = screen.getByRole('heading', { name: 'Image details' })
  expect(heading).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Edit image details' }))
  expect(onEdit).toHaveBeenCalledTimes(1)
  // Actions slot sits at the row's right edge, after the heading.
  const openButton = screen.getByRole('button', { name: 'Open' })
  expect(
    heading.compareDocumentPosition(openButton) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy()
})

it('keeps the header row plain on Links and without the affordances', () => {
  render(
    <ViewerSidePanel
      panelId="panel"
      open
      tab="links"
      onTabChange={() => {}}
      onClose={() => {}}
      markers={<p>No Markers on this image.</p>}
    />,
  )
  expect(screen.getByRole('heading', { name: 'Links' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Edit image details' })).not.toBeInTheDocument()
})

it('stacks Links content left-aligned with inline captions and no footer', () => {
  render(
    <ViewerSidePanel
      panelId="panel"
      open
      tab="links"
      onTabChange={() => {}}
      onClose={() => {}}
      onShareView={() => {}}
      linksActions={<button type="button">Graph View</button>}
      linksHint={<p>Graph View maps the collection.</p>}
      linksMembership={<p>Membership block</p>}
      markers={<p>No Markers on this image.</p>}
    />,
  )
  const region = screen.getByRole('region', { name: 'Links' })
  const share = within(region).getByRole('button', { name: 'Share View' })
  const shareCaption = within(region).getByText(/Share View copies a link/)
  const graph = within(region).getByRole('button', { name: 'Graph View' })
  const graphCaption = within(region).getByText('Graph View maps the collection.')
  const membership = within(region).getByText('Membership block')
  // Vertical order: Share → its caption → Graph → its caption → membership.
  const order = [share, shareCaption, graph, graphCaption, membership]
  for (let i = 0; i < order.length - 1; i += 1) {
    expect(order[i].compareDocumentPosition(order[i + 1]) & 4).toBeTruthy()
  }
  expect(screen.queryByRole('region', { name: 'About Links' })).not.toBeInTheDocument()
})

it('disables copying when no view action is available', () => {
  render(<Example />)
  fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
  fireEvent.click(screen.getByRole('button', { name: 'Show Links' }))
  expect(screen.getByRole('button', { name: 'Share View' })).toBeDisabled()
})
it('hides the Markers tab and falls back to Links when the markers feature is off', () => {
  function NoMarkersExample() {
    const [open, setOpen] = useState(true)
    const [tab, setTab] = useState<ViewerPanelTab>('markers')
    return (
      <ViewerSidePanel
        panelId="panel"
        open={open}
        tab={tab}
        markersTab={false}
        onTabChange={setTab}
        onClose={() => setOpen(false)}
        onShareView={vi.fn()}
        linksActions={<button type="button">Graph View</button>}
        markers={<p>No Markers on this image.</p>}
      />
    )
  }
  render(<NoMarkersExample />)
  expect(screen.queryByRole('button', { name: 'Show Markers' })).toBeNull()
  // A persisted 'markers' selection falls back to Links rather than a blank panel.
  expect(screen.getByRole('button', { name: 'Show Links' })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: 'Graph View' })).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Show image details' }))
  expect(screen.getByText('No details available.')).toBeVisible()
})

it.each(['light', 'dark'] as const)(
  'styles the Links/Details heading as the shared heading band (%s)',
  (mode) => {
    const theme = buildTheme(mode)
    render(
      <ThemeProvider theme={theme}>
        <ViewerSidePanel
          panelId="panel"
          open
          tab="links"
          onTabChange={() => {}}
          onClose={() => {}}
          markers={<p>No Markers on this image.</p>}
        />
      </ThemeProvider>,
    )
    const band = screen.getByRole('heading', { name: 'Links' }).parentElement!
    expect(band).toHaveStyle({
      backgroundColor: theme.palette.background.default,
      borderBottomStyle: 'solid',
      borderBottomWidth: '1px',
      borderBottomColor: theme.palette.divider,
    })
  },
)
it.each(['light', 'dark'] as const)(
  'merges the selected tab into the heading band below it (%s)',
  (mode) => {
    const theme = buildTheme(mode)
    render(
      <ThemeProvider theme={theme}>
        <ViewerSidePanel
          panelId="panel"
          open
          tab="links"
          onTabChange={() => {}}
          onClose={() => {}}
          markers={<p>No Markers on this image.</p>}
        />
      </ThemeProvider>,
    )
    const selected = screen.getByRole('button', { name: 'Show Links' })
    expect(selected).toHaveAttribute('aria-pressed', 'true')
    // Folder tab: band colour, top corners only, dropped 1px over the
    // row's bottom divider so no line runs under it.
    expect(selected).toHaveStyle({
      backgroundColor: theme.palette.background.default,
      borderTopLeftRadius: '4px',
      borderTopRightRadius: '4px',
      borderBottomLeftRadius: '0px',
      borderBottomRightRadius: '0px',
      marginBottom: '-1px',
    })
    const unselected = screen.getByRole('button', { name: 'Show image details' })
    expect(unselected).toHaveAttribute('aria-pressed', 'false')
    expect(unselected).not.toHaveStyle({ backgroundColor: theme.palette.background.default })
  },
)
