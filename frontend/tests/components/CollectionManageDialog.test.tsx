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

// MoveImageDialog is stubbed — its own test file covers the picker; here we
// capture its props and drive confirmations directly (#2101 wiring).
const moveDialogProps: { current: Record<string, unknown> | null } = { current: null }
vi.mock('../../src/components/MoveImageDialog', () => ({
  default: (props: Record<string, unknown>) => {
    moveDialogProps.current = props
    return null
  },
}))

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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
    expect(props.onAddImages).toHaveBeenCalled()
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    expect(typeof stageAdd).toBe('function')
  })

  it('omits the + affordance when no onAddImages is wired', () => {
    renderDialog({ onAddImages: undefined })
    expect(screen.queryByRole('button', { name: 'Search for images' })).not.toBeInTheDocument()
  })

  it('staged search picks appear in the draft without persisting', () => {
    const { props } = renderDialog()
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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

  it('swaps a staged whole-image pick for the slot a co-owner saved, so Done saves it once', async () => {
    const user = userEvent.setup()
    const onSaveMembers = vi.fn().mockResolvedValue(undefined)
    const { props, rerender } = renderDialog({ markersEnabled: true, onSaveMembers })
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([
        makeImage({ id: 200, name: 'Picked' }),
        makeImage({ id: 201, name: 'Also picked' }),
      ])
    })
    // A co-owner moved image 200 in: it is now saved as slot 70.
    const saved = {
      ...makeImage({ id: 200, name: 'Picked', sortOrder: 3 }),
      slot: { id: 70, viewport_state: null, thumb: null, label: null },
    }
    const fresh = manageCollection({ version: 2 })
    fresh.images = [...fresh.images, saved]
    rerender(<CollectionManageDialog {...props} collection={fresh} />)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await vi.waitFor(() => expect(onSaveMembers).toHaveBeenCalled())
    const [keys, members] = onSaveMembers.mock.calls[0]
    expect(keys).toEqual([100, 101, 102, 70, -2])
    expect(members.filter((m: { id: number }) => m.id === 200)).toEqual([saved])
  })

  it('keeps a staged Board view distinct from a whole-image slot a co-owner saved', async () => {
    const user = userEvent.setup()
    const onSaveMembers = vi.fn().mockResolvedValue(undefined)
    const { props, rerender } = renderDialog({ markersEnabled: true, onSaveMembers })
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([
        {
          ...makeImage({ id: 200, name: 'Picked' }),
          markerId: 9,
          slot: {
            id: -9,
            label: 'Detail',
            thumb: null,
            viewport_state: { x: 0.5, y: 0.5, zoom: 2 },
          },
        },
      ])
    })
    const saved = {
      ...makeImage({ id: 200, name: 'Picked', sortOrder: 3 }),
      slot: { id: 70, viewport_state: null, thumb: null, label: null },
    }
    const fresh = manageCollection({ version: 2 })
    fresh.images = [...fresh.images, saved]
    rerender(<CollectionManageDialog {...props} collection={fresh} />)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await vi.waitFor(() => expect(onSaveMembers).toHaveBeenCalled())
    const [keys, members] = onSaveMembers.mock.calls[0]
    expect(keys).toEqual([100, 101, 102, 70, -1])
    expect(members.filter((m: { id: number }) => m.id === 200)).toHaveLength(2)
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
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
  expect(draftOrder()).toEqual([12, 11])
  rerender(
    <CollectionManageDialog {...props} collection={manageCollection({ images: [images[0]] })} />,
  )
  // The reload merge (#2101) drops the externally-removed slot but keeps the
  // surviving view of the same image — the draft then matches the server
  // exactly, so Done closes without a commit.
  expect(draftOrder()).toEqual([11])
  fireEvent.click(screen.getByTestId('manage-done'))
  await vi.waitFor(() => expect(props.onClose).toHaveBeenCalled())
  expect(props.onSaveMembers).not.toHaveBeenCalled()
})

// ---------------------------------------------------------------------------
// Homed/linked member treatment (#2100 Design A, #2101)
// ---------------------------------------------------------------------------

describe('CollectionManageDialog — homed/linked members (#2101)', () => {
  // manageCollection's id is 1 (fixture default): members with
  // homeCollectionId 1 exist only here; anything else is linked.
  const mixedCollection = () =>
    manageCollection({
      images: [
        makeImage({
          id: 100,
          name: 'Slice 1',
          sortOrder: 0,
          homeCollectionId: 1,
          location: {
            categoryPath: 'Anatomy',
            homeCollectionId: 1,
            homeCollectionName: 'Skull comparison',
          },
        }),
        makeImage({
          id: 101,
          name: 'Slice 2',
          sortOrder: 1,
          homeCollectionId: null,
          categoryId: 10,
          location: {
            categoryPath: 'Anatomy › Histology',
            homeCollectionId: null,
            homeCollectionName: null,
          },
        }),
        makeImage({
          id: 102,
          name: 'Slice 3',
          sortOrder: 2,
          homeCollectionId: 1,
          location: {
            categoryPath: 'Anatomy',
            homeCollectionId: 1,
            homeCollectionName: 'Skull comparison',
          },
        }),
      ],
    })

  it('badges linked members with their home; homed members carry no mark', () => {
    renderDialog({ collection: mixedCollection(), collectionHomesEnabled: true })

    const badges = screen.getAllByTestId('linked-member-badge')
    expect(badges).toHaveLength(1)
    expect(badges[0]).toHaveAttribute(
      'aria-label',
      'Linked member — the image lives in “Anatomy › Histology”',
    )
    // The homed tiles (100, 102) render no badge inside their tile box.
    expect(
      screen.getByTestId('manage-tile-100').querySelector('[data-testid="linked-member-badge"]'),
    ).toBeNull()
    expect(
      screen.getByTestId('manage-tile-102').querySelector('[data-testid="linked-member-badge"]'),
    ).toBeNull()
  })

  it('renders no badges when the homes flag is off', () => {
    renderDialog({ collection: mixedCollection() })
    expect(screen.queryByTestId('linked-member-badge')).toBeNull()
  })

  it('keeps hidden linked members selectable and both badges distinct', async () => {
    const user = userEvent.setup()
    const collection = mixedCollection()
    collection.images[1] = { ...collection.images[1], active: false }
    renderDialog({ collection, collectionHomesEnabled: true })

    const tile = screen.getByTestId('manage-tile-101')
    expect(within(tile).getByTestId('hidden-image-badge')).toBeInTheDocument()
    expect(within(tile).getByTestId('linked-member-badge')).toHaveStyle({ left: '0px' })
    await user.click(screen.getByRole('button', { name: 'Multi-select' }))
    const checkbox = screen.getByRole('checkbox', {
      name: 'Select Slice 2 (hidden from students)',
    })
    await user.click(checkbox)
    expect(checkbox).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByRole('checkbox', { name: 'Select Slice 1' })).toBeNull()
  })

  it('counts the staged homed/linked split in the footer', () => {
    renderDialog({ collection: mixedCollection(), collectionHomesEnabled: true })
    expect(screen.getByTestId('manage-homed-linked-counts')).toHaveTextContent(
      '2 originals here · 1 linked from elsewhere',
    )
  })

  it.each(['single', 'selected', 'all'])(
    'moves %s linked originals once per image, not once per view',
    async (mode) => {
      const user = userEvent.setup()
      const onMoveOriginals = vi.fn().mockResolvedValue(undefined)
      const linked = makeImage({ id: 10, name: 'Heart', categoryId: 5 })
      const { props } = renderDialog({
        collectionHomesEnabled: true,
        onMoveOriginals,
        collection: manageCollection({
          id: 6,
          version: 3,
          visibility: 'public',
          images: [
            linked,
            { ...linked, slot: { id: 35, label: 'Detail', thumb: null, viewport_state: null } },
            makeImage({ id: 11, name: 'Brain', homeCollectionId: 6 }),
            makeImage({ id: 12, name: 'Eye', categoryId: null, homeCollectionId: 7 }),
          ],
        }),
      })
      if (mode === 'selected') {
        await user.click(screen.getByRole('button', { name: 'Multi-select' }))
        await user.click(screen.getByRole('checkbox', { name: 'Select Heart' }))
        await user.click(screen.getByRole('button', { name: 'Move selected originals here' }))
      } else {
        await user.click(
          screen.getByRole('button', {
            name:
              mode === 'single' ? 'Move original here: Heart' : 'Move all linked originals here',
          }),
        )
      }
      expect(onMoveOriginals).not.toHaveBeenCalled()
      await user.click(
        await screen.findByRole('button', {
          name: mode === 'all' ? 'Move 2 originals' : 'Move 1 original',
        }),
      )
      expect(onMoveOriginals).toHaveBeenCalledWith([
        {
          image_id: 10,
          source_category_id: 5,
          source_collection_id: null,
          destination_id: 6,
          destination_version: 3,
        },
        ...(mode === 'all'
          ? [
              {
                image_id: 12,
                source_category_id: null,
                source_collection_id: 7,
                destination_id: 6,
                destination_version: 3,
              },
            ]
          : []),
      ])
      expect(screen.getByTestId('manage-homed-linked-counts')).toHaveTextContent(
        mode === 'all' ? '3 originals here' : '2 originals here',
      )
      expect(props.onSaveMembers).not.toHaveBeenCalled()
    },
  )

  it('uses the refreshed version when hiding a newly moved original', async () => {
    const user = userEvent.setup()
    const collection = mixedCollection()
    const refreshed = mixedCollection()
    refreshed.images[1] = {
      ...refreshed.images[1],
      categoryId: null,
      homeCollectionId: collection.id,
      version: 8,
    }
    const hide = vi.spyOn(api, 'updateImage').mockResolvedValue(patchedImage(101, false, 9))
    renderDialog(
      {
        collection,
        collectionHomesEnabled: true,
        onMoveOriginals: vi.fn().mockResolvedValue(refreshed),
      },
      'instructor',
    )
    await user.click(screen.getByRole('button', { name: 'Move original here: Slice 2' }))
    await user.click(await screen.findByRole('button', { name: 'Move 1 original' }))
    await user.click(await screen.findByRole('switch', { name: 'Visible: Slice 2' }))
    expect(hide).toHaveBeenCalledWith(101, { active: false }, 8)
  })

  it('keeps links intact on failure and disables moves for an unsaved draft', async () => {
    const user = userEvent.setup()
    renderDialog({
      collectionHomesEnabled: true,
      onMoveOriginals: vi.fn().mockRejectedValue(new Error('failed')),
    })
    await user.click(screen.getByRole('button', { name: 'Move all linked originals here' }))
    await user.click(screen.getByRole('button', { name: 'Move 3 originals' }))
    expect(await screen.findByText(/Could not move the originals/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    await user.click(await screen.findByRole('button', { name: 'Remove Slice 1 from collection' }))
    expect(screen.getByRole('button', { name: 'Move all linked originals here' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /Move original here:/ })).toBeNull()
  })

  it('groups by original home and separates inherited visibility from audience changes', async () => {
    const collection = manageCollection({
      id: 6,
      name: 'Working Set',
      categoryId: 2,
      visibility: 'restricted',
      programIds: [1],
      images: [
        makeImage({ id: 20, categoryId: 1 }),
        makeImage({ id: 21, categoryId: 1 }),
        makeImage({ id: 22, categoryId: null }),
      ],
    })
    renderDialog({
      collectionHomesEnabled: true,
      onMoveOriginals: vi.fn(),
      collection,
      programs: [{ id: 1, name: 'Architecture', oidc_group: null, created_at: '', updated_at: '' }],
      categories: [
        makeCategory({ id: 1, label: 'American', programIds: [1] }),
        makeCategory({
          id: 2,
          label: 'Archive',
          status: 'hidden',
          programIds: [2, 1],
          collections: [collection],
        }),
      ],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Move all linked originals here' }))
    const dialog = await screen.findByRole('dialog', { name: 'Move 3 originals here?' })
    const sameAudience = within(dialog).getByText('2 originals').parentElement!
    expect(sameAudience).toHaveTextContent('American')
    expect(sameAudience).toHaveTextContent('Archive / Working Set')
    expect(sameAudience).toHaveTextContent('Hidden')
    expect(sameAudience).not.toHaveTextContent(/restricted/i)
    expect(within(sameAudience).queryByTitle(/^Program:/)).toBeNull()
    const changed = within(dialog).getByText('1 original').parentElement!
    expect(within(changed).getByRole('group', { name: 'Source' })).toHaveTextContent('Unrestricted')
    const destination = within(changed).getByRole('group', { name: 'Destination' })
    expect(destination).toHaveTextContent('Hidden')
    expect(
      within(destination).getByTitle('Program: Architecture (assigned directly)'),
    ).toHaveTextContent('Architecture')
    expect(within(destination).queryByTitle(/Program 2/)).toBeNull()
    expect(within(dialog).queryByRole('alert')).toBeNull()
  })

  it('renders no counts for synchronized collections or when the flag is off', () => {
    renderDialog({
      collection: manageCollection({ type: 'synchronized' }),
      collectionHomesEnabled: true,
    })
    expect(screen.queryByTestId('manage-homed-linked-counts')).toBeNull()
  })

  it('never falls back to unlinking an original without image write authority', () => {
    renderDialog({ collection: mixedCollection(), collectionHomesEnabled: true })
    expect(screen.queryByRole('button', { name: 'Remove Slice 1 from collection' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Remove Slice 2 from collection' })).toBeEnabled()
  })

  it('gives homed members a Move/Delete corner menu instead of a remove X', async () => {
    const user = userEvent.setup()
    renderDialog({
      collection: mixedCollection(),
      collectionHomesEnabled: true,
      onMoveImage: vi.fn(),
      onDeleteImage: vi.fn(),
    })

    // Linked member: plain remove X with the collection-local tooltip.
    expect(
      screen.getByRole('button', { name: 'Remove Slice 2 from collection' }),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Actions for Slice 2' })).toBeNull()

    // Homed member: no X — the corner control is a menu.
    expect(screen.queryByRole('button', { name: 'Remove Slice 1 from collection' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Actions for Slice 1' }))
    expect(screen.getByRole('menuitem', { name: 'Move image…' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Delete image…' })).toBeInTheDocument()
  })

  it('excludes homed members from select-mode removal', async () => {
    const user = userEvent.setup()
    renderDialog({ collection: mixedCollection(), collectionHomesEnabled: true })

    await user.click(screen.getByRole('button', { name: 'Multi-select' }))
    // Linked member is a selectable checkbox; homed members keep the drag
    // role (never join the staged removal set — they leave only via Move).
    expect(screen.getByRole('checkbox', { name: 'Select Slice 2' })).toBeInTheDocument()
    expect(screen.queryByRole('checkbox', { name: 'Select Slice 1' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Select Slice 3' })).toBeNull()
  })

  it('offers Upload Images when the upload wiring is passed', async () => {
    const user = userEvent.setup()
    const onUploadImages = vi.fn()
    renderDialog({
      collection: mixedCollection(),
      collectionHomesEnabled: true,
      onUploadImages,
    })

    await user.click(screen.getByTestId('collection-manage-upload'))
    expect(onUploadImages).toHaveBeenCalledTimes(1)
  })

  it('omits Upload Images when no upload wiring is passed', () => {
    renderDialog({ collection: mixedCollection(), collectionHomesEnabled: true })
    expect(screen.queryByTestId('collection-manage-upload')).toBeNull()
  })

  describe('slot-vs-image draft reconciliation (#2101 review)', () => {
    // The same image can occupy several draft slots (draftKey disambiguates
    // them), but Move/Delete act on the image — every slot must follow.
    const twoSlotCollection = () =>
      manageCollection({
        images: [
          {
            ...makeImage({
              id: 100,
              name: 'Slice 1',
              sortOrder: 0,
              homeCollectionId: 1,
              location: {
                categoryPath: 'Anatomy',
                homeCollectionId: 1,
                homeCollectionName: 'Skull comparison',
              },
            }),
            draftKey: 1,
          },
          {
            ...makeImage({
              id: 100,
              name: 'Slice 1',
              sortOrder: 1,
              homeCollectionId: 1,
              location: {
                categoryPath: 'Anatomy',
                homeCollectionId: 1,
                homeCollectionName: 'Skull comparison',
              },
            }),
            draftKey: 2,
          },
          makeImage({ id: 102, name: 'Slice 3', sortOrder: 2, homeCollectionId: null }),
        ],
      })

    const confirmMove = async (destination: unknown, keepLink: boolean) => {
      const onMove = moveDialogProps.current!.onMove as (d: unknown, keep: boolean) => Promise<void>
      await act(async () => {
        await onMove(destination, keepLink)
      })
    }

    it('moving a homed image out removes every slot it occupied', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: twoSlotCollection(),
        collectionHomesEnabled: true,
        onMoveImage: vi.fn().mockResolvedValue(undefined),
      })
      expect(screen.getByTestId('manage-tile-1')).toBeInTheDocument()
      expect(screen.getByTestId('manage-tile-2')).toBeInTheDocument()

      await user.click(
        within(screen.getByTestId('manage-tile-1')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Move image…' }))
      await confirmMove({ kind: 'collection', collectionId: 2 }, false)

      expect(screen.queryByTestId('manage-tile-1')).toBeNull()
      expect(screen.queryByTestId('manage-tile-2')).toBeNull()
      expect(screen.getByTestId('manage-tile-102')).toBeInTheDocument()
    })

    it('moving with keep-link turns every slot into a linked member', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: twoSlotCollection(),
        collectionHomesEnabled: true,
        onMoveImage: vi.fn().mockResolvedValue(patchedImage(100, true, 2)),
      })

      await user.click(
        within(screen.getByTestId('manage-tile-2')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Move image…' }))
      await confirmMove({ kind: 'collection', collectionId: 2 }, true)

      // Both slots stay — the image remains a member — but each is now a
      // linked member elsewhere-home, so the badge appears on both.
      for (const key of [1, 2]) {
        const tile = screen.getByTestId(`manage-tile-${key}`)
        expect(tile.querySelector('[data-testid="linked-member-badge"]')).not.toBeNull()
      }
    })

    it('a hide after a keep-link move sends the version the move returned', async () => {
      const user = userEvent.setup()
      const spy = vi.spyOn(api, 'updateImage').mockResolvedValue(patchedImage(100, false, 3))
      renderDialog(
        {
          collection: twoSlotCollection(),
          collectionHomesEnabled: true,
          onMoveImage: vi.fn().mockResolvedValue(patchedImage(100, true, 2)),
        },
        'instructor',
      )

      await user.click(
        within(screen.getByTestId('manage-tile-1')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Move image…' }))
      await confirmMove({ kind: 'root' }, true)
      await act(async () => {
        fireEvent.click(
          within(screen.getByTestId('manage-tile-2')).getByRole('switch', {
            name: 'Visible: Slice 1',
          }),
        )
      })

      expect(spy).toHaveBeenCalledWith(100, { active: false }, 2)
      expect(screen.getAllByTestId('hidden-image-badge')).toHaveLength(2)
    })

    it('a keep-link move into a hidden category locks the switch', async () => {
      const user = userEvent.setup()
      const spy = vi.spyOn(api, 'updateImage')
      renderDialog(
        {
          collection: twoSlotCollection(),
          collectionHomesEnabled: true,
          categories: [makeCategory({ id: 10, status: 'hidden' })],
          onMoveImage: vi
            .fn()
            .mockResolvedValue({ ...patchedImage(100, true, 2), category_id: 10 }),
        },
        'instructor',
      )

      await user.click(
        within(screen.getByTestId('manage-tile-1')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Move image…' }))
      await confirmMove({ kind: 'category', categoryId: 10 }, true)

      for (const key of [1, 2]) {
        const tile = screen.getByTestId(`manage-tile-${key}`)
        expect(
          within(tile).getByRole('switch', { name: 'Hidden by category: Slice 1' }),
        ).toBeDisabled()
      }
      expect(screen.queryByRole('switch', { name: 'Visible: Slice 1' })).not.toBeInTheDocument()
      expect(spy).not.toHaveBeenCalled()
    })

    it('confirming the unchanged home is a no-op — the tile stays', async () => {
      const user = userEvent.setup()
      const onMoveImage = vi.fn().mockResolvedValue(undefined)
      renderDialog({
        collection: twoSlotCollection(),
        collectionHomesEnabled: true,
        onMoveImage,
      })

      await user.click(
        within(screen.getByTestId('manage-tile-1')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Move image…' }))
      // Destination is this very collection — the server move is a no-op.
      await confirmMove({ kind: 'collection', collectionId: 1 }, false)

      expect(onMoveImage).toHaveBeenCalledTimes(1)
      expect(screen.getByTestId('manage-tile-1')).toBeInTheDocument()
      expect(screen.getByTestId('manage-tile-2')).toBeInTheDocument()
      // Still homed — no badge.
      expect(
        screen.getByTestId('manage-tile-1').querySelector('[data-testid="linked-member-badge"]'),
      ).toBeNull()
    })

    it('merges a mid-edit upload into the draft without discarding staged removals', async () => {
      const user = userEvent.setup()
      const base = manageCollection()
      const { props, rerender } = renderDialog({
        collection: base,
        collectionHomesEnabled: true,
      })

      // Stage a removal of Slice 2 (linked removal — plain X).
      await user.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
      expect(screen.queryByTestId('manage-tile-101')).toBeNull()

      // An upload homed here finishes processing — the detail reloads with
      // the new member appended. Slice 2 is still listed server-side (the
      // removal is only staged), yet it must not re-enter the draft.
      const uploaded = makeImage({ id: 200, name: 'New slide', sortOrder: 3 })
      rerender(
        <CollectionManageDialog
          {...props}
          collection={manageCollection({ images: [...base.images, uploaded] })}
        />,
      )
      expect(screen.queryByTestId('manage-tile-101')).toBeNull()
      expect(screen.getByTestId('manage-tile-200')).toBeInTheDocument()
      expect(draftOrder()).toEqual([100, 102, 200])
    })

    it('adopts the refreshed order in an untouched draft instead of overwriting it', async () => {
      const base = manageCollection()
      const { props, rerender } = renderDialog({
        collection: base,
        collectionHomesEnabled: true,
      })
      // A co-owner reorders the collection and an upload completes: the
      // reload arrives as [102, 100, 101, 200].
      const uploaded = makeImage({ id: 200, name: 'New slide', sortOrder: 3 })
      rerender(
        <CollectionManageDialog
          {...props}
          collection={manageCollection({
            images: [base.images[2], base.images[0], base.images[1], uploaded],
          })}
        />,
      )
      // The untouched draft follows the server order — nothing to commit.
      expect(draftOrder()).toEqual([102, 100, 101, 200])
      fireEvent.click(screen.getByTestId('manage-done'))
      await vi.waitFor(() => expect(props.onClose).toHaveBeenCalled())
      expect(props.onSaveMembers).not.toHaveBeenCalled()
    })

    it('keeps a staged reorder when an upload refresh lands mid-edit', async () => {
      const base = manageCollection()
      const { props, rerender } = renderDialog({
        collection: base,
        collectionHomesEnabled: true,
      })
      act(() =>
        capturedOnDragEnd!({
          operation: {
            source: sortableDrag('cmi-100', 0, 0),
            target: sortableDrag('cmi-101', 1, 1),
            canceled: false,
          },
        }),
      )
      expect(draftOrder()).toEqual([101, 100, 102])
      const uploaded = makeImage({ id: 200, name: 'New slide', sortOrder: 3 })
      rerender(
        <CollectionManageDialog
          {...props}
          collection={manageCollection({ images: [...base.images, uploaded] })}
        />,
      )
      // The user's reorder wins; the upload appends after it.
      expect(draftOrder()).toEqual([101, 100, 102, 200])
    })

    it('keeps staged edits when a save publishes optimistically then rejects', async () => {
      const base = manageCollection()
      let dialogProps: CollectionManageDialogProps | null = null
      let rerenderFn: ((ui: React.ReactElement) => void) | null = null
      const onSaveMembers = vi.fn().mockImplementation(async () => {
        // reorderImages publishes the draft as the detail before the request
        // finishes…
        rerenderFn!(
          <CollectionManageDialog
            {...dialogProps!}
            collection={manageCollection({ images: [base.images[0], base.images[2]] })}
          />,
        )
        // …then the server rejects and the detail rolls back.
        rerenderFn!(<CollectionManageDialog {...dialogProps!} collection={base} />)
        throw new Error('version conflict')
      })
      const view = renderDialog({
        collection: base,
        collectionHomesEnabled: true,
        markersEnabled: true,
        onSaveMembers,
      })
      dialogProps = view.props
      rerenderFn = view.rerender

      // Stage a removal of Slice 2.
      fireEvent.click(screen.getByRole('button', { name: 'Remove Slice 2 from collection' }))
      expect(screen.queryByTestId('manage-tile-101')).toBeNull()

      fireEvent.click(screen.getByTestId('manage-done'))
      await vi.waitFor(() => expect(view.props.onError).toHaveBeenCalled())

      // The save failed — the dialog stays open and the staged removal
      // survives both the optimistic publish and its rollback.
      expect(view.props.onClose).not.toHaveBeenCalled()
      expect(screen.queryByTestId('manage-tile-101')).toBeNull()
      expect(screen.getByTestId('manage-tile-100')).toBeInTheDocument()
      expect(screen.getByTestId('manage-tile-102')).toBeInTheDocument()
    })

    it('drops a staged addition the refreshed list already carries (no duplicate ids)', async () => {
      const base = manageCollection()
      const { props, rerender } = renderDialog({
        collection: base,
        collectionHomesEnabled: true,
      })
      fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
      const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
      act(() => {
        stageAdd([makeImage({ id: 42, name: 'Staged pick' })])
      })
      expect(draftOrder()).toEqual([100, 101, 102, 42])

      // A co-owner links image 42 meanwhile; the upload-completion reload
      // returns it as a real member.
      rerender(
        <CollectionManageDialog
          {...props}
          collection={manageCollection({
            images: [...base.images, makeImage({ id: 42, name: 'Linked copy', sortOrder: 3 })],
          })}
        />,
      )
      // Exactly one 42 survives — the server copy.
      expect(draftOrder()).toEqual([100, 101, 102, 42])
      expect(screen.getAllByTestId('manage-tile-42')).toHaveLength(1)
    })

    it('deleting a homed image removes every slot it occupied', async () => {
      const user = userEvent.setup()
      renderDialog({
        collection: twoSlotCollection(),
        collectionHomesEnabled: true,
        onDeleteImage: vi.fn().mockResolvedValue(undefined),
      })

      await user.click(
        within(screen.getByTestId('manage-tile-1')).getByRole('button', {
          name: 'Actions for Slice 1',
        }),
      )
      await user.click(screen.getByRole('menuitem', { name: 'Delete image…' }))
      await user.click(screen.getByTestId('manage-delete-confirm-button'))

      expect(screen.queryByTestId('manage-tile-1')).toBeNull()
      expect(screen.queryByTestId('manage-tile-2')).toBeNull()
      expect(screen.getByTestId('manage-tile-102')).toBeInTheDocument()
    })
  })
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
    expect(screen.getByRole('switch', { name: 'Visible: Slice 1' })).toBeInTheDocument()
  })

  it.each(['staff', 'student'] as const)('withholds the toggle from %s', (role) => {
    renderDialog({}, role)
    expect(screen.queryByRole('switch', { name: 'Visible: Slice 1' })).not.toBeInTheDocument()
  })

  it('hides an image immediately and refreshes the collection behind the dialog', async () => {
    const updated = patchedImage(100, false, 2)
    const spy = vi.spyOn(api, 'updateImage').mockResolvedValue(updated)
    const { props } = renderDialog({}, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(spy).toHaveBeenCalledWith(100, { active: false }, 1)
    expect(props.onImageRenewed).toHaveBeenCalledWith(updated)
    expect(
      within(screen.getByTestId('manage-tile-100')).getByTestId('hidden-image-badge'),
    ).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Hidden: Slice 1' })).toBeEnabled()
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
      fireEvent.click(screen.getByRole('switch', { name: 'Hidden: Slice 1' }))
    })
    expect(spy).toHaveBeenCalledWith(100, { active: true }, 2)
    expect(screen.queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
  })

  it('rolls back and reports when the save fails', async () => {
    vi.spyOn(api, 'updateImage').mockRejectedValue(new api.ApiError(500, 'Server error'))
    const { props } = renderDialog({}, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(props.onError).toHaveBeenCalledTimes(1)
    expect(props.onImageRenewed).not.toHaveBeenCalled()
    expect(screen.queryByTestId('hidden-image-badge')).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Visible: Slice 1' })).toBeEnabled()
  })

  it('adopts the reloaded member after a version conflict so a retry can succeed', async () => {
    const update = vi
      .spyOn(api, 'updateImage')
      .mockRejectedValueOnce(new api.ApiError(409, 'Resource has been modified by another client'))
      .mockResolvedValueOnce(patchedImage(100, false, 6))
    // Someone else bumped Slice 1 to version 5; it is still a visible member.
    const fresh = manageCollection()
    fresh.images[0] = { ...fresh.images[0], version: 5 }
    const onReloadCollection = vi.fn().mockResolvedValue(fresh)
    const { props } = renderDialog({ onReloadCollection }, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(onReloadCollection).toHaveBeenCalledTimes(1)
    expect(props.onError).toHaveBeenCalledWith(
      'This image was changed by someone else. It now shows its latest state.',
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(update).toHaveBeenLastCalledWith(100, { active: false }, 5)
    expect(screen.getByRole('switch', { name: 'Hidden: Slice 1' })).toBeEnabled()
  })

  it('drops a member moved out by someone else instead of retrying at its new home', async () => {
    const update = vi
      .spyOn(api, 'updateImage')
      .mockRejectedValue(new api.ApiError(409, 'Resource has been modified by another client'))
    // The move bumped the image version and removed it from this collection.
    const fresh = manageCollection()
    fresh.images = fresh.images.filter((img) => img.id !== 100)
    const onReloadCollection = vi.fn().mockResolvedValue(fresh)
    const { props, rerender } = renderDialog({ onReloadCollection }, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(props.onError).toHaveBeenCalledWith(
      'This image was moved out of this collection by someone else.',
    )
    // The page pushes the reloaded collection into the prop; the tile goes.
    rerender(<CollectionManageDialog {...props} collection={fresh} />)
    expect(screen.queryByTestId('manage-tile-100')).not.toBeInTheDocument()
    expect(screen.queryByRole('switch', { name: /Slice 1/ })).not.toBeInTheDocument()
    expect(update).toHaveBeenCalledTimes(1)
  })

  it('re-fetches an unsaved addition the reloaded collection still lacks', async () => {
    const update = vi
      .spyOn(api, 'updateImage')
      .mockRejectedValueOnce(new api.ApiError(409, 'Resource has been modified by another client'))
      .mockResolvedValueOnce(patchedImage(200, false, 4))
    // Someone else bumped the picked image to version 3; it is visible.
    const fetch = vi.spyOn(api, 'fetchImage').mockResolvedValue(patchedImage(200, true, 3))
    const onReloadCollection = vi.fn().mockResolvedValue(manageCollection())
    const { props } = renderDialog({ onReloadCollection }, 'instructor')
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([makeImage({ id: 200, name: 'Picked', version: 1 })])
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Picked' }))
    })
    expect(onReloadCollection).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledWith(200)
    expect(props.onError).toHaveBeenCalledWith(
      'This image was changed by someone else. It now shows its latest state.',
    )
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Picked' }))
    })
    expect(update).toHaveBeenLastCalledWith(200, { active: false }, 3)
  })

  it('adopts an unsaved addition someone made a member, so Done still saves the rest', async () => {
    const user = userEvent.setup()
    vi.spyOn(api, 'updateImage').mockRejectedValueOnce(
      new api.ApiError(409, 'Resource has been modified by another client'),
    )
    const fetch = vi.spyOn(api, 'fetchImage')
    // Another editor homed image 200 here: it is now a member, at version 3.
    const fresh = manageCollection({ version: 2 })
    fresh.images = [
      ...fresh.images,
      makeImage({ id: 200, name: 'Picked', sortOrder: 3, version: 3 }),
    ]
    const onReloadCollection = vi.fn().mockResolvedValue(fresh)
    const onSaveMembers = vi.fn().mockResolvedValue(undefined)
    const { props, rerender } = renderDialog({ onReloadCollection, onSaveMembers }, 'instructor')
    fireEvent.click(screen.getByRole('button', { name: 'Search for images' }))
    const stageAdd = props.onAddImages.mock.calls[0][0] as StageAddImages
    act(() => {
      stageAdd([
        makeImage({ id: 200, name: 'Picked', version: 1 }),
        makeImage({ id: 201, name: 'Also picked' }),
      ])
    })
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Picked' }))
    })
    expect(onReloadCollection).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
    // The page pushes the reloaded collection into the prop; Done then saves
    // the other staged addition once, without duplicating image 200.
    rerender(<CollectionManageDialog {...props} collection={fresh} />)
    await user.click(screen.getByRole('button', { name: 'Done' }))
    await vi.waitFor(() => expect(onSaveMembers).toHaveBeenCalled())
    expect(onSaveMembers.mock.calls[0][0]).toEqual([100, 101, 102, 200, 201])
  })

  it('reports when reloading the collection after a version conflict fails', async () => {
    vi.spyOn(api, 'updateImage').mockRejectedValue(new api.ApiError(409, 'Conflict'))
    const onReloadCollection = vi.fn().mockRejectedValue(new api.ApiError(500, 'Server error'))
    const { props } = renderDialog({ onReloadCollection }, 'instructor')
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    })
    expect(props.onError).toHaveBeenCalledTimes(1)
    expect(props.onImageRenewed).not.toHaveBeenCalled()
    expect(screen.getByRole('switch', { name: 'Visible: Slice 1' })).toBeEnabled()
  })

  it('disables the toggle while the save is in flight', async () => {
    let resolve!: (value: api.ApiImage) => void
    vi.spyOn(api, 'updateImage').mockReturnValue(new Promise((r) => (resolve = r)))
    renderDialog({}, 'instructor')
    fireEvent.click(screen.getByRole('switch', { name: 'Visible: Slice 1' }))
    expect(screen.getByRole('switch', { name: 'Hidden: Slice 1' })).toBeDisabled()
    await act(async () => resolve(patchedImage(100, false, 2)))
    expect(screen.getByRole('switch', { name: 'Hidden: Slice 1' })).toBeEnabled()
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
    const locked = screen.getByRole('switch', { name: 'Hidden by category: Slice 1' })
    expect(locked).toBeDisabled()
    expect(screen.queryByRole('switch', { name: 'Visible: Slice 1' })).not.toBeInTheDocument()
    expect(spy).not.toHaveBeenCalled()
  })

  it('explains the Visible switch in the help text only to callers who can hide', () => {
    const { unmount } = renderDialog({}, 'instructor')
    expect(screen.getByText(/Use the Visible switch under an image/)).toBeInTheDocument()
    unmount()
    renderDialog({}, 'student')
    expect(screen.queryByText(/Visible switch/)).not.toBeInTheDocument()
  })

  it('steps aside in Select mode, like the remove control', () => {
    renderDialog({}, 'instructor')
    fireEvent.click(screen.getByTestId('collection-manage-select-toggle'))
    expect(screen.queryByRole('switch', { name: 'Visible: Slice 1' })).not.toBeInTheDocument()
  })

  it('offers the hide toggle on synchronized position slots', async () => {
    const collection = syncCollection(2)
    const spy = vi
      .spyOn(api, 'updateImage')
      .mockResolvedValue(patchedImage(collection.images[0].id, false, 2))
    renderDialog({ collection }, 'instructor')
    expect(screen.getByText(/Use the Visible switch under an image/)).toBeInTheDocument()
    await act(async () => {
      fireEvent.click(
        within(screen.getByTestId('manage-slot-1')).getByRole('switch', {
          name: 'Visible: Pane 1',
        }),
      )
    })
    expect(spy).toHaveBeenCalledWith(collection.images[0].id, { active: false }, expect.anything())
    expect(
      within(screen.getByTestId('manage-slot-1')).getByRole('switch', { name: 'Hidden: Pane 1' }),
    ).toBeInTheDocument()
  })
})
