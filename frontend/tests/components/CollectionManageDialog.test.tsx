/**
 * Tests for CollectionManageDialog (#1566) — the member-management surface
 * behind the collection page's Manage button.
 *
 * Since #1567 the dialog stages every membership edit locally: reorder,
 * remove, and search additions mutate a draft list only; Done commits the
 * staged ids through `onSaveMembers` exactly once. These tests assert the
 * staged contract — nothing persists mid-edit, and Done carries the full
 * final list (order + removals + additions).
 *
 * `DragDropProvider` is wrapped (not mocked) to capture `onDragStart` /
 * `onDragEnd`, so the real @dnd-kit `move()` semantics run against synthetic
 * operations that carry the projected-index fields the helper commits on.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, render, screen, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import * as api from '../../src/api'
import { AuthContext } from '../../src/authContextValue'
import type { AuthContextValue } from '../../src/authContextValue'
import type { Collection, Role, User } from '../../src/types'
import { makeCategory, makeCollection, makeImage } from '../helpers/fixtures'
import CollectionManageDialog, {
  type CollectionManageDialogProps,
  type StageAddImages,
} from '../../src/components/CollectionManageDialog'

// ── DragDropProvider wrapper — captures the handlers for direct calls ────
type SortableMeta = { index?: number; initialIndex?: number; group?: string }
type DragOperation = {
  source: ({ id: string | number } & SortableMeta) | null
  target: ({ id: string | number } & SortableMeta) | null
  canceled: boolean
}
type DragHandler = (event: { operation: DragOperation }) => void | Promise<void>

let capturedOnDragEnd: DragHandler | undefined

vi.mock('@dnd-kit/react', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/react')>('@dnd-kit/react')
  return {
    ...actual,
    DragDropProvider: (props: Record<string, unknown>) => {
      capturedOnDragEnd = props.onDragEnd as DragHandler | undefined
      const ActualProvider = actual.DragDropProvider as React.ComponentType<Record<string, unknown>>
      return <ActualProvider {...props} />
    },
  }
})

function manageCollection(overrides: Partial<Collection> = {}): Collection {
  return makeCollection({
    type: 'sequence',
    images: [
      makeImage({ id: 100, name: 'Slice 1', sortOrder: 0 }),
      makeImage({ id: 101, name: 'Slice 2', sortOrder: 1 }),
      makeImage({ id: 102, name: 'Slice 3', sortOrder: 2 }),
    ],
    ...overrides,
  })
}

function makeAuth(role: Role): AuthContextValue {
  const currentUser: User = {
    id: 7,
    name: 'Test User',
    email: 'user@example.com',
    role,
    active: true,
    program_ids: [],
    program_names: [],
    group_ids: [],
    group_names: [],
  }
  return {
    currentUser,
    canEditContent: role === 'admin' || role === 'instructor',
  } as AuthContextValue
}

function renderDialog(overrides: Partial<CollectionManageDialogProps> = {}, role?: Role) {
  const props: CollectionManageDialogProps = {
    open: true,
    onClose: vi.fn(),
    collection: manageCollection(),
    onSaveMembers: vi.fn().mockResolvedValue(undefined),
    onAddImages: vi.fn(),
    onImageRenewed: vi.fn(),
    onError: vi.fn(),
    ...overrides,
  }
  const authValue = role ? makeAuth(role) : null
  const view = render(
    <AuthContext.Provider value={authValue}>
      <CollectionManageDialog {...props} />
    </AuthContext.Provider>,
  )
  return {
    ...view,
    rerender: (ui: Parameters<typeof view.rerender>[0]) =>
      view.rerender(<AuthContext.Provider value={authValue}>{ui}</AuthContext.Provider>),
    props,
  }
}

const sortableDrag = (sourceId: string, index: number, initialIndex: number) => ({
  id: sourceId,
  index,
  initialIndex,
  group: 'manage',
})

/** Tile order as rendered — the draft's visible state. */
const draftOrder = () =>
  screen
    .getAllByTestId(/^manage-tile--?\d+$/)
    .map((el) => Number(el.getAttribute('data-testid')!.replace('manage-tile-', '')))

beforeEach(() => {
  capturedOnDragEnd = undefined
  vi.restoreAllMocks()
})

describe('CollectionManageDialog', () => {
  it('renders every member as a square-thumb tile with its caption', () => {
    renderDialog()
    for (const id of [100, 101, 102]) {
      expect(screen.getByTestId(`manage-tile-${id}`)).toBeInTheDocument()
    }
    expect(screen.getByText('Slice 2')).toBeInTheDocument()
    // 120×120 square thumbs. alt="" keeps the tile's
    // aria-label + caption from double-announcing the name (redundant-alt).
    const tile = screen.getByTestId('manage-tile-100')
    const thumb = tile.querySelector('img')
    expect(thumb).toHaveStyle({ width: '120px', height: '120px' })
    expect(thumb).toHaveAttribute('alt', '')
    // Each tile carries its 1-based sequence number.
    expect(within(screen.getByTestId('manage-tile-101')).getByText('2')).toBeInTheDocument()
  })

  it('marks a hidden member with a greyscale thumb and the hidden badge', () => {
    renderDialog({
      collection: manageCollection({
        images: [
          makeImage({ id: 100, name: 'Slice 1', sortOrder: 0 }),
          makeImage({ id: 101, name: 'Slice 2', sortOrder: 1, active: false }),
        ],
      }),
    })
    const hidden = screen.getByTestId('manage-tile-101')
    expect(within(hidden).getByTestId('hidden-image-badge')).toBeInTheDocument()
    expect(hidden.querySelector('img')).toHaveStyle({ filter: 'grayscale(1)' })
    expect(
      screen.getByRole('button', { name: 'Drag to reorder Slice 2 (hidden from students)' }),
    ).toBeInTheDocument()
    const visible = screen.getByTestId('manage-tile-100')
    expect(within(visible).queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
  })

  it('keeps the remove badge inside the sortable node but outside the activator (#1567)', () => {
    // The drag transform applies to the sortable element — the badge must be
    // its descendant so it rides along, and outside the activator (which the
    // lib marks role=button) so nested-interactive stays clean and the badge
    // can never initiate a drag.
    renderDialog()
    const tile = screen.getByTestId('manage-tile-100')
    const removeBtn = within(tile).getByRole('button', {
      name: 'Remove Slice 1 from collection',
    })
    expect(tile).toContainElement(removeBtn)
    // The lib applies role=button to the activator asynchronously — the
    // synchronous marker is our aria-label on the handle element.
    const activator = tile.querySelector('[aria-label="Drag to reorder Slice 1"]')
    expect(activator).not.toBeNull()
    expect(activator).not.toContainElement(removeBtn)
  })

  it('keeps the activator synchronously focusable for keyboard reorder (#1567)', () => {
    // Regression: the handle-split must not drop the explicit
    // tabIndex/role — without them the tile face can never receive focus,
    // so Space/Enter never reach the KeyboardSensor.
    renderDialog()
    const activator = screen.getByRole('button', { name: 'Drag to reorder Slice 1' })
    expect(activator).toHaveAttribute('tabindex', '0')
  })

  it('selects multiple members and removes them in one staged commit (#1567)', () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    // Faces switch to checkbox semantics; the per-tile ✕ is replaced by a
    // selection indicator.
    const face = screen.getByRole('checkbox', { name: 'Select Slice 1' })
    expect(face).toHaveAttribute('aria-checked', 'false')
    expect(
      screen.queryByRole('button', { name: 'Remove Slice 1 from collection' }),
    ).not.toBeInTheDocument()

    fireEvent.click(face)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Slice 3' }))
    expect(screen.getByTestId('collection-manage-remove-selected')).toHaveTextContent(
      'Remove 2 Selected Images',
    )

    fireEvent.click(screen.getByTestId('collection-manage-remove-selected'))
    expect(screen.queryByTestId('manage-tile-100')).not.toBeInTheDocument()
    expect(screen.queryByTestId('manage-tile-102')).not.toBeInTheDocument()
    expect(screen.getByTestId('manage-tile-101')).toBeInTheDocument()
    // Staged only — nothing persists until Done.
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('toggles selection from the keyboard while select mode is on (#1567)', () => {
    renderDialog()
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    const face = screen.getByRole('checkbox', { name: 'Select Slice 2' })
    face.focus()
    fireEvent.keyDown(face, { key: ' ' })
    expect(face).toHaveAttribute('aria-checked', 'true')
    fireEvent.keyDown(face, { key: 'Enter' })
    expect(face).toHaveAttribute('aria-checked', 'false')
  })

  it('leaving select mode restores the drag affordances and clears the set (#1567)', () => {
    renderDialog()
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    fireEvent.click(screen.getByRole('checkbox', { name: 'Select Slice 1' }))
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    // Drag semantics and the per-tile remove control are back.
    expect(screen.getByRole('button', { name: 'Drag to reorder Slice 1' })).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Remove Slice 1 from collection' }),
    ).toBeInTheDocument()
    // Re-entering starts from a clean set — the bulk-remove button is
    // disabled while nothing is picked.
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    expect(screen.getByRole('checkbox', { name: 'Select Slice 1' })).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(screen.getByTestId('collection-manage-remove-selected')).toBeDisabled()
  })

  it('hides the Select toggle when the collection has no members (#1567)', () => {
    renderDialog({ collection: manageCollection({ images: [], memberCount: 0 }) })
    expect(screen.queryByTestId('collection-manage-select-toggle')).not.toBeInTheDocument()
  })

  it('hands its staging channel to onAddImages from the + affordance', () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    expect(props.onAddImages).toHaveBeenCalled()
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    expect(typeof stageAdd).toBe('function')
  })

  it('omits the + affordance when no onAddImages is wired', () => {
    renderDialog({ onAddImages: undefined })
    expect(screen.queryByRole('button', { name: 'Choose images' })).not.toBeInTheDocument()
  })

  it('staged search picks appear in the draft without persisting', () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    let result: ReturnType<StageAddImages>
    act(() => {
      result = stageAdd([makeImage({ id: 200, name: 'Picked' })])
    })
    expect(result!.status).toBe('added')
    expect(screen.getByTestId('manage-tile-200')).toBeInTheDocument()
    // Nothing persists until Done.
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('reports already/full outcomes for staged picks', () => {
    const { props, unmount } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      // Every pick already a member → 'already'.
      expect(stageAdd([makeImage({ id: 100 })]).status).toBe('already')
    })
    unmount()
    // A synchronized collection at capacity reports 'full' (max 4).
    const sync = manageCollection({
      type: 'synchronized',
      images: [1, 2, 3, 4].map((id) => makeImage({ id, name: `Img ${id}` })),
    })
    const full = renderDialog({ collection: sync })
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageFull = full.props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      expect(stageFull([makeImage({ id: 300 })]).status).toBe('full')
    })
  })

  it('deduplicates whole-image picks by image id while allowing Board views of that image', () => {
    const image = {
      ...makeImage({ id: 100 }),
      slot: { id: 11, viewport_state: null, thumb: null, label: null },
    }
    const { props } = renderDialog({
      markersEnabled: true,
      collection: manageCollection({ images: [image] }),
    })
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      expect(stageAdd([makeImage({ id: 100 })])).toEqual({ status: 'already' })
      expect(stageAdd([makeImage({ id: 11 })])).toEqual({ status: 'added', addedCount: 1 })
      expect(stageAdd([makeImage({ id: 200 }), makeImage({ id: 200 })])).toEqual({
        status: 'added',
        addedCount: 1,
      })
      expect(stageAdd([makeImage({ id: 200 })])).toEqual({ status: 'already' })
      expect(
        stageAdd([
          { ...makeImage({ id: 100 }), markerId: 88 },
          { ...makeImage({ id: 100 }), markerId: 89 },
        ]),
      ).toEqual({ status: 'added', addedCount: 2 })
    })
    expect(draftOrder()).toEqual([11, -1, -2, -3, -4])
  })

  it('counts hidden restricted members toward the synchronized cap (#1567)', () => {
    // Student co-owner sees 3 of 4 members (one restricted away): staging a
    // fourth visible pick must still report 'full' — the server keeps the
    // hidden member and would 422 on commit.
    const sync = manageCollection({
      type: 'synchronized',
      memberCount: 4,
      images: [1, 2, 3].map((id) => makeImage({ id, name: `Img ${id}` })),
    })
    const { props } = renderDialog({ collection: sync })
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      expect(stageAdd([makeImage({ id: 300 })]).status).toBe('full')
    })
  })

  it('blocks student sequence staging when twenty images are already present', () => {
    const sequence = manageCollection({
      images: Array.from({ length: 20 }, (_, i) =>
        makeImage({ id: i + 1, name: `Image ${i + 1}` }),
      ),
      memberCount: 20,
    })
    const { props } = renderDialog({ collection: sequence }, 'student')
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages!.mock.calls[0][0] as StageAddImages
    act(() => {
      expect(stageAdd([makeImage({ id: 21, name: 'New image' })]).status).toBe('full')
    })
    expect(screen.queryByTestId('manage-tile-21')).not.toBeInTheDocument()
  })

  it('Done merges membership changes that landed while the dialog was open (#1567)', async () => {
    const onSaveMembers = vi.fn().mockResolvedValue(undefined)
    const collection = manageCollection()
    const { props, rerender } = renderDialog({ onSaveMembers, collection })
    // Stage a removal — the draft diverges from the baseline.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
    // A queued Browse add lands mid-edit: the live record gains image 103.
    rerender(
      <CollectionManageDialog
        {...props}
        collection={manageCollection({
          images: [...collection.images, makeImage({ id: 103, name: 'Slice 4', sortOrder: 3 })],
        })}
      />,
    )
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await vi.waitFor(() => expect(onSaveMembers).toHaveBeenCalled())
    // The commit keeps the staged removal AND the externally added member —
    // a stale-draft whole-replace would have silently deleted image 103.
    expect(onSaveMembers).toHaveBeenCalledWith([100, 102, 103])
  })

  it('a membership change landing mid-open does not dirty an untouched draft (#1567)', async () => {
    const collection = manageCollection()
    const { props, rerender } = renderDialog({ collection })
    rerender(
      <CollectionManageDialog
        {...props}
        collection={manageCollection({
          images: [...collection.images, makeImage({ id: 103, name: 'Slice 4', sortOrder: 3 })],
        })}
      />,
    )
    // No staged edits → Done still closes clean without a whole-replace PUT.
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onSaveMembers).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('corner-control removal stages locally — tile leaves, nothing persists', () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
    expect(screen.queryByTestId('manage-tile-101')).not.toBeInTheDocument()
    expect(draftOrder()).toEqual([100, 102])
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('renders no trash drop zone — removal uses the corner control or Select mode', () => {
    renderDialog()
    expect(screen.queryByTestId('collection-manage-trash')).not.toBeInTheDocument()
  })

  it('stages a drag reorder without persisting', () => {
    const { props } = renderDialog()
    act(() => {
      capturedOnDragEnd!({
        operation: {
          source: sortableDrag('cmi-100', 2, 0),
          target: sortableDrag('cmi-102', 2, 2),
          canceled: false,
        },
      })
    })
    expect(draftOrder()).toEqual([101, 102, 100])
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('a drop with no member target leaves the draft untouched', () => {
    const { props } = renderDialog()
    act(() => {
      capturedOnDragEnd!({
        operation: {
          source: sortableDrag('cmi-101', 1, 1),
          target: null,
          canceled: false,
        },
      })
    })
    expect(draftOrder()).toEqual([100, 101, 102])
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('Done commits the full staged list once — reorder + removal + additions', async () => {
    const { props } = renderDialog()
    // Stage: reorder (100 → end) + remove 102 + add 200.
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([makeImage({ id: 200, name: 'Picked' })])
    })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 3 from collection' }))
    act(() => {
      capturedOnDragEnd!({
        operation: {
          source: sortableDrag('cmi-100', 2, 0),
          target: sortableDrag('cmi-200', 2, 2),
          canceled: false,
        },
      })
    })
    expect(draftOrder()).toEqual([101, 200, 100])

    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onSaveMembers).toHaveBeenCalledTimes(1)
    expect(props.onSaveMembers).toHaveBeenCalledWith([101, 200, 100])
    expect(props.onClose).toHaveBeenCalled()
  })

  it('Done with a clean draft closes without saving', async () => {
    const { props } = renderDialog()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onSaveMembers).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('a failed Done keeps the dialog open with the draft intact', async () => {
    const onSaveMembers = vi.fn().mockRejectedValue(new Error('stale version'))
    const { props } = renderDialog({ onSaveMembers })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await vi.waitFor(() =>
      expect(props.onError).toHaveBeenCalledWith('Failed to save the collection members.'),
    )
    expect(props.onClose).not.toHaveBeenCalled()
    // Draft still holds the staged removal — a retry commits the same list.
    expect(screen.queryByTestId('manage-tile-101')).not.toBeInTheDocument()
    onSaveMembers.mockResolvedValue(undefined)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(onSaveMembers).toHaveBeenLastCalledWith([100, 102])
    expect(props.onClose).toHaveBeenCalled()
  })

  it('Cancel closes a clean draft without saving', async () => {
    const { props } = renderDialog()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(props.onSaveMembers).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('Cancel confirms before discarding a dirty draft', async () => {
    const { props } = renderDialog()
    const user = userEvent.setup()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 1 from collection' }))
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    try {
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(confirmSpy).toHaveBeenCalled()
      expect(props.onSaveMembers).not.toHaveBeenCalled()
      expect(props.onClose).toHaveBeenCalled()
    } finally {
      confirmSpy.mockRestore()
    }
  })

  it('Esc/backdrop discard a dirty draft only after confirmation', async () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const user = userEvent.setup()
    await user.keyboard('{Escape}')
    expect(confirmSpy).toHaveBeenCalled()
    expect(props.onClose).not.toHaveBeenCalled()
    // Confirm → discard: the parent closes, nothing was persisted.
    confirmSpy.mockReturnValue(true)
    await user.keyboard('{Escape}')
    expect(props.onClose).toHaveBeenCalled()
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('Esc closes a clean draft with no confirmation', async () => {
    const { props } = renderDialog()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    const user = userEvent.setup()
    await user.keyboard('{Escape}')
    expect(confirmSpy).not.toHaveBeenCalled()
    expect(props.onClose).toHaveBeenCalled()
  })

  it('ignores a canceled drag and a drop that changes nothing', () => {
    renderDialog()
    act(() => {
      capturedOnDragEnd!({
        operation: { source: sortableDrag('cmi-100', 0, 0), target: null, canceled: true },
      })
    })
    act(() => {
      capturedOnDragEnd!({
        operation: {
          source: sortableDrag('cmi-100', 0, 0),
          target: sortableDrag('cmi-100', 0, 0),
          canceled: false,
        },
      })
    })
    expect(draftOrder()).toEqual([100, 101, 102])
  })

  it('reseeds the draft on the next open after a discard', () => {
    const props: CollectionManageDialogProps = {
      open: true,
      onClose: vi.fn(),
      collection: manageCollection(),
      onSaveMembers: vi.fn().mockResolvedValue(undefined),
      onAddImages: vi.fn(),
      onImageRenewed: vi.fn(),
      onError: vi.fn(),
    }
    const { rerender } = render(<CollectionManageDialog {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
    expect(draftOrder()).toEqual([100, 102])
    // Close (discard) and reopen — the draft reseeds from the collection.
    rerender(<CollectionManageDialog {...props} open={false} />)
    rerender(<CollectionManageDialog {...props} open={true} />)
    expect(draftOrder()).toEqual([100, 101, 102])
  })

  it('shows the empty state and restricted-member note', () => {
    renderDialog({ collection: manageCollection({ images: [] }) })
    expect(screen.getByTestId('manage-empty')).toBeInTheDocument()
    expect(screen.queryByText(/Drag thumbnails to reorder/)).not.toBeInTheDocument()
    expect(screen.queryByText(/Click thumbnails to select them/)).not.toBeInTheDocument()
    renderDialog({ collection: manageCollection({ images: [], memberCount: 2 }) })
    expect(screen.getByText(/2 restricted images not shown/)).toBeInTheDocument()
  })
})

// ── Synchronized position map (#1614) ────────────────────────────────────
function syncCollection(count: number, overrides: Partial<Collection> = {}): Collection {
  return manageCollection({
    type: 'synchronized',
    images: Array.from({ length: count }, (_, i) =>
      makeImage({ id: i + 1, name: `Pane ${i + 1}`, sortOrder: i }),
    ),
    ...overrides,
  })
}

const positionDrop = (sourceImageId: number, targetImageId: number | null) => ({
  operation: {
    source: { id: `cmi-${sourceImageId}` },
    target: targetImageId == null ? null : { id: `cms-${targetImageId}` },
    canceled: false,
  },
})

/** Image id rendered in each numbered slot; null for an empty slot. */
const slotOrder = () =>
  screen.getAllByTestId(/^manage-slot-\d+$/).map((slot) => {
    const tile = within(slot).queryByTestId(/^manage-tile-\d+$/)
    return tile ? Number(tile.getAttribute('data-testid')!.replace('manage-tile-', '')) : null
  })

describe('CollectionManageDialog — synchronized position map (#1614)', () => {
  it('marks a hidden member in its position slot', () => {
    const collection = syncCollection(2)
    collection.images[1] = { ...collection.images[1], active: false }
    renderDialog({ collection })
    expect(
      within(screen.getByTestId('manage-slot-2')).getByTestId('hidden-image-badge'),
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('manage-slot-1')).queryByTestId('hidden-image-badge'),
    ).toBeNull()
  })

  it('lays a pair out side by side, matching the viewer', () => {
    renderDialog({ collection: syncCollection(2) })
    expect(screen.getByTestId('manage-position-map')).toBeInTheDocument()
    expect(slotOrder()).toEqual([1, 2])
    expect(within(screen.getByTestId('manage-slot-1')).getByText('1')).toBeInTheDocument()
    expect(screen.getByText(/Drag an image over another to swap positions/)).toBeInTheDocument()
  })

  it('lays three members out as a 2×2 grid with the fourth cell empty', () => {
    renderDialog({ collection: syncCollection(3) })
    expect(screen.getByTestId('manage-position-map')).toHaveStyle({ display: 'grid' })
    expect(slotOrder()).toEqual([1, 2, 3, null])
    expect(within(screen.getByTestId('manage-slot-4')).getByText('Empty')).toBeInTheDocument()
  })

  it('fills all four cells of the grid with four members', () => {
    renderDialog({ collection: syncCollection(4) })
    expect(slotOrder()).toEqual([1, 2, 3, 4])
  })

  it('uses a narrower dialog than the sequence manager', () => {
    renderDialog({ collection: syncCollection(3) })
    expect(screen.getByRole('dialog')).toHaveClass('MuiDialog-paperWidthSm')
  })

  it('keeps the wide filmstrip grid for sequence collections', () => {
    renderDialog()
    expect(screen.queryByTestId('manage-position-map')).not.toBeInTheDocument()
    expect(screen.getByRole('dialog')).toHaveClass('MuiDialog-paperWidthLg')
  })

  it('swaps two positions on drop — the other members stay put', () => {
    const { props } = renderDialog({ collection: syncCollection(4) })
    act(() => {
      capturedOnDragEnd!(positionDrop(1, 4))
    })
    expect(slotOrder()).toEqual([4, 2, 3, 1])
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('ignores drops with no target, on itself, or on a non-slot target', () => {
    renderDialog({ collection: syncCollection(3) })
    act(() => {
      capturedOnDragEnd!(positionDrop(2, null))
      capturedOnDragEnd!(positionDrop(2, 2))
      capturedOnDragEnd!({
        operation: { source: { id: 'cmi-2' }, target: { id: 'cmi-3' }, canceled: false },
      })
      capturedOnDragEnd!({
        operation: { source: { id: 'cmi-2' }, target: { id: 'cms-3' }, canceled: true },
      })
    })
    expect(slotOrder()).toEqual([1, 2, 3, null])
  })

  it('Done commits the swapped positions as the pane order', async () => {
    const { props } = renderDialog({ collection: syncCollection(3) })
    act(() => {
      capturedOnDragEnd!(positionDrop(3, 1))
    })
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onSaveMembers).toHaveBeenCalledTimes(1)
    expect(props.onSaveMembers).toHaveBeenCalledWith([3, 2, 1])
  })

  it('a removal closes the gap — remaining members shift up a position', () => {
    renderDialog({ collection: syncCollection(3) })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Pane 1 from collection' }))
    expect(slotOrder()).toEqual([2, 3])
  })

  it('a staged addition takes the next empty position', () => {
    const { props } = renderDialog({ collection: syncCollection(3) })
    fireEvent.click(screen.getByRole('button', { name: 'Choose images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([makeImage({ id: 9, name: 'Picked' })])
    })
    expect(slotOrder()).toEqual([1, 2, 3, 9])
  })

  it('labels each slot activator with its position for keyboard users', () => {
    renderDialog({ collection: syncCollection(2) })
    expect(screen.getByRole('button', { name: 'Drag to swap position 2, Pane 2' })).toHaveAttribute(
      'tabindex',
      '0',
    )
  })
})

it('reorders same-image slots independently and keeps their ids when saving', async () => {
  const images = [11, 12].map((id) => ({
    ...makeImage({ id: 100 }),
    slot: { id, viewport_state: null, thumb: null, label: 'View ' + id },
  }))
  const { props } = renderDialog({
    markersEnabled: true,
    collection: manageCollection({ images }),
  })
  act(() =>
    capturedOnDragEnd!({
      operation: {
        source: sortableDrag('cmi-11', 1, 0),
        target: sortableDrag('cmi-12', 1, 1),
        canceled: false,
      },
    }),
  )
  expect(draftOrder()).toEqual([12, 11])
  fireEvent.click(screen.getByTestId('manage-done'))
  await vi.waitFor(() =>
    expect(props.onSaveMembers).toHaveBeenCalledWith([12, 11], [images[1], images[0]]),
  )
})

it('merges a concurrent slot removal without removing another view of the same image', async () => {
  const images = [11, 12].map((id) => ({
    ...makeImage({ id: 100 }),
    slot: { id, viewport_state: null, thumb: null, label: 'View ' + id },
  }))
  const { props, rerender } = renderDialog({
    markersEnabled: true,
    collection: manageCollection({ images }),
  })
  act(() =>
    capturedOnDragEnd!({
      operation: {
        source: sortableDrag('cmi-11', 1, 0),
        target: sortableDrag('cmi-12', 1, 1),
        canceled: false,
      },
    }),
  )
  rerender(
    <CollectionManageDialog {...props} collection={manageCollection({ images: [images[0]] })} />,
  )
  fireEvent.click(screen.getByTestId('manage-done'))
  await vi.waitFor(() => expect(props.onSaveMembers).toHaveBeenCalledWith([11], [images[0]]))
})

// ── Quick hide/show toggle ───────────────────────────────────────────────
/** Server echo of a successful hide/show PATCH. */
function patchedImage(id: number, active: boolean, version: number): api.ApiImage {
  return {
    id,
    name: `Slice ${id - 99}`,
    thumb: '/thumbs/test.jpg',
    tile_sources: '/tiles/test.dzi',
    category_id: null,
    active,
    sort_order: 0,
    version,
  } as api.ApiImage
}

describe('CollectionManageDialog — hide toggle', () => {
  it.each(['admin', 'instructor'] as const)('offers the toggle to %s', (role) => {
    renderDialog({}, role)
    expect(screen.getByRole('button', { name: 'Hide Slice 1' })).toBeInTheDocument()
  })

  it.each(['staff', 'student'] as const)('withholds the toggle from %s', (role) => {
    renderDialog({}, role)
    expect(screen.queryByRole('button', { name: 'Hide Slice 1' })).not.toBeInTheDocument()
  })

  it('hides an image immediately and refreshes the collection behind the dialog', async () => {
    const updated = patchedImage(100, false, 2)
    const spy = vi.spyOn(api, 'updateImage').mockResolvedValue(updated)
    const { props } = renderDialog({}, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hide Slice 1' }))
    })
    expect(spy).toHaveBeenCalledWith(100, { active: false }, 1)
    expect(props.onImageRenewed).toHaveBeenCalledWith(updated)
    expect(
      within(screen.getByTestId('manage-tile-100')).getByTestId('hidden-image-badge'),
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Show Slice 1' })).toBeEnabled()
    // Hiding is not a membership edit: nothing is staged for Done.
    expect(props.onSaveMembers).not.toHaveBeenCalled()
  })

  it('shows a hidden image again', async () => {
    const spy = vi.spyOn(api, 'updateImage').mockResolvedValue(patchedImage(100, true, 3))
    renderDialog(
      {
        collection: manageCollection({
          images: [makeImage({ id: 100, name: 'Slice 1', active: false, version: 2 })],
        }),
      },
      'admin',
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Show Slice 1' }))
    })
    expect(spy).toHaveBeenCalledWith(100, { active: true }, 2)
    expect(screen.queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
  })

  it('rolls back and reports when the save fails, e.g. a version conflict', async () => {
    vi.spyOn(api, 'updateImage').mockRejectedValue(
      new api.ApiError(409, 'Image was modified by someone else.'),
    )
    const { props } = renderDialog({}, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Hide Slice 1' }))
    })
    expect(props.onError).toHaveBeenCalledTimes(1)
    expect(props.onImageRenewed).not.toHaveBeenCalled()
    expect(screen.queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Hide Slice 1' })).toBeEnabled()
  })

  it('disables the toggle while the save is in flight', async () => {
    let resolve!: (value: api.ApiImage) => void
    vi.spyOn(api, 'updateImage').mockReturnValue(new Promise((r) => (resolve = r)))
    renderDialog({}, 'instructor')
    fireEvent.click(screen.getByRole('button', { name: 'Hide Slice 1' }))
    expect(screen.getByRole('button', { name: 'Show Slice 1' })).toBeDisabled()
    await act(async () => resolve(patchedImage(100, false, 2)))
    expect(screen.getByRole('button', { name: 'Show Slice 1' })).toBeEnabled()
  })

  it('locks the toggle for an image in a hidden category', () => {
    const spy = vi.spyOn(api, 'updateImage')
    renderDialog(
      {
        collection: manageCollection({
          images: [makeImage({ id: 100, name: 'Slice 1', categoryId: 10 })],
        }),
        categories: [makeCategory({ id: 10, status: 'hidden' })],
      },
      'instructor',
    )
    const locked = screen.getByRole('button', { name: 'Slice 1 is hidden by its category' })
    expect(locked).toBeDisabled()
    expect(screen.queryByRole('button', { name: 'Hide Slice 1' })).not.toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
  })

  it('explains the eye in the help text only to callers who can hide', () => {
    const { unmount } = renderDialog({}, 'instructor')
    expect(screen.getByText(/Hover an image and choose the eye/)).toBeInTheDocument()
    unmount()
    renderDialog({}, 'student')
    expect(screen.queryByText(/choose the eye/)).not.toBeInTheDocument()
  })

  it('steps aside in Select mode, like the remove control', () => {
    renderDialog({}, 'instructor')
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    expect(screen.queryByRole('button', { name: 'Hide Slice 1' })).not.toBeInTheDocument()
  })

  it('offers the hover-overlay toggle on synchronized position slots', async () => {
    const collection = syncCollection(2)
    const spy = vi
      .spyOn(api, 'updateImage')
      .mockResolvedValue(patchedImage(collection.images[0].id, false, 2))
    renderDialog({ collection }, 'instructor')
    expect(screen.getByText(/Hover an image and choose the eye/)).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(
        within(screen.getByTestId('manage-slot-1')).getByRole('button', { name: 'Hide Pane 1' }),
      )
    })
    expect(spy).toHaveBeenCalledWith(collection.images[0].id, { active: false }, expect.anything())
    expect(
      within(screen.getByTestId('manage-slot-1')).getByRole('button', { name: 'Show Pane 1' }),
    ).toBeInTheDocument()
  })
})
