import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import ViewerSidePanel, { ViewerPanelToggle } from '../../src/components/ViewerSidePanel'
import type { ViewerPanelTab } from '../../src/useViewerPanelState'

function Example({ error = false, onShareView }: { error?: boolean; onShareView?: () => void }) {
  const [open, setOpen] = useState(false)
  const [tab, setTab] = useState<ViewerPanelTab>('markers')
  const [pinned, setPinned] = useState(false)
  return (
    <div>
      {!open && <ViewerPanelToggle open={false} onToggle={() => setOpen(true)} panelId="panel" />}
      <ViewerSidePanel
        panelId="panel"
        open={open}
        tab={tab}
        pinned={pinned}
        onPinnedChange={setPinned}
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

it('pins open like the drawers — the close control disappears until unpin', () => {
  render(<Example />)
  fireEvent.click(screen.getByRole('button', { name: 'Open viewer panel' }))
  const pin = screen.getByRole('button', { name: 'Pin viewer panel' })
  expect(pin).toHaveAttribute('aria-pressed', 'false')
  fireEvent.click(pin)
  expect(pin).toHaveAttribute('aria-pressed', 'true')
  expect(screen.queryByRole('button', { name: 'Close viewer panel' })).toBeNull()
  expect(screen.getByRole('complementary')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Unpin viewer panel' }))
  expect(screen.getByRole('button', { name: 'Close viewer panel' })).toBeEnabled()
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
