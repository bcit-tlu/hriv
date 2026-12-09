import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as api from '../../src/api'
import { AuthContext } from '../../src/authContextValue'
import MarkerSaveToDialog from '../../src/components/MarkerSaveToDialog'
import { BOARD_AUTH, BOARD_ITEMS, BOARDS_FIXTURES } from '../../src/components/boardsFixtures'

vi.mock('../../src/api', async (importOriginal) => ({
  ...(await importOriginal<typeof api>()),
  fetchBoard: vi.fn(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.fetchBoard).mockImplementation(
    async (id) => BOARDS_FIXTURES.find((board) => board.id === id) ?? BOARDS_FIXTURES[0],
  )
})

const baseProps = {
  items: [BOARD_ITEMS[0]],
  source: BOARDS_FIXTURES[0],
  error: null,
  busy: false,
  conflict: false,
  onClose: vi.fn(),
  onSave: vi.fn(),
  onReload: vi.fn(),
}

function renderDialog(props: Partial<React.ComponentProps<typeof MarkerSaveToDialog>> = {}) {
  return render(
    <AuthContext.Provider value={BOARD_AUTH}>
      <MarkerSaveToDialog {...baseProps} {...props} />
    </AuthContext.Provider>,
  )
}

describe('MarkerSaveToDialog', () => {
  it('keeps the empty state as plain text without onCreateBoard', () => {
    renderDialog({ boards: [] })
    expect(screen.getByText(/No other editable Boards\./)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Create a Board' })).toBeNull()
  })

  it('uses the add-mode empty copy', () => {
    renderDialog({ boards: [], mode: 'add' })
    expect(screen.getByText(/No Boards you own can take this Marker\./)).toBeVisible()
  })

  it('calls onCreateBoard from the empty-state link', () => {
    const onCreateBoard = vi.fn()
    renderDialog({ boards: [], onCreateBoard })
    fireEvent.click(screen.getByRole('button', { name: 'Create a Board' }))
    expect(onCreateBoard).toHaveBeenCalledTimes(1)
  })

  it('targets a Board that appears in the options after creation', async () => {
    const created = { ...BOARDS_FIXTURES[0], id: 11, name: 'Fresh board' }
    vi.mocked(api.fetchBoard).mockResolvedValue(created)
    const view = renderDialog({ boards: [], onCreateBoard: vi.fn() })
    view.rerender(
      <AuthContext.Provider value={BOARD_AUTH}>
        <MarkerSaveToDialog {...baseProps} boards={[created]} onCreateBoard={vi.fn()} />
      </AuthContext.Provider>,
    )
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Destination Board' })).toHaveTextContent(
        'Fresh board',
      ),
    )
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled())
  })
})
