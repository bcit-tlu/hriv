import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/api'
import MarkerEditDock from '../../src/components/MarkerEditDock'
import { BOARD_FIXTURE, MARKER_FIXTURE } from '../../src/components/markerFixtures'

vi.mock('../../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchBoards: vi.fn(),
  fetchBoard: vi.fn(),
  fetchMarker: vi.fn(),
  updateMarker: vi.fn(),
}))
afterEach(() => vi.clearAllMocks())
describe('MarkerEditDock', () => {
  it('edits inline in the dock, keeps outside/menu presses from discarding edits and saves its version', async () => {
    vi.mocked(api.fetchBoards).mockResolvedValue([BOARD_FIXTURE])
    vi.mocked(api.fetchBoard).mockResolvedValue(BOARD_FIXTURE)
    const update = vi.mocked(api.updateMarker).mockResolvedValue(MARKER_FIXTURE)
    const close = vi.fn(),
      cancel = vi.fn(),
      changed = vi.fn()
    render(
      <MarkerEditDock
        item={MARKER_FIXTURE}
        container={document.body}
        onClose={close}
        onCancelEdit={cancel}
        onChanged={changed}
      />,
    )
    const dock = screen.getByRole('region', { name: 'Edit Marker' })
    expect(within(dock).getByRole('form', { name: 'Edit Marker' })).toBeInTheDocument()
    expect(screen.queryByRole('dialog')).toBeNull()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled())
    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'My edit' },
    })
    fireEvent.pointerDown(document.body)
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save to another Board' }))
    const picker = await screen.findByRole('dialog', { name: 'Save to' })
    const row = within(picker).getByText(BOARD_FIXTURE.name).closest('[role="button"]')!
    fireEvent.pointerDown(row)
    fireEvent.click(row)
    fireEvent.click(row)
    expect(row).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(within(picker).getByRole('button', { name: 'Done' }))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(update).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ title: 'My edit', version: 3 }),
        false,
      ),
    )
    expect(changed).toHaveBeenCalledOnce()
    expect(cancel).toHaveBeenCalledOnce()
  })
  it('renders no form for a read-only Marker', () => {
    render(
      <MarkerEditDock
        item={{ ...MARKER_FIXTURE, permissions: { can_edit: false, can_delete: false } }}
        container={document.body}
        onClose={() => {}}
      />,
    )
    expect(screen.getByRole('region', { name: 'Edit Marker' })).toBeInTheDocument()
    expect(screen.queryByRole('form')).toBeNull()
  })
})
