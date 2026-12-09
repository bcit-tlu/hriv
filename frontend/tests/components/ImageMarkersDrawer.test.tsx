import { useRef, useState } from 'react'
import { act, fireEvent, render, renderHook, screen, within, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { alpha, createTheme, ThemeProvider } from '@mui/material/styles'
import Drawer, {
  ImageMarkersList,
  ImageMarkersTrigger,
} from '../../src/components/ImageMarkersDrawer'
import { useMarkerVisibilityPrefs } from '../../src/useMarkerVisibilityPrefs'
import { buildTheme, markerAccentColor } from '../../src/theme'
import { MARKER_FIXTURE } from '../../src/components/markerFixtures'
import { BOARD_USER, BOARDS_FIXTURES } from '../../src/components/boardsFixtures'
import type { ApiBoard, ApiMarker, User } from '../../src/types'
import type { DragEndEvent, DragDropProvider } from '@dnd-kit/react'

const drag = vi.hoisted(() => ({ end: null as ((event: DragEndEvent) => void) | null }))
vi.mock('@dnd-kit/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/react')>()
  return {
    ...actual,
    DragDropProvider: (props: React.ComponentProps<typeof DragDropProvider>) => {
      drag.end = props.onDragEnd as (event: DragEndEvent) => void
      return <actual.DragDropProvider {...props} />
    },
  }
})

const boards = [BOARDS_FIXTURES[0], BOARDS_FIXTURES[2]]
// Board 1 'Architecture inspiration' (id 1), Board 2 'Shared discoveries' (id 2).
const rows: ApiMarker[] = [
  MARKER_FIXTURE,
  { ...MARKER_FIXTURE, id: 8, title: 'My second', source: 'mine' },
  {
    ...MARKER_FIXTURE,
    id: 9,
    title: 'Instructor view',
    source: 'instructor',
    board_ids: [2],
    permissions: { can_edit: false, can_delete: false },
  },
  {
    ...MARKER_FIXTURE,
    id: 10,
    title: 'Public view',
    source: 'public',
    board_ids: [2],
    permissions: { can_edit: false, can_delete: false },
  },
]
// A public Board owned by another student — lands in the collapsed Public & Shared tier.
const classmateBoard: ApiBoard = {
  ...BOARDS_FIXTURES[2],
  id: 4,
  name: 'Classmate picks',
  visibility: 'public',
  owners: [{ user_id: 42, program_id: null, name: 'Sam', role: 'student' }],
}
const classmateView: ApiMarker = {
  ...MARKER_FIXTURE,
  id: 13,
  title: 'Classmate view',
  source: 'public',
  board_ids: [4],
  permissions: { can_edit: false, can_delete: false },
}
function Example({
  items = rows,
  allItems,
  boards: boardsProp = boards,
  boardsPending = false,
  currentUser = BOARD_USER,
  onOpenBoard = vi.fn(),
  onSelect = vi.fn(),
  onEdit = vi.fn(),
  error,
  focusId,
  selectedId,
  draftTitle,
  onReorder,
  starredOnly,
  onStarredOnlyChange,
  starredCount,
  fullPage,
}: {
  items?: ApiMarker[]
  allItems?: ApiMarker[]
  boards?: typeof boards
  boardsPending?: boolean
  currentUser?: User | null
  onOpenBoard?: (boardId: number) => void
  onSelect?: (item: ApiMarker) => void
  onEdit?: (item: ApiMarker) => void
  error?: string
  focusId?: number
  selectedId?: number
  draftTitle?: string
  onReorder?: (ordered: ApiMarker[]) => void
  starredOnly?: boolean
  onStarredOnlyChange?: (value: boolean) => void
  starredCount?: number
  fullPage?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [pinned, setPinned] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const prefs = useMarkerVisibilityPrefs(9)
  return (
    <div style={{ position: 'relative', width: 600, height: 600 }}>
      <ImageMarkersTrigger
        open={open}
        pinned={pinned}
        count={items.length}
        onOpenChange={setOpen}
        triggerRef={triggerRef}
        drawerId="drawer"
      />
      <Drawer
        drawerId="drawer"
        open={open}
        pinned={pinned}
        onPinnedChange={setPinned}
        onOpenChange={setOpen}
        triggerRef={triggerRef}
        items={items}
        allItems={allItems}
        boards={boardsPending ? undefined : boardsProp}
        currentUser={currentUser}
        prefs={prefs}
        error={error}
        focusId={focusId}
        selectedId={selectedId}
        onSelect={onSelect}
        onEdit={onEdit}
        onOpenBoard={onOpenBoard}
        onReorder={onReorder}
        draftTitle={draftTitle}
        starredOnly={starredOnly}
        onStarredOnlyChange={onStarredOnlyChange}
        starredCount={starredCount}
        fullPage={fullPage}
      />
    </div>
  )
}
function ListExample({ open }: { open: boolean }) {
  const prefs = useMarkerVisibilityPrefs(9)
  return (
    <ImageMarkersList
      drawerId="list"
      open={open}
      items={rows}
      boards={boards}
      currentUser={BOARD_USER}
      prefs={prefs}
      focusId={MARKER_FIXTURE.id}
      onSelect={vi.fn()}
      onEdit={vi.fn()}
    />
  )
}
beforeEach(() => localStorage.clear())
function openOptions(name: string) {
  fireEvent.click(screen.getByRole('button', { name: `${name} options` }))
}
function toggleMarker(name: string, group = false) {
  if (group) {
    fireEvent.click(screen.getByRole('button', { name: `${name} markers` }))
    return
  }
  openOptions(name)
  fireEvent.click(screen.getByRole('menuitemcheckbox', { name: `${name} marker` }))
}
describe('ImageMarkersDrawer', () => {
  it('scales rows, headings and controls to the presenter baseline in full page', () => {
    render(<Example fullPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const section = screen
      .getByRole('button', { name: 'Open Board: Architecture inspiration' })
      .closest('section')!
    expect(within(section).getByText('Rose window')).toHaveClass('MuiTypography-body1')
    expect(within(section).getByText('Architecture inspiration')).toHaveClass(
      'MuiTypography-subtitle1',
    )
    const pin = section.querySelector('[data-testid="RoomIcon"]')
    expect(pin).toHaveStyle({ fontSize: '20px' })
  })
  it('keeps the compact variants in normal view', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const section = screen
      .getByRole('button', { name: 'Open Board: Architecture inspiration' })
      .closest('section')!
    expect(within(section).getByText('Rose window')).toHaveClass('MuiTypography-caption')
    expect(within(section).getByText('Architecture inspiration')).toHaveClass('MuiTypography-body2')
  })
  it.each(['light', 'dark'] as const)(
    'renders Board headings in brand primary.main and section labels neutral on background.default (%s)',
    (mode) => {
      const theme = buildTheme(mode)
      render(
        <ThemeProvider theme={theme}>
          <Example items={[...rows, classmateView]} boards={[...boards, classmateBoard]} />
        </ThemeProvider>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
      const boardHeading = screen.getByRole('button', {
        name: 'Open Board: Architecture inspiration',
      })
      expect(boardHeading).toHaveStyle({ color: theme.palette.primary.main })
      expect(within(boardHeading).getByText('Architecture inspiration')).not.toHaveStyle({
        textDecorationLine: 'underline',
      })
      // The header band sits on the opposite background token (paper
      // surfaces → background.default) so the red keeps 4.5:1.
      expect(boardHeading.parentElement).toHaveStyle({
        backgroundColor: theme.palette.background.default,
      })
      const sharedHeading = screen.getByRole('button', { name: 'Public & Shared' })
      // A disclosure label, not a link — neutral text.primary like the
      // Links / Image details headings (operator ruling 2026-12-09).
      expect(sharedHeading).toHaveStyle({
        color: theme.palette.text.primary,
      })
      expect(sharedHeading.parentElement).toHaveStyle({
        backgroundColor: theme.palette.background.default,
      })
      // Right-pointing chevron collapsed, down chevron expanded.
      expect(within(sharedHeading).getByTestId('ChevronRightIcon')).toBeInTheDocument()
      expect(within(sharedHeading).queryByTestId('ExpandMoreIcon')).toBeNull()
      fireEvent.click(sharedHeading)
      expect(within(sharedHeading).getByTestId('ExpandMoreIcon')).toBeInTheDocument()
      expect(within(sharedHeading).queryByTestId('ChevronRightIcon')).toBeNull()
      fireEvent.click(sharedHeading)
      // No focus ripple (it would tint the band under the red text);
      // focus-visible shows a primary outline instead.
      for (const heading of [boardHeading, sharedHeading]) {
        expect(heading.querySelector('.MuiTouchRipple-root')).toBeNull()
        heading.classList.add('Mui-focusVisible')
        expect(heading).toHaveStyle({
          outlineStyle: 'solid',
          outlineWidth: '2px',
          outlineColor: theme.palette.primary.main,
        })
        heading.classList.remove('Mui-focusVisible')
      }
    },
  )
  it.each(['light', 'dark'] as const)(
    'uses the background.default header band in the embedded list (%s)',
    (mode) => {
      function Embedded() {
        const prefs = useMarkerVisibilityPrefs(9)
        return (
          <ImageMarkersList
            drawerId="list"
            open
            items={[...rows, classmateView]}
            boards={[...boards, classmateBoard]}
            currentUser={BOARD_USER}
            prefs={prefs}
            onSelect={vi.fn()}
            onEdit={vi.fn()}
            onOpenBoard={vi.fn()}
          />
        )
      }
      const theme = buildTheme(mode)
      render(
        <ThemeProvider theme={theme}>
          <Embedded />
        </ThemeProvider>,
      )
      const boardHeading = screen.getByRole('button', {
        name: 'Open Board: Architecture inspiration',
      })
      expect(boardHeading).toHaveStyle({ color: theme.palette.primary.main })
      expect(boardHeading.parentElement).toHaveStyle({
        backgroundColor: theme.palette.background.default,
      })
    },
  )
  it.each([undefined, MARKER_FIXTURE.id])(
    'preserves the requested row focus after opening an unpinned drawer, focusId=%s',
    async (focusId) => {
      vi.useFakeTimers()
      try {
        const { rerender } = render(<Example />)
        rerender(<Example focusId={focusId} selectedId={focusId} />)
        fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
        const target = screen.getByRole('button', {
          name: focusId == null ? 'Close Markers' : 'View Marker: Rose window',
        })
        if (focusId != null) expect(target).toHaveFocus()
        await act(async () => {
          await vi.advanceTimersByTimeAsync(1000)
        })
        expect(target).toHaveFocus()
      } finally {
        vi.useRealTimers()
      }
    },
  )
  it.each([undefined, 'Unable to load Markers'])(
    'keeps focus when a requested row is unavailable, error=%s',
    (error) => {
      const { rerender } = render(<Example items={[]} error={error} />)
      fireEvent.click(screen.getByRole('button', { name: 'Markers (0)' }))
      const close = screen.getByRole('button', { name: 'Close Markers' })
      close.focus()
      rerender(<Example items={[]} error={error} focusId={99} />)
      expect(close).toHaveFocus()
    },
  )
  it('focuses and scrolls the requested saved row without re-focusing on reload', async () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    const scroll = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    try {
      const { rerender } = render(<Example />)
      fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
      const created = { ...MARKER_FIXTURE, id: 99, title: 'New saved view' }
      rerender(<Example items={[...rows, created]} focusId={99} selectedId={99} />)
      const row = await screen.findByRole('button', { name: 'View Marker: New saved view' })
      await waitFor(() => expect(row).toHaveFocus())
      expect(row).toHaveAttribute('aria-pressed', 'true')
      expect(scroll).toHaveBeenCalledWith({ block: 'nearest' })
      const group = screen.getByRole('button', {
        name: 'Open Board: Architecture inspiration',
      })
      group.focus()
      rerender(<Example items={[...rows, created]} focusId={99} selectedId={99} />)
      expect(group).toHaveFocus()
      expect(scroll).toHaveBeenCalledTimes(1)
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original)
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
  it('skips row focus and scroll in the embedded list while the host panel is closed', () => {
    const original = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollIntoView')
    const scroll = vi.fn()
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      configurable: true,
      value: scroll,
    })
    try {
      render(<ListExample open={false} />)
      const row = screen.getByRole('button', { name: 'View Marker: Rose window' })
      expect(row).not.toHaveFocus()
      expect(scroll).not.toHaveBeenCalled()
    } finally {
      if (original) Object.defineProperty(Element.prototype, 'scrollIntoView', original)
      else Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    }
  })
  it('focuses and scrolls the requested row in the embedded list while the panel is open', () => {
    render(<ListExample open />)
    expect(screen.getByRole('button', { name: 'View Marker: Rose window' })).toHaveFocus()
  })
  it.each(['pointerDown', 'mouseDown', 'touchStart', 'click'] as const)(
    'closes immediately on outside %s but ignores its menu portal',
    async (event) => {
      render(<Example />)
      const trigger = screen.getByRole('button', { name: 'Markers (4)' })
      fireEvent.click(trigger)
      openOptions('Rose window')
      fireEvent[event](screen.getByRole('menuitemcheckbox', { name: 'Rose window marker' }))
      expect(trigger).toHaveAttribute('aria-expanded', 'true')
      fireEvent[event](document.body)
      expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await waitFor(() => expect(document.querySelector('.MuiModal-root')).toBeNull())
    },
  )
  it('pins as page furniture, ignores outside presses and Escape, and stays open when unpinned', () => {
    render(<Example />)
    const trigger = screen.getByRole('button', { name: 'Markers (4)' })
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('button', { name: 'Pin Markers' }))
    expect(screen.getByRole('button', { name: 'Unpin Markers' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(screen.queryByRole('button', { name: 'Close Markers' })).toBeNull()
    fireEvent.pointerDown(document.body)
    fireEvent.click(document.body)
    fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' })
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    expect(trigger).toHaveAttribute('aria-disabled', 'true')
    openOptions('Rose window')
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Rose window marker' }))
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    fireEvent.click(screen.getByRole('button', { name: 'Unpin Markers' }))
    expect(trigger).toHaveAttribute('aria-expanded', 'true')
    fireEvent.pointerDown(document.body)
    expect(trigger).toHaveAttribute('aria-expanded', 'false')
  })
  it('removes the modal backdrop after a row marker toggle and writes Board labels without one', async () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    fireEvent.click(screen.getByRole('button', { name: 'Architecture inspiration labels' }))
    expect(document.querySelector('.MuiModal-root')).toBeNull()
    toggleMarker('Architecture inspiration', true)
    expect(
      screen.getByRole('button', { name: 'Architecture inspiration markers' }),
    ).toHaveAttribute('aria-pressed', 'false')
    toggleMarker('Architecture inspiration', true)
    fireEvent.click(screen.getByRole('button', { name: 'Rose window options' }))
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
    // No per-row label item — labels are a per-Board preference (#2067).
    expect(screen.getAllByRole('menuitemcheckbox').map((item) => item.textContent)).toEqual([
      'Hide marker',
    ])
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'Rose window marker' }))
    await waitFor(() => expect(document.querySelector('.MuiModal-root')).toBeNull())
    toggleMarker('Architecture inspiration', true)
    expect(
      screen.getByRole('button', { name: 'Architecture inspiration markers' }),
    ).toHaveAttribute('aria-pressed', 'true')
  })
  it.each(['light', 'dark'] as const)('uses %s theme colors for the trigger', (mode) => {
    const theme = createTheme({ palette: { mode, common: { black: '#102030', white: '#f0e0d0' } } })
    render(
      <ThemeProvider theme={theme}>
        <Example />
      </ThemeProvider>,
    )
    expect(screen.getByRole('button', { name: 'Markers (4)' })).toHaveStyle({
      backgroundColor: alpha(theme.palette.common.black, 1 / 3),
      color: theme.palette.common.white,
    })
  })
  it('groups rows under their Boards, links headings to the Board dialog and restricts editing', () => {
    const select = vi.fn()
    const edit = vi.fn()
    const openBoard = vi.fn()
    render(<Example onSelect={select} onEdit={edit} onOpenBoard={openBoard} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(screen.queryByRole('heading', { name: /^Markers \(/ })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Architecture inspiration' })).toHaveClass(
      'MuiTypography-body2',
    )
    expect(screen.getByRole('heading', { name: 'Shared discoveries' })).toBeVisible()
    expect(
      within(screen.getByRole('region', { name: 'Architecture inspiration' })).getAllByRole(
        'button',
        { name: /^View Marker:/ },
      ),
    ).toHaveLength(2)
    expect(
      within(screen.getByRole('region', { name: 'Shared discoveries' })).getAllByRole('button', {
        name: /^View Marker:/,
      }),
    ).toHaveLength(2)
    fireEvent.click(screen.getByRole('button', { name: 'Open Board: Architecture inspiration' }))
    expect(openBoard).toHaveBeenCalledWith(1)
    expect(select).not.toHaveBeenCalled()
    fireEvent.click(
      screen.getByRole('button', { name: 'View Marker: Public view (marker hidden)' }),
    )
    expect(select).toHaveBeenCalledWith(rows[3])
    fireEvent.click(screen.getByRole('button', { name: 'Instructor view options' }))
    expect(screen.queryByRole('menuitem', { name: 'Edit' })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: 'Delete' })).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Rose window options' }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Edit' }))
    expect(edit).toHaveBeenCalledWith(rows[0])
    expect(select).toHaveBeenCalledTimes(1)
  })
  it('lists a Marker under every associated Board and falls back to Other for unknown Boards', () => {
    const item = {
      ...MARKER_FIXTURE,
      id: 11,
      title: 'Shared view',
      board_ids: [2],
      pointer_board_ids: [1],
    }
    const orphan = { ...MARKER_FIXTURE, id: 12, title: 'Orphan view', board_ids: [99] }
    render(<Example items={[item, orphan]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (2)' }))
    expect(
      within(screen.getByRole('region', { name: 'Architecture inspiration' })).getByRole('button', {
        name: 'View Marker: Shared view',
      }),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Shared discoveries' })).getByRole('button', {
        name: 'View Marker: Shared view',
      }),
    ).toBeInTheDocument()
    expect(
      within(screen.getByRole('region', { name: 'Other' })).getByRole('button', {
        name: 'View Marker: Orphan view',
      }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open Board: Other' })).not.toBeInTheDocument()
  })
  it('shows a Boards loading row while the board list is pending', () => {
    render(<Example boardsPending />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(screen.getByText('Loading Boards…')).toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })
  it('groups the unsaved draft under an Unsaved heading', () => {
    render(<Example draftTitle="Window study" />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const group = screen.getByRole('region', { name: 'Unsaved' })
    expect(within(group).getByText('Window study')).toBeInTheDocument()
    expect(within(group).queryByRole('button', { name: /^View Marker:/ })).not.toBeInTheDocument()
  })
  it('keeps labels independent, exposes mixed groups and writes the per-Board label preference', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const groupMarkers = screen.getByRole('button', {
      name: 'Architecture inspiration markers',
    })
    const groupLabels = screen.getByRole('button', {
      name: 'Architecture inspiration labels',
    })
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'true')
    expect(groupLabels).toHaveAttribute('aria-pressed', 'true')
    toggleMarker('Architecture inspiration', true)
    const hidden = screen.getByRole('button', { name: 'View Marker: Rose window (marker hidden)' })
    expect(within(hidden).getByText('Rose window')).toHaveStyle({
      color: createTheme().palette.text.secondary,
    })
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'false')
    expect(groupLabels).toBeDisabled()
    toggleMarker('Rose window')
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'mixed')
    expect(groupLabels).toBeEnabled()
    // The label toggle writes Board 1's label preference (#2067).
    fireEvent.click(groupLabels)
    expect(groupLabels).toHaveAttribute('aria-pressed', 'false')
    expect(within(groupLabels).getByTestId('LabelOffIcon')).toBeInTheDocument()
    expect(JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!).boards).toEqual([
      { id: 1, labelVisible: false },
    ])
    fireEvent.click(groupLabels)
    expect(groupLabels).toHaveAttribute('aria-pressed', 'true')
    expect(within(groupLabels).getByTestId('LabelIcon')).toBeInTheDocument()
    openOptions('My second')
    expect(screen.getByRole('menuitemcheckbox', { name: 'My second marker' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    toggleMarker('Architecture inspiration', true)
    openOptions('My second')
    expect(screen.getByRole('menuitemcheckbox', { name: 'My second marker' })).toHaveAttribute(
      'aria-checked',
      'true',
    )
  })
  it('toggles a whole board group from its heading icons without opening a menu', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(
      screen.queryByRole('button', { name: 'Architecture inspiration options' }),
    ).not.toBeInTheDocument()
    const groupMarkers = screen.getByRole('button', {
      name: 'Architecture inspiration markers',
    })
    const groupLabels = screen.getByRole('button', {
      name: 'Architecture inspiration labels',
    })
    fireEvent.click(groupMarkers)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'false')
    expect(groupLabels).toBeDisabled()
    expect(groupLabels).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(groupMarkers)
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'true')
    expect(groupLabels).toBeEnabled()
    fireEvent.click(groupLabels)
    expect(groupLabels).toHaveAttribute('aria-pressed', 'false')
  })
  it('paints the eye/label group toggles red while anything is hidden (#2068)', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const primary = (el: HTMLElement) => el.className.includes('MuiIconButton-colorPrimary')
    const groupMarkers = screen.getByRole('button', {
      name: 'Architecture inspiration markers',
    })
    const groupLabels = screen.getByRole('button', {
      name: 'Architecture inspiration labels',
    })
    // Fully on — the default colour.
    expect(primary(groupMarkers)).toBe(false)
    expect(primary(groupLabels)).toBe(false)
    // Mixed visibility reads as "something is hidden".
    toggleMarker('Rose window')
    expect(groupMarkers).toHaveAttribute('aria-pressed', 'mixed')
    expect(primary(groupMarkers)).toBe(true)
    // Labels off — red too; back on — default again.
    fireEvent.click(groupLabels)
    expect(primary(groupLabels)).toBe(true)
    fireEvent.click(groupLabels)
    expect(primary(groupLabels)).toBe(false)
    // All pins hidden: the eye stays red but the disabled label toggle keeps
    // its grey. The group toggle settles mixed to all-on first, so reaching
    // all-hidden takes a second press.
    toggleMarker('Architecture inspiration', true)
    toggleMarker('Architecture inspiration', true)
    expect(primary(groupMarkers)).toBe(true)
    expect(groupLabels).toBeDisabled()
    expect(primary(groupLabels)).toBe(false)
  })
  it('paints the active Favourites chip grey with a marker-blue star (#2068)', () => {
    const theme = createTheme()
    render(<Example items={rows} onStarredOnlyChange={vi.fn()} starredOnly starredCount={4} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const chip = screen.getByRole('button', { name: 'Favourites' })
    expect(chip).toHaveAttribute('aria-pressed', 'true')
    expect(chip).toHaveStyle({
      backgroundColor: '#E0E0E0',
      color: theme.palette.text.primary,
    })
    expect(within(chip).getByTestId('StarIcon')).toHaveStyle({
      color: markerAccentColor(theme),
    })
  })
  it('keeps the active Favourites chip grey under focus-visible (#2068)', () => {
    render(<Example items={rows} onStarredOnlyChange={vi.fn()} starredOnly starredCount={4} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const chip = screen.getByRole('button', { name: 'Favourites' })
    // MUI's default focus-visible background would wash the grey fill out.
    chip.classList.add('Mui-focusVisible')
    expect(chip).toHaveStyle({ backgroundColor: '#D6D6D6' })
    expect(within(chip).getByTestId('StarIcon')).toHaveStyle({
      color: markerAccentColor(createTheme()),
    })
  })
  it('uses the dark grey fill on the active Favourites chip in dark mode (#2068)', () => {
    const theme = createTheme({ palette: { mode: 'dark' } })
    render(
      <ThemeProvider theme={theme}>
        <Example items={rows} onStarredOnlyChange={vi.fn()} starredOnly starredCount={4} />
      </ThemeProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const chip = screen.getByRole('button', { name: 'Favourites' })
    expect(chip).toHaveStyle({
      backgroundColor: '#424242',
      color: theme.palette.text.primary,
    })
    expect(within(chip).getByTestId('StarIcon')).toHaveStyle({
      color: markerAccentColor(theme),
    })
    chip.classList.add('Mui-focusVisible')
    expect(chip).toHaveStyle({ backgroundColor: '#3D3D3D' })
  })
  it.each<[string, Parameters<typeof ImageMarkersTrigger>[0], string | RegExp]>([
    ['amber for an unseen new Marker', { badged: true }, /new marker/],
    ['red for hidden markers or labels', { hiddenActive: true }, /some markers or labels hidden/],
    [
      'red over Starred only',
      { hiddenActive: true, starredOnly: true },
      /some markers or labels hidden, showing starred markers only/,
    ],
    ['marker blue for Starred only alone', { starredOnly: true }, /showing starred markers only/],
    [
      'amber over red and blue',
      { badged: true, hiddenActive: true, starredOnly: true },
      /new marker/,
    ],
    // The blue cue never badges the open drawer's trigger (#2068).
    ['no blue on the open drawer', { open: true, starredOnly: true }, 'Markers (2)'],
    [
      'red stays on the open drawer while blue holds',
      { open: true, hiddenActive: true, starredOnly: true },
      'Markers (2, some markers or labels hidden)',
    ],
  ])('badges the trigger dot %s (#2068)', (_name, props, namePattern) => {
    render(
      <ImageMarkersTrigger
        open={false}
        count={2}
        onOpenChange={() => {}}
        triggerRef={{ current: null }}
        drawerId="drawer"
        {...props}
      />,
    )
    const dot = screen
      .getByRole('button', { name: namePattern })
      .querySelector('.MuiBadge-dot') as HTMLElement
    // MUI adds no class for the default colour — marker blue rides on it.
    if (props.badged) {
      expect(dot).toHaveClass('MuiBadge-colorWarning')
    } else if (props.hiddenActive) {
      expect(dot).toHaveClass('MuiBadge-colorPrimary')
    } else if (props.open) {
      expect(dot).toHaveClass('MuiBadge-invisible')
    } else {
      expect(dot).not.toHaveClass('MuiBadge-colorPrimary')
      expect(dot).not.toHaveClass('MuiBadge-colorWarning')
      expect(dot).toHaveStyle({ backgroundColor: markerAccentColor(createTheme()) })
    }
  })
  it('badges a row whose ⋮-written visibility differs from its group (#2068)', () => {
    render(<Example items={rows} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    // 'My second' shares Board 1 with 'Rose window' — hiding it alone mixes
    // the group, and the ⋮ write flags it as individual.
    toggleMarker('My second')
    const options = screen.getByRole('button', {
      name: 'My second options, visibility differs from its Board',
    })
    expect(options.querySelector('.MuiBadge-dot')).toHaveClass('MuiBadge-colorPrimary')
    // 'Rose window' was never individually set — no badge.
    expect(
      screen.getByRole('button', { name: 'Rose window options' }).querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-invisible')
    // Showing it again restores agreement — flag stays but nothing differs.
    // The ⋮ button carries the badged accessible name while it's hidden.
    fireEvent.click(options)
    fireEvent.click(screen.getByRole('menuitemcheckbox', { name: 'My second marker' }))
    expect(
      screen.getByRole('button', { name: 'My second options' }).querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-invisible')
  })
  it('clears the differs badge when the Board eye rewrites the group (#2068)', () => {
    render(<Example items={rows} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    toggleMarker('My second')
    expect(
      screen.getByRole('button', {
        name: 'My second options, visibility differs from its Board',
      }),
    ).toBeInTheDocument()
    // The Board header eye writes the whole group — the individual flag is
    // dropped, and once the rows agree again there is no badge either way.
    toggleMarker('Architecture inspiration', true)
    toggleMarker('Architecture inspiration', true)
    expect(screen.getByRole('button', { name: 'My second options' })).toBeInTheDocument()
  })
  it('drops the badge when a reveal write clears the individual flag (#2068)', () => {
    const seed = renderHook(() => useMarkerVisibilityPrefs(9))
    // 'My second' hidden by its own ⋮ (flagged); the Board eye then hides
    // 'Rose window' too — a group write, so no flag.
    act(() => seed.result.current.setItem({ id: 8, source: 'mine' }, 'markerVisible', false))
    act(() => seed.result.current.setItems([{ id: 7, source: 'mine' }], 'markerVisible', false))
    // The Edit/focus reveal un-hides it — a leftover flag must not spread
    // back in, so the mixed group alone does not badge the row.
    act(() =>
      seed.result.current.setItem({ id: 8, source: 'mine' }, 'markerVisible', true, {
        individual: false,
      }),
    )
    seed.unmount()
    render(<Example items={rows} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(
      screen.getByRole('button', { name: 'My second options' }).querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-invisible')
    expect(
      screen.getByRole('button', { name: 'Rose window options' }).querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-invisible')
  })
  it('badges an individually shown public row among still-hidden siblings (#2068)', () => {
    const publicA = {
      ...MARKER_FIXTURE,
      id: 20,
      title: 'Public A',
      source: 'public' as const,
      board_ids: [2],
      permissions: { can_edit: false, can_delete: false },
    }
    const publicB = { ...publicA, id: 21, title: 'Public B' }
    render(<Example items={[publicA, publicB]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (2)' }))
    // Both rest hidden under 'Shared discoveries' — showing one by its ⋮
    // differs from the still-hidden sibling.
    toggleMarker('Public A')
    expect(
      screen
        .getByRole('button', {
          name: 'Public A options, visibility differs from its Board',
        })
        .querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-colorPrimary')
    expect(
      screen.getByRole('button', { name: 'Public B options' }).querySelector('.MuiBadge-dot'),
    ).toHaveClass('MuiBadge-invisible')
  })
  it('lets a partially hidden group still hide its visible labels', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    // One pin hidden must not pin the toggle on "Show" — labels belong to
    // visible markers only.
    toggleMarker('My second')
    const groupLabels = screen.getByRole('button', {
      name: 'Architecture inspiration labels',
    })
    expect(groupLabels).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(groupLabels)
    expect(groupLabels).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(groupLabels)
    expect(groupLabels).toHaveAttribute('aria-pressed', 'true')
  })
  it('restores focus on Escape and persists label-only state through remount', async () => {
    const first = render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    toggleMarker('Rose window')
    fireEvent.keyDown(screen.getByRole('complementary'), { key: 'Escape' })
    expect(screen.getByRole('button', { name: 'Markers (4)' })).toHaveFocus()
    first.unmount()
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Rose window options, visibility differs from its Board',
      }),
    )
    const menu = screen.getByRole('menu')
    expect(
      within(menu)
        .getAllByRole('menuitemcheckbox')
        .map((item) => item.textContent),
    ).toEqual(['Show marker'])
    expect(
      within(menu).getByRole('menuitemcheckbox', { name: 'Rose window marker' }),
    ).toHaveAttribute('aria-checked', 'false')
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Edit', 'Delete'])
    expect(screen.queryByRole('menuitemcheckbox', { name: /labels/ })).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Close Markers' }))
    await waitFor(() => expect(screen.queryByRole('complementary')).toBeNull())
  })
  it.each([undefined, 'Unable to load Markers.'])('handles empty/error data %s', (error) => {
    render(<Example items={[]} error={error} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (0)' }))
    expect(error ? screen.getByRole('alert') : screen.getByText(/No Markers/)).toBeInTheDocument()
    expect(screen.queryByRole('switch')).not.toBeInTheDocument()
    expect(screen.queryByRole('region')).not.toBeInTheDocument()
  })
  it('hides Boards without rows while keeping populated groups usable', () => {
    render(<Example items={[rows[0]]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (1)' }))
    expect(screen.getByRole('button', { name: 'Architecture inspiration markers' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Architecture inspiration labels' })).toBeEnabled()
    expect(screen.queryByRole('region', { name: 'Shared discoveries' })).not.toBeInTheDocument()
  })
  it('orders groups Unsaved, your Boards, instructor Boards, Public & Shared, then Other', () => {
    const orphan = { ...MARKER_FIXTURE, id: 14, title: 'Orphan view', board_ids: [99] }
    render(
      <Example
        items={[...rows, classmateView, orphan]}
        boards={[...boards, classmateBoard]}
        draftTitle="Window study"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (6)' }))
    expect(
      screen.getAllByRole('region').map((region) => region.getAttribute('aria-label')),
    ).toEqual([
      'Unsaved',
      'Architecture inspiration',
      'Shared discoveries',
      'Public & Shared',
      'Other',
    ])
  })
  it('keeps classmate Boards behind a collapsed Public & Shared section with hidden markers', () => {
    render(<Example items={[...rows, classmateView]} boards={[...boards, classmateBoard]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
    const section = screen.getByRole('region', { name: 'Public & Shared' })
    expect(screen.queryByRole('region', { name: 'Classmate picks' })).not.toBeInTheDocument()
    expect(
      within(section).getByRole('button', { name: 'Public & Shared markers' }),
    ).toHaveAttribute('aria-pressed', 'false')
    expect(within(section).getByRole('button', { name: 'Public & Shared labels' })).toBeDisabled()
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared' }))
    const boardGroup = screen.getByRole('region', { name: 'Classmate picks' })
    expect(
      within(boardGroup).getByRole('button', {
        name: 'View Marker: Classmate view (marker hidden)',
      }),
    ).toBeInTheDocument()
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared markers' }))
    expect(
      within(boardGroup).getByRole('button', { name: 'View Marker: Classmate view' }),
    ).toBeInTheDocument()
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared markers' }))
    expect(
      within(boardGroup).getByRole('button', {
        name: 'View Marker: Classmate view (marker hidden)',
      }),
    ).toBeInTheDocument()
  })
  it('lists a Marker on one of your Boards and a shared Board under both headings', () => {
    const dual = { ...MARKER_FIXTURE, id: 15, title: 'Cross-listed', board_ids: [1, 4] }
    render(<Example items={[dual]} boards={[...boards, classmateBoard]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (1)' }))
    expect(
      within(screen.getByRole('region', { name: 'Architecture inspiration' })).getByRole('button', {
        name: 'View Marker: Cross-listed',
      }),
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Public & Shared' }))
    expect(
      within(screen.getByRole('region', { name: 'Classmate picks' })).getByRole('button', {
        name: 'View Marker: Cross-listed',
      }),
    ).toBeInTheDocument()
  })
  it('expands the shared section to focus a requested row inside it', async () => {
    const { rerender } = render(<Example items={[classmateView]} boards={[classmateBoard]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (1)' }))
    rerender(
      <Example items={[classmateView]} boards={[classmateBoard]} focusId={13} selectedId={13} />,
    )
    const row = await screen.findByRole('button', {
      name: 'View Marker: Classmate view (marker hidden)',
    })
    await waitFor(() => expect(row).toHaveFocus())
    expect(row).toHaveAttribute('aria-pressed', 'true')
  })
  it('renders reorder handles on editable rows only when onReorder is set', () => {
    const onReorder = vi.fn()
    render(<Example onReorder={onReorder} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(screen.getByRole('button', { name: 'Reorder Rose window' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Reorder My second' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Reorder Instructor view' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Reorder Public view' })).toBeNull()
  })
  it('hides reorder handles without onReorder', () => {
    render(<Example />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    expect(screen.queryByRole('button', { name: /^Reorder / })).toBeNull()
  })
  it('emits the image editable order merged after a drop', () => {
    const onReorder = vi.fn()
    render(<Example onReorder={onReorder} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    drag.end?.({
      canceled: false,
      operation: {
        source: {
          id: 'board:1:item:8',
          type: 'drawer-marker:board:1:mine',
          index: 0,
          initialIndex: 1,
        },
      },
    } as unknown as DragEndEvent)
    expect(onReorder).toHaveBeenCalledTimes(1)
    expect(onReorder.mock.calls[0][0].map((row: ApiMarker) => row.id)).toEqual([8, 7])
  })
  it('writes every shared Board pref from the Public & Shared header toggle', () => {
    render(<Example items={[...rows, classmateView]} boards={[...boards, classmateBoard]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
    // Public-source pins start hidden — the label toggle stays disabled until
    // the section shows a marker.
    const toggle = screen.getByRole('button', { name: 'Public & Shared labels' })
    expect(toggle).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Public & Shared markers' }))
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!).boards).toEqual([
      { id: 4, labelVisible: false },
    ])
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
  })
  it('reports a mixed Public & Shared label state when some shared Boards are off', () => {
    const peerBoard: ApiBoard = { ...classmateBoard, id: 5, name: 'Peer picks' }
    const peerView: ApiMarker = {
      ...classmateView,
      id: 16,
      title: 'Peer view',
      board_ids: [5],
    }
    render(
      <Example
        items={[...rows, classmateView, peerView]}
        boards={[...boards, classmateBoard, peerBoard]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (6)' }))
    const section = screen.getByRole('region', { name: 'Public & Shared' })
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared markers' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared' }))
    // Turn one Board group's labels off — the section header goes mixed.
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Classmate picks' })).getByRole('button', {
        name: 'Classmate picks labels',
      }),
    )
    expect(within(section).getByRole('button', { name: 'Public & Shared labels' })).toHaveAttribute(
      'aria-pressed',
      'mixed',
    )
    // A click from mixed turns every shared Board back on.
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared labels' }))
    expect(within(section).getByRole('button', { name: 'Public & Shared labels' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    expect(JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!).boards).toEqual([
      { id: 4, labelVisible: true },
      { id: 5, labelVisible: true },
    ])
  })
  it('ignores shared Boards with no rows on this image in the header toggle', () => {
    const emptySharedBoard: ApiBoard = { ...classmateBoard, id: 6, name: 'Quiet picks' }
    render(
      <Example
        items={[...rows, classmateView]}
        boards={[...boards, classmateBoard, emptySharedBoard]}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
    const section = screen.getByRole('region', { name: 'Public & Shared' })
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared markers' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared' }))
    // Hide the rendered Board's labels — a rowless Board's pref (default on)
    // must not push the header to mixed, and it gets no write.
    fireEvent.click(
      within(screen.getByRole('region', { name: 'Classmate picks' })).getByRole('button', {
        name: 'Classmate picks labels',
      }),
    )
    expect(within(section).getByRole('button', { name: 'Public & Shared labels' })).toHaveAttribute(
      'aria-pressed',
      'false',
    )
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared labels' }))
    // The rowless Board 6 is never written; the rewrite of Board 4 replaces
    // its earlier entry rather than appending a duplicate.
    expect(JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!).boards).toEqual([
      { id: 4, labelVisible: true },
    ])
  })
  it('writes shared Boards with only unstarred markers under Starred only', () => {
    const peerBoard: ApiBoard = { ...classmateBoard, id: 6, name: 'Peer picks' }
    const peerView: ApiMarker = {
      ...classmateView,
      id: 16,
      title: 'Peer view',
      board_ids: [6],
      favourite: false,
    }
    const starredView = { ...classmateView, favourite: true }
    // Starred only filters `items` to the starred row; Board 6's marker is
    // filtered out of the groups but still covered by the header toggle.
    render(
      <Example
        items={[...rows.filter((item) => item.favourite === true), starredView]}
        allItems={[...rows, starredView, peerView]}
        boards={[...boards, classmateBoard, peerBoard]}
        starredOnly
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
    const section = screen.getByRole('region', { name: 'Public & Shared' })
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared markers' }))
    fireEvent.click(within(section).getByRole('button', { name: 'Public & Shared labels' }))
    expect(JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!).boards).toEqual([
      { id: 4, labelVisible: false },
      { id: 6, labelVisible: false },
    ])
  })
  it('writes Board ids and source-group defaults from the Other label toggle', () => {
    const orphan = {
      ...MARKER_FIXTURE,
      id: 12,
      title: 'Orphan view',
      board_ids: [99],
      source: 'mine' as const,
    }
    const free = {
      ...MARKER_FIXTURE,
      id: 15,
      title: 'Unboarded view',
      board_ids: [] as number[],
      source: 'instructor' as const,
    }
    render(<Example items={[orphan, free]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (2)' }))
    const toggle = screen.getByRole('button', { name: 'Other labels' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(toggle)
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    const stored = JSON.parse(localStorage.getItem('hriv.markerVisibility.9')!)
    expect(stored.boards).toEqual([{ id: 99, labelVisible: false }])
    expect(stored.groups.instructor.labelVisible).toBe(false)
    // The 'mine' group is untouched — its row carries a Board id.
    expect(stored.groups.mine.labelVisible).toBe(true)
  })
  it('colours the provenance pin icon per Board classification', () => {
    render(<Example items={[...rows, classmateView]} boards={[...boards, classmateBoard]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (5)' }))
    const icon = (region: string) =>
      within(screen.getByRole('region', { name: region })).getByTestId('RoomIcon')
    expect(screen.getByRole('region', { name: 'Architecture inspiration' })).toHaveAttribute(
      'data-provenance',
      'mine',
    )
    expect(icon('Architecture inspiration')).toHaveStyle({ color: '#1565C0' })
    expect(screen.getByRole('region', { name: 'Shared discoveries' })).toHaveAttribute(
      'data-provenance',
      'instructor',
    )
    expect(icon('Shared discoveries')).toHaveStyle({ color: '#B45309' })
    expect(screen.getByRole('region', { name: 'Public & Shared' })).toHaveAttribute(
      'data-provenance',
      'public',
    )
    expect(icon('Public & Shared')).toHaveStyle({ color: '#6B6966' })
    // Unsaved and Other carry no provenance icon.
    const orphan = { ...MARKER_FIXTURE, id: 14, title: 'Orphan view', board_ids: [99] }
    render(<Example items={[orphan]} draftTitle="Window study" />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (1)' }))
    expect(
      within(screen.getByRole('region', { name: 'Unsaved' })).queryByTestId('RoomIcon'),
    ).toBeNull()
    expect(screen.getByRole('region', { name: 'Unsaved' })).not.toHaveAttribute('data-provenance')
    expect(screen.getByRole('region', { name: 'Other' })).not.toHaveAttribute('data-provenance')
  })
  it('badges starred rows with a filled star only', () => {
    const plain = { ...MARKER_FIXTURE, id: 11, title: 'Plain view', favourite: false }
    render(<Example items={[MARKER_FIXTURE, plain]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (2)' }))
    const starred = screen.getByRole('button', { name: 'View Marker: Rose window' }).closest('li')!
    expect(within(starred).getByTitle('Starred')).toHaveStyle({
      color: markerAccentColor(createTheme()),
    })
    const unstarred = screen.getByRole('button', { name: 'View Marker: Plain view' }).closest('li')!
    expect(within(unstarred).queryByTitle('Starred')).toBeNull()
  })
  it('hides the starred-only toggle at zero starred and toggles the filter otherwise', () => {
    const onStarredOnlyChange = vi.fn()
    const plain = { ...MARKER_FIXTURE, id: 11, title: 'Plain view', favourite: false }
    const { unmount } = render(
      <Example
        items={[plain]}
        onStarredOnlyChange={onStarredOnlyChange}
        starredOnly={false}
        starredCount={0}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (1)' }))
    expect(screen.queryByRole('button', { name: 'Favourites' })).toBeNull()
    unmount()
    render(
      <Example
        items={[MARKER_FIXTURE, plain]}
        onStarredOnlyChange={onStarredOnlyChange}
        starredOnly={false}
        starredCount={1}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Markers (2)' }))
    const toggle = screen.getByRole('button', { name: 'Favourites' })
    expect(toggle).toHaveAttribute('aria-pressed', 'false')
    expect(within(toggle).getByTestId('StarBorderIcon')).toBeInTheDocument()
    fireEvent.click(toggle)
    expect(onStarredOnlyChange).toHaveBeenCalledWith(true)
  })
  it('renders the starred-only toggle pressed with the Star icon when on', () => {
    render(<Example items={rows} onStarredOnlyChange={vi.fn()} starredOnly starredCount={4} />)
    fireEvent.click(screen.getByRole('button', { name: 'Markers (4)' }))
    const toggle = screen.getByRole('button', { name: 'Favourites' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(within(toggle).getByTestId('StarIcon')).toBeInTheDocument()
  })
  it('shows the starred-only toggle in the embedded list header', () => {
    function Embedded() {
      const prefs = useMarkerVisibilityPrefs(9)
      return (
        <ImageMarkersList
          drawerId="list"
          items={rows}
          boards={boards}
          currentUser={BOARD_USER}
          prefs={prefs}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
          starredOnly={false}
          onStarredOnlyChange={vi.fn()}
          starredCount={2}
        />
      )
    }
    render(<Embedded />)
    expect(screen.getByRole('button', { name: 'Favourites' })).toBeInTheDocument()
  })
})
